import {
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { describe, expect, it, vi } from "vitest";

import {
  CanopyAuthorizerError,
  type CanopyClient,
  LocalAuthorizer,
  type LocalDecisionEvent,
} from "@canopy-io/node";

import { CanopyGuard } from "./canopy.guard.js";
import { CANOPY_ALLOW_DELEGATED_TOKENS, CANOPY_PERMISSION } from "./tokens.js";
import type { CanopyModuleOptions } from "./options.js";
import type { PermissionRequirement } from "./require-permission.decorator.js";

/**
 * Every test here is really one question: can a request reach the handler
 * without Canopy having said yes? The guard is the only thing standing between
 * a route and its data, so the cases that matter are the failures — no
 * identity, no node, an unreachable API — not the happy path.
 */

interface FakeRequest {
  user?: { sub?: string };
  headers?: Record<string, string>;
  params?: { nodeId?: string; orgId?: string };
  /** What `CanopyTokenGuard` attaches, under its default property. */
  canopyToken?: {
    act?: { sub?: unknown; sub_profile?: unknown };
    org_id?: unknown;
    org_scope?: unknown;
    permissions?: unknown;
    sub_profile?: unknown;
    type?: unknown;
  };
  [attached: string]: unknown;
}

/**
 * A stand-in for the Node response the guard watches for a disconnect. `close`
 * is emitted by hand so a test can hang up mid-check.
 */
function fakeResponse() {
  const listeners = new Map<string, () => void>();

  return {
    writableEnded: false,
    once(event: string, listener: () => void) {
      listeners.set(event, listener);
    },
    removeListener(event: string) {
      listeners.delete(event);
    },
    /** Simulate the client going away. */
    emitClose() {
      listeners.get("close")?.();
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

/**
 * What Nest hands back under Fastify: a `Reply`, which is a plain object rather
 * than an EventEmitter, with the real Node response on `.raw`. Nothing here
 * listens, so a guard that tests the outer object never arms.
 */
function fastifyReply(raw: ReturnType<typeof fakeResponse>) {
  return { raw, send: () => undefined, code: () => undefined };
}

function harness(config: {
  requirement?: PermissionRequirement;
  request?: FakeRequest;
  evaluate?: (
    query: unknown,
    options?: {
      timeoutMs?: number;
      maxRetries?: number;
      maxBackoffMs?: number;
      signal?: AbortSignal;
    },
  ) => Promise<{ allowed: boolean }>;
  /** Omit the node resolver entirely, as an application that never set one. */
  withoutNodeResolver?: boolean;
  evaluateTimeoutMs?: number;
  evaluateMaxRetries?: number;
  /** Either a bare Node response (Express) or a Fastify-shaped wrapper. */
  response?: ReturnType<typeof fakeResponse> | ReturnType<typeof fastifyReply>;
  /** Reach into the request the way the docs suggest, and let it throw. */
  throwingIdentityResolver?: boolean;
  throwingNodeResolver?: boolean;
  resolveOrg?: (request: unknown) => string | null | undefined;
  attachTokenAs?: string;
  onDecision?: (event: LocalDecisionEvent) => void;
  onDenied?: (event: LocalDecisionEvent) => void;
  /** A real authorizer in place of the stubbed `evaluate`. */
  authorizer?: LocalAuthorizer;
  /** What `@AllowDelegatedTokens()` records on the route. */
  allowDelegatedTokens?: boolean;
}) {
  const evaluate = vi.fn(
    config.evaluate ?? (() => Promise.resolve({ allowed: true })),
  );

  // The guard now asks the authorizer, which answers from its own caches and
  // only reaches the network on a miss.
  const authorizer =
    config.authorizer ?? ({ evaluate } as unknown as LocalAuthorizer);

  const reflector = {
    getAllAndOverride: (key: string) => {
      if (key === CANOPY_PERMISSION) {
        return config.requirement;
      }

      return key === CANOPY_ALLOW_DELEGATED_TOKENS
        ? config.allowDelegatedTokens
        : undefined;
    },
  } as unknown as Reflector;

  const options: CanopyModuleOptions<unknown> = {
    apiKey: "cnpy_test",
    verify: { environmentId: "0b8f6f2e-4c1d-4e7a-9f3b-6d2a1c5e8b47" },
    resolveIdentity: config.throwingIdentityResolver
      ? // The exact expression the README shows, which throws when unauthenticated.
        (request: unknown) => (request as { user: { sub: string } }).user.sub
      : (request: unknown) => (request as FakeRequest).user?.sub ?? null,
    ...(config.withoutNodeResolver
      ? {}
      : {
          resolveNode: config.throwingNodeResolver
            ? (request: unknown) =>
                (request as { params: { nodeId: string } }).params.nodeId
            : (request: unknown) =>
                (request as FakeRequest).params?.nodeId ?? null,
        }),
    ...(config.evaluateTimeoutMs === undefined
      ? {}
      : { evaluateTimeoutMs: config.evaluateTimeoutMs }),
    ...(config.evaluateMaxRetries === undefined
      ? {}
      : { evaluateMaxRetries: config.evaluateMaxRetries }),
    ...(config.resolveOrg === undefined
      ? {}
      : { resolveOrg: config.resolveOrg }),
    ...(config.attachTokenAs === undefined
      ? {}
      : { attachTokenAs: config.attachTokenAs }),
    ...(config.onDecision === undefined
      ? {}
      : { onDecision: config.onDecision }),
    ...(config.onDenied === undefined ? {} : { onDenied: config.onDenied }),
  };

  const guard = new CanopyGuard(reflector, authorizer, options);

  const context = {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => config.request ?? {},
      getResponse: () => config.response,
    }),
  } as unknown as Parameters<CanopyGuard["canActivate"]>[0];

  return { guard, context, evaluate };
}

const NODE_REQUIREMENT: PermissionRequirement = {
  permission: "orders.refund",
  scope: "node",
};

describe("routes without a requirement", () => {
  it("lets an undecorated route through without calling Canopy", async () => {
    const { guard, context, evaluate } = harness({});

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(evaluate).not.toHaveBeenCalled();
  });
});

describe("resolving the request", () => {
  it("allows when Canopy allows", async () => {
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it("asks the question the decorator recorded", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
    });

    await guard.canActivate(context);

    // The first argument is the question; the second is call options, asserted
    // separately in "bounding the call".
    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "idn_1",
      permission: "orders.refund",
      scope: "node",
      node_id: "nod_1",
    });
  });

  it("omits node_id entirely on an app_wide check", async () => {
    const { guard, context, evaluate } = harness({
      requirement: { permission: "reports.view", scope: "app_wide" },
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "idn_1",
      permission: "reports.view",
      scope: "app_wide",
    });
  });
});

