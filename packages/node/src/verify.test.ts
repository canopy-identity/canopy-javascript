import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "vitest";

import { isCanopyTokenError } from "./errors.js";
import { tokenErrorStatus } from "./status.js";
import {
  type CanopyTokenClaims,
  delegation,
  orgContext,
  principalOf,
  TokenVerifier,
} from "./verify.js";

/**
 * These tests are mostly about tokens that must be REFUSED.
 *
 * A verifier that accepts a genuine token is easy; every hand-rolled one does
 * that on the first try. The value is in the rest — a forged signature, a
 * swapped algorithm, an expired window, an audience meant for someone else —
 * because those are the cases a caller never sees until someone goes looking
 * for them.
 *
 * Keys are generated here rather than fetched, so a wrong-key case is a real
 * wrong key rather than a mocked assertion about one.
 */

const ISSUER = "https://auth.test.example";

interface Signer {
  kid: string;
  jwk: Record<string, unknown>;
  sign: (
    claims: Record<string, unknown>,
    header?: Record<string, unknown>,
  ) => Promise<string>;
}

async function makeSigner(kid: string): Promise<Signer> {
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

  const encode = (value: unknown): string =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  return {
    kid,
    jwk: { ...exported, kid, alg: "RS256", use: "sig" },
    async sign(claims, header) {
      const head = encode({ alg: "RS256", typ: "JWT", kid, ...header });
      const body = encode(claims);
      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        pair.privateKey,
        new TextEncoder().encode(`${head}.${body}`),
      );

      const bytes = new Uint8Array(signature);
      let binary = "";

      for (const byte of bytes) {
        binary += String.fromCharCode(byte);
      }

      const encodedSignature = btoa(binary)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

      return `${head}.${body}.${encodedSignature}`;
    },
  };
}

/** A JWKS document as the issuer would serve it. */
function jwksResponse(signers: Signer[]): Response {
  return new Response(JSON.stringify({ keys: signers.map((s) => s.jwk) }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function jwksFetch(signers: Signer[]): {
  fetch: typeof globalThis.fetch;
  calls: () => number;
} {
  let calls = 0;

  const fetch = vi.fn(() => {
    calls += 1;

    return Promise.resolve(jwksResponse(signers));
  });

  return { fetch: fetch, calls: () => calls };
}

const now = (): number => Math.floor(Date.now() / 1000);

function validClaims(overrides: Record<string, unknown> = {}) {
  return {
    sub: "idn_123",
    type: "identity",
    iss: ISSUER,
    exp: now() + 900,
    iat: now(),
    environment_id: "env_1",
    ...overrides,
  };
}

let signer: Signer;

beforeEach(async () => {
  signer = await makeSigner("key-1");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TokenVerifier — accepting a genuine token", () => {
  it("returns the claims", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    const claims = await verifier.verify(await signer.sign(validClaims()));

    expect(claims.sub).toBe("idn_123");
    expect(claims.type).toBe("identity");
    expect(claims.environment_id).toBe("env_1");
  });

  it("reads the Environment's custom claims typed, and says when they overflowed", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    const claims = await verifier.verify<{ plan?: "free" | "pro" }>(
      await signer.sign(
        validClaims({ plan: "pro", custom_claims_overflow: true }),
      ),
    );

    // A declaration of what the Environment maps, not a check: the value
    // arrives as the API stored it, and the overflow flag beside it.
    expect(claims.plan).toBe("pro");
    expect(claims.custom_claims_overflow).toBe(true);
    expect(claims.sub).toBe("idn_123");
  });

  it("fetches the key set once across many verifications", async () => {
    const { fetch, calls } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await verifier.verify(await signer.sign(validClaims()));
    await verifier.verify(await signer.sign(validClaims()));
    await verifier.verify(await signer.sign(validClaims()));

    // The point of local verification: one network call, then none.
    expect(calls()).toBe(1);
  });

  it("collapses a concurrent burst into a single fetch", async () => {
    const { fetch, calls } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const token = await signer.sign(validClaims());

    await Promise.all([
      verifier.verify(token),
      verifier.verify(token),
      verifier.verify(token),
    ]);

    expect(calls()).toBe(1);
  });
});

describe("TokenVerifier — keys served at another address than the issuer", () => {
  const REACHABLE_JWKS =
    "http://canopy.localhost:8080/environments/env_1/.well-known/jwks.json";

  it("accepts the issuer's token with its keys fetched from the address this process can reach", async () => {
    const fetch = vi.fn((_url: string | URL | Request) =>
      Promise.resolve(jwksResponse([signer])),
    );
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksUri: REACHABLE_JWKS,
      fetch,
    });

    const claims = await verifier.verify(await signer.sign(validClaims()));

    expect(claims.sub).toBe("idn_123");
    expect(fetch).toHaveBeenCalledWith(REACHABLE_JWKS, expect.anything());
  });

  it("still refuses a token naming the reachable address as its issuer", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksUri: REACHABLE_JWKS,
      fetch,
    });

    await expect(
      verifier.verify(
        await signer.sign(
          validClaims({
            iss: "http://canopy.localhost:8080/environments/env_1",
          }),
        ),
      ),
    ).rejects.toThrow(/was issued by/);
  });
});

