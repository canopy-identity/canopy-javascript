import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { Controller, Get, Logger, Module, UseGuards } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { CanopyTokenClaims, LocalAuthorizer } from "@canopy-io/node";

import { AllowAgentTokens } from "./allow-agent-tokens.decorator.js";
import { AllowDelegatedTokens } from "./allow-delegated-tokens.decorator.js";
import { CanopyGuard } from "./canopy.guard.js";
import { CanopyModule } from "./canopy.module.js";
import { CanopyTokenGuard } from "./canopy-token.guard.js";
import { RequirePermission } from "./require-permission.decorator.js";
import { CANOPY_AUTHORIZER } from "./tokens.js";

/**
 * An AI agent on a NestJS API, through a real Nest pipeline: its own token
 * and a token it obtained to act for a person are verified with a real
 * signature, authorized from the grants Canopy serves for the agent and the
 * person, and refused once Canopy reports the agent suspended.
 *
 * JWKS and the grants reads are faked at the `fetch` boundary.
 */

const ISSUER = "https://auth.test.example";
const ENVIRONMENT = "env_e2e";

interface Signer {
  jwk: Record<string, unknown>;
  sign: (claims: Record<string, unknown>) => Promise<string>;
}

async function makeSigner(): Promise<Signer> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );

  const exported = (await crypto.subtle.exportKey(
    "jwk",
    pair.publicKey,
  )) as Record<string, unknown>;

  const b64 = (value: string): string =>
    btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  return {
    jwk: { ...exported, kid: "e2e", alg: "RS256", use: "sig" },
    async sign(claims) {
      const head = b64(
        JSON.stringify({ alg: "RS256", typ: "JWT", kid: "e2e" }),
      );
      const body = b64(JSON.stringify(claims));
      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        pair.privateKey,
        new TextEncoder().encode(`${head}.${body}`),
      );

      let binary = "";

      for (const byte of new Uint8Array(signature)) {
        binary += String.fromCharCode(byte);
      }

      return `${head}.${body}.${b64(binary)}`;
    },
  };
}

let signer: Signer;

/** What each subject holds, by its grants path: `identities/<id>` or `agents/<id>`. */
let holdings: Record<string, string[]> = {};
/** Grants paths read, in order. */
let reads: string[] = [];

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function onePage<T>(items: T[]) {
  return {
    model_version: 1,
    items,
    pagination: {
      page: 1,
      take: 100,
      item_count: items.length,
      page_count: 1,
      has_previous_page: false,
      has_next_page: false,
    },
  };
}

const fakeFetch = ((url: string | URL | Request) => {
  const href =
    typeof url === "string" ? url : url instanceof URL ? url.href : url.url;

  if (href.includes("/.well-known/jwks.json")) {
    return Promise.resolve(json({ keys: [signer.jwk] }));
  }

  const read = /\/api\/v1\/((identities|agents)\/[^/]+)\/grants/.exec(href);

  if (read?.[1]) {
    reads.push(read[1]);

    return Promise.resolve(
      json({
        ...onePage(
          (holdings[read[1]] ?? []).map((permission) => ({
            permission,
            node_id: "nod_1",
          })),
        ),
        refused_organizations: [],
      }),
    );
  }

  return Promise.resolve(
    json(onePage([{ id: "nod_1", parent_node_id: null }])),
  );
}) satisfies typeof globalThis.fetch;

interface TestRequest {
  canopyToken?: CanopyTokenClaims;
}

@Controller()
@UseGuards(CanopyTokenGuard, CanopyGuard)
class TicketsController {
  @Get("triage")
  @AllowAgentTokens()
  @AllowDelegatedTokens()
  @RequirePermission("tickets.triage", { scope: "app_wide" })
  triage() {
    return { ok: true };
  }

  @Get("close")
  @AllowAgentTokens()
  @AllowDelegatedTokens()
  @RequirePermission("tickets.close", { scope: "app_wide" })
  close() {
    return { ok: true };
  }

  @Get("people-only")
  @RequirePermission("tickets.triage", { scope: "app_wide" })
  peopleOnly() {
    return { ok: true };
  }
}

