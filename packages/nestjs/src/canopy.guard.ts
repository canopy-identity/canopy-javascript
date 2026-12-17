import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";

import {
  authorizationErrorStatus,
  type FailureStatus,
  isCanopyError,
  type LocalAuthorizationQuery,
  type LocalAuthorizer,
  type LocalDecision,
  type LocalDecisionEvent,
  type LocalDenialReason,
  type RequestBody,
} from "@canopy-io/node";

import { readBearerToken, unverifiedClaims } from "./bearer.js";
import type { CanopyModuleOptions } from "./options.js";
import type { PermissionRequirement } from "./require-permission.decorator.js";
import {
  CANOPY_ALLOW_DELEGATED_TOKENS,
  CANOPY_AUTHORIZER,
  CANOPY_OPTIONS,
  CANOPY_PERMISSION,
} from "./tokens.js";

/** Read off the generated operation, so it follows the API rather than restating it. */
type EvaluateQuery = RequestBody<"ApiPermissionsController_evaluate">;

/** The permission and where it is asked, once the request has said where. */
type Question = Pick<EvaluateQuery, "permission" | "scope" | "node_id">;

/** A question the request cannot complete, and why. */
interface Unanswerable {
  refused: Extract<LocalDenialReason, "node_missing" | "org_missing">;
  message: string;
}

/**
 * The verdict and, on a denial, the reason the grant roots and the tree can
 * give, with the deny or the organization refusing staff that decided it;
 * not the API's full explain payload. A decision reached in-process cannot
 * report `granting_roles` or the node that granted — that reasoning lives on
 * the server — and typing the narrow thing keeps that honest.
 */
type Verdict = LocalDecision;

interface Cancellation {
  signal: AbortSignal;
  dispose: () => void;
}

/** The Node stream underneath an Express or Fastify response. */
interface ClosableResponse {
  once: (event: string, listener: () => void) => unknown;
  removeListener: (event: string, listener: () => void) => unknown;
  writableEnded?: boolean;
  raw?: ClosableResponse;
}

function isClosable(value: unknown): value is ClosableResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ClosableResponse).once === "function" &&
    typeof (value as ClosableResponse).removeListener === "function"
  );
}

/**
 * Find the Node response stream behind whatever the adapter hands back.
 *
 * `.raw` is checked first and on its own merits, because the object Nest
 * returns is not always the stream. Express returns the `ServerResponse`
 * itself, which listens; Fastify returns a `Reply`, which is a plain object
 * with the real response on `.raw`. Testing the outer object first and
 * returning early on failure would skip `.raw` in exactly the case it exists
 * for.
 */
function resolveStream(response: unknown): ClosableResponse | undefined {
  const raw = (response as { raw?: unknown } | null | undefined)?.raw;

  if (isClosable(raw)) {
    return raw;
  }

  if (isClosable(response)) {
    return response;
  }

  return undefined;
}

/**
 * Enforces `@RequirePermission` by asking Canopy, once, per guarded request.
 *
 * The guard fails closed at every step. An unresolvable identity, a `node`
 * check with no node, a denial, or an unreachable API all end the request —
 * there is no path through this class that allows a request whose decision is
 * unknown. That is the property worth protecting when reading this code: an
 * `allow` must be something Canopy actually said.
 *
 * Every refusal reaches `onDecision` and `onDenied` once. The authorizer
 * reports its own verdicts; the refusals the guard reaches before or instead
 * of a verdict (no identity, no node, no organization, a subject Canopy does
 * not know) it reports itself, the same way. A check that could not be
 * decided (Canopy unreachable, a misconfiguration) is not a refusal and
 * reaches neither.
 *
 * A route with no requirement is allowed through untouched, so the guard can be
 * applied globally and opted into per route. Registered that way it runs before
 * controller- and route-scoped guards, so whatever authenticates the request has
 * to be registered globally ahead of it — otherwise `resolveIdentity` runs
 * before there is anything to resolve and every guarded route denies.
 */
@Injectable()
export class CanopyGuard implements CanActivate {
  private readonly logger = new Logger(CanopyGuard.name);

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(CANOPY_AUTHORIZER) private readonly authorizer: LocalAuthorizer,
    @Inject(CANOPY_OPTIONS)
    private readonly options: CanopyModuleOptions<unknown>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requirement = this.reflector.getAllAndOverride<
      PermissionRequirement | undefined
    >(CANOPY_PERMISSION, [context.getHandler(), context.getClass()]);

    if (!requirement) {
      return true;
    }