describe("TokenVerifier — refusing what it should", () => {
  async function expectCode(
    promise: Promise<CanopyTokenClaims>,
    code: string,
  ): Promise<void> {
    await expect(promise).rejects.toSatisfy(
      (error: unknown) => isCanopyTokenError(error) && error.code === code,
    );
  }

  it("refuses a token signed by a different key", async () => {
    const impostor = await makeSigner("key-1");
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    // Same kid, different private key — the case a kid-only check would pass.
    await expectCode(
      verifier.verify(await impostor.sign(validClaims())),
      "token.signature_invalid",
    );
  });

  it("refuses a tampered payload", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const token = await signer.sign(validClaims());
    const [head, , signature] = token.split(".") as [string, string, string];
    const forged = btoa(JSON.stringify(validClaims({ sub: "idn_admin" })))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    await expectCode(
      verifier.verify(`${head}.${forged}.${signature}`),
      "token.signature_invalid",
    );
  });

  /**
   * `alg: none` and HMAC key-confusion both work by getting the verifier to
   * take the algorithm from the token. RS256 is pinned, so the header is not
   * consulted for that decision.
   */
  it.each(["none", "HS256", "RS512"])("refuses alg %s", async (alg) => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const token = await signer.sign(validClaims(), { alg });

    await expectCode(verifier.verify(token), "token.unsupported_algorithm");
  });

  it("refuses an expired token", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const token = await signer.sign(validClaims({ exp: now() - 3600 }));

    await expectCode(verifier.verify(token), "token.expired");
  });

  it("allows clock drift within the tolerance but not beyond it", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      clockToleranceSec: 60,
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(validClaims({ exp: now() - 30 }))),
    ).resolves.toBeDefined();

    await expectCode(
      verifier.verify(await signer.sign(validClaims({ exp: now() - 120 }))),
      "token.expired",
    );
  });

  it("refuses a token from another issuer", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const token = await signer.sign(
      validClaims({ iss: "https://auth.someone-else.example" }),
    );

    await expectCode(verifier.verify(token), "token.issuer_mismatch");
  });

  it("refuses a token whose kid matches no published key", async () => {
    const other = await makeSigner("key-2");
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expectCode(
      verifier.verify(await other.sign(validClaims())),
      "token.key_not_found",
    );
  });

  it.each([
    ["not a jwt", "token.malformed"],
    ["a.b", "token.malformed"],
    ["!!!.!!!.!!!", "token.malformed"],
  ])("refuses malformed input %s", async (token, code) => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expectCode(verifier.verify(token), code);
  });

  it("surfaces an unreachable key set as its own code", async () => {
    const fetch = vi.fn(() =>
      Promise.reject(new Error("ECONNREFUSED")),
    ) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expectCode(
      verifier.verify(await signer.sign(validClaims())),
      "token.jwks_unavailable",
    );
  });
});

describe("TokenVerifier — audience", () => {
  it("accepts a token with no aud when no audience is configured", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expect(
      verifier.verify(await signer.sign(validClaims())),
    ).resolves.toBeDefined();
  });

  it("accepts a Direct API token when the audience is its Environment", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "env_1",
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(validClaims({ aud: "env_1" }))),
    ).resolves.toBeDefined();
  });

  it("refuses a token with no aud when an audience is configured", async () => {
    const { fetch } = jwksFetch([signer]);

    for (const audience of ["client_abc", ["client_abc", "env_1"]]) {
      const verifier = new TokenVerifier({ issuer: ISSUER, audience, fetch });

      await expect(
        verifier.verify(await signer.sign(validClaims())),
      ).rejects.toSatisfy(
        (e: unknown) =>
          isCanopyTokenError(e) && e.code === "token.audience_mismatch",
      );
    }
  });

  it("accepts a Hosted Login token when the audience matches", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "client_abc",
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(validClaims({ aud: "client_abc" }))),
    ).resolves.toBeDefined();
  });

  it("refuses a token minted for a different client", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "client_abc",
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(validClaims({ aud: "client_xyz" }))),
    ).rejects.toSatisfy(
      (e: unknown) =>
        isCanopyTokenError(e) && e.code === "token.audience_mismatch",
    );
  });

  describe("with a list, for a backend that accepts both sign-in kinds", () => {
    const both = (fetch: typeof globalThis.fetch) =>
      new TokenVerifier({
        issuer: ISSUER,
        audience: ["client_abc", "env_1"],
        fetch,
      });

    it("accepts a Hosted Login token and a Direct API token of the same Environment", async () => {
      const { fetch } = jwksFetch([signer]);
      const verifier = both(fetch);

      await expect(
        verifier.verify(await signer.sign(validClaims({ aud: "client_abc" }))),
      ).resolves.toMatchObject({ aud: "client_abc" });
      await expect(
        verifier.verify(await signer.sign(validClaims({ aud: "env_1" }))),
      ).resolves.toMatchObject({ aud: "env_1" });
    });

    it("accepts a token whose aud list includes one of them", async () => {
      const { fetch } = jwksFetch([signer]);

      await expect(
        both(fetch).verify(
          await signer.sign(validClaims({ aud: ["other", "env_1"] })),
        ),
      ).resolves.toBeDefined();
    });

    it("refuses a token for another client, and one for another Environment", async () => {
      const { fetch } = jwksFetch([signer]);
      const verifier = both(fetch);

      for (const aud of ["client_xyz", "env_2"]) {
        await expect(
          verifier.verify(await signer.sign(validClaims({ aud }))),
        ).rejects.toSatisfy(
          (e: unknown) =>
            isCanopyTokenError(e) &&
            e.code === "token.audience_mismatch" &&
            e.message.includes('"client_abc" or "env_1"'),
        );
      }
    });

    it("treats an empty list as no audience configured", async () => {
      const { fetch } = jwksFetch([signer]);
      const verifier = new TokenVerifier({
        issuer: ISSUER,
        audience: [],
        fetch,
      });

      await expect(
        verifier.verify(await signer.sign(validClaims({ aud: "env_1" }))),
      ).rejects.toSatisfy(
        (e: unknown) =>
          isCanopyTokenError(e) && e.code === "token.audience_unverified",
      );
    });
  });

  /**
   * The quiet one. A token carries `aud` and the verifier was never told which
   * client it is — ignoring the claim would accept a token minted for someone
   * else, so it refuses and names the option instead.
   */
  it("refuses to ignore an audience it was not configured to check", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expect(
      verifier.verify(await signer.sign(validClaims({ aud: "client_abc" }))),
    ).rejects.toSatisfy(
      (e: unknown) =>
        isCanopyTokenError(e) &&
        e.code === "token.audience_unverified" &&
        e.message.includes("your Environment id for Direct API tokens"),
    );
  });
});