/**
 * Whose grants answer is read off the verified claims, never off anything the
 * caller supplies, so a person's token cannot be checked against a machine
 * client's or an AI agent's grants or the reverse.
 */
describe("the subject's kind", () => {
  it("asks about a machine client's grants for a service token", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: {
        user: { sub: "client_abc" },
        params: { nodeId: "nod_1" },
        canopyToken: { type: "service" },
      },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "client_abc",
      permission: "orders.refund",
      scope: "node",
      node_id: "nod_1",
      principal_type: "service",
    });
  });

  it("asks about an AI agent's own grants for an agent token", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: {
        user: { sub: "agt_1" },
        params: { nodeId: "nod_1" },
        canopyToken: { type: "agent", sub_profile: "ai_agent" },
      },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "agt_1",
      permission: "orders.refund",
      scope: "node",
      node_id: "nod_1",
      principal_type: "agent",
    });
  });

  it("asks about the person and the acting agent for a delegated token", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: {
        user: { sub: "idn_1" },
        params: { nodeId: "nod_1" },
        canopyToken: {
          type: "delegated",
          act: { sub: "agt_1", sub_profile: "ai_agent" },
        },
      },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "idn_1",
      permission: "orders.refund",
      scope: "node",
      node_id: "nod_1",
      acting_agent_id: "agt_1",
    });
  });

  it("names an empty acting agent for a delegated token without one, so it is refused", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: {
        user: { sub: "idn_1" },
        params: { nodeId: "nod_1" },
        canopyToken: { type: "delegated" },
      },
    });

    await guard.canActivate(context).catch(() => undefined);

    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({
      acting_agent_id: "",
    });
  });

  it("asks about an identity's grants for any other token", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: {
        user: { sub: "idn_1" },
        params: { nodeId: "nod_1" },
        canopyToken: { type: "identity" },
      },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).not.toHaveProperty("principal_type");
    expect(evaluate.mock.calls[0]?.[0]).not.toHaveProperty("acting_agent_id");
  });

  it("reads the claims where the token guard was told to attach them", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      attachTokenAs: "machineClaims",
      request: {
        user: { sub: "client_abc" },
        params: { nodeId: "nod_1" },
        machineClaims: { type: "service" },
      },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toHaveProperty(
      "principal_type",
      "service",
    );
  });
});