@Module({
  imports: [
    CanopyModule.forRoot<TestRequest>({
      apiKey: "cnpy_test",
      baseUrl: "https://api.test",
      maxRetries: 0,
      fetch: fakeFetch,
      verify: { issuer: ISSUER, fetch: fakeFetch },
      resolveIdentity: (request) => request.canopyToken?.sub,
    }),
  ],
  controllers: [TicketsController],
})
class TestApp {}

let app: INestApplication;
let base: string;

beforeAll(async () => {
  signer = await makeSigner();

  vi.spyOn(Logger, "log").mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

  app = await NestFactory.create(TestApp, { logger: false });
  await app.listen(0);

  const { port } = (app.getHttpServer() as Server).address() as AddressInfo;

  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await app.close();
  vi.restoreAllMocks();
});

beforeEach(() => {
  app.get<LocalAuthorizer>(CANOPY_AUTHORIZER).invalidate();
  holdings = {
    "identities/idn_ana": ["tickets.triage", "tickets.close"],
    "agents/agt_desk": ["tickets.triage"],
  };
  reads = [];
});

const exp = () => Math.floor(Date.now() / 1000) + 900;

const agentToken = () =>
  signer.sign({
    sub: "agt_desk",
    type: "agent",
    gty: "client_credentials",
    client_id: "agt_desk",
    sub_profile: "ai_agent",
    credential_id: "cred_1",
    environment_id: ENVIRONMENT,
    aud: ENVIRONMENT,
    iss: ISSUER,
    exp: exp(),
  });

const delegatedToken = () =>
  signer.sign({
    sub: "idn_ana",
    type: "delegated",
    gty: "token-exchange",
    client_id: "agt_desk",
    act: { sub: "agt_desk", sub_profile: "ai_agent", credential_id: "cred_1" },
    environment_id: ENVIRONMENT,
    aud: ENVIRONMENT,
    iss: ISSUER,
    exp: exp(),
  });

async function call(path: string, token: string): Promise<number> {
  const response = await fetch(`${base}${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });

  return response.status;
}

describe("an AI agent's own token", () => {
  it("is authorized from the agent's own grants", async () => {
    expect(await call("/triage", await agentToken())).toBe(200);
    expect(reads).toEqual(["agents/agt_desk"]);
  });

  it("403s what the agent does not hold", async () => {
    expect(await call("/close", await agentToken())).toBe(403);
  });

  it("401s on a route that does not admit agents", async () => {
    expect(await call("/people-only", await agentToken())).toBe(401);
    expect(reads).toEqual([]);
  });
});

describe("a token an AI agent obtained for a person", () => {
  it("is allowed what the person and the agent both hold", async () => {
    expect(await call("/triage", await delegatedToken())).toBe(200);
    expect(reads).toEqual(["identities/idn_ana", "agents/agt_desk"]);
  });

  it("403s what only the person holds", async () => {
    expect(await call("/close", await delegatedToken())).toBe(403);
  });

  it("403s what only the agent holds", async () => {
    holdings["identities/idn_ana"] = ["tickets.close"];

    expect(await call("/triage", await delegatedToken())).toBe(403);
  });

  it("401s on a route that does not admit it", async () => {
    expect(await call("/people-only", await delegatedToken())).toBe(401);
  });
});

describe("a suspended AI agent", () => {
  it("is refused on the next request once the suspend event is applied", async () => {
    const own = await agentToken();
    const forAna = await delegatedToken();
    const authorizer = app.get<LocalAuthorizer>(CANOPY_AUTHORIZER);

    expect(await call("/triage", own)).toBe(200);
    expect(await call("/triage", forAna)).toBe(200);

    // Canopy answers a suspended agent's grants read with no grants, and
    // announces the suspend; the tokens it already holds still verify.
    holdings["agents/agt_desk"] = [];
    authorizer.applyEvent({
      event: "agent.suspended",
      data: {
        resource_type: "agent",
        resource_id: "agt_desk",
        metadata: { level: "agent" },
      },
    });

    expect(await call("/triage", own)).toBe(403);
    expect(await call("/triage", forAna)).toBe(403);
  });
});