describe("TokenVerifier — pre-auth tokens", () => {
  /**
   * A pre-auth token is genuine and correctly signed: every signature check
   * passes. It means "password proved, Account not yet chosen", so treating it
   * as a session is a privilege escalation — and it is exactly what a
   * hand-rolled verifier accepts without noticing.
   */
  it("refuses one by default", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const token = await signer.sign(
      validClaims({ token_type: "preauth", environment_id: undefined }),
    );

    await expect(verifier.verify(token)).rejects.toSatisfy(
      (e: unknown) =>
        isCanopyTokenError(e) && e.code === "token.preauth_not_allowed",
    );
  });

  it("accepts one when the caller opts in, for an account picker", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      allowPreAuthTokens: true,
      fetch,
    });

    const claims = await verifier.verify(
      await signer.sign(validClaims({ token_type: "preauth" })),
    );

    expect(claims.token_type).toBe("preauth");
  });
});

describe("TokenVerifier — an outside app's tokens", () => {
  /** As Canopy mints one: the app's own `client_id` as the audience. */
  const outsideAppClaims = (overrides: Record<string, unknown> = {}) =>
    validClaims({
      aud: "outside_app",
      app_kind: "third_party",
      scope: "openid profile",
      ...overrides,
    });

  /**
   * The mistake this stands against: the outside app's `client_id` listed
   * beside the caller's own, which the audience check then lets through.
   */
  it("refuses one whose client is listed in `audience`", async () => {
    const { fetch } = jwksFetch([signer]);

    for (const audience of ["outside_app", ["client_abc", "outside_app"]]) {
      const verifier = new TokenVerifier({ issuer: ISSUER, audience, fetch });

      await expect(
        verifier.verify(await signer.sign(outsideAppClaims())),
      ).rejects.toSatisfy(
        (e: unknown) =>
          isCanopyTokenError(e) &&
          e.code === "token.third_party_app_not_allowed",
      );
    }
  });

  it("refuses one for what it is with no audience configured, never asking for its client to be named", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expect(
      verifier.verify(await signer.sign(outsideAppClaims())),
    ).rejects.toSatisfy(
      (e: unknown) =>
        isCanopyTokenError(e) &&
        e.code === "token.third_party_app_not_allowed" &&
        !e.message.includes("`audience`"),
    );
  });

  it("refuses one whatever a call admits beside people", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "outside_app",
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(outsideAppClaims()), {
        alsoAllow: ["service", "agent", "delegated"],
      }),
    ).rejects.toMatchObject({ code: "token.third_party_app_not_allowed" });
  });

  it("accepts one when the outside app's own code opts in", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "outside_app",
      allowThirdPartyAppTokens: true,
      fetch,
    });

    const claims = await verifier.verify(await signer.sign(outsideAppClaims()));

    expect(claims.app_kind).toBe("third_party");
    expect(claims.sub).toBe("idn_123");
  });

  it("holds one to the audience still, opted in or not", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "client_abc",
      allowThirdPartyAppTokens: true,
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(outsideAppClaims())),
    ).rejects.toMatchObject({ code: "token.audience_mismatch" });
  });

  it("answers 401 for one, as for any token at fault", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const error: unknown = await verifier
      .verify(await signer.sign(outsideAppClaims()))
      .catch((e: unknown) => e);

    expect(tokenErrorStatus(error).status).toBe(401);
  });
});

