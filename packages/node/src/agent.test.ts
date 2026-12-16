import { describe, expect, it, vi } from "vitest";

import {
  ACCESS_TOKEN_TYPE,
  CanopyAgent,
  JWT_BEARER_ASSERTION_TYPE,
  TOKEN_EXCHANGE_GRANT,
} from "./agent.js";
import { isCanopyConnectionError, isCanopyError } from "./errors.js";

/**
 * An AI agent signing in as itself and acting for people. The requests are
 * RFC 6749's, 7523's and 8693's; the refusals arrive in the OAuth error
 * shape and leave as the client's own errors.
 */

const AGENT = "3f9c1b52-6c1d-4c38-9a51-0d5e7c2b8a11";
const ENVIRONMENT = "8d2f0a6e-1b4c-4e7a-9f3d-2c5b6a7e8f90";
const CREDENTIAL = "c1a2b3c4-d5e6-4f70-8a91-b2c3d4e5f607";

function answering(body: unknown, status = 200, headers = {}) {
  return vi.fn<typeof globalThis.fetch>().mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
      }),
    ),
  );
}

const issued = (expiresIn = 3600) => ({
  access_token: `token-${Math.random()}`,
  token_type: "Bearer",
  expires_in: expiresIn,
});

const sentBody = (fetch: ReturnType<typeof answering>, call = 0) =>
  new URLSearchParams(fetch.mock.calls[call]?.[1]?.body as string);

function withSecret(
  fetch: typeof globalThis.fetch,
  clock: { now: number } = { now: 1_000_000 },
) {
  return new CanopyAgent({
    agentId: AGENT,
    environmentId: ENVIRONMENT,
    credential: { kind: "secret", secret: "cnpy_agent_s3cret" },
    fetch,
    now: () => clock.now,
  });
}