    const started = Date.now();
    const http = context.switchToHttp();
    const request: unknown = http.getRequest();
    const identityId = resolveSafely(this.options.resolveIdentity, request);

    if (!identityId) {
      throw this.refuse(
        {
          identity_id: "",
          permission: requirement.permission,
          scope: requirement.scope === "app_wide" ? "app_wide" : "node",
        },
        "identity_missing",
        started,
        "No identity on the request. Canopy cannot evaluate a permission without one.",
      );
    }

    const actingAgentId = this.actingAgentOf(request, context);

    if (actingAgentId === NOT_ADMITTED) {
      throw this.refuse(
        {
          identity_id: identityId,
          permission: requirement.permission,
          scope: requirement.scope === "app_wide" ? "app_wide" : "node",
        },
        "acting_agent_not_granted",
        started,
        "An AI agent acting for a person is not admitted on this route. Mark it with @AllowDelegatedTokens() to admit one.",
      );
    }

    const subject = this.subjectOf(request, identityId, actingAgentId);
    const question = this.buildQuery(requirement, request);

    if ("refused" in question) {
      throw this.refuse(
        { ...subject, permission: requirement.permission, scope: "node" },
        question.refused,
        started,
        question.message,
      );
    }

    const decision = await this.evaluate(
      { ...subject, ...question },
      started,
      watchDisconnect(http),
    );

    if (!decision.allowed) {
      throw new ForbiddenException(
        `Caller does not hold ${requirement.permission}.`,
      );
    }