describe("TokenVerifier — key rotation", () => {
  it("refetches once for an unknown kid, so a rotation is picked up", async () => {
    const rotated = await makeSigner("key-2");
    let published = [signer];
    let calls = 0;

    const fetch = vi.fn(() => {
      calls += 1;

      return Promise.resolve(jwksResponse(published));
    }) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksMinRefetchIntervalMs: 0,
      fetch,
    });

    await verifier.verify(await signer.sign(validClaims()));
    expect(calls).toBe(1);

    published = [signer, rotated];

    await expect(
      verifier.verify(await rotated.sign(validClaims())),
    ).resolves.toBeDefined();
    expect(calls).toBe(2);
  });

  /**
   * The other half of rotation support: a forged `kid` must not turn every
   * request into a fetch at the issuer.
   */
  it("does not refetch per request for an unknown kid", async () => {
    const unknown = await makeSigner("key-forged");
    let calls = 0;

    const fetch = vi.fn(() => {
      calls += 1;

      return Promise.resolve(jwksResponse([signer]));
    }) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksMinRefetchIntervalMs: 60_000,
      fetch,
    });

    const forged = await unknown.sign(validClaims());

    for (let i = 0; i < 5; i++) {
      await expect(verifier.verify(forged)).rejects.toThrow();
    }

    // One priming fetch plus at most one miss-triggered refetch — not five.
    expect(calls).toBeLessThanOrEqual(2);
  });
});

describe("TokenVerifier — when the key set cannot be loaded", () => {
  /**
   * The amplifier. An issuer that is down leaves `keys` empty, and without a
   * floor on this path every inbound request takes it and issues its own
   * outbound fetch — one amplified request per caller, on an unauthenticated
   * path, aimed at an issuer that is already unwell.
   */
  it("does not fetch once per request while the issuer is down", async () => {
    let calls = 0;

    const fetch = vi.fn(() => {
      calls += 1;

      return Promise.reject(new TypeError("connection refused"));
    }) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksMinRefetchIntervalMs: 60_000,
      fetch,
    });

    const signer = await makeSigner("key-1");
    const token = await signer.sign(validClaims());

    for (let i = 0; i < 10; i++) {
      await expect(verifier.verify(token)).rejects.toThrow();
    }

    expect(calls).toBe(1);
  });

  it("reports the key set as unavailable rather than the key as missing", async () => {
    const fetch = vi.fn(() =>
      Promise.reject(new TypeError("connection refused")),
    ) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksMinRefetchIntervalMs: 60_000,
      fetch,
    });

    const signer = await makeSigner("key-1");
    const token = await signer.sign(validClaims());

    // First attempt fails on the fetch itself.
    await expect(verifier.verify(token)).rejects.toThrow();

    // The second is inside the backoff. It must not claim the key set was read
    // and lacked this kid — nothing has ever been read.
    const error = await verifier.verify(token).catch((e: unknown) => e);

    expect(isCanopyTokenError(error)).toBe(true);
    expect((error as { code: string }).code).toBe("token.jwks_unavailable");
  });

  /**
   * An issuer outage after keys were loaded. Stale is not invalid: the keys
   * that verified tokens a minute ago still verify them, and failing here
   * would turn the outage into a 503 for every working session each time the
   * floor let another attempt through.
   */
  it("keeps verifying with cached keys when a refresh of stale keys fails", async () => {
    let down = false;

    const fetch = vi.fn(() =>
      down
        ? Promise.reject(new TypeError("connection refused"))
        : Promise.resolve(jwksResponse([signer])),
    ) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksCacheMaxAgeMs: 1,
      jwksMinRefetchIntervalMs: 0,
      fetch,
    });

    const token = await signer.sign(validClaims());

    await expect(verifier.verify(token)).resolves.toMatchObject({
      sub: "idn_123",
    });

    down = true;
    await new Promise((resolve) => setTimeout(resolve, 5));

    await expect(verifier.verify(token)).resolves.toMatchObject({
      sub: "idn_123",
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("reports an unknown kid during an outage as unavailable, not as a missing key", async () => {
    let down = false;

    const fetch = vi.fn(() =>
      down
        ? Promise.reject(new TypeError("connection refused"))
        : Promise.resolve(jwksResponse([signer])),
    ) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksMinRefetchIntervalMs: 0,
      fetch,
    });

    await verifier.verify(await signer.sign(validClaims()));

    down = true;

    const rotated = await makeSigner("key-2");
    const error = await verifier
      .verify(await rotated.sign(validClaims()))
      .catch((e: unknown) => e);

    expect(isCanopyTokenError(error)).toBe(true);
    expect((error as { code: string }).code).toBe("token.jwks_unavailable");
  });

  /**
   * A hung issuer, as opposed to a refusing one. Without a deadline the read
   * never settles and holds every caller waiting on it.
   */
  it("gives up on a JWKS read that never answers", async () => {
    const fetch = vi.fn(
      (_url: unknown, init?: { signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    ) as unknown as typeof globalThis.fetch;

    const verifier = new TokenVerifier({
      issuer: ISSUER,
      jwksTimeoutMs: 25,
      fetch,
    });

    const signer = await makeSigner("key-1");
    const token = await signer.sign(validClaims());

    const error = await verifier.verify(token).catch((e: unknown) => e);

    expect(isCanopyTokenError(error)).toBe(true);
    expect((error as { code: string }).code).toBe("token.jwks_unavailable");
  });
});

