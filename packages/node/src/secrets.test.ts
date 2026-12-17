import { inspect } from "node:util";

import { describe, expect, it } from "vitest";

import { CanopyAgent } from "./agent.js";
import { LocalAuthorizer } from "./authorizer.js";
import { Canopy } from "./canopy.js";
import { CanopyClient } from "./client.js";

/**
 * A client or agent logged whole (`console.log(canopy)`, a structured
 * logger serializing its context) must not print what it authenticates
 * with, or a token it holds.
 */

const API_KEY = "cnpy_fake_key_5f2a";
const HEADER_SECRET = "fake_header_value_77c1";
const AGENT_SECRET = "agt_fake_secret_9d3e";
const HELD_TOKEN = "fake.held.token_41b8";

function printed(value: unknown): string[] {
  return [
    JSON.stringify(value) ?? "",
    inspect(value, { depth: null, showHidden: true }),
  ];
}

function expectHidden(value: unknown, secrets: string[]): void {
  for (const text of printed(value)) {
    for (const secret of secrets) {
      expect(text).not.toContain(secret);
    }
  }
}

/** A plain function: a mock would record every request, credential included. */
const fetch = (): Promise<Response> =>
  Promise.resolve(
    new Response(
      JSON.stringify({
        access_token: HELD_TOKEN,
        token_type: "Bearer",
        expires_in: 3600,
      }),
      { headers: { "content-type": "application/json" } },
    ),
  );

describe("secrets stay out of a printed object", () => {
  it("CanopyClient with an API key and extra headers", () => {
    const client = new CanopyClient({
      apiKey: API_KEY,
      headers: { "X-Proxy-Authorization": HEADER_SECRET },
      fetch,
    });

    expectHidden(client, [API_KEY, HEADER_SECRET]);
  });

  it("CanopyClient with an access token", () => {
    const client = new CanopyClient({ accessToken: HELD_TOKEN, fetch });

    expectHidden(client, [HELD_TOKEN]);
  });

  it("Canopy", () => {
    const canopy = new Canopy({ apiKey: API_KEY, fetch });

    expectHidden(canopy, [API_KEY]);
  });

  it("LocalAuthorizer", () => {
    const authorizer = new LocalAuthorizer(
      new CanopyClient({ apiKey: API_KEY, fetch }),
    );

    expectHidden(authorizer, [API_KEY]);
  });

  it("CanopyAgent with a secret, holding a token", async () => {
    const agent = new CanopyAgent({
      agentId: "agt_1",
      credential: { kind: "secret", secret: AGENT_SECRET },
      environmentId: "env_1",
      fetch,
    });

    const pending = agent.token();

    expectHidden(agent, [AGENT_SECRET, HELD_TOKEN]);

    await pending;
    await agent.actFor("person.token.fake");

    expectHidden(agent, [AGENT_SECRET, HELD_TOKEN]);
  });

  it("CanopyAgent with a private key", async () => {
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
    const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
    const body = Buffer.from(der).toString("base64");
    const pem = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`;
    const agent = new CanopyAgent({
      agentId: "agt_1",
      credential: {
        kind: "key",
        credentialId: "agc_1",
        algorithm: "RS256",
        privateKey: pem,
      },
      environmentId: "env_1",
      fetch,
    });

    await agent.token();

    expectHidden(agent, [body.slice(40, 80), HELD_TOKEN]);
  });
});