    return true;
  }

  /**
   * Who is asking: the subject, whose kind of grants answer, and the AI
   * agent acting for it on a delegated token.
   */
  private subjectOf(
    request: unknown,
    identityId: string,
    actingAgentId: string | undefined,
  ): Pick<
    LocalAuthorizationQuery,
    "identity_id" | "principal_type" | "acting_agent_id"
  > {
    const principalType = this.principalTypeOf(request);

    return {
      identity_id: identityId,
      ...(principalType === undefined ? {} : { principal_type: principalType }),
      ...(actingAgentId === undefined
        ? {}
        : { acting_agent_id: actingAgentId }),
    };
  }

  /**
   * A refusal the guard reaches itself, reported to the hooks the way the
   * authorizer reports its own, and returned to be thrown.
   */
  private refuse(
    query: LocalAuthorizationQuery,
    reason: LocalDenialReason,
    started: number,
    message: string,
  ): ForbiddenException {
    this.announce({
      query,
      decision: {
        allowed: false,
        reason,
        deny_id: null,
        organization_id: null,
      },
      durationMs: Math.max(0, Date.now() - started),
    });

    return new ForbiddenException(message);
  }

  /** Fire both hooks for a refusal, without waiting on them. */
  private announce(event: LocalDecisionEvent): void {
    for (const hook of [this.options.onDecision, this.options.onDenied]) {
      if (!hook) {
        continue;
      }

      try {
        hook(event);
      } catch {
        // A hook is observation. Its failure must not change the refusal or
        // become an error the caller sees.
      }
    }
  }

  /**
   * Asks Canopy the question the decorator recorded.
   *
   * Every failure is converted into a thrown exception rather than a `false`
   * decision, so a caller cannot mistake "we could not tell" for "denied by
   * policy" — and neither outcome lets the request proceed.
   */
  private async evaluate(
    query: LocalAuthorizationQuery,
    started: number,
    cancellation: Cancellation | undefined,
  ): Promise<Verdict> {
    try {
      // Answered in-process. The authorizer holds the identity's grant roots
      // and a shared copy of the hierarchy, so the common case reaches no
      // network at all; only a cold or expired entry does, and its deadline
      // and retries are bounded by the same options as before.
      return await this.authorizer.evaluate(
        query,
        cancellation ? { signal: cancellation.signal } : {},
      );
    } catch (error) {
      // The caller hung up mid-check. There is no one left to answer, and this
      // is not Canopy failing — so it must not be logged or reported as though
      // it were. Rethrowing the abort ends the request without inventing a
      // decision.
      if (cancellation?.signal.aborted) {
        throw error;
      }

      // Deliberately not re-thrown as-is: a failure here must not reach the
      // client as though Canopy had answered.
      this.logger.error(
        `Could not evaluate ${query.permission} for ${query.identity_id}`,
        error instanceof Error ? error.stack : String(error),
      );

      const failure = authorizationErrorStatus(error);

      // Canopy answered that it does not know the subject: a refusal, which
      // the authorizer never reached a verdict on, so it is reported here.
      if (failure.status === 403) {
        throw this.refuse(
          query,
          this.unknownSubject(query, error),
          started,
          failure.message,
        );
      }

      throw this.toHttpException(failure);
    } finally {
      cancellation?.dispose();
    }
  }

  /**
   * Turn a failed check into the status that describes it.
   *
   * Every branch denies — nothing here can let a request through — but they say
   * different things, and the difference is what makes an incident diagnosable.
   * Reporting a rejected API key as "temporarily unavailable" invites a retry
   * that will never succeed and hides a misconfiguration behind an outage. The
   * mapping is `authorizationErrorStatus` in `@canopy-io/node`, so an
   * integration outside NestJS answers the same way.
   */
  private toHttpException({ status, message }: FailureStatus): Error {
    if (status === 503) {
      return new ServiceUnavailableException(message);
    }

    return new InternalServerErrorException(message);
  }

  /**
   * Which subject Canopy does not know: the acting agent when its grants
   * were the read refused, which is the agent's refusal, otherwise the
   * subject.
   */
  private unknownSubject(
    query: LocalAuthorizationQuery,
    error: unknown,
  ): LocalDenialReason {
    const agent = query.acting_agent_id;

    return agent &&
      isCanopyError(error) &&
      error.request.path.startsWith(
        `/api/v1/agents/${encodeURIComponent(agent)}/`,
      )
      ? "acting_agent_not_granted"
      : "identity_unknown";
  }

  private buildQuery(
    requirement: PermissionRequirement,
    request: unknown,
  ): Question | Unanswerable {
    if (requirement.scope === "app_wide") {
      return {
        permission: requirement.permission,
        scope: "app_wide",
      };
    }

    // An organization is a hierarchy node, and a membership is a role
    // assignment at it — so the org question IS the node question, asked at
    // the node the caller's token says it is acting in.
    if (requirement.scope === "org") {
      const orgId = this.resolveOrg(request);

      if (!orgId) {
        // Staff reach every organization but act in one only after entering
        // it, which the organization records and may refuse. The route's own
        // organization is never a stand-in for that entry.
        return {
          refused: "org_missing",
          message: this.isStaffToken(request)
            ? `No organization on the request. ${requirement.permission} is checked inside the caller's active organization; this staff session has not entered one, and enters with switch-organization.`
            : `No organization on the request. ${requirement.permission} is checked inside the caller's active organization, and this caller is not acting in one.`,
        };
      }

      return {
        permission: requirement.permission,
        scope: "node",
        node_id: orgId,
      };
    }

    const nodeId = this.options.resolveNode
      ? resolveSafely(this.options.resolveNode, request)
      : undefined;

    if (!nodeId) {
      return {
        refused: "node_missing",
        message: `No node on the request. ${requirement.permission} is checked at a node; configure resolveNode, or declare the route as app_wide if that is genuinely the question.`,
      };
    }

    return {
      permission: requirement.permission,
      scope: "node",
      node_id: nodeId,
    };
  }

  /**
   * Whose grants answer the check: a machine client's when the verified token
   * `CanopyTokenGuard` attached is a `service` token, an AI agent's when it
   * is an `agent` token, an identity's otherwise. Read off the verified
   * claims only, so a caller cannot choose whose grants are consulted.
   */
  private principalTypeOf(request: unknown): "service" | "agent" | undefined {
    const attachedAs = this.options.attachTokenAs ?? "canopyToken";
    const claims = (request as Record<string, unknown> | null | undefined)?.[
      attachedAs
    ];
    const type = (claims as { type?: unknown } | undefined)?.type;

    return type === "service" || type === "agent" ? type : undefined;
  }

  /**
   * The AI agent acting for the identity, when the token is `delegated`: its
   * `act.sub`, so the check asks both. An empty string for a delegated token
   * naming no agent, which the authorizer refuses; the verifier refuses such
   * a token first, so this is the second lock.
   *
   * Read off the claims `CanopyTokenGuard` attached. With none attached, the
   * application verifies tokens itself (Passport, its own middleware), so the
   * bearer token's payload is decoded, not verified. That is safe because it
   * can only narrow the answer: a delegated token is refused on a route
   * without `@AllowDelegatedTokens()` ({@link NOT_ADMITTED}), and on one with
   * it the agent must hold the permission as well as the person. Any other
   * token, one that does not decode, or none, changes nothing.
   */
  private actingAgentOf(
    request: unknown,
    context: ExecutionContext,
  ): string | typeof NOT_ADMITTED | undefined {
    const attachedAs = this.options.attachTokenAs ?? "canopyToken";
    const attached = (request as Record<string, unknown> | null | undefined)?.[
      attachedAs
    ];

    if (attached !== undefined && attached !== null) {
      return delegatedAgent(attached);
    }

    const headers = (
      request as
        | { headers?: Record<string, string | string[] | undefined> }
        | null
        | undefined
    )?.headers;
    const token = readBearerToken(headers?.["authorization"]);
    const claims = token === null ? null : unverifiedClaims(token);
    const agent = claims === null ? undefined : delegatedAgent(claims);

    if (agent === undefined) {
      return undefined;
    }

    const admitted =
      this.reflector.getAllAndOverride<boolean | undefined>(
        CANOPY_ALLOW_DELEGATED_TOKENS,
        [context.getHandler(), context.getClass()],
      ) === true;

    return admitted ? agent : NOT_ADMITTED;
  }

  /** A staff token (`org_scope: "all"`), read off the verified claims only. */
  private isStaffToken(request: unknown): boolean {
    const attachedAs = this.options.attachTokenAs ?? "canopyToken";
    const claims = (request as Record<string, unknown> | null | undefined)?.[
      attachedAs
    ];

    return (claims as { org_scope?: unknown } | undefined)?.org_scope === "all";
  }

  /**
   * The organization the request acts in: `resolveOrg` when configured,
   * otherwise the `org_id` claim off the verified token `CanopyTokenGuard`
   * attached. Both sources trace back to a verified token — the org id
   * decides whose grants answer the check, so it must never be readable off
   * anything the caller controls directly.
   */
  private resolveOrg(request: unknown): string | null | undefined {
    if (this.options.resolveOrg) {
      return resolveSafely(this.options.resolveOrg, request);
    }

    const attachedAs = this.options.attachTokenAs ?? "canopyToken";
    const claims = (request as Record<string, unknown> | null | undefined)?.[
      attachedAs
    ];

    const orgId = (claims as { org_id?: unknown } | undefined)?.org_id;

    return typeof orgId === "string" && orgId !== "" ? orgId : undefined;
  }
}