describe("TokenVerifier — claims the type promises", () => {
  /**
   * `CanopyTokenClaims` declares `sub: string`, but the claims are parsed JSON
   * behind a cast. Anything the interface declares and nobody checks is a
   * promise the type makes and the runtime does not keep — and `sub` is the one
   * a caller trusts most, because it decides who the request is acting as.
   */
  it.each([
    ["no sub at all", { sub: undefined }],
    ["an empty sub", { sub: "" }],
    ["a non-string sub", { sub: 12345 }],
  ])("refuses a signed token with %s", async (_label, overrides) => {
    const signer = await makeSigner("key-1");
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    const token = await signer.sign(validClaims(overrides));

    const error = await verifier.verify(token).catch((e: unknown) => e);

    expect(isCanopyTokenError(error)).toBe(true);
    expect((error as { code: string }).code).toBe("token.malformed");
  });

  it("refuses a signed token whose `type` is not a principal kind", async () => {
    const signer = await makeSigner("key-1");
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    // Narrows to the union at compile time and would flow through a `switch`
    // on `claims.type` as though it were one of the principal kinds.
    const token = await signer.sign(validClaims({ type: "superuser" }));

    const error = await verifier.verify(token).catch((e: unknown) => e);

    expect(isCanopyTokenError(error)).toBe(true);
    expect((error as { code: string }).code).toBe("token.malformed");
  });

  it("still accepts each principal kind when it is allowed", async () => {
    const signer = await makeSigner("key-1");
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      allowedTypes: ["user", "identity", "api_key", "platform", "service"],
      serviceAudience: "https://api.example.com",
      fetch,
    });

    for (const type of ["user", "identity", "api_key", "platform", "service"]) {
      // A service token always names the API it was minted for.
      const token = await signer.sign(
        validClaims(
          type === "service"
            ? { type, aud: "https://api.example.com" }
            : { type },
        ),
      );

      expect((await verifier.verify(token)).type).toBe(type);
    }
  });
});

describe("TokenVerifier: the claims an identity token carries", () => {
  it("types the organization's permissions, the session and the methods", () => {
    expectTypeOf<CanopyTokenClaims["org_permissions"]>().toEqualTypeOf<
      string[] | undefined
    >();
    expectTypeOf<CanopyTokenClaims["org_permissions_overflow"]>().toEqualTypeOf<
      boolean | undefined
    >();
    expectTypeOf<CanopyTokenClaims["sid"]>().toEqualTypeOf<
      string | undefined
    >();
    expectTypeOf<CanopyTokenClaims["amr"]>().toEqualTypeOf<
      string[] | undefined
    >();
  });

  it("returns them as signed", async () => {
    const signer = await makeSigner("key-1");
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    const token = await signer.sign(
      validClaims({
        sid: "ses_1",
        amr: ["hwk", "mfa"],
        org_id: "org_1",
        org_roles: [],
        org_role_ids: [],
        permissions: ["documents.read"],
        org_permissions: ["documents.read", "documents.share"],
        org_permissions_overflow: false,
      }),
    );

    const claims = await verifier.verify(token);

    expect(claims.sid).toBe("ses_1");
    expect(claims.amr).toEqual(["hwk", "mfa"]);
    expect(claims.org_permissions).toEqual([
      "documents.read",
      "documents.share",
    ]);
    expect(claims.org_permissions_overflow).toBe(false);
  });
});