/** An ES256 key pair: the private half as a PKCS #8 PEM, as a customer holds it. */
async function keyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  let binary = "";

  for (const byte of pkcs8) {
    binary += String.fromCharCode(byte);
  }

  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----\n`;

  return { pem, publicKey: pair.publicKey };
}

function decodeSegment(segment: string): unknown {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");

  return JSON.parse(atob(base64));
}

function decodeBytes(segment: string): Uint8Array<ArrayBuffer> {
  const binary = atob(segment.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

describe("CanopyAgent — its own token", () => {
  it("signs in with its id and secret as client_credentials", async () => {
    const fetch = answering({ ...issued(), scope: "permissions" });
    const agent = new CanopyAgent({
      agentId: AGENT,
      environmentId: ENVIRONMENT,
      credential: { kind: "secret", secret: "cnpy_agent_s3cret" },
      scope: "permissions",
      fetch,
      now: () => 1_000_000,
    });

    const token = await agent.token();
    const sent = sentBody(fetch);

    expect(fetch.mock.calls[0]?.[0]).toBe(
      "https://auth.canopy-io.com/oauth/token",
    );
    expect(sent.get("grant_type")).toBe("client_credentials");
    expect(sent.get("client_id")).toBe(AGENT);
    expect(sent.get("client_secret")).toBe("cnpy_agent_s3cret");
    expect(sent.get("scope")).toBe("permissions");
    expect(sent.has("client_assertion")).toBe(false);
    expect(token).toMatchObject({
      tokenType: "Bearer",
      expiresIn: 3600,
      expiresAt: 1_000_000 + 3_600_000,
      scope: "permissions",
    });
  });

  it("holds its token until a minute before it expires", async () => {
    const clock = { now: 1_000_000 };
    const fetch = answering(issued());
    const agent = withSecret(fetch, clock);

    const first = await agent.token();

    clock.now += 3_600_000 - 60_001;

    expect(await agent.token()).toBe(first);
    expect(fetch).toHaveBeenCalledTimes(1);

    clock.now += 2;

    expect(await agent.token()).not.toBe(first);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("shares one sign-in among the calls made while it is under way", async () => {
    const fetch = answering(issued());
    const agent = withSecret(fetch);

    const [a, b, c] = await Promise.all([
      agent.token(),
      agent.token(),
      agent.token(),
    ]);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it("signs a fresh client assertion with its key for every request", async () => {
    const { pem, publicKey } = await keyPair();
    const fetch = answering(issued());
    const agent = new CanopyAgent({
      agentId: AGENT,
      issuer: "https://auth.acme.example/",
      credential: {
        kind: "key",
        credentialId: CREDENTIAL,
        algorithm: "ES256",
        privateKey: pem,
      },
      fetch,
      now: () => 1_700_000_000_000,
    });

    await agent.token();
    await agent.actFor("person.jwt");

    const first = sentBody(fetch, 0);
    const second = sentBody(fetch, 1);
    const assertion = first.get("client_assertion") ?? "";
    const [header, claims, signature] = assertion.split(".");

    expect(fetch.mock.calls[0]?.[0]).toBe(
      "https://auth.acme.example/oauth/token",
    );
    expect(first.get("client_assertion_type")).toBe(JWT_BEARER_ASSERTION_TYPE);
    expect(first.has("client_secret")).toBe(false);
    expect(first.has("client_id")).toBe(false);
    expect(decodeSegment(header ?? "")).toEqual({
      alg: "ES256",
      typ: "JWT",
      kid: CREDENTIAL,
    });
    expect(decodeSegment(claims ?? "")).toMatchObject({
      iss: AGENT,
      sub: AGENT,
      aud: "https://auth.acme.example",
      iat: 1_700_000_000,
      exp: 1_700_000_060,
    });
    expect(
      await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        publicKey,
        decodeBytes(signature ?? ""),
        new TextEncoder().encode(`${header}.${claims}`),
      ),
    ).toBe(true);
    expect(
      (decodeSegment(assertion.split(".")[1] ?? "") as { jti: string }).jti,
    ).not.toBe(
      (
        decodeSegment(
          (second.get("client_assertion") ?? "").split(".")[1] ?? "",
        ) as { jti: string }
      ).jti,
    );
  });

  it("names the Environment's hosted issuer as the assertion's audience", async () => {
    const { pem } = await keyPair();
    const fetch = answering(issued());
    const agent = new CanopyAgent({
      agentId: AGENT,
      environmentId: ENVIRONMENT,
      credential: {
        kind: "key",
        credentialId: CREDENTIAL,
        algorithm: "ES256",
        privateKey: pem,
      },
      fetch,
    });

    await agent.token();

    const claims = (sentBody(fetch).get("client_assertion") ?? "").split(
      ".",
    )[1];

    expect(decodeSegment(claims ?? "")).toMatchObject({
      aud: `https://auth.canopy-io.com/environments/${ENVIRONMENT}`,
    });
  });

  it("refuses a private key that is not one", async () => {
    const agent = new CanopyAgent({
      agentId: AGENT,
      environmentId: ENVIRONMENT,
      credential: {
        kind: "key",
        credentialId: CREDENTIAL,
        algorithm: "RS256",
        privateKey:
          "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
      },
      fetch: answering(issued()),
    });

    await expect(agent.token()).rejects.toThrow(TypeError);
  });

  it("takes exactly one of environmentId and issuer", () => {
    const credential = { kind: "secret" as const, secret: "s" };

    expect(() => new CanopyAgent({ agentId: AGENT, credential })).toThrow(
      TypeError,
    );
    expect(
      () =>
        new CanopyAgent({
          agentId: AGENT,
          credential,
          environmentId: ENVIRONMENT,
          issuer: "https://auth.acme.example",
        }),
    ).toThrow(TypeError);
  });
});