/** A delegated token on a route without `@AllowDelegatedTokens()`. */
const NOT_ADMITTED = Symbol("not admitted");

/**
 * The agent a delegated token's claims name: `act.sub`, an empty string
 * when it names none, and undefined for any other token.
 */
function delegatedAgent(claims: unknown): string | undefined {
  const token = claims as { type?: unknown; act?: { sub?: unknown } };

  if (token.type !== "delegated") {
    return undefined;
  }

  const sub = token.act?.sub;

  return typeof sub === "string" ? sub : "";
}

/**
 * Run a resolver, treating a throw as "could not resolve".
 *
 * Resolvers reach into the request — `request.user.sub` is the shape the docs
 * suggest and the one most applications write. On an unauthenticated request
 * `request.user` is undefined and that expression throws, which without this
 * would surface as a 500. An identity that cannot be established is exactly the
 * request that must be denied, so it becomes the same 403 as returning nothing.
 */
function resolveSafely(
  resolve: (request: never) => string | null | undefined,
  request: unknown,
): string | null | undefined {
  try {
    return (resolve as (request: unknown) => string | null | undefined)(
      request,
    );
  } catch {
    return undefined;
  }
}

/**
 * Abort the permission check if the caller hangs up while it is in flight.
 *
 * Watches the *response*, not the request. A request stream emits `close` on
 * every normal request once its body has been read, so listening there would
 * abort perfectly healthy checks; a response emits `close` before
 * `writableEnded` only when nothing was ever sent — which is exactly the
 * disconnect case. The `writableEnded` re-check at fire time keeps that true
 * even if the ordering differs by adapter.
 *
 * Returns undefined for a transport with no such response — a GraphQL or
 * microservice context — where the check simply runs to its deadline.
 */
function watchDisconnect(http: {
  getResponse?: () => unknown;
}): Cancellation | undefined {
  const raw = resolveStream(http.getResponse?.());

  if (!raw) {
    return undefined;
  }

  const controller = new AbortController();

  const onClose = () => {
    if (raw.writableEnded === true) {
      return;
    }

    controller.abort(
      new DOMException("The client closed the request", "AbortError"),
    );
  };

  raw.once("close", onClose);

  return {
    signal: controller.signal,
    dispose: () => raw.removeListener("close", onClose),
  };
}
