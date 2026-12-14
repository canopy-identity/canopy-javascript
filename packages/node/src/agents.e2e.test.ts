import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { LocalAuthorizer } from "./authorizer.js";
import { CanopyClient } from "./client.js";
import { isCanopyTokenError } from "./errors.js";
import { principalOf, TokenVerifier } from "./verify.js";

/**
 * An AI agent on a plain Node API: the verifier admits its own token and a
 * token it obtained for a person on the routes built for them, the
 * authorizer answers from the agent's and the person's grants, and a
 * suspended agent is refused on the next request once the event is applied.
 *
 * Tokens are signed with a generated key; JWKS and the grants reads are
 * faked at the `fetch` boundary, so the signature check and the local
 * decision run for real.
 */

const ISSUER = "https://auth.test.example";
const ENVIRONMENT = "env_e2e";

let privateKey: CryptoKey;
let jwk: Record<string, unknown>;

/** What each subject holds, by its grants path: `identities/<id>` or `agents/<id>`. */
let holdings: Record<string, string[]> = {};

const b64 = (value: string): string =>
  btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sign(claims: Record<string, unknown>): Promise<string> {
  const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "e2e" }));
  const body = b64(
    JSON.stringify({
      iss: ISSUER,
      exp: Math.floor(Date.now() / 1000) + 900,
      environment_id: ENVIRONMENT,
      aud: ENVIRONMENT,
      ...claims,
    }),
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      privateKey,
      new TextEncoder().encode(`${head}.${body}`),
    ),
  );
  let binary = "";

  for (const byte of signature) {
    binary += String.fromCharCode(byte);
  }

  return `${head}.${body}.${b64(binary)}`;
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const onePage = <T>(items: T[]) => ({
  model_version: 1,
  items,
  refused_organizations: [],
  pagination: {
    page: 1,
    take: 100,
    item_count: items.length,
    page_count: 1,
    has_previous_page: false,
    has_next_page: false,
  },
});

const fakeFetch = ((url: string | URL | Request) => {
  const href =
    typeof url === "string" ? url : url instanceof URL ? url.href : url.url;

  if (href.includes("/.well-known/jwks.json")) {
    return Promise.resolve(json({ keys: [jwk] }));
  }

  const read = /\/api\/v1\/((identities|agents)\/[^/]+)\/grants/.exec(href);

  if (read?.[1]) {
    return Promise.resolve(
      json(
        onePage(
          (holdings[read[1]] ?? []).map((permission) => ({
            permission,
            node_id: "nod_1",
          })),
        ),
      ),
    );
  }

  return Promise.resolve(
    json(onePage([{ id: "nod_1", parent_node_id: null }])),
  );
}) satisfies typeof globalThis.fetch;

const verifier = new TokenVerifier({ issuer: ISSUER, fetch: fakeFetch });
const authorizer = new LocalAuthorizer(
  new CanopyClient({
    apiKey: "cnpy_test",
    baseUrl: "https://api.test",
    maxRetries: 0,
    fetch: fakeFetch,
  }),
);

/** `GET /<permission>`: tickets.triage or tickets.close, at `nod_1`. */
const server: Server = createServer((request, response) => {
  void (async () => {
    const token = (request.headers.authorization ?? "").replace("Bearer ", "");
    const permission = `tickets.${(request.url ?? "").slice(1)}`;

    try {
      const claims = await verifier.verify(token, {
        alsoAllow: ["agent", "delegated"],
      });
      const decision = await authorizer.evaluate({
        ...principalOf(claims),
        permission,
        node_id: "nod_1",
      });

      response.statusCode = decision.allowed ? 200 : 403;
    } catch (error) {
      response.statusCode = isCanopyTokenError(error) ? 401 : 500;
    }

    response.end();
  })();
});

let base: string;

beforeAll(async () => {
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

  privateKey = pair.privateKey;
  jwk = {
    ...((await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<
      string,
      unknown
    >),
    kid: "e2e",
    alg: "RS256",
    use: "sig",
  };

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  authorizer.invalidate();
  holdings = {
    "identities/idn_ana": ["tickets.triage", "tickets.close"],
    "agents/agt_desk": ["tickets.triage"],
  };
});

const agentToken = () =>
  sign({
    sub: "agt_desk",
    type: "agent",
    gty: "client_credentials",
    client_id: "agt_desk",
    sub_profile: "ai_agent",
    credential_id: "cred_1",
  });

const delegatedToken = () =>
  sign({
    sub: "idn_ana",
    type: "delegated",
    gty: "token-exchange",
    client_id: "agt_desk",
    act: { sub: "agt_desk", sub_profile: "ai_agent", credential_id: "cred_1" },
  });

async function call(path: string, token: string): Promise<number> {
  const response = await fetch(`${base}${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });

  return response.status;
}

describe("an AI agent on a Node API", () => {
  it("accepts the agent's own token for what the agent holds", async () => {
    expect(await call("/triage", await agentToken())).toBe(200);
    expect(await call("/close", await agentToken())).toBe(403);
  });

  it("accepts a delegated token for what the person and the agent both hold", async () => {
    expect(await call("/triage", await delegatedToken())).toBe(200);
  });

  it("refuses what only the person holds", async () => {
    expect(await call("/close", await delegatedToken())).toBe(403);
  });

  it("refuses what only the agent holds", async () => {
    holdings["identities/idn_ana"] = ["tickets.close"];

    expect(await call("/triage", await delegatedToken())).toBe(403);
  });

  it("refuses an agent's token minted for another Environment", async () => {
    const token = await sign({
      sub: "agt_desk",
      type: "agent",
      client_id: "agt_desk",
      sub_profile: "ai_agent",
      aud: "env_other",
    });

    expect(await call("/triage", token)).toBe(401);
  });

  it("refuses a suspended agent on the next request once the event is applied", async () => {
    const own = await agentToken();
    const forAna = await delegatedToken();

    expect(await call("/triage", own)).toBe(200);
    expect(await call("/triage", forAna)).toBe(200);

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