describe("CanopyAgent — acting for a person", () => {
  it("exchanges the person's token for one that names both", async () => {
    const fetch = answering({
      ...issued(900),
      issued_token_type: ACCESS_TOKEN_TYPE,
    });
    const agent = withSecret(fetch);

    const token = await agent.actFor("person.jwt");
    const sent = sentBody(fetch);

    expect(sent.get("grant_type")).toBe(TOKEN_EXCHANGE_GRANT);
    expect(sent.get("subject_token")).toBe("person.jwt");
    expect(sent.get("subject_token_type")).toBe(ACCESS_TOKEN_TYPE);
    expect(sent.get("client_id")).toBe(AGENT);
    expect(sent.has("actor_token")).toBe(false);
    expect(sent.has("audience")).toBe(false);
    expect(token.expiresIn).toBe(900);
  });

  it("holds a person's token apart from another's, and never past the person's", async () => {
    const clock = { now: 1_000_000 };
    const fetch = answering(issued(300));
    const agent = withSecret(fetch, clock);

    const ana = await agent.actFor("ana.jwt");

    expect(await agent.actFor("ana.jwt")).toBe(ana);
    expect(await agent.actFor("ben.jwt")).not.toBe(ana);
    expect(fetch).toHaveBeenCalledTimes(2);

    // Canopy issued it for the 300 seconds left on Ana's token; it is
    // replaced a minute before those end.
    clock.now += 240_001;

    expect(await agent.actFor("ana.jwt")).not.toBe(ana);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("does not hold a token for a person that expires within the minute", async () => {
    const fetch = answering(issued(30));
    const agent = withSecret(fetch);

    await agent.actFor("ana.jwt");
    await agent.actFor("ana.jwt");

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("forgets every token on clear", async () => {
    const fetch = answering(issued());
    const agent = withSecret(fetch);

    await agent.token();
    await agent.actFor("ana.jwt");
    agent.clear();
    await agent.token();
    await agent.actFor("ana.jwt");

    expect(fetch).toHaveBeenCalledTimes(4);
  });
});

describe("CanopyAgent — refusals", () => {
  it("throws the OAuth refusal as a CanopyError with its code", async () => {
    const fetch = answering(
      {
        error: "invalid_grant",
        error_description: "subject_token has expired.",
      },
      400,
    );

    const error = await withSecret(fetch)
      .actFor("person.jwt")
      .catch((e: unknown) => e);

    expect(isCanopyError(error)).toBe(true);
    expect(error).toMatchObject({
      statusCode: 400,
      code: "oauth.invalid_grant",
      message: "subject_token has expired.",
    });
  });

  it("carries Retry-After when the agent asked too often", async () => {
    const fetch = answering(
      { error: "invalid_request", error_description: "Too many tokens." },
      429,
      { "Retry-After": "12" },
    );

    const error = await withSecret(fetch)
      .token()
      .catch((e: unknown) => e);

    expect(error).toMatchObject({
      statusCode: 429,
      code: "oauth.invalid_request",
      retryAfterMs: 12_000,
    });
  });

  it("reads the address limit's refusal, which arrives in Canopy's envelope", async () => {
    const fetch = answering(
      {
        error: {
          statusCode: 429,
          code: "request.rate_limited",
          message: "ThrottlerException: Too Many Requests",
          timestamp: "2026-12-16T12:00:00.000Z",
          path: "/oauth/token",
          method: "POST",
          correlation_id: "corr-body",
        },
      },
      429,
      { "Retry-After": "30", "X-Correlation-Id": "corr-body" },
    );

    const error = await withSecret(fetch)
      .token()
      .catch((e: unknown) => e);

    expect(isCanopyError(error)).toBe(true);
    expect(error).toMatchObject({
      statusCode: 429,
      code: "request.rate_limited",
      message: "ThrottlerException: Too Many Requests",
      retryAfterMs: 30_000,
      correlationId: "corr-body",
      isRateLimited: true,
    });
  });

  it("takes an OAuth refusal's correlation id from the header", async () => {
    const fetch = answering(
      { error: "invalid_client", error_description: "Unknown credential." },
      401,
      { "X-Correlation-Id": "corr-header" },
    );

    const error = await withSecret(fetch)
      .token()
      .catch((e: unknown) => e);

    expect(error).toMatchObject({
      code: "oauth.invalid_client",
      correlationId: "corr-header",
    });
  });

  it("keeps nothing after a refusal, so the next call asks again", async () => {
    const fetch = answering({ error: "invalid_client" }, 401);
    const agent = withSecret(fetch);

    await agent.token().catch(() => undefined);
    await agent.token().catch(() => undefined);

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("throws a connection error when Canopy never answered", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValue(new TypeError("fetch failed"));

    const error = await withSecret(fetch)
      .token()
      .catch((e: unknown) => e);

    expect(isCanopyConnectionError(error)).toBe(true);
  });

  it("refuses an answer without an access token", async () => {
    const error = await withSecret(answering({ token_type: "Bearer" }))
      .token()
      .catch((e: unknown) => e);

    expect(isCanopyError(error)).toBe(true);
  });
});