describe("org scope", () => {
  const ORG_REQUIREMENT: PermissionRequirement = {
    permission: "invoices.view",
    scope: "org",
  };

  it("asks the node question at the token's org_id", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      request: {
        user: { sub: "idn_1" },
        canopyToken: { org_id: "org_acme" },
      },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "idn_1",
      permission: "invoices.view",
      scope: "node",
      node_id: "org_acme",
    });
  });

  // Entering an organization is what it records and may refuse, so a staff
  // token that has not entered one is denied, never placed by the route.
  it("denies staff who have not entered an organization, and says how to enter", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      request: {
        user: { sub: "idn_staff" },
        params: { orgId: "org_acme" },
        canopyToken: { org_scope: "all" },
      },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      /has not entered one, and enters with switch-organization/,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("checks staff inside an organization at its node, as for a member", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      request: {
        user: { sub: "idn_staff" },
        canopyToken: { org_id: "org_acme", org_scope: "all" },
      },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "idn_staff",
      permission: "invoices.view",
      scope: "node",
      node_id: "org_acme",
    });
  });

  it("denies when the token carries no org, without asking Canopy", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      request: { user: { sub: "idn_1" }, canopyToken: {} },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("denies when nothing attached claims at all", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      request: { user: { sub: "idn_1" } },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("treats an empty-string org_id as no org", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      request: { user: { sub: "idn_1" }, canopyToken: { org_id: "" } },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("reads claims from a renamed attachTokenAs property", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      attachTokenAs: "verifiedClaims",
      request: {
        user: { sub: "idn_1" },
        verifiedClaims: { org_id: "org_acme" },
        // The default property carries a decoy that must not be read.
        canopyToken: { org_id: "org_wrong" },
      },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({
      node_id: "org_acme",
    });
  });

  it("prefers a configured resolveOrg over the attached claims", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      resolveOrg: () => "org_from_resolver",
      request: {
        user: { sub: "idn_1" },
        canopyToken: { org_id: "org_from_claims" },
      },
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({
      node_id: "org_from_resolver",
    });
  });

  it("denies when a configured resolveOrg throws", async () => {
    const { guard, context, evaluate } = harness({
      requirement: ORG_REQUIREMENT,
      resolveOrg: () => {
        throw new Error("no session");
      },
      request: {
        user: { sub: "idn_1" },
        canopyToken: { org_id: "org_acme" },
      },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("needs no resolveNode: org routes carry no node of their own", async () => {
    const { guard, context } = harness({
      requirement: ORG_REQUIREMENT,
      withoutNodeResolver: true,
      request: {
        user: { sub: "idn_1" },
        canopyToken: { org_id: "org_acme" },
      },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it("denies when Canopy denies at the org node", async () => {
    const { guard, context } = harness({
      requirement: ORG_REQUIREMENT,
      evaluate: () => Promise.resolve({ allowed: false }),
      request: {
        user: { sub: "idn_1" },
        canopyToken: { org_id: "org_acme" },
      },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe("failing closed", () => {
  it("denies when Canopy denies", async () => {
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
      evaluate: () => Promise.resolve({ allowed: false }),
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  /**
   * A token issued with the `permissions` OAuth scope lists the permissions
   * held anywhere in the Environment. The guard never reads it: the
   * authorizer's answer is the only source, so a claim cannot outvote a deny.
   */
  it("ignores a permissions claim on the token and denies when Canopy denies", async () => {
    const { guard, context, evaluate } = harness({
      requirement: { permission: "reports.view", scope: "app_wide" },
      request: {
        user: { sub: "idn_1" },
        canopyToken: { permissions: ["reports.view"] },
      },
      evaluate: () => Promise.resolve({ allowed: false }),
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it("denies when no identity resolves, without asking Canopy", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: { params: { nodeId: "nod_1" } },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("denies a node check when no node resolves", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" } },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("denies a node check when resolveNode was never configured", async () => {
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
      withoutNodeResolver: true,
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  /**
   * The case that matters most. If Canopy is unreachable the request must not
   * proceed, and the failure must not read as a policy denial — a 503 says the
   * decision is unknown, which is the truth.
   */
  it("denies with 503, not 403, when Canopy cannot be reached", async () => {
    // The guard logs the cause before failing closed, which is wanted in
    // production and only noise here.
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
      evaluate: () => Promise.reject(new Error("ECONNREFUSED")),
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(logged).toHaveBeenCalled();

    logged.mockRestore();
  });

  it("treats an empty-string identity as no identity", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "" }, params: { nodeId: "nod_1" } },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(evaluate).not.toHaveBeenCalled();
  });
});

/**
 * Every branch here denies. What differs is what it *says* — and reporting a
 * rejected API key as "temporarily unavailable" invites a retry that will never
 * work while hiding the misconfiguration behind an apparent outage.
 */
describe("reporting why a check failed", () => {
  const REQUEST = { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } };

  function canopyError(statusCode: number, code: string | null = null) {
    return Object.assign(new Error(`canopy said ${statusCode}`), {
      name: "CanopyError",
      statusCode,
      code,
      isAuthFailure: statusCode === 401 || statusCode === 403,
      isRateLimited: statusCode === 429,
      request: { method: "GET", path: "/api/v1/identities/idn_1/grants" },
    });
  }

  function failWith(error: Error) {
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: REQUEST,
      evaluate: () => Promise.reject(error),
    });

    return {
      run: () => guard.canActivate(context).catch((e: unknown) => e),
      logged,
    };
  }

  /** A rejected credential is a permanent misconfiguration, not an outage. */
  it("reports a rejected API key as a server error, not 503", async () => {
    const { run, logged } = failWith(canopyError(401));

    const error = await run();

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(error).not.toBeInstanceOf(ServiceUnavailableException);
    expect((error as Error).message).toMatch(/misconfigured/i);
    expect(logged).toHaveBeenCalled();

    logged.mockRestore();
  });

  it("reports a forbidden API key as a server error too", async () => {
    const { run, logged } = failWith(canopyError(403));

    expect(await run()).toBeInstanceOf(InternalServerErrorException);

    logged.mockRestore();
  });

  /** An identity Canopy has never heard of is a decision: deny. */
  /**
   * The failure that must never look like policy.
   *
   * A 404 coded `request.not_found` is "no such route": an SDK pointed at a
   * Canopy that does not serve the grants endpoint. Reported as a denial it would take
   * down every guarded route in the application at once while reading as
   * ordinary authorization, so it is a `500` that names the path instead.
   */
  it("reports a missing grants endpoint as a misconfiguration, not a denial", async () => {
    const { run } = failWith(canopyError(404, "request.not_found"));

    const result = await run();

    expect(result).toBeInstanceOf(InternalServerErrorException);
    expect((result as Error).message).toContain(
      "/api/v1/identities/idn_1/grants",
    );
  });

  it("denies when the identity is unknown to Canopy", async () => {
    const { run, logged } = failWith(canopyError(404, "identity.not_found"));

    expect(await run()).toBeInstanceOf(ForbiddenException);

    logged.mockRestore();
  });

  it("reports a Canopy 5xx as temporarily unavailable", async () => {
    const { run, logged } = failWith(canopyError(503));

    expect(await run()).toBeInstanceOf(ServiceUnavailableException);

    logged.mockRestore();
  });

  it("reports a rate limit as temporarily unavailable", async () => {
    const { run, logged } = failWith(canopyError(429));

    expect(await run()).toBeInstanceOf(ServiceUnavailableException);

    logged.mockRestore();
  });

  /** A question Canopy rejected is our bug, and no retry fixes it. */
  it("reports a malformed question as a server error", async () => {
    const { run, logged } = failWith(canopyError(400));

    expect(await run()).toBeInstanceOf(InternalServerErrorException);

    logged.mockRestore();
  });

  it("still reports an unreachable Canopy as temporarily unavailable", async () => {
    const { run, logged } = failWith(new Error("ECONNREFUSED"));

    expect(await run()).toBeInstanceOf(ServiceUnavailableException);

    logged.mockRestore();
  });
});

/**
 * `request.user.sub` is the shape the docs suggest, and it throws on an
 * unauthenticated request. That must deny, not crash — especially since a
 * globally-registered guard runs before route-level authentication.
 */
describe("a resolver that throws", () => {
  it("denies with 403 rather than surfacing a 500", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      // No `user` at all: `request.user.sub` throws a TypeError.
      request: {},
      throwingIdentityResolver: true,
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("denies when the node resolver throws", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" } },
      throwingNodeResolver: true,
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(evaluate).not.toHaveBeenCalled();
  });
});

/**
 * The check sits on the request path, so an unanswered one is a request held
 * open. These pin the two things that bound it: a deadline far tighter than the
 * client-wide default, and hanging up when the caller already has.
 */
describe("bounding the call", () => {
  const REQUEST = { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } };

  // The deadline and retry cap moved to the authorizer, which the module
  // builds from these same options. They still bound a call on the request
  // path — but only a cache miss now, not every request, so there is nothing
  // left for the guard itself to pass. See `authorizer.test.ts`.

  it("does not abort a healthy request", async () => {
    const response = fakeResponse();
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: REQUEST,
      response,
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(evaluate.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  });

  /**
   * Fastify's Reply is not an EventEmitter, so a guard that tests the outer
   * object and returns early never attaches anything — and a hung-up client
   * waits out the whole budget on the adapter the comment claimed to support.
   */
  it("arms on Fastify, where the stream is on reply.raw", async () => {
    const raw = fakeResponse();
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: REQUEST,
      response: fastifyReply(raw),
      evaluate: (_query, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(options.signal?.reason as Error);
          });
          raw.emitClose();
        }),
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect((error as Error).name).toBe("AbortError");
    expect(logged).not.toHaveBeenCalled();

    logged.mockRestore();
  });

  it("attaches to reply.raw for the duration, then removes it", async () => {
    const raw = fakeResponse();
    let attachedDuringCall = 0;

    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: REQUEST,
      response: fastifyReply(raw),
      evaluate: () => {
        // Counting only after the fact would pass even if nothing ever
        // attached, which is exactly the bug this covers.
        attachedDuringCall = raw.listenerCount;

        return Promise.resolve({ allowed: true });
      },
    });

    await guard.canActivate(context);

    expect(attachedDuringCall).toBe(1);
    expect(raw.listenerCount).toBe(0);
  });

  it("removes its listener once the check is done", async () => {
    const response = fakeResponse();
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: REQUEST,
      response,
    });

    await guard.canActivate(context);

    expect(response.listenerCount).toBe(0);
  });

  /** A caller hanging up is not Canopy failing, so it must not become a 503. */
  it("propagates the abort instead of reporting 503 when the caller hangs up", async () => {
    const response = fakeResponse();
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: REQUEST,
      response,
      // Listens before the disconnect, as fetch does.
      evaluate: (_query, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(options.signal?.reason as Error);
          });
          response.emitClose();
        }),
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect((error as Error).name).toBe("AbortError");
    expect(error).not.toBeInstanceOf(ServiceUnavailableException);
    // Nothing failed on Canopy's side, so nothing should be logged as if it had.
    expect(logged).not.toHaveBeenCalled();

    logged.mockRestore();
  });

  /** A response that already finished is not a disconnect. */
  it("ignores close once the response has been written", async () => {
    const response = fakeResponse();
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: REQUEST,
      response,
      evaluate: (_query, options) => {
        response.writableEnded = true;
        response.emitClose();

        return Promise.resolve({ allowed: !options?.signal?.aborted });
      },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});

/**
 * One hook sees every refusal. The authorizer reports its own verdicts; what
 * the guard refuses before or instead of a verdict it reports itself, once,
 * with the reason. A check that could not be decided is not a refusal.
 */
describe("reporting the guard's own refusals to the hooks", () => {
  function canopyError(statusCode: number, code: string | null, path: string) {
    return Object.assign(new Error(`canopy said ${statusCode}`), {
      name: "CanopyError",
      statusCode,
      code,
      isAuthFailure: statusCode === 401 || statusCode === 403,
      isRateLimited: statusCode === 429,
      request: { method: "GET", path },
    });
  }

  const ORG_REQUIREMENT: PermissionRequirement = {
    permission: "invoices.view",
    scope: "org",
  };

  const IDENTITY_GRANTS = "/api/v1/identities/idn_1/grants";

  const refusals: Array<{
    title: string;
    config: Parameters<typeof harness>[0];
    reason: string;
    query: Record<string, unknown>;
    message: RegExp;
  }> = [
    {
      title: "no identity resolves",
      config: { requirement: NODE_REQUIREMENT, request: {} },
      reason: "identity_missing",
      query: { identity_id: "", permission: "orders.refund", scope: "node" },
      message: /No identity on the request/,
    },
    {
      title: "the identity resolver throws",
      config: {
        requirement: { permission: "reports.view", scope: "app_wide" },
        request: {},
        throwingIdentityResolver: true,
      },
      reason: "identity_missing",
      query: { identity_id: "", permission: "reports.view", scope: "app_wide" },
      message: /No identity on the request/,
    },
    {
      title: "no node resolves",
      config: {
        requirement: NODE_REQUIREMENT,
        request: { user: { sub: "idn_1" } },
      },
      reason: "node_missing",
      query: {
        identity_id: "idn_1",
        permission: "orders.refund",
        scope: "node",
      },
      message: /No node on the request/,
    },
    {
      title: "resolveNode was never configured",
      config: {
        requirement: NODE_REQUIREMENT,
        request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
        withoutNodeResolver: true,
      },
      reason: "node_missing",
      query: {
        identity_id: "idn_1",
        permission: "orders.refund",
        scope: "node",
      },
      message: /configure resolveNode/,
    },
    {
      title: "the node resolver throws",
      config: {
        requirement: NODE_REQUIREMENT,
        request: { user: { sub: "idn_1" } },
        throwingNodeResolver: true,
      },
      reason: "node_missing",
      query: {
        identity_id: "idn_1",
        permission: "orders.refund",
        scope: "node",
      },
      message: /No node on the request/,
    },
    {
      title: "an org check has no org_id",
      config: {
        requirement: ORG_REQUIREMENT,
        request: { user: { sub: "idn_1" }, canopyToken: {} },
      },
      reason: "org_missing",
      query: {
        identity_id: "idn_1",
        permission: "invoices.view",
        scope: "node",
      },
      message: /this caller is not acting in one/,
    },
    {
      title: "a staff session has not entered an organization",
      config: {
        requirement: ORG_REQUIREMENT,
        request: {
          user: { sub: "idn_staff" },
          canopyToken: { org_scope: "all" },
        },
      },
      reason: "org_missing",
      query: {
        identity_id: "idn_staff",
        permission: "invoices.view",
        scope: "node",
      },
      message: /enters with switch-organization/,
    },
    {
      title: "a configured resolveOrg throws",
      config: {
        requirement: ORG_REQUIREMENT,
        request: { user: { sub: "idn_1" } },
        resolveOrg: () => {
          throw new Error("no session");
        },
      },
      reason: "org_missing",
      query: {
        identity_id: "idn_1",
        permission: "invoices.view",
        scope: "node",
      },
      message: /No organization on the request/,
    },
    {
      title: "Canopy does not know the identity",
      config: {
        requirement: NODE_REQUIREMENT,
        request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
        evaluate: () =>
          Promise.reject(
            canopyError(404, "identity.not_found", IDENTITY_GRANTS),
          ),
      },
      reason: "identity_unknown",
      query: {
        identity_id: "idn_1",
        permission: "orders.refund",
        scope: "node",
        node_id: "nod_1",
      },
      message: /Could not evaluate the permission/,
    },
    {
      title: "Canopy does not know the machine client of a service token",
      config: {
        requirement: { permission: "reports.view", scope: "app_wide" },
        request: {
          user: { sub: "cli_1" },
          canopyToken: { type: "service" },
        },
        evaluate: () =>
          Promise.reject(
            canopyError(
              404,
              "oauth_client.not_found",
              "/api/v1/oauth-clients/cli_1/grants",
            ),
          ),
      },
      reason: "identity_unknown",
      query: {
        identity_id: "cli_1",
        principal_type: "service",
        permission: "reports.view",
        scope: "app_wide",
      },
      message: /Could not evaluate the permission/,
    },
    {
      title: "Canopy does not know the agent acting on a delegated token",
      config: {
        requirement: NODE_REQUIREMENT,
        request: {
          user: { sub: "idn_1" },
          params: { nodeId: "nod_1" },
          canopyToken: {
            type: "delegated",
            act: { sub: "agt_1", sub_profile: "ai_agent" },
          },
        },
        evaluate: () =>
          Promise.reject(
            canopyError(404, "agent.not_found", "/api/v1/agents/agt_1/grants"),
          ),
      },
      reason: "acting_agent_not_granted",
      query: {
        identity_id: "idn_1",
        acting_agent_id: "agt_1",
        permission: "orders.refund",
        scope: "node",
        node_id: "nod_1",
      },
      message: /Could not evaluate the permission/,
    },
  ];

  it.each(refusals.map((refusal) => [refusal.title, refusal]))(
    "tells each hook once when %s",
    async (_title, refusal) => {
      const logged = vi
        .spyOn(Logger.prototype, "error")
        .mockImplementation(() => undefined);
      const onDecision = vi.fn<(event: LocalDecisionEvent) => void>();
      const onDenied = vi.fn<(event: LocalDecisionEvent) => void>();
      const { guard, context } = harness({
        ...refusal.config,
        onDecision,
        onDenied,
      });

      const error = await guard.canActivate(context).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as Error).message).toMatch(refusal.message);
      expect(onDecision).toHaveBeenCalledTimes(1);
      expect(onDenied).toHaveBeenCalledTimes(1);

      const event = onDenied.mock.calls[0]?.[0];

      expect(onDecision.mock.calls[0]?.[0]).toBe(event);
      expect(event?.query).toEqual(refusal.query);
      expect(event?.decision).toEqual({
        allowed: false,
        reason: refusal.reason,
        deny_id: null,
        organization_id: null,
      });
      expect(event?.durationMs).toBeGreaterThanOrEqual(0);

      logged.mockRestore();
    },
  );

  it.each(refusals.map((refusal) => [refusal.title, refusal]))(
    "refuses the same way when the hooks throw and %s",
    async (_title, refusal) => {
      const logged = vi
        .spyOn(Logger.prototype, "error")
        .mockImplementation(() => undefined);
      const { guard, context } = harness({
        ...refusal.config,
        onDecision: () => {
          throw new Error("audit sink down");
        },
        onDenied: () => {
          throw new Error("pager down");
        },
      });

      const error = await guard.canActivate(context).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as Error).message).toMatch(refusal.message);

      logged.mockRestore();
    },
  );

  it("leaves the authorizer's own denial to the authorizer, so it is reported once", async () => {
    const onDecision = vi.fn();
    const onDenied = vi.fn();
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
      evaluate: () => Promise.resolve({ allowed: false }),
      onDecision,
      onDenied,
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    // The fake stands in for the authorizer, which fires the hooks itself.
    expect(onDecision).not.toHaveBeenCalled();
    expect(onDenied).not.toHaveBeenCalled();
  });

  it("refuses with 403 when an organization refuses staff, leaving its report to the authorizer", async () => {
    const onDenied = vi.fn();
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
      evaluate: () =>
        Promise.resolve({
          allowed: false,
          reason: "staff_entry_refused",
          deny_id: null,
          organization_id: "nod_org",
        }),
      onDenied,
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getStatus()).toBe(403);
    expect(onDenied).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Canopy cannot be reached",
      new Error("ECONNREFUSED"),
      ServiceUnavailableException,
    ],
    [
      "Canopy answers 5xx",
      canopyError(503, null, IDENTITY_GRANTS),
      ServiceUnavailableException,
    ],
    [
      "Canopy rate-limits",
      canopyError(429, null, IDENTITY_GRANTS),
      ServiceUnavailableException,
    ],
    [
      "the API key is rejected",
      canopyError(401, "auth.invalid", IDENTITY_GRANTS),
      InternalServerErrorException,
    ],
    [
      "the grants endpoint is not served",
      canopyError(404, "request.not_found", IDENTITY_GRANTS),
      InternalServerErrorException,
    ],
    [
      "Canopy rejects the question",
      canopyError(400, "validation.failed", IDENTITY_GRANTS),
      InternalServerErrorException,
    ],
    [
      "the grants describe a model this package does not know",
      new CanopyAuthorizerError(
        "authorizer.model_version_unknown",
        "model version 4",
      ),
      InternalServerErrorException,
    ],
    [
      "the hierarchy cannot be read",
      new CanopyAuthorizerError(
        "authorizer.hierarchy_incomplete",
        "cannot see the node",
      ),
      InternalServerErrorException,
    ],
  ])(
    "reports nothing to the hooks when %s, which is not a refusal",
    async (_title, failure, expected) => {
      const logged = vi
        .spyOn(Logger.prototype, "error")
        .mockImplementation(() => undefined);
      const onDecision = vi.fn();
      const onDenied = vi.fn();
      const { guard, context } = harness({
        requirement: NODE_REQUIREMENT,
        request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
        evaluate: () => Promise.reject(failure),
        onDecision,
        onDenied,
      });

      expect(
        await guard.canActivate(context).catch((e: unknown) => e),
      ).toBeInstanceOf(expected);
      expect(onDenied).not.toHaveBeenCalled();
      expect(onDecision).not.toHaveBeenCalled();

      logged.mockRestore();
    },
  );

  it("reports nothing to the hooks when the caller hangs up", async () => {
    const response = fakeResponse();
    const onDecision = vi.fn();
    const onDenied = vi.fn();
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_1" } },
      response,
      evaluate: (_query, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(options.signal?.reason as Error);
          });
          response.emitClose();
        }),
      onDecision,
      onDenied,
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect((error as Error).name).toBe("AbortError");
    expect(onDecision).not.toHaveBeenCalled();
    expect(onDenied).not.toHaveBeenCalled();
  });
});