describe("orgContext", () => {
  const base: CanopyTokenClaims = {
    sub: "idn_1",
    type: "identity",
    iss: ISSUER,
    exp: Math.floor(Date.now() / 1000) + 60,
  };

  it("returns the pair when both claims are present", () => {
    expect(
      orgContext({
        ...base,
        org_id: "org_acme",
        org_roles: ["billing-admin", "viewer"],
        org_role_ids: ["rol_1", "rol_2"],
      }),
    ).toEqual({
      orgId: "org_acme",
      orgRoles: ["billing-admin", "viewer"],
      orgRoleIds: ["rol_1", "rol_2"],
      staff: false,
    });
  });

  it("marks your staff inside an organization", () => {
    expect(
      orgContext({
        ...base,
        org_id: "org_acme",
        org_roles: ["Support"],
        org_role_ids: ["rol_9"],
        org_scope: "all",
      }),
    ).toEqual({
      orgId: "org_acme",
      orgRoles: ["Support"],
      orgRoleIds: ["rol_9"],
      staff: true,
    });
  });

  it("answers a member holding no role at the organization node with an empty list", () => {
    expect(
      orgContext({
        ...base,
        org_id: "org_acme",
        org_roles: [],
        org_role_ids: [],
      }),
    ).toEqual({
      orgId: "org_acme",
      orgRoles: [],
      orgRoleIds: [],
      staff: false,
    });
  });

  it("returns null for a token with no org claims", () => {
    expect(orgContext(base)).toBeNull();
  });

  it("refuses a partial set rather than reading one claim alone", () => {
    expect(orgContext({ ...base, org_id: "org_acme" })).toBeNull();
    expect(orgContext({ ...base, org_roles: ["billing-admin"] })).toBeNull();
    expect(
      orgContext({ ...base, org_id: "org_acme", org_roles: ["billing-admin"] }),
    ).toBeNull();
  });

  /**
   * The ids answer the names position for position, so lists of different
   * lengths cannot say which id is which role.
   */
  it("refuses role names and ids that do not pair up", () => {
    expect(
      orgContext({
        ...base,
        org_id: "org_acme",
        org_roles: ["billing-admin", "viewer"],
        org_role_ids: ["rol_1"],
      }),
    ).toBeNull();
  });

  it("treats an empty organization id, and an empty role name, as absent", () => {
    expect(
      orgContext({
        ...base,
        org_id: "",
        org_roles: ["billing-admin"],
        org_role_ids: ["rol_1"],
      }),
    ).toBeNull();
    expect(
      orgContext({
        ...base,
        org_id: "org_acme",
        org_roles: [""],
        org_role_ids: ["rol_1"],
      }),
    ).toBeNull();
    expect(
      orgContext({
        ...base,
        org_id: "org_acme",
        org_roles: ["viewer"],
        org_role_ids: [""],
      }),
    ).toBeNull();
  });

  it("refuses values a forged or future token might carry", () => {
    const forgedId = {
      ...base,
      org_id: 42,
      org_roles: ["billing-admin"],
      org_role_ids: ["rol_1"],
    } as unknown as CanopyTokenClaims;
    const forgedRoles = {
      ...base,
      org_id: "org_acme",
      org_roles: "billing-admin",
      org_role_ids: ["rol_1"],
    } as unknown as CanopyTokenClaims;

    expect(orgContext(forgedId)).toBeNull();
    expect(orgContext(forgedRoles)).toBeNull();
  });

  it("hands back a copy, so a caller cannot edit the claims through it", () => {
    const claims = {
      ...base,
      org_id: "org_acme",
      org_roles: ["viewer"],
      org_role_ids: ["rol_1"],
    };
    const org = orgContext(claims);

    org?.orgRoles.push("admin");
    org?.orgRoleIds.push("rol_2");

    expect(claims.org_roles).toEqual(["viewer"]);
    expect(claims.org_role_ids).toEqual(["rol_1"]);
  });
});

describe("TokenVerifier — which issuer", () => {
  it("accepts the hosted Environment's tokens, reading its own key set", async () => {
    const environmentId = "0b8f6f2e-4c1d-4e7a-9f3b-6d2a1c5e8b47";
    const issuer = `https://auth.canopy-io.com/environments/${environmentId}`;
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ environmentId, fetch });

    const claims = await verifier.verify(
      await signer.sign(validClaims({ iss: issuer })),
    );

    expect(claims.iss).toBe(issuer);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
      `${issuer}/.well-known/jwks.json`,
    );
  });

  it("reads the Environment's issuer under CANOPY_BASE_URL when that is set", async () => {
    const environmentId = "0b8f6f2e-4c1d-4e7a-9f3b-6d2a1c5e8b47";
    const issuer = `http://localhost:3333/environments/${environmentId}`;
    const { fetch } = jwksFetch([signer]);
    const previous = process.env["CANOPY_BASE_URL"];

    process.env["CANOPY_BASE_URL"] = "http://localhost:3333/";

    try {
      const verifier = new TokenVerifier({ environmentId, fetch });
      const claims = await verifier.verify(
        await signer.sign(validClaims({ iss: issuer })),
      );

      expect(claims.iss).toBe(issuer);
      expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
        `${issuer}/.well-known/jwks.json`,
      );
    } finally {
      if (previous === undefined) {
        delete process.env["CANOPY_BASE_URL"];
      } else {
        process.env["CANOPY_BASE_URL"] = previous;
      }
    }
  });

  it("refuses a token from another Environment", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      environmentId: "0b8f6f2e-4c1d-4e7a-9f3b-6d2a1c5e8b47",
      fetch,
    });

    await expect(
      verifier.verify(
        await signer.sign(
          validClaims({
            iss: "https://auth.canopy-io.com/environments/c9e1f7a2-3b4d-4f6e-8a9c-1d2e3f4a5b6c",
          }),
        ),
      ),
    ).rejects.toMatchObject({ code: "token.issuer_mismatch" });
  });

  it("refuses to start with neither an Environment nor an issuer", () => {
    expect(() => new TokenVerifier()).toThrow(TypeError);
  });

  it("refuses to start with both", () => {
    expect(
      () =>
        new TokenVerifier({
          environmentId: "0b8f6f2e-4c1d-4e7a-9f3b-6d2a1c5e8b47",
          issuer: "https://auth.acme.com",
        }),
    ).toThrow(TypeError);
  });
});

describe("TokenVerifier — principal types", () => {
  it("accepts only identity tokens by default", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    for (const type of ["user", "platform", "api_key", "service"]) {
      const error = await verifier
        .verify(await signer.sign(validClaims({ type })))
        .catch((e: unknown) => e);

      expect(isCanopyTokenError(error)).toBe(true);
      expect((error as { code: string }).code).toBe("token.type_not_allowed");
    }

    await expect(
      verifier.verify(await signer.sign(validClaims())),
    ).resolves.toMatchObject({ type: "identity" });
  });

  it("accepts the types named in allowedTypes", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      allowedTypes: ["identity", "user"],
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(validClaims({ type: "user" }))),
    ).resolves.toMatchObject({ type: "user" });
  });

  /**
   * A machine client's token, admitted by one call: the route that serves
   * machines widens what it accepts, and every other call on the same
   * verifier still refuses it.
   */
  const API_AUDIENCE = "https://api.example.com";

  const serviceClaims = (overrides: Record<string, unknown> = {}) =>
    validClaims({
      sub: "client_abc",
      type: "service",
      gty: "client_credentials",
      client_id: "client_abc",
      aud: API_AUDIENCE,
      ...overrides,
    });

  it("accepts a service token only on the call that also allows it", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      serviceAudience: API_AUDIENCE,
      fetch,
    });
    const token = await signer.sign(serviceClaims());

    await expect(
      verifier.verify(token, { alsoAllow: ["service"] }),
    ).resolves.toMatchObject({
      sub: "client_abc",
      type: "service",
      gty: "client_credentials",
      client_id: "client_abc",
    });
    await expect(verifier.verify(token)).rejects.toMatchObject({
      code: "token.type_not_allowed",
    });
  });

  /**
   * A service token names the API it was minted for. Without
   * `serviceAudience` there is nothing to hold that to, and a token minted for
   * another of the customer's APIs would pass.
   */
  it("refuses a service token when no serviceAudience is configured", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expect(
      verifier.verify(await signer.sign(serviceClaims()), {
        alsoAllow: ["service"],
      }),
    ).rejects.toMatchObject({ code: "token.audience_unverified" });
  });

  it("refuses a service token minted for another API", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      serviceAudience: API_AUDIENCE,
      fetch,
    });

    await expect(
      verifier.verify(
        await signer.sign(
          serviceClaims({ aud: "https://reports.example.com" }),
        ),
        { alsoAllow: ["service"] },
      ),
    ).rejects.toMatchObject({ code: "token.audience_mismatch" });
  });

  /**
   * An AI agent's tokens name the Environment that issued them, its own and
   * the one it obtains to act for a person, whatever audience a person's
   * token is held to.
   */
  const ENVIRONMENT = "env_1";

  const agentClaims = (overrides: Record<string, unknown> = {}) =>
    validClaims({
      sub: "agt_1",
      type: "agent",
      gty: "client_credentials",
      client_id: "agt_1",
      sub_profile: "ai_agent",
      credential_id: "cred_1",
      environment_id: ENVIRONMENT,
      aud: ENVIRONMENT,
      ...overrides,
    });

  const delegatedClaims = (overrides: Record<string, unknown> = {}) =>
    validClaims({
      sub: "idn_person",
      type: "delegated",
      gty: "token-exchange",
      client_id: "agt_1",
      act: { sub: "agt_1", sub_profile: "ai_agent", credential_id: "cred_1" },
      environment_id: ENVIRONMENT,
      aud: ENVIRONMENT,
      ...overrides,
    });

  it("accepts an agent's own token only on the call that also allows it", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "client_web",
      fetch,
    });
    const token = await signer.sign(agentClaims());

    const claims = await verifier.verify(token, { alsoAllow: ["agent"] });

    expect(claims).toMatchObject({
      sub: "agt_1",
      type: "agent",
      sub_profile: "ai_agent",
      credential_id: "cred_1",
    });
    expect(principalOf(claims)).toEqual({
      identity_id: "agt_1",
      principal_type: "agent",
    });
    expect(delegation(claims)).toBeNull();
    await expect(verifier.verify(token)).rejects.toMatchObject({
      code: "token.type_not_allowed",
    });
    await expect(
      verifier.verify(token, { alsoAllow: ["delegated"] }),
    ).rejects.toMatchObject({ code: "token.type_not_allowed" });
  });

  it("accepts a delegated token only on the call that also allows it", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "client_web",
      fetch,
    });
    const token = await signer.sign(delegatedClaims());

    const claims = await verifier.verify(token, { alsoAllow: ["delegated"] });

    expect(claims).toMatchObject({
      sub: "idn_person",
      type: "delegated",
      act: { sub: "agt_1", sub_profile: "ai_agent" },
    });
    expect(delegation(claims)).toEqual({
      identityId: "idn_person",
      agentId: "agt_1",
      credentialId: "cred_1",
    });
    expect(principalOf(claims)).toEqual({
      identity_id: "idn_person",
      acting_agent_id: "agt_1",
    });
    await expect(verifier.verify(token)).rejects.toMatchObject({
      code: "token.type_not_allowed",
    });
    await expect(
      verifier.verify(token, { alsoAllow: ["agent"] }),
    ).rejects.toMatchObject({ code: "token.type_not_allowed" });
  });

  it("holds an agent's tokens to the Environment they name", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });
    const allow = { alsoAllow: ["agent", "delegated"] as const };

    for (const claims of [agentClaims, delegatedClaims]) {
      await expect(
        verifier.verify(await signer.sign(claims()), allow),
      ).resolves.toMatchObject({ environment_id: ENVIRONMENT });
      await expect(
        verifier.verify(
          await signer.sign(claims({ aud: "client_web" })),
          allow,
        ),
      ).rejects.toMatchObject({ code: "token.audience_mismatch" });
      await expect(
        verifier.verify(
          await signer.sign(claims({ environment_id: undefined })),
          allow,
        ),
      ).rejects.toMatchObject({ code: "token.audience_mismatch" });
    }
  });

  it("holds an agent's tokens to the verifier's environmentId", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ environmentId: ENVIRONMENT, fetch });
    const iss = `https://auth.canopy-io.com/environments/${ENVIRONMENT}`;
    const allow = { alsoAllow: ["agent"] as const };

    await expect(
      verifier.verify(await signer.sign(agentClaims({ iss })), allow),
    ).resolves.toMatchObject({ type: "agent" });
    await expect(
      verifier.verify(
        await signer.sign(
          agentClaims({ iss, environment_id: "env_2", aud: "env_2" }),
        ),
        allow,
      ),
    ).rejects.toMatchObject({ code: "token.audience_mismatch" });
  });

  it("refuses a delegated token that names no AI agent acting", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    for (const act of [
      undefined,
      {},
      { sub: "" },
      { sub: "agt_1" },
      { sub: "agt_1", sub_profile: "person" },
    ]) {
      await expect(
        verifier.verify(await signer.sign(delegatedClaims({ act })), {
          alsoAllow: ["delegated"],
        }),
      ).rejects.toMatchObject({ code: "token.malformed" });
    }
  });

  it("refuses an agent token that does not say it is an agent's", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    for (const overrides of [
      { sub_profile: undefined },
      { client_id: "agt_2" },
    ]) {
      await expect(
        verifier.verify(await signer.sign(agentClaims(overrides)), {
          alsoAllow: ["agent"],
        }),
      ).rejects.toMatchObject({ code: "token.malformed" });
    }
  });

  it("names no delegation on any other token", () => {
    expect(
      delegation({
        sub: "idn_1",
        type: "identity",
        iss: ISSUER,
        exp: 0,
        act: { sub: "agt_1", sub_profile: "ai_agent", credential_id: "c" },
      }),
    ).toBeNull();
  });

  it("reads the subject of a check off each kind of token", () => {
    const base = { iss: ISSUER, exp: 0 };

    expect(principalOf({ ...base, sub: "idn_1", type: "identity" })).toEqual({
      identity_id: "idn_1",
    });
    expect(principalOf({ ...base, sub: "client_1", type: "service" })).toEqual({
      identity_id: "client_1",
      principal_type: "service",
    });
    expect(principalOf({ ...base, sub: "idn_1", type: "delegated" })).toEqual({
      identity_id: "idn_1",
      acting_agent_id: "",
    });
  });

  /**
   * The two audiences answer different questions: `audience` is the OAuth
   * client a person's token was minted for, `serviceAudience` the API a
   * machine's was. One verifier serves both.
   */
  it("holds a service token to serviceAudience and a person's to audience", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({
      issuer: ISSUER,
      audience: "client_web",
      serviceAudience: API_AUDIENCE,
      fetch,
    });

    await expect(
      verifier.verify(await signer.sign(serviceClaims()), {
        alsoAllow: ["service"],
      }),
    ).resolves.toMatchObject({ type: "service" });
    await expect(
      verifier.verify(await signer.sign(validClaims({ aud: "client_web" }))),
    ).resolves.toMatchObject({ type: "identity" });
    await expect(
      verifier.verify(await signer.sign(validClaims({ aud: API_AUDIENCE }))),
    ).rejects.toMatchObject({ code: "token.audience_mismatch" });
  });

  it("keeps the configured types when a call also allows another", async () => {
    const { fetch } = jwksFetch([signer]);
    const verifier = new TokenVerifier({ issuer: ISSUER, fetch });

    await expect(
      verifier.verify(await signer.sign(validClaims()), {
        alsoAllow: ["service"],
      }),
    ).resolves.toMatchObject({ type: "identity" });
  });
});