describe("a node Canopy does not have", () => {
  const meta = (count: number) => ({
    page: 1,
    take: 100,
    item_count: count,
    page_count: 1,
    has_previous_page: false,
    has_next_page: false,
  });

  /** Canopy, answering the grants and the hierarchy from memory. */
  function canopy() {
    const grants = {
      model_version: 1,
      items: [{ permission: "orders.refund", node_id: "root" }],
      pagination: meta(1),
      refused_organizations: [],
    };
    const tree = {
      model_version: 1,
      items: [{ id: "root", parent_node_id: null }],
      pagination: meta(1),
    };

    return {
      request: () => Promise.reject(new Error("not read")),
      requestConditional: (_method: string, path: string) =>
        Promise.resolve({
          modified: true,
          etag: null,
          data: path.endsWith("/grants") ? grants : tree,
        }),
    } as unknown as CanopyClient;
  }

  it("is refused 403 with node_unknown, and no error is logged", async () => {
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);
    const onDenied = vi.fn();
    const { guard, context } = harness({
      requirement: NODE_REQUIREMENT,
      request: { user: { sub: "idn_1" }, params: { nodeId: "nod_edited" } },
      // The module hands the hooks to the authorizer, which reports its own
      // verdicts.
      authorizer: new LocalAuthorizer(canopy(), { onDenied }),
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(onDenied).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: expect.objectContaining({ reason: "node_unknown" }),
      }),
    );
    expect(logged).not.toHaveBeenCalled();

    logged.mockRestore();
  });
});

/**
 * An application that verifies tokens itself (Passport, its own middleware)
 * and skips `CanopyTokenGuard` attaches no claims, so the guard reads the
 * bearer token's payload to learn whether an AI agent acts for the person.
 */
describe("a delegated token behind the application's own verifier", () => {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const jwt = (claims: Record<string, unknown>): string =>
    `${encode({ alg: "RS256", typ: "JWT", kid: "k1" })}.${encode(claims)}.c2ln`;
  const DELEGATED = jwt({
    sub: "idn_1",
    type: "delegated",
    act: { sub: "agt_1", sub_profile: "ai_agent" },
  });

  /** What a Passport strategy leaves: `request.user`, and the header as sent. */
  const passport = (authorization: string): FakeRequest => ({
    user: { sub: "idn_1" },
    params: { nodeId: "nod_1" },
    headers: { authorization },
  });

  it("refuses it on a route that does not admit delegated tokens", async () => {
    const onDenied = vi.fn();
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: passport(`Bearer ${DELEGATED}`),
      onDenied,
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(evaluate).not.toHaveBeenCalled();
    expect(onDenied).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: expect.objectContaining({
          reason: "acting_agent_not_granted",
        }),
      }),
    );
  });

  it("reads a lower-case bearer scheme", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: passport(`bearer  ${DELEGATED}`),
    });

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("asks about the person and the agent on a route that admits it", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: passport(`Bearer ${DELEGATED}`),
      allowDelegatedTokens: true,
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(evaluate.mock.calls[0]?.[0]).toEqual({
      identity_id: "idn_1",
      acting_agent_id: "agt_1",
      permission: "orders.refund",
      scope: "node",
      node_id: "nod_1",
    });
  });

  it("names an empty acting agent when the token names none", async () => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: passport(`Bearer ${jwt({ sub: "idn_1", type: "delegated" })}`),
      allowDelegatedTokens: true,
    });

    await guard.canActivate(context);

    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({
      acting_agent_id: "",
    });
  });

  it.each([
    ["an identity token", `Bearer ${jwt({ sub: "idn_1", type: "identity" })}`],
    ["an opaque token", "Bearer opaque_session_token_value"],
    ["a token that does not decode", "Bearer a.%%%.c"],
    ["another scheme", `Basic ${DELEGATED}`],
  ])("changes nothing for %s", async (_title, authorization) => {
    const { guard, context, evaluate } = harness({
      requirement: NODE_REQUIREMENT,
      request: passport(authorization),
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(evaluate.mock.calls[0]?.[0]).not.toHaveProperty("acting_agent_id");
  });
});
