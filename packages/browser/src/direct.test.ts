import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type CanopyDirectClient,
  type CanopyDirectClientOptions,
  createCanopyDirectClient,
  SERVER_HELD_SESSION,
  SIGNUP_FIELDS_INVALID,
  signupFieldProblems,
} from "./direct.js";
import { CanopyAuthError, CanopyConnectionError } from "./errors.js";
import { CROSS_SITE_COOKIE, crossSiteRefusal } from "./site.js";

const BASE = "https://auth.acme.test";
const KEY = "pk_test_1";
const NOW = 1_800_000_000_000;
const IDENTITY = {
  id: "identity-1",
  email: "ada@acme.test",
  first_name: "Ada",
  last_name: "Lovelace",
};

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function jwt(claims: Record<string, unknown>): string {
  return [encode({ alg: "RS256" }), encode(claims), "signature"].join(".");
}

function json(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function refusal(code: string, status: number): Response {
  return json({ error: { code, message: code } }, status);
}

class MemoryStorage {
  readonly items = new Map<string, string>();
  readonly written: string[] = [];

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.written.push(value);
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }
}

interface Call {
  route: string;
  url: string;
  method: string;
  body: Record<string, unknown> | undefined;
  headers: Headers;
  credentials: RequestCredentials | undefined;
}

type Routes = Record<string, (call: Call) => Response | Promise<Response>>;

/**
 * A stand-in Direct API. `routes` answer by the path after
 * `/v1/identity/auth/`; a route left out answers 404. Every call is
 * recorded, with whether it was sent with credentials.
 */
function harness(
  routes: Routes = {},
  overrides: Partial<CanopyDirectClientOptions> = {},
) {
  let clock = NOW;
  let issued = 0;

  const calls: Call[] = [];
  const navigations: string[] = [];
  const replaced: string[] = [];
  const storage = new MemoryStorage();

  const token = (claims: Record<string, unknown> = {}) => {
    issued += 1;

    return jwt({
      iss: BASE,
      sub: IDENTITY.id,
      aud: "env-1",
      exp: clock / 1000 + 900,
      n: issued,
      ...claims,
    });
  };

  const session = (claims: Record<string, unknown> = {}) =>
    json({
      data: {
        requires_mfa_challenge: false,
        access_token: token(claims),
        token_type: "Bearer",
        expires_in: 900,
        identity: IDENTITY,
      },
    });

  const defaults: Routes = {
    login: () => session(),
    refresh: () => session(),
    logout: () => json({ data: { message: "Logged out" } }),
  };

  const fetch = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const route = url
        .slice(`${BASE}/v1/identity/auth/`.length)
        .split("?")[0] as string;
      const call: Call = {
        route,
        url,
        method: init?.method ?? "GET",
        body:
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined,
        headers: new Headers(init?.headers),
        credentials: init?.credentials,
      };

      calls.push(call);

      const answer = routes[route] ?? defaults[route];

      return answer ? answer(call) : refusal("not_found", 404);
    },
  );

  const client = createCanopyDirectClient({
    publishableKey: KEY,
    baseUrl: BASE,
    storage,
    navigate: (url) => navigations.push(url),
    replaceUrl: (url) => replaced.push(url),
    fetch,
    now: () => clock,
    ...overrides,
  });

  return {
    client,
    fetch,
    calls,
    navigations,
    replaced,
    storage,
    session,
    token,
    routesCalled: () => calls.map((call) => call.route),
    advance: (seconds: number) => {
      clock += seconds * 1000;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signInWithPassword", () => {
  it("signs in with the publishable key and keeps the token in memory", async () => {
    const h = harness();

    const step = await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "correct horse",
      captchaToken: "captcha-1",
    });

    expect(step).toEqual({
      status: "signed-in",
      identity: IDENTITY,
      mfaEnrollmentPending: null,
      recoveryCodes: null,
      deviceRemembered: null,
    });
    expect(h.calls[0]?.url).toBe(`${BASE}/v1/identity/auth/login`);
    expect(h.calls[0]?.body).toEqual({
      publishable_key: KEY,
      email: IDENTITY.email,
      password: "correct horse",
      captcha_token: "captcha-1",
    });
    expect(h.client.getSnapshot()).toMatchObject({
      status: "signed-in",
      identity: IDENTITY,
      claims: { sub: IDENTITY.id, aud: "env-1" },
      error: null,
    });
    expect(await h.client.getAccessToken()).toMatch(/^ey/);
    expect(h.calls).toHaveLength(1);
  });

  it("throws the API's code on a refusal, and CanopyConnectionError with no answer", async () => {
    const refused = harness({
      login: () => refusal("auth.invalid_credentials", 401),
    });
    const offline = harness({
      login: () => Promise.reject(new TypeError("Failed to fetch")),
    });

    await expect(
      refused.client.signInWithPassword({ email: "a@b.test", password: "x" }),
    ).rejects.toMatchObject({ code: "auth.invalid_credentials", status: 401 });
    await expect(
      offline.client.signInWithPassword({ email: "a@b.test", password: "x" }),
    ).rejects.toBeInstanceOf(CanopyConnectionError);
    expect(refused.client.isSignedIn()).toBe(false);
  });

  it("answers an unverified address as the step to verify it", async () => {
    const h = harness({
      login: () => refusal("auth.email_not_verified", 401),
    });

    expect(
      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      }),
    ).toEqual({ status: "verify-email", email: IDENTITY.email });
  });

  it("reports a grace period for enrolling a second factor", async () => {
    const h = harness({
      login: () =>
        json({
          data: {
            requires_mfa_challenge: false,
            access_token: h.token(),
            expires_in: 900,
            identity: IDENTITY,
            mfa_enrollment_pending: true,
            grace_expires_at: "2027-01-01T00:00:00.000Z",
          },
        }),
    });

    const step = await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "x",
    });

    expect(step).toMatchObject({
      status: "signed-in",
      mfaEnrollmentPending: { graceExpiresAt: "2027-01-01T00:00:00.000Z" },
    });
  });
});

describe("second factor", () => {
  const challenge = {
    data: {
      requires_mfa_challenge: true,
      expires_in: 0,
      identity: IDENTITY,
      mfa_challenge: {
        challenge_token: "challenge-1",
        available_factors: ["totp", "email_otp", "recovery_code"],
        expires_at: "2027-01-01T00:05:00.000Z",
      },
    },
  };

  it("asks for a second factor, then signs in when it is answered", async () => {
    const h = harness({
      login: () => json(challenge),
      "mfa/challenge/totp": () =>
        json({
          data: {
            requires_mfa_challenge: false,
            access_token: h.token(),
            expires_in: 900,
            identity: IDENTITY,
            device_remembered: true,
          },
        }),
    });

    const step = await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "x",
    });

    expect(step).toEqual({
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["totp", "email_otp", "recovery_code"],
      expiresAt: "2027-01-01T00:05:00.000Z",
      identity: IDENTITY,
    });
    expect(h.client.isSignedIn()).toBe(false);

    const done = await h.client.verifyMfaCode({
      challengeToken: "challenge-1",
      factor: "totp",
      code: "123456",
      rememberDevice: true,
    });

    expect(done).toMatchObject({ status: "signed-in", deviceRemembered: true });
    expect(h.calls[1]?.body).toEqual({
      challenge_token: "challenge-1",
      code: "123456",
      remember_device: true,
    });
    expect(h.calls[1]?.credentials).toBe("include");
    expect(h.client.getSnapshot().status).toBe("signed-in");
  });

  it("sends the emailed code and verifies it on its own route", async () => {
    const h = harness({
      "mfa/challenge/email-otp/send": () => new Response(null, { status: 204 }),
      "mfa/challenge/email-otp/verify": () => h.session(),
      "mfa/challenge/recovery-code": () => h.session(),
    });

    await h.client.sendMfaEmailCode("challenge-1");
    await h.client.verifyMfaCode({
      challengeToken: "challenge-1",
      factor: "email_otp",
      code: "654321",
    });
    await h.client.verifyMfaCode({
      challengeToken: "challenge-1",
      factor: "recovery_code",
      code: "abcd-efgh",
    });

    expect(h.routesCalled()).toEqual([
      "mfa/challenge/email-otp/send",
      "mfa/challenge/email-otp/verify",
      "mfa/challenge/recovery-code",
    ]);
    expect(h.calls[0]?.credentials).toBeUndefined();
  });

  it("asks for enrollment, and returns the recovery codes once enrolled", async () => {
    const h = harness({
      login: () =>
        json({
          data: {
            requires_mfa_challenge: false,
            expires_in: 0,
            identity: IDENTITY,
            requires_mfa_enrollment: true,
            mfa_enrollment: {
              enrollment_token: "enroll-1",
              available_factors: ["totp", "webauthn"],
              totp: {
                otpauth_uri: "otpauth://totp/Acme:ada",
                manual_entry_key: "JBSWY3DP",
              },
            },
          },
        }),
      "login/mfa-enroll/totp/verify": () =>
        json({
          data: {
            requires_mfa_challenge: false,
            access_token: h.token(),
            expires_in: 900,
            identity: IDENTITY,
            recovery_codes: ["code-1", "code-2"],
          },
        }),
    });

    const step = await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "x",
    });

    expect(step).toEqual({
      status: "mfa-enrollment-required",
      enrollmentToken: "enroll-1",
      factors: ["totp", "webauthn"],
      totp: {
        otpauthUri: "otpauth://totp/Acme:ada",
        manualEntryKey: "JBSWY3DP",
      },
      identity: IDENTITY,
    });

    const enrolled = await h.client.enrollTotp({
      enrollmentToken: "enroll-1",
      code: "123456",
    });

    expect(enrolled).toMatchObject({
      status: "signed-in",
      recoveryCodes: ["code-1", "code-2"],
    });
    expect(h.calls[1]?.body).toEqual({
      publishable_key: KEY,
      enrollment_token: "enroll-1",
      code: "123456",
    });
  });
});

describe("passkeys", () => {
  const bytes = (text: string) => new TextEncoder().encode(text).buffer;
  const b64 = (text: string) => Buffer.from(text).toString("base64url");

  it("runs the ceremony with decoded options and sends the answer back in base64url", async () => {
    const get = vi.fn(() =>
      Promise.resolve({
        id: b64("cred-1"),
        rawId: bytes("cred-1"),
        type: "public-key",
        authenticatorAttachment: "platform",
        response: {
          clientDataJSON: bytes("client-data"),
          authenticatorData: bytes("auth-data"),
          signature: bytes("signature"),
          userHandle: bytes("user-1"),
        },
        getClientExtensionResults: () => ({}),
      }),
    );
    const h = harness(
      {
        "login/passkey/options": () =>
          json({
            data: {
              passkey_token: "passkey-1",
              options: {
                challenge: b64("challenge"),
                rpId: "acme.test",
                allowCredentials: [{ id: b64("cred-1"), type: "public-key" }],
              },
            },
          }),
        "login/passkey/verify": () => h.session(),
      },
      {
        webAuthn: { get, create: vi.fn() },
      },
    );

    const step = await h.client.signInWithPasskey();
    const asked = (
      get.mock.calls[0] as unknown as [CredentialRequestOptions]
    )[0].publicKey as PublicKeyCredentialRequestOptions;

    expect(new TextDecoder().decode(asked.challenge)).toBe("challenge");
    expect(new TextDecoder().decode(asked.allowCredentials?.[0]?.id)).toBe(
      "cred-1",
    );
    expect(step.status).toBe("signed-in");
    expect(h.calls[0]?.credentials).toBeUndefined();
    expect(h.calls[1]?.credentials).toBe("include");
    expect(h.calls[1]?.body).toEqual({
      publishable_key: KEY,
      passkey_token: "passkey-1",
      response: {
        id: b64("cred-1"),
        rawId: b64("cred-1"),
        type: "public-key",
        response: {
          clientDataJSON: b64("client-data"),
          authenticatorData: b64("auth-data"),
          signature: b64("signature"),
          userHandle: b64("user-1"),
        },
        clientExtensionResults: {},
        authenticatorAttachment: "platform",
      },
    });
  });

  it("offers the passkeys from the email field with autofill, naming none, until cancelled", async () => {
    const get = vi.fn(() =>
      Promise.reject(
        Object.assign(new Error("aborted"), { name: "AbortError" }),
      ),
    );
    const h = harness(
      {
        "login/passkey/options": () =>
          json({
            data: {
              passkey_token: "passkey-1",
              options: {
                challenge: b64("challenge"),
                allowCredentials: [{ id: b64("cred-1"), type: "public-key" }],
              },
            },
          }),
      },
      { webAuthn: { get, create: vi.fn() } },
    );
    const controller = new AbortController();

    await expect(
      h.client.signInWithPasskey({
        autofill: true,
        signal: controller.signal,
        organization: "org-1",
      }),
    ).rejects.toMatchObject({ code: "passkey_cancelled" });

    const asked = (
      get.mock.calls[0] as unknown as [CredentialRequestOptions]
    )[0];

    expect(asked.mediation).toBe("conditional");
    expect(asked.signal).toBe(controller.signal);
    expect(asked.publicKey?.allowCredentials).toEqual([]);
  });

  it("answers null from the email field when Canopy will not start the request, and throws a refused sign-in", async () => {
    const refused = () =>
      json(
        { error: { code: "auth.passkey_login_disabled", message: "off" } },
        403,
      );
    const off = harness({ "login/passkey/options": refused });

    await expect(
      off.client.signInWithPasskey({ autofill: true }),
    ).resolves.toBe(null);
    await expect(off.client.signInWithPasskey()).rejects.toMatchObject({
      code: "auth.passkey_login_disabled",
    });

    const get = vi.fn(() =>
      Promise.resolve({
        id: b64("cred-1"),
        rawId: bytes("cred-1"),
        type: "public-key",
        response: {
          clientDataJSON: bytes("client-data"),
          authenticatorData: bytes("auth-data"),
          signature: bytes("signature"),
        },
        getClientExtensionResults: () => ({}),
      }),
    );
    const wrong = harness(
      {
        "login/passkey/options": () =>
          json({
            data: {
              passkey_token: "passkey-1",
              options: { challenge: b64("challenge") },
            },
          }),
        "login/passkey/verify": () =>
          json(
            {
              error: { code: "auth.invalid_credentials", message: "no" },
            },
            401,
          ),
      },
      { webAuthn: { get, create: vi.fn() } },
    );

    await expect(
      wrong.client.signInWithPasskey({ autofill: true }),
    ).rejects.toMatchObject({ code: "auth.invalid_credentials" });
  });

  it("enrolls a security key with decoded creation options", async () => {
    const create = vi.fn(() =>
      Promise.resolve({
        id: b64("key-1"),
        rawId: bytes("key-1"),
        type: "public-key",
        authenticatorAttachment: null,
        response: {
          clientDataJSON: bytes("client-data"),
          attestationObject: bytes("attestation"),
          getTransports: () => ["usb"],
        },
        getClientExtensionResults: () => ({}),
      }),
    );
    const h = harness(
      {
        "login/mfa-enroll/webauthn/options": () =>
          json({
            data: {
              enrollment_token: "enroll-2",
              options: {
                rp: { name: "Acme" },
                user: { id: b64("user-1"), name: "ada", displayName: "Ada" },
                challenge: b64("challenge"),
                pubKeyCredParams: [{ alg: -7, type: "public-key" }],
              },
            },
          }),
        "login/mfa-enroll/webauthn/verify": () =>
          json({
            data: {
              requires_mfa_challenge: false,
              access_token: h.token(),
              expires_in: 900,
              identity: IDENTITY,
              recovery_codes: ["code-1"],
            },
          }),
      },
      { webAuthn: { get: vi.fn(), create } },
    );

    const step = await h.client.enrollWebAuthn({ enrollmentToken: "enroll-1" });
    const asked = (
      create.mock.calls[0] as unknown as [CredentialCreationOptions]
    )[0].publicKey as PublicKeyCredentialCreationOptions;

    expect(new TextDecoder().decode(asked.user.id)).toBe("user-1");
    expect(step).toMatchObject({
      status: "signed-in",
      recoveryCodes: ["code-1"],
    });
    expect(h.calls[1]?.body).toEqual({
      publishable_key: KEY,
      enrollment_token: "enroll-2",
      response: {
        id: b64("key-1"),
        rawId: b64("key-1"),
        type: "public-key",
        response: {
          clientDataJSON: b64("client-data"),
          attestationObject: b64("attestation"),
          transports: ["usb"],
        },
        clientExtensionResults: {},
      },
    });
  });

  it("calls a closed prompt passkey_cancelled", async () => {
    const h = harness(
      {
        "login/passkey/options": () =>
          json({
            data: { passkey_token: "p", options: { challenge: "AA" } },
          }),
      },
      {
        webAuthn: {
          get: () =>
            Promise.reject(
              Object.assign(new Error("closed"), { name: "NotAllowedError" }),
            ),
          create: vi.fn(),
        },
      },
    );

    await expect(h.client.signInWithPasskey()).rejects.toMatchObject({
      code: "passkey_cancelled",
    });
  });
});

describe("start", () => {
  it("restores the session with exactly one refresh", async () => {
    const h = harness();

    expect(h.client.getSnapshot().status).toBe("loading");

    const [first, second] = await Promise.all([
      h.client.start({ url: "https://app.acme.test/reports" }),
      h.client.start({ url: "https://app.acme.test/reports" }),
    ]);

    expect(first).toMatchObject({ status: "signed-in", identity: IDENTITY });
    expect(second).toBe(first);
    expect(h.routesCalled()).toEqual(["refresh"]);
    expect(h.calls[0]?.credentials).toBe("include");
    expect(h.client.getSnapshot().status).toBe("signed-in");
  });

  it("settles to an ordinary signed-out when there is no session to restore", async () => {
    const onSessionEnd = vi.fn();
    const h = harness(
      { refresh: () => refusal("auth.invalid_refresh_token", 401) },
      { onSessionEnd },
    );

    expect(await h.client.start({ url: "https://app.acme.test/" })).toEqual({
      status: "signed-out",
    });
    expect(h.client.getSnapshot()).toEqual({
      status: "signed-out",
      claims: null,
      identity: null,
      error: null,
    });
    expect(onSessionEnd).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(1);
  });

  it.each([
    ["a server fault", () => refusal("server.error", 500), CanopyAuthError],
    [
      "the per-address rate limit",
      () =>
        json(
          { error: { code: "request.rate_limited", message: "Too many" } },
          429,
          { "retry-after": "17" },
        ),
      CanopyAuthError,
    ],
    [
      "a proxy's page that is not JSON",
      () =>
        new Response("<html>Bad gateway</html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        }),
      CanopyAuthError,
    ],
    [
      "no answer at all",
      () => {
        throw new TypeError("Failed to fetch");
      },
      CanopyConnectionError,
    ],
  ])(
    "is not signed out by %s at restore, and restores on the next call",
    async (_name, failure, kind) => {
      let failing = true;
      const h = harness({
        refresh: () => (failing ? failure() : h.session()),
      });

      await expect(
        h.client.start({ url: "https://app.acme.test/" }),
      ).rejects.toBeInstanceOf(kind);
      expect(h.client.getSnapshot().status).toBe("loading");

      failing = false;

      expect(
        await h.client.start({ url: "https://app.acme.test/" }),
      ).toMatchObject({ status: "signed-in", identity: IDENTITY });
      expect(h.routesCalled()).toEqual(["refresh", "refresh"]);
    },
  );
});

describe("refresh", () => {
  it("refreshes once per expiry, one request for concurrent callers", async () => {
    const h = harness();

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    const first = await h.client.getAccessToken();

    h.advance(850);

    const tokens = await Promise.all([
      h.client.getAccessToken(),
      h.client.getAccessToken(),
      h.client.getAccessToken(),
    ]);

    expect(h.routesCalled()).toEqual(["login", "refresh"]);
    expect(new Set(tokens).size).toBe(1);
    expect(tokens[0]).not.toBe(first);

    await h.client.getAccessToken();

    expect(h.routesCalled()).toEqual(["login", "refresh"]);
  });

  it("sends nothing while time passes on its own", async () => {
    vi.useFakeTimers();

    try {
      const h = harness();

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      h.advance(3600);
      vi.advanceTimersByTime(3600 * 1000);
      h.client.getSnapshot();
      h.client.getPermissionState("deals.read");

      expect(h.routesCalled()).toEqual(["login"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the session once when the refresh is refused", async () => {
    const ended: CanopyAuthError[] = [];
    const h = harness(
      { refresh: () => refusal("auth.refresh_token_revoked", 401) },
      { onSessionEnd: (error) => ended.push(error) },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    h.advance(900);

    const tokens = await Promise.all([
      h.client.getAccessToken(),
      h.client.getAccessToken(),
    ]);

    expect(tokens).toEqual([null, null]);
    expect(await h.client.getAccessToken()).toBeNull();
    expect(ended.map((error) => error.code)).toEqual([
      "auth.refresh_token_revoked",
    ]);
    expect(h.client.getSnapshot().status).toBe("signed-out");
    expect(h.routesCalled()).toEqual(["login", "refresh"]);
  });

  it.each([
    [
      "a server fault",
      () => refusal("server.error", 500),
      { code: "server.error", status: 500 },
    ],
    [
      "a proxy's page that is not JSON",
      () =>
        new Response("<html>Bad gateway</html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        }),
      { code: "server_error", status: 502 },
    ],
    [
      "the per-address rate limit",
      () =>
        json(
          { error: { code: "request.rate_limited", message: "Too many" } },
          429,
          { "retry-after": "17" },
        ),
      { code: "request.rate_limited", status: 429, retryAfterSeconds: 17 },
    ],
    [
      "a timeout",
      () => refusal("request.timeout", 408),
      { code: "request.timeout", status: 408 },
    ],
  ])(
    "keeps the session and throws on %s, then refreshes on the next call",
    async (_name, failure, expected) => {
      const ended: CanopyAuthError[] = [];
      let failing = false;
      const h = harness(
        { refresh: () => (failing ? failure() : h.session()) },
        { onSessionEnd: (error) => ended.push(error) },
      );

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      h.advance(900);
      failing = true;

      await expect(h.client.getAccessToken()).rejects.toMatchObject(expected);
      expect(h.client.isSignedIn()).toBe(true);
      expect(h.client.getSnapshot().status).toBe("signed-in");
      expect(ended).toHaveLength(0);

      failing = false;

      expect(await h.client.getAccessToken()).toBeTruthy();
      expect(h.routesCalled()).toEqual(["login", "refresh", "refresh"]);
    },
  );

  it("keeps the session and throws when no answer arrives", async () => {
    const ended: CanopyAuthError[] = [];
    let failing = false;
    const h = harness(
      {
        refresh: () => {
          if (failing) {
            throw new TypeError("Failed to fetch");
          }

          return h.session();
        },
      },
      { onSessionEnd: (error) => ended.push(error) },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    h.advance(900);
    failing = true;

    await expect(h.client.getAccessToken()).rejects.toBeInstanceOf(
      CanopyConnectionError,
    );
    expect(h.client.isSignedIn()).toBe(true);
    expect(ended).toHaveLength(0);
  });

  it("calls a successful refresh answer with no access token no answer, and keeps the session", async () => {
    const ended: CanopyAuthError[] = [];
    let failing = false;
    const h = harness(
      {
        refresh: () =>
          failing
            ? json({ data: { expires_in: 900, identity: IDENTITY } })
            : h.session(),
      },
      { onSessionEnd: (error) => ended.push(error) },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    failing = true;

    await expect(h.client.refresh()).rejects.toBeInstanceOf(
      CanopyConnectionError,
    );
    expect(h.client.isSignedIn()).toBe(true);
    expect(h.client.getSnapshot().status).toBe("signed-in");
    expect(ended).toHaveLength(0);

    failing = false;

    expect(await h.client.getAccessToken()).toBeTruthy();
  });

  it("calls a successful refresh answer that is not JSON no answer, and keeps the session", async () => {
    const ended: CanopyAuthError[] = [];
    let failing = false;
    const h = harness(
      {
        refresh: () =>
          failing ? new Response("<html>OK</html>") : h.session(),
      },
      { onSessionEnd: (error) => ended.push(error) },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    failing = true;

    await expect(h.client.refresh()).rejects.toBeInstanceOf(
      CanopyConnectionError,
    );
    expect(h.client.isSignedIn()).toBe(true);
    expect(ended).toHaveLength(0);
  });
});

describe("signOut", () => {
  it("ends the session at the API with credentials and the bearer, and clears memory", async () => {
    const h = harness();

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    const token = await h.client.getAccessToken();

    await h.client.signOut();

    const logout = h.calls.at(-1);

    expect(logout?.route).toBe("logout");
    expect(logout?.credentials).toBe("include");
    expect(logout?.headers.get("authorization")).toBe(`Bearer ${token}`);
    expect(h.client.isSignedIn()).toBe(false);
    expect(h.client.getSnapshot().status).toBe("signed-out");
    expect(await h.client.getAccessToken()).toBeNull();
  });

  it("clears memory even when the call fails", async () => {
    const h = harness({
      logout: () => Promise.reject(new TypeError("Failed to fetch")),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    await expect(h.client.signOut()).rejects.toBeInstanceOf(
      CanopyConnectionError,
    );
    expect(h.client.isSignedIn()).toBe(false);
    expect(h.client.getSnapshot().status).toBe("signed-out");
  });
});

describe("credentials", () => {
  it("includes credentials on every call that sets or reads the cookie, and on no other", async () => {
    const message = () => json({ data: { message: "ok" } });
    const h = harness({
      config: () => json({ data: { languages: ["en"] } }),
      "config/text": () => json({ data: { texts: {} } }, 200, { etag: '"t"' }),
      "config/css": () => json({ data: { css: null } }, 200, { etag: '"c"' }),
      register: message,
      "login/email-otp/start": message,
      "login/email-otp/verify": () => h.session(),
      "login/sso-recovery": () => h.session(),
      "verify-email": message,
      "verify-email-code": message,
      "resend-verification": message,
      "forgot-password": message,
      "forgot-password-code": message,
      "reset-password": message,
      "reset-password-code": message,
      "sso/resolve": () => json({ data: { sso_available: false } }),
    });

    await h.client.getConfig();
    await h.client.getText();
    await h.client.getCss();
    await h.client.signUp({ email: "a@b.test", password: "long password" });
    await h.client.requestEmailCode({ email: "a@b.test" });
    await h.client.verifyEmail("token-1");
    await h.client.verifyEmailCode({ email: "a@b.test", code: "123456" });
    await h.client.resendVerificationEmail("a@b.test");
    await h.client.requestPasswordReset("a@b.test");
    await h.client.requestPasswordResetCode("a@b.test");
    await h.client.resetPassword({ token: "t", password: "long password" });
    await h.client.resetPasswordWithCode({
      email: "a@b.test",
      code: "123456",
      password: "long password",
    });
    await h.client.resolveSso("a@b.test");

    const withoutCookie = h.calls.length;

    await h.client.signInWithPassword({ email: "a@b.test", password: "x" });
    await h.client.signInWithEmailCode({ email: "a@b.test", code: "123456" });
    await h.client.signInWithSsoRecoveryCode({ email: "a@b.test", code: "r" });
    await h.client.refresh();
    await h.client.signOut();

    expect(
      h.calls.slice(0, withoutCookie).map((call) => call.credentials),
    ).toEqual(Array(withoutCookie).fill(undefined));
    expect(h.calls.slice(withoutCookie).map((call) => call.route)).toEqual([
      "login",
      "login/email-otp/verify",
      "login/sso-recovery",
      "refresh",
      "logout",
    ]);
    expect(
      h.calls
        .slice(withoutCookie)
        .every((call) => call.credentials === "include"),
    ).toBe(true);
  });

  it("asks the permission routes with the bearer alone", async () => {
    const h = harness({
      "me/permissions": () => json({ items: ["deals.read"] }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await h.client.listPermissions();

    const read = h.calls.at(-1);

    expect(read?.url).toBe(`${BASE}/v1/identity/auth/me/permissions`);
    expect(read?.credentials).toBeUndefined();
    expect(read?.headers.get("authorization")).toMatch(/^Bearer /);
  });

  it("never writes the token to storage", async () => {
    const h = harness();

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await h.client.refresh();
    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
    });

    const token = (await h.client.getAccessToken()) as string;

    expect(h.storage.written).toHaveLength(1);
    expect(h.storage.written.join()).not.toContain(token);
    expect(JSON.stringify(h.storage.written)).not.toContain("access");
  });
});

describe("social and SSO", () => {
  it("sends the browser to the start route with the key, the return URL and a state", () => {
    const h = harness();

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
      returnTo: "/reports",
    });
    h.client.signInWithSso({
      connectionId: "conn-1",
      type: "saml",
      returnUrl: "https://app.acme.test/return",
    });

    const social = new URL(h.navigations[0] as string);
    const sso = new URL(h.navigations[1] as string);

    expect(social.origin + social.pathname).toBe(
      `${BASE}/v1/identity/auth/social/google/start`,
    );
    expect(social.searchParams.get("publishable_key")).toBe(KEY);
    expect(social.searchParams.get("return_url")).toBe(
      "https://app.acme.test/return",
    );
    expect(social.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sso.pathname).toBe("/v1/identity/auth/sso/saml/conn-1/start");
    expect(h.calls).toHaveLength(0);
  });

  it("sends the language a start names, and none when it names none", () => {
    const h = harness();

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
      language: "fr",
    });
    h.client.signInWithSso({
      connectionId: "conn-1",
      type: "oidc",
      returnUrl: "https://app.acme.test/return",
      language: "fr-CA",
    });
    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
    });
    h.client.signInWithSso({
      connectionId: "conn-1",
      type: "saml",
      returnUrl: "https://app.acme.test/return",
      language: "",
    });

    const [social, sso, plain, empty] = h.navigations.map(
      (navigation) => new URL(navigation),
    );

    expect(social?.searchParams.get("language")).toBe("fr");
    expect(sso?.searchParams.get("language")).toBe("fr-CA");
    expect(plain?.searchParams.has("language")).toBe(false);
    expect(empty?.searchParams.has("language")).toBe(false);
  });

  it("redeems the sso_token on return and takes it out of the URL", async () => {
    const h = harness({ "sso/authenticate": () => h.session() });

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
      returnTo: "/reports",
    });

    const state = new URL(h.navigations[0] as string).searchParams.get("state");
    const result = await h.client.start({
      url: `https://app.acme.test/return?tab=1&sso_token=sso-1&state=${state}`,
    });

    expect(result).toMatchObject({ status: "signed-in", returnTo: "/reports" });
    expect(h.replaced).toEqual(["https://app.acme.test/return?tab=1"]);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.route).toBe("sso/authenticate");
    expect(h.calls[0]?.credentials).toBe("include");
    expect(h.calls[0]?.body).toEqual({
      publishable_key: KEY,
      sso_token: "sso-1",
    });
  });

  it("reports the error a return carries, and redeems nothing", async () => {
    const h = harness();

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
    });

    const state = new URL(h.navigations[0] as string).searchParams.get("state");
    const result = await h.client.handleRedirect(
      `https://app.acme.test/return?error=social.provider_not_enabled&state=${state}`,
    );

    expect(result).toMatchObject({
      status: "error",
      error: { code: "social.provider_not_enabled" },
    });
    expect(h.replaced).toEqual(["https://app.acme.test/return"]);
    expect(h.calls).toHaveLength(0);
    expect(h.client.getSnapshot()).toMatchObject({
      status: "signed-out",
      error: { code: "social.provider_not_enabled" },
    });
  });

  it("refuses a return to a sign-in this browser did not start", async () => {
    const h = harness();

    const result = await h.client.handleRedirect(
      "https://app.acme.test/return?sso_token=stolen&state=forged",
    );

    expect(result).toMatchObject({
      status: "error",
      error: { code: "state_mismatch" },
    });
    expect(h.calls).toHaveLength(0);
  });
});

describe("configuration", () => {
  it("sends If-None-Match with the tag it holds and keeps its copy on 304", async () => {
    const text = {
      language: "es",
      direction: "ltr",
      texts: { "sign_in.title": "Iniciar sesión" },
      refusals: {},
    };
    const h = harness({
      "config/text": (call) =>
        call.headers.get("if-none-match") === '"v1"'
          ? new Response(null, { status: 304, headers: { etag: '"v1"' } })
          : json({ data: text }, 200, { etag: '"v1"' }),
    });

    const first = await h.client.getText("es");
    const second = await h.client.getText("es");

    expect(h.calls[0]?.url).toBe(
      `${BASE}/v1/identity/auth/config/text?publishable_key=${KEY}&language=es`,
    );
    expect(h.calls[0]?.headers.get("if-none-match")).toBeNull();
    expect(h.calls[1]?.headers.get("if-none-match")).toBe('"v1"');
    expect(second).toBe(first);
    expect(second).toEqual(text);
  });

  it("reads the account form's words by its name, held apart from the sign-in form's", async () => {
    const h = harness({
      "config/text": (call) =>
        json(
          {
            data: {
              language: "fr",
              direction: "ltr",
              texts: { form: new URL(call.url).searchParams.get("form") ?? "" },
              refusals: {},
            },
          },
          200,
          { etag: `"${new URL(call.url).searchParams.get("form") ?? "s"}"` },
        ),
    });

    const account = await h.client.getText("fr", { form: "account" });
    const signIn = await h.client.getText("fr");

    expect(h.calls[0]?.url).toBe(
      `${BASE}/v1/identity/auth/config/text?publishable_key=${KEY}&language=fr&form=account`,
    );
    expect(h.calls[1]?.headers.get("if-none-match")).toBeNull();
    expect(account.texts["form"]).toBe("account");
    expect(signIn.texts["form"]).toBe("");
  });

  it("does the same for the CSS", async () => {
    const h = harness({
      "config/css": (call) =>
        call.headers.get("if-none-match") === '"c1"'
          ? new Response(null, { status: 304 })
          : json({ data: { root_class: "cnpy-form", css: ".x{}" } }, 200, {
              etag: '"c1"',
            }),
    });

    const first = await h.client.getCss();

    expect(await h.client.getCss()).toBe(first);
    expect(h.calls[1]?.headers.get("if-none-match")).toBe('"c1"');
  });

  it("reads the configuration once", async () => {
    const h = harness({
      config: () => json({ data: { require_captcha_login: true } }),
    });

    await Promise.all([h.client.getConfig(), h.client.getConfig()]);

    expect((await h.client.getConfig()).require_captcha_login).toBe(true);
    expect(h.calls).toHaveLength(1);
  });
});

describe("permissions and organizations", () => {
  it("answers a check at the session's organization from the token, sending nothing", async () => {
    const h = harness({
      login: () =>
        h.session({
          permissions: ["deals.read"],
          org_id: "org-1",
          org_permissions: ["deals.update"],
        }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    expect(
      await h.client.checkPermission("deals.update", { nodeId: "org-1" }),
    ).toBe(true);
    expect(await h.client.checkPermission("deals.read")).toBe(true);
    expect(await h.client.checkPermission("deals.delete")).toBe(false);
    expect(
      h.client.getPermissionState("deals.update", { nodeId: "org-1" }),
    ).toEqual({ status: "allowed" });
    expect(h.routesCalled()).toEqual(["login"]);
  });

  it("asks the API on the client's own base URL otherwise", async () => {
    const h = harness({
      "me/permissions/evaluate": () =>
        json({ items: [{ allowed: true, denial_reason: null }] }),
      organizations: () =>
        json({
          items: [
            {
              id: "org-1",
              name: "Acme",
              slug: "acme",
              roles: [],
              administers: false,
              portal_access: false,
            },
          ],
          pagination: { page_count: 1 },
        }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    expect(
      await h.client.checkPermission("deals.read", { nodeId: "team-1" }),
    ).toBe(true);
    expect((await h.client.listOrganizations()).map((org) => org.id)).toEqual([
      "org-1",
    ]);
    expect(h.routesCalled()).toEqual([
      "login",
      "me/permissions/evaluate",
      "organizations",
    ]);
  });
});

describe("same site", () => {
  it("lets through the same host, loopback, a shared last two labels and a relative base URL", () => {
    expect(
      crossSiteRefusal("https://app.acme.com/x", "https://app.acme.com"),
    ).toBeNull();
    expect(
      crossSiteRefusal("http://localhost:4200/", "http://127.0.0.1:8080"),
    ).toBeNull();
    expect(
      crossSiteRefusal("http://[::1]:3000/", "http://localhost:8080"),
    ).toBeNull();
    expect(
      crossSiteRefusal("https://app.acme.com/", "https://auth.acme.com"),
    ).toBeNull();
    expect(
      crossSiteRefusal("https://www.shop.acme.com/", "https://auth.acme.com."),
    ).toBeNull();
    expect(crossSiteRefusal("https://app.acme.com/", "/api/canopy")).toBeNull();
  });

  it("refuses a base URL plainly on another site, naming both fixes", () => {
    const refusal = crossSiteRefusal(
      "https://app.acme.com/",
      "https://api.canopy-io.com",
    );

    expect(refusal?.code).toBe(CROSS_SITE_COOKIE);
    expect(refusal?.message).toContain("custom auth domain");
    expect(refusal?.message).toContain("same-site proxy");
    expect(
      crossSiteRefusal("http://localhost:4200/", "https://api.canopy-io.com"),
    ).not.toBeNull();
  });

  it("refuses before the first cookie call, and still serves the reads that need none", async () => {
    vi.stubGlobal("location", new URL("https://app.other.test/sign-in"));

    const h = harness({
      config: () => json({ data: { languages: ["en"] } }),
    });

    await h.client.getConfig();

    await expect(h.client.start()).rejects.toMatchObject({
      code: CROSS_SITE_COOKIE,
    });
    await expect(
      h.client.signInWithPassword({ email: "a@b.test", password: "x" }),
    ).rejects.toBeInstanceOf(CanopyAuthError);
    expect(h.routesCalled()).toEqual(["config"]);
    expect(h.client.getSnapshot()).toMatchObject({
      status: "signed-out",
      error: { code: CROSS_SITE_COOKIE },
    });
  });

  it("lets a page on the base URL's site through", async () => {
    vi.stubGlobal("location", new URL("https://app.acme.test/"));

    const h = harness();

    expect((await h.client.start()).status).toBe("signed-in");
  });
});

describe("construction", () => {
  it("touches no browser global, so it can run during server rendering", () => {
    expect(() =>
      createCanopyDirectClient({ publishableKey: KEY, baseUrl: BASE }),
    ).not.toThrow();
  });

  it("refuses to build without a publishable key and a base URL", () => {
    expect(() =>
      createCanopyDirectClient({ publishableKey: "", baseUrl: BASE }),
    ).toThrow(TypeError);
  });
});

describe("a session the page's server holds", () => {
  const PROXY = "https://app.acme.test/auth/direct";
  const CANOPY = "https://canopy.acme.test";

  /**
   * The page's server and Canopy side by side: every call is recorded by
   * its full URL, the server answers sign-ins with no token, and Canopy
   * answers the public reads.
   */
  function serverHeld(routes: Routes = {}) {
    const calls: Call[] = [];
    const navigations: string[] = [];
    const replaced: string[] = [];
    const signedInAnswer = () =>
      json({ data: { requires_mfa_challenge: false, identity: IDENTITY } });
    const answers: Routes = {
      [`${PROXY}/v1/identity/auth/login`]: signedInAnswer,
      [`${PROXY}/v1/identity/auth/sso/authenticate`]: signedInAnswer,
      [`${CANOPY}/v1/identity/auth/config`]: () =>
        json({ data: { environment_id: "env-1" } }),
      [`${CANOPY}/v1/identity/auth/config/text`]: () =>
        json({ data: { language: "en" } }, 200, { etag: '"t1"' }),
      [`${CANOPY}/v1/identity/auth/config/css`]: () =>
        json({ data: { root_class: "hp-root", css: null } }, 200, {
          etag: '"c1"',
        }),
      ...routes,
    };
    const fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const call: Call = {
          route: url.split("?")[0] as string,
          url,
          method: init?.method ?? "GET",
          body:
            typeof init?.body === "string"
              ? (JSON.parse(init.body) as Record<string, unknown>)
              : undefined,
          headers: new Headers(init?.headers),
          credentials: init?.credentials,
        };

        calls.push(call);

        const answer = answers[call.route];

        return answer ? answer(call) : refusal("not_found", 404);
      },
    );
    const client = createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: PROXY,
      publicBaseUrl: CANOPY,
      session: "server",
      storage: new MemoryStorage(),
      navigate: (url) => navigations.push(url),
      replaceUrl: (url) => replaced.push(url),
      fetch,
      now: () => NOW,
    });

    return { client, calls, navigations, replaced };
  }

  async function heldByServer(promise: Promise<unknown>): Promise<void> {
    await expect(promise).rejects.toMatchObject({
      code: SERVER_HELD_SESSION,
    });
  }

  it("signs in through the page's server and holds who signed in, and no token", async () => {
    const h = serverHeld();

    const step = await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "correct horse",
    });

    expect(step).toEqual({
      status: "signed-in",
      identity: IDENTITY,
      mfaEnrollmentPending: null,
      recoveryCodes: null,
      deviceRemembered: null,
    });
    expect(h.calls.map((call) => call.url)).toEqual([
      `${PROXY}/v1/identity/auth/login`,
    ]);
    expect(h.client.getSnapshot()).toEqual({
      status: "signed-in",
      claims: null,
      identity: IDENTITY,
      error: null,
    });
    expect(h.client.isSignedIn()).toBe(true);
    expect(h.client.getIdentity()).toEqual(IDENTITY);
  });

  it("refuses everything that needs the access token, plainly, and sends nothing for it", async () => {
    const h = serverHeld();

    await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "correct horse",
    });

    const before = h.calls.length;

    await heldByServer(h.client.getAccessToken());
    await heldByServer(h.client.refresh());
    await heldByServer(h.client.checkPermission("deals.update"));
    await heldByServer(
      h.client.checkPermissions([{ permission: "deals.update" }]),
    );
    await heldByServer(h.client.listPermissions());
    await heldByServer(h.client.listOrganizations());
    expect(() => h.client.getClaims()).toThrow(CanopyAuthError);
    expect(() => h.client.getAccessTokenClaims()).toThrow(SERVER_HELD_SESSION);
    expect(() => h.client.getPermissionState("deals.update")).toThrow(
      SERVER_HELD_SESSION,
    );
    expect(() => h.client.getOrganizationsState()).toThrow(SERVER_HELD_SESSION);
    expect(h.calls).toHaveLength(before);
  });

  it("signs out through the page's server, with its cookie and no token, and forgets who was signed in", async () => {
    const h = serverHeld({
      [`${PROXY}/v1/identity/auth/logout`]: () =>
        json({ data: { message: "Logged out" } }),
    });

    await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "correct horse",
    });
    await h.client.signOut();

    const sent = h.calls.at(-1);

    expect(sent?.url).toBe(`${PROXY}/v1/identity/auth/logout`);
    expect(sent?.method).toBe("POST");
    expect(sent?.credentials).toBe("include");
    expect(sent?.headers.get("authorization")).toBeNull();
    expect(h.client.isSignedIn()).toBe(false);
    expect(h.client.getSnapshot()).toMatchObject({
      status: "signed-out",
      identity: null,
    });

    // A refusal means there was nothing left to end there.
    const ended = serverHeld({
      [`${PROXY}/v1/identity/auth/logout`]: () =>
        refusal("login_required", 401),
    });

    await expect(ended.client.signOut()).resolves.toBeUndefined();
  });

  it("starts signed in as the identity the page's server hands it, sending nothing", async () => {
    const fetch = vi.fn();
    const client = createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: PROXY,
      session: "server",
      identity: { ...IDENTITY, password: "never" } as typeof IDENTITY,
      fetch,
    });

    expect(client.getSnapshot()).toEqual({
      status: "signed-in",
      claims: null,
      identity: IDENTITY,
      error: null,
    });
    expect(client.getIdentity()).toEqual(IDENTITY);
    expect(
      await client.start({ url: "https://app.acme.test/account" }),
    ).toEqual({
      status: "signed-in",
      identity: IDENTITY,
      mfaEnrollmentPending: null,
      recoveryCodes: null,
      deviceRemembered: null,
      returnTo: undefined,
    });
    expect(fetch).not.toHaveBeenCalled();

    const nobody = createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: PROXY,
      session: "server",
      identity: null,
      fetch,
    });

    expect(
      (await nobody.start({ url: "https://app.acme.test/account" })).status,
    ).toBe("signed-out");
  });

  it("takes an identity only when the page's server holds the session", () => {
    expect(() =>
      createCanopyDirectClient({
        publishableKey: KEY,
        baseUrl: BASE,
        identity: IDENTITY,
      }),
    ).toThrow(TypeError);
  });

  it("refuses a sign-in answer that carries an access token", async () => {
    const h = serverHeld({
      [`${PROXY}/v1/identity/auth/login`]: () =>
        json({
          data: {
            requires_mfa_challenge: false,
            access_token: jwt({ sub: IDENTITY.id }),
            expires_in: 900,
            identity: IDENTITY,
          },
        }),
    });

    await expect(
      h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "correct horse",
      }),
    ).rejects.toMatchObject({ code: "server_error" });
    expect(h.client.isSignedIn()).toBe(false);
  });

  it("starts with no refresh: signed out with nothing, signed in after a sign-in", async () => {
    const h = serverHeld();

    expect(
      await h.client.start({ url: "https://app.acme.test/sign-in" }),
    ).toEqual({ status: "signed-out" });
    expect(h.calls).toHaveLength(0);
    expect(h.client.getSnapshot().status).toBe("signed-out");

    await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "correct horse",
    });

    const again = createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: PROXY,
      session: "server",
      fetch: vi.fn(),
    });

    expect(again.getSnapshot().status).toBe("loading");
    expect((await again.start({ url: "https://app.acme.test/" })).status).toBe(
      "signed-out",
    );
    expect(h.calls.every((call) => !call.url.endsWith("/refresh"))).toBe(true);
  });

  it("reads the configuration, words and CSS from Canopy itself, with the key", async () => {
    const h = serverHeld();

    await h.client.getConfig();
    await h.client.getText("en");
    await h.client.getCss();

    expect(h.calls.map((call) => call.route)).toEqual([
      `${CANOPY}/v1/identity/auth/config`,
      `${CANOPY}/v1/identity/auth/config/text`,
      `${CANOPY}/v1/identity/auth/config/css`,
    ]);
    expect(
      h.calls.every(
        (call) =>
          new URL(call.url).searchParams.get("publishable_key") === KEY &&
          call.credentials === undefined,
      ),
    ).toBe(true);
    expect(h.client.publicBaseUrl).toBe(CANOPY);
    expect(h.client.baseUrl).toBe(PROXY);
  });

  it("sends the language straight to Canopy on a social or SSO start, past the page's server", () => {
    const h = serverHeld();

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/sign-in",
      language: "fr",
    });
    h.client.signInWithSso({
      connectionId: "conn-1",
      type: "saml",
      returnUrl: "https://app.acme.test/sign-in",
      language: "fr",
    });

    const starts = h.navigations.map((navigation) => new URL(navigation));

    expect(starts.map((start) => start.origin)).toEqual([CANOPY, CANOPY]);
    expect(starts.map((start) => start.searchParams.get("language"))).toEqual([
      "fr",
      "fr",
    ]);
  });

  it("sends the browser to Canopy for social and SSO, and redeems the return through the page's server", async () => {
    const h = serverHeld();

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/sign-in",
      returnTo: "/reports",
    });
    h.client.signInWithSso({
      connectionId: "conn-1",
      type: "oidc",
      returnUrl: "https://app.acme.test/sign-in",
    });

    const social = new URL(h.navigations[0] as string);
    const sso = new URL(h.navigations[1] as string);

    expect(social.origin + social.pathname).toBe(
      `${CANOPY}/v1/identity/auth/social/google/start`,
    );
    expect(sso.origin + sso.pathname).toBe(
      `${CANOPY}/v1/identity/auth/sso/oidc/conn-1/start`,
    );

    const state = social.searchParams.get("state");
    const result = await h.client.start({
      url: `https://app.acme.test/sign-in?sso_token=sso-1&state=${state}`,
    });

    expect(result).toMatchObject({
      status: "signed-in",
      identity: IDENTITY,
      returnTo: "/reports",
    });
    expect(h.calls.map((call) => call.url)).toEqual([
      `${PROXY}/v1/identity/auth/sso/authenticate`,
    ]);
    expect(() => h.client.getClaims()).toThrow(SERVER_HELD_SESSION);
  });
});

describe("publicBaseUrl in the browser's own session", () => {
  it("sends the public reads and the starts there, and every other call to the base URL", async () => {
    const h = harness({}, { publicBaseUrl: "https://public.acme.test" });

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
    });
    // The stand-in answers only the base URL, so the read is refused.
    await expect(h.client.getConfig()).rejects.toBeInstanceOf(CanopyAuthError);
    await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "correct horse",
    });

    expect(new URL(h.navigations[0] as string).origin).toBe(
      "https://public.acme.test",
    );
    expect(h.calls.map((call) => new URL(call.url).origin)).toEqual([
      "https://public.acme.test",
      BASE,
    ]);
    expect(await h.client.getAccessToken()).toMatch(/\./);
  });
});

describe("the account calls", () => {
  const bytes = (text: string) => new TextEncoder().encode(text).buffer;
  const b64 = (text: string) => Buffer.from(text).toString("base64url");
  const PROOF = "step-up-proof-1";
  const PROFILE = {
    id: IDENTITY.id,
    email: IDENTITY.email,
    first_name: "Ada",
    last_name: "Lovelace",
    avatar_url: null,
    email_verified: true,
    has_password: true,
    email_managed_by_sso: false,
    name_managed: false,
    version: 4,
    created_at: "2026-01-01T00:00:00.000Z",
  };
  const FACTOR = {
    id: "factor-1",
    type: "webauthn",
    label: "YubiKey",
    enrolled_at: "2026-01-01T00:00:00.000Z",
    last_used_at: null,
    webauthn_rp_id: "acme.test",
    second_factor: true,
  };
  const ENROLLED = {
    factor: FACTOR,
    recovery_codes: null,
    recovery_codes_generation: null,
  };
  const PAGE = {
    items: [
      {
        id: "session-1",
        ip_address: null,
        user_agent: null,
        is_current: true,
        created_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
    ],
    pagination: {
      page: 2,
      take: 50,
      item_count: 51,
      page_count: 2,
      has_previous_page: true,
      has_next_page: false,
    },
  };
  const ATTESTATION = {
    id: b64("key-1"),
    rawId: b64("key-1"),
    type: "public-key",
    response: {
      clientDataJSON: b64("client-data"),
      attestationObject: b64("attestation"),
      transports: ["usb"],
    },
    clientExtensionResults: {},
  };
  const ASSERTION = {
    id: b64("cred-1"),
    rawId: b64("cred-1"),
    type: "public-key",
    response: {
      clientDataJSON: b64("client-data"),
      authenticatorData: b64("auth-data"),
      signature: b64("signature"),
    },
    clientExtensionResults: {},
  };

  const proofExpiry = () => new Date(NOW + 300_000).toISOString();
  const stepUpAnswer = () =>
    json({ data: { step_up_token: PROOF, expires_at: proofExpiry() } });
  const noContent = () => new Response(null, { status: 204 });
  const message = () => json({ data: { message: "ok" } });
  const creationOptions = () =>
    json({
      data: {
        enrollment_token: "enroll-1",
        options: {
          rp: { name: "Acme" },
          user: { id: b64("user-1"), name: "ada", displayName: "Ada" },
          challenge: b64("challenge"),
          pubKeyCredParams: [{ alg: -7, type: "public-key" }],
        },
      },
    });

  function webAuthn() {
    return {
      get: vi.fn(() =>
        Promise.resolve({
          id: b64("cred-1"),
          rawId: bytes("cred-1"),
          type: "public-key",
          response: {
            clientDataJSON: bytes("client-data"),
            authenticatorData: bytes("auth-data"),
            signature: bytes("signature"),
            userHandle: null,
          },
          getClientExtensionResults: () => ({}),
        }),
      ),
      create: vi.fn(() =>
        Promise.resolve({
          id: b64("key-1"),
          rawId: bytes("key-1"),
          type: "public-key",
          authenticatorAttachment: null,
          response: {
            clientDataJSON: bytes("client-data"),
            attestationObject: bytes("attestation"),
            getTransports: () => ["usb"],
          },
          getClientExtensionResults: () => ({}),
        }),
      ),
    };
  }

  interface Sent {
    route: string;
    method: string;
    body?: unknown;
    query?: Record<string, string>;
    /** The access token rides as the bearer. Default true. */
    bearer?: boolean;
    /** The step-up proof rides in `x-mfa-step-up-token`. */
    stepUp?: boolean;
    ifMatch?: string;
    credentials?: "include";
  }

  interface Case {
    name: string;
    call: (client: CanopyDirectClient) => Promise<unknown>;
    answers: Routes;
    sends: Sent[];
    returns?: unknown;
  }

  const ACCEPTED = {
    intent: "grant",
    app_name: "Ledger",
    organization_name: "Northwind",
    node_name: null,
    role_name: "Agent",
    effective_from: null,
    already_member: false,
  };

  const CASES: Case[] = [
    {
      name: "getProfile",
      call: (c) => c.getProfile(),
      answers: { me: () => json({ data: PROFILE }) },
      sends: [{ route: "me", method: "GET" }],
      returns: PROFILE,
    },
    {
      name: "updateProfile",
      call: (c) =>
        c.updateProfile({ firstName: "Ada", lastName: "King", version: 4 }),
      answers: { me: () => json({ data: { ...PROFILE, version: 5 } }) },
      sends: [
        {
          route: "me",
          method: "PATCH",
          body: { first_name: "Ada", last_name: "King" },
          ifMatch: "4",
        },
      ],
      returns: { ...PROFILE, version: 5 },
    },
    {
      name: "getSecurity",
      call: (c) => c.getSecurity(),
      answers: {
        "me/security": () => json({ data: { step_up_proofs: ["totp"] } }),
      },
      sends: [{ route: "me/security", method: "GET" }],
      returns: { step_up_proofs: ["totp"] },
    },
    {
      name: "changePassword",
      call: (c) =>
        c.changePassword({
          currentPassword: "old one",
          newPassword: "new one",
        }),
      answers: { "change-password": message },
      sends: [
        {
          route: "change-password",
          method: "POST",
          body: { current_password: "old one", new_password: "new one" },
          stepUp: true,
        },
      ],
    },
    {
      name: "setPassword",
      call: (c) => c.setPassword("a first one"),
      answers: { "set-password": message },
      sends: [
        {
          route: "set-password",
          method: "POST",
          body: { new_password: "a first one" },
          stepUp: true,
        },
      ],
    },
    {
      name: "requestEmailChange",
      call: (c) =>
        c.requestEmailChange({
          newEmail: "ada@new.test",
          currentPassword: "old one",
        }),
      answers: { "change-email": message },
      sends: [
        {
          route: "change-email",
          method: "POST",
          body: { new_email: "ada@new.test", current_password: "old one" },
          stepUp: true,
        },
      ],
    },
    {
      name: "confirmEmailChange",
      call: (c) => c.confirmEmailChange("123456"),
      answers: { "change-email/confirm": message },
      sends: [
        {
          route: "change-email/confirm",
          method: "POST",
          body: { code: "123456" },
        },
      ],
    },
    {
      name: "listSessions",
      call: (c) => c.listSessions({ page: 2, take: 50 }),
      answers: { sessions: () => json(PAGE) },
      sends: [
        {
          route: "sessions",
          method: "GET",
          query: { page: "2", take: "50" },
        },
      ],
      returns: PAGE,
    },
    {
      name: "revokeSession",
      call: (c) => c.revokeSession("session 2?"),
      answers: { "sessions/session%202%3F": noContent },
      sends: [{ route: "sessions/session%202%3F", method: "DELETE" }],
    },
    {
      name: "revokeOtherSessions",
      call: (c) => c.revokeOtherSessions(),
      answers: {
        "sessions/revoke-others": () => json({ data: { revoked_count: 2 } }),
      },
      sends: [{ route: "sessions/revoke-others", method: "POST", body: {} }],
      returns: { revoked_count: 2 },
    },
    {
      name: "revokeAllSessions",
      call: (c) => c.revokeAllSessions(),
      answers: { "sessions/revoke-all": noContent },
      sends: [
        {
          route: "sessions/revoke-all",
          method: "POST",
          body: {},
          credentials: "include",
        },
      ],
    },
    {
      name: "listMfaFactors",
      call: (c) => c.listMfaFactors(),
      answers: {
        "mfa/factors": () => json({ items: [{ ...FACTOR, allowed: true }] }),
      },
      sends: [{ route: "mfa/factors", method: "GET" }],
      returns: [{ ...FACTOR, allowed: true }],
    },
    {
      name: "startTotpEnrollment",
      call: (c) => c.startTotpEnrollment(),
      answers: {
        "mfa/totp/enroll/start": () =>
          json({
            data: {
              enrollment_token: "enroll-1",
              otpauth_uri: "otpauth://totp/x",
              manual_entry_key: "ABC",
            },
          }),
      },
      sends: [
        {
          route: "mfa/totp/enroll/start",
          method: "POST",
          body: {},
          stepUp: true,
        },
      ],
      returns: {
        enrollment_token: "enroll-1",
        otpauth_uri: "otpauth://totp/x",
        manual_entry_key: "ABC",
      },
    },
    {
      name: "verifyTotpEnrollment",
      call: (c) =>
        c.verifyTotpEnrollment({
          enrollmentToken: "enroll-1",
          code: "123456",
          label: "Phone",
        }),
      answers: {
        "mfa/totp/enroll/verify": () =>
          json({
            data: {
              factor: { ...FACTOR, type: "totp" },
              recovery_codes: ["code-1"],
              recovery_codes_generation: 1,
            },
          }),
      },
      sends: [
        {
          route: "mfa/totp/enroll/verify",
          method: "POST",
          body: {
            enrollment_token: "enroll-1",
            code: "123456",
            label: "Phone",
          },
        },
      ],
      returns: {
        factor: { ...FACTOR, type: "totp" },
        recovery_codes: ["code-1"],
        recovery_codes_generation: 1,
      },
    },
    {
      name: "addSecurityKey",
      call: (c) => c.addSecurityKey({ label: "YubiKey" }),
      answers: {
        "mfa/webauthn/enroll/options": creationOptions,
        "mfa/webauthn/enroll/verify": () => json({ data: ENROLLED }),
      },
      sends: [
        {
          route: "mfa/webauthn/enroll/options",
          method: "POST",
          body: { use: "second_factor" },
          stepUp: true,
        },
        {
          route: "mfa/webauthn/enroll/verify",
          method: "POST",
          body: {
            enrollment_token: "enroll-1",
            response: ATTESTATION,
            label: "YubiKey",
          },
        },
      ],
      returns: ENROLLED,
    },
    {
      name: "addSignInPasskey",
      call: (c) => c.addSignInPasskey({ label: "MacBook" }),
      answers: {
        "mfa/webauthn/enroll/options": creationOptions,
        "mfa/webauthn/enroll/verify": () => json({ data: ENROLLED }),
      },
      sends: [
        {
          route: "mfa/webauthn/enroll/options",
          method: "POST",
          body: { use: "sign_in" },
          stepUp: true,
        },
        {
          route: "mfa/webauthn/enroll/verify",
          method: "POST",
          body: {
            enrollment_token: "enroll-1",
            response: ATTESTATION,
            label: "MacBook",
          },
        },
      ],
      returns: ENROLLED,
    },
    {
      name: "removeMfaFactor",
      call: (c) => c.removeMfaFactor("factor-1"),
      answers: { "mfa/factors/factor-1": noContent },
      sends: [
        { route: "mfa/factors/factor-1", method: "DELETE", stepUp: true },
      ],
    },
    {
      name: "regenerateRecoveryCodes",
      call: (c) => c.regenerateRecoveryCodes(),
      answers: {
        "mfa/recovery-codes/regenerate": () =>
          json({
            data: { recovery_codes: ["a", "b"], recovery_codes_generation: 3 },
          }),
      },
      sends: [
        {
          route: "mfa/recovery-codes/regenerate",
          method: "POST",
          body: {},
          stepUp: true,
        },
      ],
      returns: { recovery_codes: ["a", "b"], recovery_codes_generation: 3 },
    },
    {
      name: "listTrustedDevices",
      call: (c) => c.listTrustedDevices(),
      answers: { "mfa/trusted-devices": () => json({ items: [] }) },
      sends: [{ route: "mfa/trusted-devices", method: "GET" }],
      returns: [],
    },
    {
      name: "revokeTrustedDevice",
      call: (c) => c.revokeTrustedDevice("device-1"),
      answers: { "mfa/trusted-devices/device-1": noContent },
      sends: [{ route: "mfa/trusted-devices/device-1", method: "DELETE" }],
    },
    {
      name: "revokeAllTrustedDevices",
      call: (c) => c.revokeAllTrustedDevices(),
      answers: { "mfa/trusted-devices": noContent },
      sends: [
        {
          route: "mfa/trusted-devices",
          method: "DELETE",
          credentials: "include",
        },
      ],
    },
    {
      name: "stepUpWithTotp",
      call: (c) => c.stepUpWithTotp("123456"),
      answers: {},
      sends: [
        {
          route: "mfa/step-up",
          method: "POST",
          body: { factor: "totp", code: "123456" },
        },
      ],
      returns: { expires_at: new Date(NOW + 300_000).toISOString() },
    },
    {
      name: "stepUpWithRecoveryCode",
      call: (c) => c.stepUpWithRecoveryCode("abcd-efgh"),
      answers: {},
      sends: [
        {
          route: "mfa/step-up",
          method: "POST",
          body: { factor: "recovery_code", code: "abcd-efgh" },
        },
      ],
    },
    {
      name: "stepUpWithPassword",
      call: (c) => c.stepUpWithPassword("old one"),
      answers: {},
      sends: [
        {
          route: "mfa/step-up",
          method: "POST",
          body: { factor: "password", password: "old one" },
        },
      ],
    },
    {
      name: "sendStepUpEmailCode",
      call: (c) => c.sendStepUpEmailCode(),
      answers: { "mfa/step-up/email": noContent },
      sends: [{ route: "mfa/step-up/email", method: "POST", body: {} }],
    },
    {
      name: "stepUpWithEmailCode",
      call: (c) => c.stepUpWithEmailCode("12345678"),
      answers: {},
      sends: [
        {
          route: "mfa/step-up",
          method: "POST",
          body: { factor: "email_code", code: "12345678" },
        },
      ],
    },
    {
      name: "stepUpWithPasskey",
      call: (c) => c.stepUpWithPasskey(),
      answers: {
        "mfa/step-up/webauthn/options": () =>
          json({
            data: {
              transit_token: "transit-1",
              options: { challenge: b64("challenge") },
            },
          }),
        "mfa/step-up/webauthn/verify": stepUpAnswer,
      },
      sends: [
        { route: "mfa/step-up/webauthn/options", method: "POST", body: {} },
        {
          route: "mfa/step-up/webauthn/verify",
          method: "POST",
          body: { transit_token: "transit-1", response: ASSERTION },
        },
      ],
      returns: { expires_at: new Date(NOW + 300_000).toISOString() },
    },
    {
      name: "listLinkedAccounts",
      call: (c) => c.listLinkedAccounts(),
      answers: { "social-links": () => json({ items: [] }) },
      sends: [{ route: "social-links", method: "GET" }],
      returns: [],
    },
    {
      name: "linkSocialAccount",
      call: (c) =>
        c.linkSocialAccount("google", {
          returnUrl: "https://app.acme.test/account",
          currentPassword: "old one",
        }),
      answers: {
        "social-links/google/start": () =>
          json({ data: { authorization_url: "https://accounts.test/auth" } }),
      },
      sends: [
        {
          route: "social-links/google/start",
          method: "POST",
          body: {
            return_url: "https://app.acme.test/account",
            state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as unknown,
            current_password: "old one",
          },
          stepUp: true,
        },
      ],
    },
    {
      name: "unlinkSocialAccount",
      call: (c) =>
        c.unlinkSocialAccount("link-1", { currentPassword: "old one" }),
      answers: { "social-links/link-1": noContent },
      sends: [
        {
          route: "social-links/link-1",
          method: "DELETE",
          body: { current_password: "old one" },
          stepUp: true,
        },
      ],
    },
    {
      name: "getInvitation",
      call: (c) => c.getInvitation("invite-1"),
      answers: {
        "invite-info": () =>
          json({ data: { intent: "grant", signed_in_as_invitee: true } }),
      },
      // The person signed in here goes with it, so the answer says whether
      // they are the invitee.
      sends: [
        { route: "invite-info", method: "POST", body: { token: "invite-1" } },
      ],
      returns: { intent: "grant", signed_in_as_invitee: true },
    },
    {
      name: "acceptInvitation",
      call: (c) => c.acceptInvitation({ token: "invite-1" }),
      answers: { "accept-invite": () => json({ data: ACCEPTED }) },
      sends: [
        { route: "accept-invite", method: "POST", body: { token: "invite-1" } },
      ],
      returns: ACCEPTED,
    },
    {
      name: "checkEmailVerificationLink",
      call: (c) => c.checkEmailVerificationLink("link-token"),
      answers: {
        "verify-email/check": () => json({ data: { state: "expired" } }),
      },
      sends: [
        {
          route: "verify-email/check",
          method: "POST",
          body: { token: "link-token" },
          bearer: false,
        },
      ],
      returns: "expired",
    },
    {
      name: "checkPasswordResetLink",
      call: (c) => c.checkPasswordResetLink("link-token"),
      answers: {
        "reset-password/check": () => json({ data: { state: "used" } }),
      },
      sends: [
        {
          route: "reset-password/check",
          method: "POST",
          body: { token: "link-token" },
          bearer: false,
        },
      ],
      returns: "used",
    },
    {
      name: "resendVerificationLink",
      call: (c) => c.resendVerificationLink("link-token", { language: "fr" }),
      answers: { "verify-email/resend-link": message },
      sends: [
        {
          route: "verify-email/resend-link",
          method: "POST",
          body: { publishable_key: KEY, token: "link-token", language: "fr" },
          bearer: false,
        },
      ],
    },
    {
      name: "switchOrganization",
      call: (c) => c.switchOrganization("org-2"),
      answers: {},
      sends: [
        {
          route: "switch-organization",
          method: "POST",
          body: { org_id: "org-2" },
          bearer: false,
          credentials: "include",
        },
      ],
    },
  ];

  /** Signed in, with a step-up proof held, and the calls so far set aside. */
  async function signedInWithProof(
    answers: Routes,
    overrides: Partial<CanopyDirectClientOptions> = {},
  ) {
    const h = harness(
      {
        "mfa/step-up": stepUpAnswer,
        "switch-organization": () => h.session({ org_id: "org-2" }),
        ...answers,
      },
      { webAuthn: webAuthn(), ...overrides },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await h.client.stepUpWithTotp("000000");

    return { ...h, before: h.calls.length };
  }

  it.each(CASES)(
    "$name sends exactly its request, and the proof only where the API reads it",
    async (testCase) => {
      const h = await signedInWithProof(testCase.answers);
      const token = await h.client.getAccessToken();
      const result = await testCase.call(h.client);
      const sent = h.calls.slice(h.before);

      expect(sent).toHaveLength(testCase.sends.length);

      testCase.sends.forEach((expected, index) => {
        const call = sent[index] as Call;
        const url = new URL(call.url);

        expect(call.route).toBe(expected.route);
        expect(url.origin + url.pathname).toBe(
          `${BASE}/v1/identity/auth/${expected.route}`,
        );
        expect(call.method).toBe(expected.method);
        expect(call.body).toEqual(expected.body);
        expect(Object.fromEntries(url.searchParams)).toEqual(
          expected.query ?? {},
        );
        expect(call.headers.get("authorization")).toBe(
          expected.bearer === false ? null : `Bearer ${token}`,
        );
        expect(call.headers.get("x-mfa-step-up-token")).toBe(
          expected.stepUp ? PROOF : null,
        );
        expect(call.headers.get("if-match")).toBe(expected.ifMatch ?? null);
        expect(call.credentials).toBe(expected.credentials);
      });

      if ("returns" in testCase) {
        expect(result).toEqual(testCase.returns);
      }
    },
  );

  it.each(CASES)("$name throws the API's refusal", async (testCase) => {
    const refused = () => refusal("account.refused", 403);
    const h = harness(
      Object.fromEntries(
        [...Object.keys(testCase.answers), testCase.sends[0]?.route ?? ""].map(
          (route) => [route, refused],
        ),
      ),
      { webAuthn: webAuthn() },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    const before = h.calls.length;

    await expect(testCase.call(h.client)).rejects.toMatchObject({
      code: "account.refused",
      status: 403,
    });
    expect(h.calls.slice(before)).toHaveLength(1);
    expect(h.client.isSignedIn()).toBe(true);
    expect(h.navigations).toHaveLength(0);
  });

  it("refuses the calls that need a session while nobody is signed in, sending nothing", async () => {
    const h = harness({}, { webAuthn: webAuthn() });

    await expect(h.client.getProfile()).rejects.toMatchObject({
      code: "login_required",
    });
    await expect(h.client.stepUpWithTotp("123456")).rejects.toMatchObject({
      code: "login_required",
    });
    await expect(h.client.switchOrganization("org-2")).rejects.toMatchObject({
      code: "login_required",
    });
    expect(h.calls).toHaveLength(0);
  });

  describe("the identity held", () => {
    it("changes the answers alone, at the version read, taking one away with null", async () => {
      const h = await signedInWithProof({
        me: () => json({ data: { ...PROFILE, version: 5 } }),
      });

      await h.client.updateProfile({
        profile: { team: "Ops", bio: null },
        version: 4,
      });

      const [sent] = h.calls.slice(h.before);

      expect(sent?.method).toBe("PATCH");
      expect(sent?.body).toEqual({ profile: { team: "Ops", bio: null } });
      expect(sent?.headers.get("if-match")).toBe("4");
    });

    it("follows a rename, and tells listeners once, with no request of its own", async () => {
      const h = await signedInWithProof({
        me: () => json({ data: { ...PROFILE, last_name: "King", version: 5 } }),
      });
      const listener = vi.fn();

      h.client.subscribe(listener);

      await h.client.updateProfile({
        firstName: "Ada",
        lastName: "King",
        version: 4,
      });

      expect(h.calls.slice(h.before)).toHaveLength(1);
      expect(h.client.getIdentity()).toEqual({
        ...IDENTITY,
        last_name: "King",
      });
      expect(h.client.getSnapshot().identity).toEqual({
        ...IDENTITY,
        last_name: "King",
      });
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it("follows the address a profile read answers with after an email change", async () => {
      const h = await signedInWithProof({
        me: () => json({ data: { ...PROFILE, email: "ada@new.test" } }),
      });

      await h.client.getProfile();

      expect(h.client.getIdentity()).toEqual({
        ...IDENTITY,
        email: "ada@new.test",
      });
      expect(h.client.isSignedIn()).toBe(true);
    });

    it("tells nobody when a profile read answers what is already held", async () => {
      const h = await signedInWithProof({ me: () => json({ data: PROFILE }) });
      const listener = vi.fn();

      h.client.subscribe(listener);

      await h.client.getProfile();

      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe("the step-up proof", () => {
    it("is attached until it expires, then dropped, checked only when a call is made", async () => {
      const h = await signedInWithProof({ "change-password": message });
      const change = () =>
        h.client.changePassword({ currentPassword: "a", newPassword: "b" });

      expect(h.client.hasStepUp()).toBe(true);

      await change();
      h.advance(299);
      await change();
      h.advance(1);

      expect(h.client.hasStepUp()).toBe(false);

      await change();

      expect(
        h.calls
          .slice(h.before)
          .map((call) => call.headers.get("x-mfa-step-up-token")),
      ).toEqual([PROOF, PROOF, null]);
    });

    it("is dropped by clearStepUp, which sends nothing", async () => {
      const h = await signedInWithProof({ "change-password": message });
      const sent = h.calls.length;

      h.client.clearStepUp();

      expect(h.client.hasStepUp()).toBe(false);
      expect(h.calls).toHaveLength(sent);

      await h.client.changePassword({ currentPassword: "a", newPassword: "b" });

      expect(h.calls.at(-1)?.headers.get("x-mfa-step-up-token")).toBeNull();
    });

    it("is gone after sign-out, and after a new sign-in", async () => {
      const h = await signedInWithProof({ "change-password": message });

      await h.client.signOut();

      expect(h.client.hasStepUp()).toBe(false);

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      await h.client.changePassword({ currentPassword: "a", newPassword: "b" });

      expect(h.calls.at(-1)?.headers.get("x-mfa-step-up-token")).toBeNull();
    });

    it("is gone when the session ends on a refused refresh", async () => {
      const h = await signedInWithProof({
        refresh: () => refusal("auth.invalid_refresh_token", 401),
      });

      await expect(h.client.refresh()).rejects.toBeInstanceOf(CanopyAuthError);
      expect(h.client.hasStepUp()).toBe(false);
    });

    it("is never written to sessionStorage or localStorage", async () => {
      const session = new MemoryStorage();
      const local = new MemoryStorage();

      vi.stubGlobal("sessionStorage", session);
      vi.stubGlobal("localStorage", local);

      const h = harness({
        "mfa/step-up": stepUpAnswer,
        "social-links/google/start": () =>
          json({ data: { authorization_url: "https://accounts.test/auth" } }),
      });
      // No `storage` option: the client reads the global `sessionStorage`.
      const client = createCanopyDirectClient({
        publishableKey: KEY,
        baseUrl: BASE,
        navigate: () => undefined,
        fetch: h.fetch,
        now: () => NOW,
      });

      await client.signInWithPassword({ email: IDENTITY.email, password: "x" });
      await client.stepUpWithTotp("123456");
      await client.linkSocialAccount("google", {
        returnUrl: "https://app.acme.test/account",
      });

      const written = JSON.stringify([...session.written, ...local.written]);

      expect(session.written).toHaveLength(1);
      expect(local.written).toHaveLength(0);
      expect(written).not.toContain(PROOF);
      expect(h.calls.at(-1)?.headers.get("x-mfa-step-up-token")).toBe(PROOF);
    });
  });

  it("ends the local session when every session is revoked, and calls onSessionEnd once", async () => {
    const ended: CanopyAuthError[] = [];
    const h = await signedInWithProof(
      { "sessions/revoke-all": noContent },
      { onSessionEnd: (error) => ended.push(error) },
    );

    await h.client.revokeAllSessions();

    expect(ended).toHaveLength(1);
    expect(ended[0]?.code).toBe("session_revoked");
    expect(h.client.isSignedIn()).toBe(false);
    expect(h.client.hasStepUp()).toBe(false);
    expect(h.client.getSnapshot()).toMatchObject({
      status: "signed-out",
      error: { code: "session_revoked" },
    });
    expect(await h.client.getAccessToken()).toBeNull();
    expect(h.calls.slice(h.before).map((call) => call.route)).toEqual([
      "sessions/revoke-all",
    ]);
  });

  it("keeps the session when ending every session is refused", async () => {
    const h = await signedInWithProof({
      "sessions/revoke-all": () => refusal("request.rate_limited", 429),
    });

    await expect(h.client.revokeAllSessions()).rejects.toBeInstanceOf(
      CanopyAuthError,
    );
    expect(h.client.isSignedIn()).toBe(true);
  });

  describe("switchOrganization", () => {
    it("keeps the new token, drops what was held for the old one, and the proof", async () => {
      const h = await signedInWithProof({});
      const before = await h.client.getAccessToken();

      const step = await h.client.switchOrganization("org-2");

      expect(step).toMatchObject({ status: "signed-in", identity: IDENTITY });
      expect(await h.client.getAccessToken()).not.toBe(before);
      expect(h.client.getClaims()?.org_id).toBe("org-2");
      expect(h.client.hasStepUp()).toBe(false);
    });

    it("answers a second factor the organization asks for, keeping the session", async () => {
      const h = await signedInWithProof({
        "switch-organization": () =>
          json({
            data: {
              requires_mfa_challenge: true,
              expires_in: 0,
              mfa_challenge: {
                challenge_token: "challenge-1",
                available_factors: ["totp"],
                expires_at: "2027-01-01T00:00:00.000Z",
              },
            },
          }),
      });

      const step = await h.client.switchOrganization("org-2");

      expect(step).toEqual({
        status: "mfa-required",
        challengeToken: "challenge-1",
        factors: ["totp"],
        expiresAt: "2027-01-01T00:00:00.000Z",
        identity: IDENTITY,
      });
      expect(h.client.isSignedIn()).toBe(true);
    });
  });

  describe("a social account link's return", () => {
    const LINKED = {
      id: "link-1",
      label: "Google",
      slug: "google",
      kind: "google",
      method: "social",
      email: "ada@gmail.test",
      linked_at: "2026-12-01T00:00:00.000Z",
      last_used_at: null,
    };

    async function linkStarted(returnTo?: string) {
      const h = await signedInWithProof({
        "social-links/google/start": () =>
          json({ data: { authorization_url: "https://accounts.test/auth" } }),
        "social-links/complete": () => json({ data: LINKED }),
      });

      await h.client.linkSocialAccount("google", {
        returnUrl: "https://app.acme.test/account",
        ...(returnTo === undefined ? {} : { returnTo }),
      });

      const state = h.calls.at(-1)?.body?.["state"] as string;

      return { ...h, state };
    }

    /** The page the provider sends the browser back to, as a fresh load would find it. */
    function freshPage(
      h: Awaited<ReturnType<typeof linkStarted>>,
      routes: Routes = {},
    ) {
      return harness(
        { "social-links/complete": () => json({ data: LINKED }), ...routes },
        { storage: h.storage },
      );
    }

    it("sends the browser to the provider, then restores the session and claims the link_code once with its bearer", async () => {
      const h = await linkStarted("/settings");

      expect(h.navigations).toEqual(["https://accounts.test/auth"]);

      let cleanedFirst = false;
      const page = freshPage(h, {
        "social-links/complete": () => {
          cleanedFirst = page.replaced.length === 1;

          return json({ data: LINKED });
        },
      });
      const result = await page.client.start({
        url: `https://app.acme.test/account?tab=2&link_code=code-1&state=${h.state}`,
      });
      const claim = page.calls.at(-1) as Call;

      expect(result).toEqual({
        status: "linked",
        provider: "google",
        returnTo: "/settings",
      });
      expect(page.routesCalled()).toEqual(["refresh", "social-links/complete"]);
      expect(claim.method).toBe("POST");
      expect(claim.body).toEqual({ link_code: "code-1" });
      expect(claim.headers.get("authorization")).toBe(
        `Bearer ${await page.client.getAccessToken()}`,
      );
      expect(cleanedFirst).toBe(true);
      expect(page.replaced).toEqual(["https://app.acme.test/account?tab=2"]);
      expect(page.client.isSignedIn()).toBe(true);
      expect(h.storage.items.size).toBe(0);
    });

    it("claims nothing again on a reload, cleaned or with the return still in the address", async () => {
      const h = await linkStarted();
      const url = `https://app.acme.test/account?link_code=code-1&state=${h.state}`;
      const page = freshPage(h);

      await page.client.start({ url });

      const cleaned = freshPage(h);
      const reloaded = await cleaned.client.start({
        url: page.replaced[0] as string,
      });
      const replayed = freshPage(h);
      const again = await replayed.client.start({ url });

      expect(reloaded).toMatchObject({ status: "signed-in" });
      expect(cleaned.routesCalled()).toEqual(["refresh"]);
      expect(again).toMatchObject({
        status: "error",
        error: { code: "state_mismatch" },
      });
      expect(replayed.routesCalled()).toEqual(["refresh"]);
      expect(
        [...page.calls, ...cleaned.calls, ...replayed.calls].filter(
          (call) => call.route === "social-links/complete",
        ),
      ).toHaveLength(1);
    });

    it("claims it with the session already in memory, sending no refresh", async () => {
      const h = await linkStarted();
      const before = h.calls.length;

      const result = await h.client.handleRedirect(
        `https://app.acme.test/account?link_code=code-1&state=${h.state}`,
      );

      expect(result).toMatchObject({ status: "linked", provider: "google" });
      expect(h.calls.slice(before).map((call) => call.route)).toEqual([
        "social-links/complete",
      ]);
    });

    it("names the provider it was started for when the answer names none", async () => {
      const h = await linkStarted();
      const page = freshPage(h, {
        "social-links/complete": () =>
          json({ data: { ...LINKED, slug: null, kind: null } }),
      });

      const result = await page.client.start({
        url: `https://app.acme.test/account?link_code=code-1&state=${h.state}`,
      });

      expect(result).toMatchObject({ status: "linked", provider: "google" });
    });

    it.each([
      ["social.link_code_invalid", 400],
      ["social.link_code_not_yours", 403],
      ["social.provider_not_enabled", 403],
      ["social.identity_sso_managed", 403],
      ["social.link_not_found", 404],
      ["social.link_taken", 409],
      ["social.provider_already_linked", 409],
    ])(
      "answers %s as an error naming the provider, still signed in",
      async (code, status) => {
        const h = await linkStarted("/settings");
        const page = freshPage(h, {
          "social-links/complete": () => refusal(code, status),
        });

        const result = await page.client.start({
          url: `https://app.acme.test/account?link_code=code-1&state=${h.state}`,
        });

        expect(result).toMatchObject({
          status: "error",
          error: { code, status },
          returnTo: "/settings",
          provider: "google",
        });
        expect(page.routesCalled()).toEqual([
          "refresh",
          "social-links/complete",
        ]);
        expect(page.client.isSignedIn()).toBe(true);
      },
    );

    it("sends nothing and answers login_required when nobody is signed in any more", async () => {
      const h = await linkStarted();
      const page = freshPage(h, {
        refresh: () => refusal("auth.invalid_refresh_token", 401),
      });

      const result = await page.client.start({
        url: `https://app.acme.test/account?link_code=code-1&state=${h.state}`,
      });

      expect(result).toMatchObject({
        status: "error",
        error: { code: "login_required" },
        provider: "google",
      });
      expect(page.routesCalled()).toEqual(["refresh"]);
      expect(page.client.getSnapshot().status).toBe("signed-out");
    });

    it("does not report a claim answered after sign-out as linked", async () => {
      const h = await linkStarted();
      let answer: () => void = () => undefined;

      const page = freshPage(h, {
        "social-links/complete": () =>
          new Promise<Response>((resolve) => {
            answer = () => resolve(json({ data: LINKED }));
          }),
      });
      const result = page.client.start({
        url: `https://app.acme.test/account?link_code=code-1&state=${h.state}`,
      });

      await vi.waitFor(() => {
        expect(page.routesCalled()).toContain("social-links/complete");
      });
      await page.client.signOut();
      answer();

      expect(await result).toMatchObject({
        status: "error",
        error: { code: "session_changed" },
        provider: "google",
      });
      expect(page.client.getSnapshot().status).toBe("signed-out");
    });

    it("reports the error a link's return carries, naming the provider it was started for", async () => {
      const h = await linkStarted();
      const before = h.calls.length;

      const result = await h.client.handleRedirect(
        `https://app.acme.test/account?error=social.provider_account_in_use&state=${h.state}`,
      );

      expect(result).toMatchObject({
        status: "error",
        error: { code: "social.provider_account_in_use" },
        provider: "google",
      });
      expect(h.calls).toHaveLength(before);
      expect(h.client.isSignedIn()).toBe(true);
    });

    it("refuses a link return with a state this browser did not start", async () => {
      const h = await linkStarted();
      const before = h.calls.length;

      const result = await h.client.handleRedirect(
        "https://app.acme.test/account?link_code=code-1&state=forged",
      );
      const page = freshPage(h);
      const fresh = await page.client.start({
        url: "https://app.acme.test/account?link_code=code-1&state=forged",
      });

      expect(result).toMatchObject({
        status: "error",
        error: { code: "state_mismatch" },
      });
      expect(fresh).toMatchObject({ error: { code: "state_mismatch" } });
      expect(h.calls).toHaveLength(before);
      // The session is restored as on any page load; the code goes nowhere.
      expect(page.routesCalled()).toEqual(["refresh"]);
      expect(page.client.isSignedIn()).toBe(true);
    });

    it("refuses a sign-in's state on a link return, and a link's state on a sign-in return", async () => {
      const h = await linkStarted();

      h.client.signInWithSocial("google", {
        returnUrl: "https://app.acme.test/return",
      });

      const signInState = new URL(
        h.navigations.at(-1) as string,
      ).searchParams.get("state");
      const before = h.calls.length;
      const asLink = await h.client.handleRedirect(
        `https://app.acme.test/account?link_code=code-1&state=${signInState}`,
      );
      const asSignIn = await h.client.handleRedirect(
        `https://app.acme.test/return?sso_token=sso-1&state=${h.state}`,
      );

      expect(asLink).toMatchObject({ error: { code: "state_mismatch" } });
      expect(asSignIn).toMatchObject({ error: { code: "state_mismatch" } });
      expect(h.calls).toHaveLength(before);
    });
  });

  describe("organization and language", () => {
    it("sends the organization on the emailed-code sign-in and on a social or SSO return", async () => {
      const h = harness({
        "login/email-otp/verify": () => h.session(),
        "sso/authenticate": () => h.session(),
      });

      await h.client.signInWithEmailCode({
        email: IDENTITY.email,
        code: "123456",
        organization: "org-1",
      });
      h.client.signInWithSso({
        connectionId: "conn-1",
        type: "oidc",
        returnUrl: "https://app.acme.test/return",
        organization: "org-2",
      });

      const state = new URL(h.navigations[0] as string).searchParams.get(
        "state",
      );

      await h.client.handleRedirect(
        `https://app.acme.test/return?sso_token=sso-1&state=${state}`,
      );

      expect(h.calls.map((call) => call.body?.["organization"])).toEqual([
        "org-1",
        "org-2",
      ]);
      expect(
        new URL(h.navigations[0] as string).searchParams.has("organization"),
      ).toBe(false);
    });

    it("sends the language on every call that sends an email", async () => {
      const h = harness({
        register: message,
        "login/email-otp/start": message,
        "resend-verification": message,
        "forgot-password": message,
        "forgot-password-code": message,
        "mfa/challenge/email-otp/send": message,
        "verify-email/resend-link": message,
      });

      await h.client.signUp({
        email: "a@b.test",
        password: "long password",
        language: "fr",
      });
      await h.client.requestEmailCode({ email: "a@b.test", language: "fr" });
      await h.client.resendVerificationEmail("a@b.test", { language: "fr" });
      await h.client.requestPasswordReset("a@b.test", { language: "fr" });
      await h.client.requestPasswordResetCode("a@b.test", { language: "fr" });
      await h.client.sendMfaEmailCode("challenge-1", { language: "fr" });
      await h.client.resendVerificationLink("token-1", { language: "fr" });

      expect(h.calls).toHaveLength(7);
      expect(h.calls.every((call) => call.body?.["language"] === "fr")).toBe(
        true,
      );
    });

    it("sends the language on every account call that sends an email", async () => {
      const h = await signedInWithProof({
        "change-email": message,
        "mfa/step-up/email": noContent,
        "mfa/totp/enroll/verify": () => json({ data: ENROLLED }),
        "mfa/webauthn/enroll/options": () =>
          json({
            data: {
              enrollment_token: "enroll-1",
              options: {
                challenge: b64("challenge"),
                rp: { id: "acme.test", name: "Acme" },
                user: { id: b64("user-1"), name: "ada", displayName: "Ada" },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
              },
            },
          }),
        "mfa/webauthn/enroll/verify": () => json({ data: ENROLLED }),
        "mfa/factors/factor-1": noContent,
        "mfa/recovery-codes/regenerate": () =>
          json({
            data: { recovery_codes: ["a"], recovery_codes_generation: 2 },
          }),
        "accept-invite": message,
      });

      await h.client.requestEmailChange({
        newEmail: "ada@new.test",
        language: "fr",
      });
      await h.client.sendStepUpEmailCode({ language: "fr" });
      await h.client.verifyTotpEnrollment({
        enrollmentToken: "enroll-1",
        code: "123456",
        label: "Phone",
        language: "fr",
      });
      await h.client.addSecurityKey({ label: "Key", language: "fr" });
      await h.client.removeMfaFactor("factor-1", { language: "fr" });
      await h.client.regenerateRecoveryCodes({ language: "fr" });
      await h.client.acceptInvitation({ token: "invite-1", language: "fr" });

      const sent = h.calls.slice(h.before);
      const withLanguage = sent.filter(
        (call) => !call.url.endsWith("mfa/webauthn/enroll/options"),
      );

      expect(sent).toHaveLength(8);
      expect(withLanguage).toHaveLength(7);
      expect(
        withLanguage.every((call) => call.body?.["language"] === "fr"),
      ).toBe(true);
    });

    it("removes a factor with no body when no language is named", async () => {
      const h = await signedInWithProof({ "mfa/factors/factor-1": noContent });

      await h.client.removeMfaFactor("factor-1");

      const [sent] = h.calls.slice(h.before);

      expect(sent?.method).toBe("DELETE");
      expect(sent?.body).toBeUndefined();
    });
  });
});

describe("an account call refused because the browser's own session is over", () => {
  it.each([
    ["auth.invalid_token", 401],
    ["auth.account_deactivated", 401],
    ["auth.missing_token", 401],
    ["auth.no_account_context", 401],
    ["login_required", 401],
  ])(
    "ends the session here, once, on %s, with no retry and nothing sent after",
    async (code, status) => {
      const ended = vi.fn();
      const h = harness(
        {
          "mfa/step-up": () =>
            json({
              data: {
                step_up_token: "proof-1",
                expires_at: new Date(NOW + 300_000).toISOString(),
              },
            }),
          me: () => refusal(code, status),
        },
        { onSessionEnd: ended },
      );

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      await h.client.stepUpWithPassword("x");

      const before = h.calls.length;

      await expect(h.client.getProfile()).rejects.toMatchObject({ code });

      // The one call, refused: no refresh and no second try.
      expect(h.routesCalled().slice(before)).toEqual(["me"]);
      expect(h.client.isSignedIn()).toBe(false);
      expect(h.client.getSnapshot()).toMatchObject({
        status: "signed-out",
        claims: null,
        identity: null,
        error: { code },
      });
      expect(h.client.hasStepUp()).toBe(false);
      expect(ended).toHaveBeenCalledTimes(1);
      expect(ended).toHaveBeenCalledWith(expect.objectContaining({ code }));

      await expect(h.client.getProfile()).rejects.toMatchObject({
        code: "login_required",
      });
      await expect(h.client.listSessions()).rejects.toMatchObject({
        code: "login_required",
      });
      expect(h.calls).toHaveLength(before + 1);
      expect(ended).toHaveBeenCalledTimes(1);
    },
  );

  it("refreshes a token about to expire before the call, as it always has, and ends nothing when the call then answers", async () => {
    const ended = vi.fn();
    const h = harness(
      { me: () => json({ data: { version: 1 } }) },
      { onSessionEnd: ended },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    h.advance(900 - 30);

    const before = h.calls.length;

    await h.client.getProfile();

    expect(h.routesCalled().slice(before)).toEqual(["refresh", "me"]);
    expect(h.client.isSignedIn()).toBe(true);
    expect(ended).not.toHaveBeenCalled();
  });

  it("ends nothing on a refusal about the call: a wrong password, a missing or spent step-up", async () => {
    const ended = vi.fn();
    const h = harness(
      {
        "change-password": () =>
          refusal("auth.current_password_incorrect", 401),
        "set-password": () => refusal("mfa.step_up_required", 401),
        "mfa/totp/enroll/start": () => refusal("mfa.step_up_invalid", 401),
        "mfa/factors": () => refusal("auth.wrong_principal_type", 403),
      },
      { onSessionEnd: ended },
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await expect(
      h.client.changePassword({ currentPassword: "no", newPassword: "y" }),
    ).rejects.toMatchObject({ code: "auth.current_password_incorrect" });
    await expect(h.client.setPassword("y")).rejects.toMatchObject({
      code: "mfa.step_up_required",
    });
    await expect(h.client.startTotpEnrollment()).rejects.toMatchObject({
      code: "mfa.step_up_invalid",
    });
    await expect(h.client.listMfaFactors()).rejects.toMatchObject({
      code: "auth.wrong_principal_type",
    });

    expect(h.client.isSignedIn()).toBe(true);
    expect(h.client.getSnapshot().status).toBe("signed-in");
    expect(ended).not.toHaveBeenCalled();
  });
});

describe("the account calls in a session the page's server holds", () => {
  const PROXY = "https://app.acme.test/auth/direct";

  function serverHeld(routes: Routes, onSessionEnd?: () => void) {
    const calls: Call[] = [];
    const answers: Routes = {
      login: () =>
        json({ data: { requires_mfa_challenge: false, identity: IDENTITY } }),
      // The page's server keeps the proof and answers with its expiry.
      "mfa/step-up": () =>
        json({ data: { expires_at: new Date(now + 300_000).toISOString() } }),
      ...routes,
    };
    let now = NOW;
    const fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const call: Call = {
          route: url
            .slice(`${PROXY}/v1/identity/auth/`.length)
            .split("?")[0] as string,
          url,
          method: init?.method ?? "GET",
          body:
            typeof init?.body === "string"
              ? (JSON.parse(init.body) as Record<string, unknown>)
              : undefined,
          headers: new Headers(init?.headers),
          credentials: init?.credentials,
        };

        calls.push(call);

        const answer = answers[call.route];

        return answer ? answer(call) : refusal("not_found", 404);
      },
    );
    const client = createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: PROXY,
      publicBaseUrl: "https://canopy.acme.test",
      session: "server",
      storage: new MemoryStorage(),
      navigate: () => undefined,
      replaceUrl: () => undefined,
      fetch,
      now: () => now,
      ...(onSessionEnd ? { onSessionEnd } : {}),
    });

    return {
      client,
      calls,
      later: (ms: number) => {
        now += ms;
      },
    };
  }

  it("sends them to the page's server, with its cookie and no token", async () => {
    const h = serverHeld({
      me: () => json({ data: { version: 1 } }),
      "change-password": () => json({ data: { message: "ok" } }),
      sessions: () => json({ items: [], pagination: {} }),
      "mfa/factors": () => json({ items: [] }),
      "social-links": () => json({ items: [] }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    const before = h.calls.length;

    await h.client.getProfile();
    await h.client.updateProfile({
      firstName: "Ada",
      lastName: "King",
      version: 1,
    });
    await h.client.stepUpWithPassword("x");
    await h.client.changePassword({ currentPassword: "x", newPassword: "y" });
    await h.client.listSessions();
    await h.client.listMfaFactors();
    await h.client.listLinkedAccounts();

    const sent = h.calls.slice(before);

    expect(sent.map((call) => `${call.method} ${call.route}`)).toEqual([
      "GET me",
      "PATCH me",
      "POST mfa/step-up",
      "POST change-password",
      "GET sessions",
      "GET mfa/factors",
      "GET social-links",
    ]);
    expect(
      sent.every((call) => call.url.startsWith(`${PROXY}/v1/identity/auth/`)),
    ).toBe(true);
    expect(
      sent.every((call) => call.headers.get("authorization") === null),
    ).toBe(true);
    expect(sent.every((call) => call.credentials === "include")).toBe(true);
    expect(sent[1]?.headers.get("if-match")).toBe("1");
    // The page's server adds the proof it holds; the page has none to send.
    expect(
      sent.every((call) => call.headers.get("x-mfa-step-up-token") === null),
    ).toBe(true);
  });

  it("claims a link's code through the page's server, with its cookie and no token", async () => {
    const h = serverHeld({
      "social-links/google/start": () =>
        json({ data: { authorization_url: "https://accounts.test/auth" } }),
      "social-links/complete": () =>
        json({
          data: {
            id: "link-1",
            label: "Google",
            slug: "google",
            kind: "google",
            email: null,
            linked_at: "2026-12-01T00:00:00.000Z",
            last_used_at: null,
          },
        }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await h.client.linkSocialAccount("google", {
      returnUrl: "https://app.acme.test/account",
      currentPassword: "x",
    });

    const state = h.calls.at(-1)?.body?.["state"] as string;
    const before = h.calls.length;
    const result = await h.client.start({
      url: `https://app.acme.test/account?link_code=code-1&state=${state}`,
    });
    const sent = h.calls.slice(before);

    expect(result).toMatchObject({ status: "linked", provider: "google" });
    expect(sent.map((call) => `${call.method} ${call.route}`)).toEqual([
      "POST social-links/complete",
    ]);
    expect(sent[0]?.url).toBe(
      `${PROXY}/v1/identity/auth/social-links/complete`,
    );
    expect(sent[0]?.body).toEqual({ link_code: "code-1" });
    expect(sent[0]?.headers.get("authorization")).toBeNull();
    expect(sent[0]?.credentials).toBe("include");
  });

  it("sends nothing with nobody signed in on the page's server", async () => {
    const h = serverHeld({ me: () => json({ data: { version: 1 } }) });

    await expect(h.client.getProfile()).rejects.toMatchObject({
      code: "login_required",
    });
    await expect(h.client.listSessions()).rejects.toMatchObject({
      code: "login_required",
    });
    await expect(h.client.revokeAllSessions()).rejects.toMatchObject({
      code: "login_required",
    });
    expect(h.calls).toHaveLength(0);
  });

  it.each([
    ["auth.invalid_token", 401],
    ["auth.account_deactivated", 401],
    ["auth.missing_token", 401],
    ["auth.no_account_context", 401],
    ["login_required", 401],
  ])(
    "ends the session here, once, when a call is refused with %s",
    async (code, status) => {
      const ended = vi.fn();
      const h = serverHeld({ me: () => refusal(code, status) }, ended);

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      await h.client.stepUpWithPassword("x");
      await expect(h.client.getProfile()).rejects.toMatchObject({ code });

      expect(h.client.getSnapshot()).toMatchObject({
        status: "signed-out",
        identity: null,
        error: { code },
      });
      expect(h.client.hasStepUp()).toBe(false);
      expect(ended).toHaveBeenCalledTimes(1);

      const before = h.calls.length;

      // Nothing more is sent for a session that is over.
      await expect(h.client.getProfile()).rejects.toMatchObject({
        code: "login_required",
      });
      expect(h.calls).toHaveLength(before);
      expect(ended).toHaveBeenCalledTimes(1);
    },
  );

  it("ends nothing on a refusal that is about the call: a wrong password, a missing step-up", async () => {
    const ended = vi.fn();
    const h = serverHeld(
      {
        "change-password": () =>
          refusal("auth.current_password_incorrect", 401),
        "set-password": () => refusal("mfa.step_up_required", 401),
        "mfa/factors": () => refusal("auth.wrong_principal_type", 403),
      },
      ended,
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await expect(
      h.client.changePassword({ currentPassword: "no", newPassword: "y" }),
    ).rejects.toMatchObject({ code: "auth.current_password_incorrect" });
    await expect(h.client.setPassword("y")).rejects.toMatchObject({
      code: "mfa.step_up_required",
    });
    await expect(h.client.listMfaFactors()).rejects.toMatchObject({
      code: "auth.wrong_principal_type",
    });

    expect(h.client.getSnapshot().status).toBe("signed-in");
    expect(ended).not.toHaveBeenCalled();
  });

  it("knows a proof stands from its expiry alone, until it expires", async () => {
    const h = serverHeld({});

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    expect(h.client.hasStepUp()).toBe(false);
    expect(await h.client.stepUpWithPassword("x")).toEqual({
      expires_at: new Date(NOW + 300_000).toISOString(),
    });
    expect(h.client.hasStepUp()).toBe(true);

    h.later(300_000);

    expect(h.client.hasStepUp()).toBe(false);
  });

  it("refuses a step-up answer that carries the proof, holding nothing", async () => {
    const h = serverHeld({
      "mfa/step-up": () =>
        json({
          data: {
            step_up_token: "proof-1",
            expires_at: new Date(NOW + 300_000).toISOString(),
          },
        }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await expect(h.client.stepUpWithPassword("x")).rejects.toMatchObject({
      code: "server_error",
    });
    expect(h.client.hasStepUp()).toBe(false);
  });

  it("clears the proof on the page's server too, with one request, and only when one stands", async () => {
    const h = serverHeld({
      "mfa/step-up": () =>
        json({ data: { expires_at: new Date(NOW + 300_000).toISOString() } }),
      "change-password": () => json({ data: { message: "ok" } }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    const before = h.calls.length;

    // Nothing held: nothing sent.
    h.client.clearStepUp();

    expect(h.calls).toHaveLength(before);

    await h.client.stepUpWithPassword("x");
    h.client.clearStepUp();
    h.client.clearStepUp();
    await h.client.changePassword({ currentPassword: "x", newPassword: "y" });

    const sent = h.calls.slice(before);

    expect(h.client.hasStepUp()).toBe(false);
    expect(sent.map((call) => `${call.method} ${call.route}`)).toEqual([
      "POST mfa/step-up",
      "DELETE mfa/step-up",
      "POST change-password",
    ]);
    expect(sent[1]?.credentials).toBe("include");
    expect(sent[1]?.body).toBeUndefined();
  });

  it("clears the proof again before a call it would ride on, when the first clear failed", async () => {
    let failures = 1;
    const h = serverHeld({
      "mfa/step-up": (call) => {
        if (call.method === "DELETE" && failures > 0) {
          failures -= 1;

          return Promise.reject(new TypeError("offline"));
        }

        return call.method === "DELETE"
          ? new Response(null, { status: 204 })
          : json({
              data: { expires_at: new Date(NOW + 300_000).toISOString() },
            });
      },
      me: () => json({ data: { version: 1 } }),
      "change-password": () => json({ data: { message: "ok" } }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await h.client.stepUpWithPassword("x");

    const before = h.calls.length;

    h.client.clearStepUp();
    // A call no proof rides on goes as it is.
    await h.client.getProfile();
    await h.client.changePassword({ currentPassword: "x", newPassword: "y" });

    expect(
      h.calls.slice(before).map((call) => `${call.method} ${call.route}`),
    ).toEqual([
      "DELETE mfa/step-up",
      "GET me",
      "DELETE mfa/step-up",
      "POST change-password",
    ]);
  });

  it("ends the local session when every session is revoked", async () => {
    const ended = vi.fn();
    const h = serverHeld(
      { "sessions/revoke-all": () => new Response(null, { status: 204 }) },
      ended,
    );

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });
    await h.client.revokeAllSessions();

    expect(h.calls.at(-1)?.headers.get("authorization")).toBeNull();
    expect(h.client.isSignedIn()).toBe(false);
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe("invitations", () => {
  it("reads an invitation with no bearer while nobody is signed in, and keeps what a refusal says beyond its code", async () => {
    const h = harness({
      "invite-info": () =>
        json(
          {
            error: {
              code: "invite.window_ended",
              message: "ended",
              data: { effective_to: "2026-10-31T00:00:00.000Z" },
            },
          },
          400,
        ),
    });

    const caught = await h.client
      .getInvitation("invite-1")
      .catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(CanopyAuthError);
    expect(caught).toMatchObject({
      code: "invite.window_ended",
      status: 400,
      data: { effective_to: "2026-10-31T00:00:00.000Z" },
    });
    expect(h.calls[0]?.headers.get("authorization")).toBeNull();
    expect(h.calls[0]?.credentials).toBeUndefined();
  });

  it("leaves `data` out of a refusal that carries none", async () => {
    const h = harness({
      "invite-info": () =>
        json({ error: { code: "invite.expired", message: "x" } }, 400),
    });

    await expect(h.client.getInvitation("invite-1")).rejects.toMatchObject({
      code: "invite.expired",
      data: undefined,
    });
  });
});

describe("an answer that arrives after its session", () => {
  const PROOF = "step-up-proof-late";
  const OTHER = { ...IDENTITY, id: "identity-2", email: "grace@acme.test" };
  const proof = () =>
    json({
      data: {
        step_up_token: PROOF,
        expires_at: new Date(NOW + 300_000).toISOString(),
      },
    });
  const noContent = () => new Response(null, { status: 204 });

  /** A response the test hands over when it chooses. */
  function later() {
    let answer: (response: Response) => void = () => undefined;
    const promise = new Promise<Response>((resolve) => {
      answer = resolve;
    });

    return { promise, answer: (response: Response) => answer(response) };
  }

  async function sent(h: { routesCalled: () => string[] }, route: string) {
    await vi.waitFor(() => {
      expect(h.routesCalled()).toContain(route);
    });
  }

  async function tokenOf(response: Response): Promise<string> {
    const body = (await response.clone().json()) as {
      data: { access_token: string };
    };

    return body.data.access_token;
  }

  describe("a step-up", () => {
    it("is not held when it answers after sign-out, and a restore does not bring it back", async () => {
      const step = later();
      const h = harness({
        "mfa/step-up": () => step.promise,
        "change-password": () => json({ data: { message: "ok" } }),
      });

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      const stepUp = h.client.stepUpWithTotp("123456");

      await sent(h, "mfa/step-up");
      await h.client.signOut();
      step.answer(proof());

      await expect(stepUp).rejects.toMatchObject({ code: "session_changed" });
      expect(h.client.hasStepUp()).toBe(false);

      await h.client.start({ url: "https://app.acme.test/" });
      await h.client.changePassword({ currentPassword: "a", newPassword: "b" });

      expect(h.client.hasStepUp()).toBe(false);
      expect(h.calls.at(-1)?.headers.get("x-mfa-step-up-token")).toBeNull();
    });

    it("is not held when the session became another person's while it was out", async () => {
      const step = later();
      const h = harness({
        "mfa/step-up": () => step.promise,
        refresh: () =>
          json({
            data: {
              access_token: h.token({ sub: OTHER.id }),
              expires_in: 900,
              identity: OTHER,
            },
          }),
      });

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      const stepUp = h.client.stepUpWithTotp("123456");

      await sent(h, "mfa/step-up");
      await h.client.refresh();
      step.answer(proof());

      await expect(stepUp).rejects.toMatchObject({ code: "session_changed" });
      expect(h.client.hasStepUp()).toBe(false);
    });

    it("is not held when an organization switch opened a new session while it was out", async () => {
      const step = later();
      const h = harness({
        "mfa/step-up": () => step.promise,
        "switch-organization": () => h.session({ org_id: "org-2" }),
      });

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      const stepUp = h.client.stepUpWithTotp("123456");

      await sent(h, "mfa/step-up");
      await h.client.switchOrganization("org-2");
      step.answer(proof());

      await expect(stepUp).rejects.toMatchObject({ code: "session_changed" });
      expect(h.client.hasStepUp()).toBe(false);
      expect(h.client.isSignedIn()).toBe(true);
    });

    it("is dropped by a refresh that names another person, and kept by one that names the same", async () => {
      let identity = IDENTITY;
      const h = harness({
        "mfa/step-up": proof,
        refresh: () =>
          json({
            data: {
              access_token: h.token({ sub: identity.id }),
              expires_in: 900,
              identity,
            },
          }),
      });

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      await h.client.stepUpWithTotp("123456");
      await h.client.refresh();

      expect(h.client.hasStepUp()).toBe(true);

      identity = OTHER;
      await h.client.refresh();

      expect(h.client.getIdentity()).toEqual(OTHER);
      expect(h.client.hasStepUp()).toBe(false);
    });

    it("asks the page's server to drop the proof it kept when the answer came after sign-out, and again before the next call that would carry it when it could not", async () => {
      const step = later();
      let clears = 0;
      const h = harness(
        {
          login: () =>
            json({
              data: { requires_mfa_challenge: false, identity: IDENTITY },
            }),
          "mfa/step-up": (call) => {
            if (call.method === "DELETE") {
              clears += 1;

              return clears === 1
                ? Promise.reject(new TypeError("Failed to fetch"))
                : noContent();
            }

            return step.promise;
          },
          "change-password": () => json({ data: { message: "ok" } }),
        },
        { session: "server" },
      );

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      const stepUp = h.client.stepUpWithPassword("x");

      await sent(h, "mfa/step-up");
      await h.client.signOut();
      step.answer(
        json({ data: { expires_at: new Date(NOW + 300_000).toISOString() } }),
      );

      await expect(stepUp).rejects.toMatchObject({ code: "session_changed" });
      expect(h.client.hasStepUp()).toBe(false);

      // The request to drop it was sent, and could not be: the next call
      // the proof would ride on sends it again first.
      const after = h.calls.length;

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      await h.client.changePassword({ currentPassword: "a", newPassword: "b" });

      expect(
        h.calls
          .slice(after - 1)
          .map((call) => `${call.method} ${call.route} ${call.credentials}`),
      ).toEqual([
        "DELETE mfa/step-up include",
        "POST login include",
        "DELETE mfa/step-up include",
        "POST change-password include",
      ]);
    });
  });

  describe("a refresh", () => {
    it.each([
      ["kept", (h: ReturnType<typeof harness>) => h.session()],
      ["refused", () => refusal("auth.refresh_token_revoked", 401)],
    ])(
      "keeps nothing and reports no end when %s after sign-out",
      async (_name, response) => {
        const ended: CanopyAuthError[] = [];
        const refresh = later();
        const h = harness(
          { refresh: () => refresh.promise },
          { onSessionEnd: (error) => ended.push(error) },
        );

        await h.client.signInWithPassword({
          email: IDENTITY.email,
          password: "x",
        });

        const refreshing = h.client.refresh();

        await sent(h, "refresh");
        await h.client.signOut();
        refresh.answer(response(h));

        await expect(refreshing).rejects.toMatchObject({
          code: "session_changed",
        });
        expect(h.client.isSignedIn()).toBe(false);
        expect(h.client.getSnapshot()).toMatchObject({
          status: "signed-out",
          error: null,
        });
        expect(ended).toHaveLength(0);
      },
    );

    it("gives no token to a caller waiting on it once signed out", async () => {
      const refresh = later();
      const h = harness({ refresh: () => refresh.promise });

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      h.advance(900);

      const token = h.client.getAccessToken();

      await sent(h, "refresh");
      await h.client.signOut();
      refresh.answer(h.session());

      expect(await token).toBeNull();
      expect(h.client.isSignedIn()).toBe(false);
    });

    it("gives a caller waiting on it the token of the sign-in that replaced its session", async () => {
      const refresh = later();
      const h = harness({ refresh: () => refresh.promise });

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });
      h.advance(900);

      const token = h.client.getAccessToken();

      await sent(h, "refresh");
      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      const signedIn = h.client.getAccessTokenClaims();
      const stale = h.session();
      const staleToken = await tokenOf(stale);

      refresh.answer(stale);

      expect(await token).not.toBe(staleToken);
      expect(h.client.getAccessTokenClaims()).toEqual(signedIn);
      expect(h.routesCalled()).toEqual(["login", "refresh", "login"]);
    });

    it("settles a restore answered after sign-out as signed out", async () => {
      const refresh = later();
      const h = harness({ refresh: () => refresh.promise });
      const started = h.client.start({ url: "https://app.acme.test/" });

      await sent(h, "refresh");
      await h.client.signOut();
      refresh.answer(h.session());

      expect(await started).toEqual({ status: "signed-out" });
      expect(h.client.isSignedIn()).toBe(false);
    });
  });

  describe("a sign-in", () => {
    it("is not kept when it answers after sign-out, and the session it opened is signed out", async () => {
      const login = later();
      const h = harness({ login: () => login.promise });

      const signIn = h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      await sent(h, "login");
      await h.client.signOut();

      const answer = h.session();
      const token = await tokenOf(answer);

      login.answer(answer);

      await expect(signIn).rejects.toMatchObject({ code: "session_changed" });
      expect(h.client.isSignedIn()).toBe(false);
      expect(h.client.getSnapshot().status).toBe("signed-out");
      expect(await h.client.getAccessToken()).toBeNull();

      const logouts = h.calls.filter((call) => call.route === "logout");

      expect(logouts).toHaveLength(2);
      expect(logouts[1]?.credentials).toBe("include");
      expect(logouts[1]?.headers.get("authorization")).toBe(`Bearer ${token}`);
      expect(logouts[1]?.body).toEqual({});
    });

    it("is not kept, and signs nothing out, when a second-factor step answers after sign-out", async () => {
      const login = later();
      const h = harness({ login: () => login.promise });

      const signIn = h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      await sent(h, "login");
      await h.client.signOut();
      login.answer(
        json({
          data: {
            requires_mfa_challenge: true,
            expires_in: 0,
            identity: IDENTITY,
            mfa_challenge: {
              challenge_token: "challenge-1",
              available_factors: ["totp"],
              expires_at: "2027-01-01T00:00:00.000Z",
            },
          },
        }),
      );

      await expect(signIn).rejects.toMatchObject({ code: "session_changed" });
      expect(
        h.routesCalled().filter((route) => route === "logout"),
      ).toHaveLength(1);
    });

    it("is signed out through the page's server when it holds the session", async () => {
      const login = later();
      const h = harness({ login: () => login.promise }, { session: "server" });

      const signIn = h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      await sent(h, "login");
      await h.client.signOut();
      login.answer(
        json({ data: { requires_mfa_challenge: false, identity: IDENTITY } }),
      );

      await expect(signIn).rejects.toMatchObject({ code: "session_changed" });
      expect(h.client.getSnapshot().status).toBe("signed-out");

      const logouts = h.calls.filter((call) => call.route === "logout");

      expect(logouts).toHaveLength(2);
      expect(logouts[1]?.credentials).toBe("include");
      expect(logouts[1]?.headers.get("authorization")).toBeNull();
    });

    it("is kept for a client that was signed out all along", async () => {
      const login = later();
      const h = harness({ login: () => login.promise });

      const signIn = h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      await sent(h, "login");
      login.answer(h.session());

      await expect(signIn).resolves.toMatchObject({ status: "signed-in" });
      expect(h.client.isSignedIn()).toBe(true);
      expect(h.routesCalled()).toEqual(["login"]);
    });
  });

  describe("an organization switch", () => {
    it("is not kept when it answers after sign-out, and the session it opened is signed out", async () => {
      const move = later();
      const h = harness({ "switch-organization": () => move.promise });

      await h.client.signInWithPassword({
        email: IDENTITY.email,
        password: "x",
      });

      const switched = h.client.switchOrganization("org-2");

      await sent(h, "switch-organization");
      await h.client.signOut();

      const answer = h.session({ org_id: "org-2" });
      const token = await tokenOf(answer);

      move.answer(answer);

      await expect(switched).rejects.toMatchObject({ code: "session_changed" });
      expect(h.client.isSignedIn()).toBe(false);
      expect(h.client.getSnapshot().status).toBe("signed-out");
      expect(h.calls.at(-1)?.route).toBe("logout");
      expect(h.calls.at(-1)?.headers.get("authorization")).toBe(
        `Bearer ${token}`,
      );
    });
  });
});

describe("a return this browser did not start", () => {
  it("restores the session as on any page load, and still reports the mismatch", async () => {
    const h = harness();

    const result = await h.client.start({
      url: "https://app.acme.test/return?sso_token=stolen&state=forged",
    });

    expect(result).toMatchObject({
      status: "error",
      error: { code: "state_mismatch" },
    });
    expect(h.routesCalled()).toEqual(["refresh"]);
    expect(h.client.isSignedIn()).toBe(true);
    expect(h.client.getSnapshot().status).toBe("signed-in");
    expect(h.replaced).toEqual(["https://app.acme.test/return"]);
  });
});

describe("ids in a request's path", () => {
  const BAD = ["", ".", "..", "a/b", "a\\b", "%2e%2e", "%2E", "a%2Fb", "a%5Cb"];

  it.each(BAD)("refuses %j, sending nothing", async (bad) => {
    const h = harness({
      "social-links/google/start": () =>
        json({ data: { authorization_url: "https://accounts.test/auth" } }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    const before = h.calls.length;
    const calls = [
      () => h.client.revokeSession(bad),
      () => h.client.removeMfaFactor(bad),
      () => h.client.revokeTrustedDevice(bad),
      () => h.client.unlinkSocialAccount(bad),
      () =>
        h.client.linkSocialAccount(bad, {
          returnUrl: "https://app.acme.test/account",
        }),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toBeInstanceOf(TypeError);
    }

    expect(() =>
      h.client.signInWithSocial(bad, {
        returnUrl: "https://app.acme.test/return",
      }),
    ).toThrow(TypeError);
    expect(() =>
      h.client.signInWithSso({
        connectionId: bad,
        type: "saml",
        returnUrl: "https://app.acme.test/return",
      }),
    ).toThrow(TypeError);
    expect(() =>
      h.client.signInWithSso({
        connectionId: "conn-1",
        type: bad as "saml",
        returnUrl: "https://app.acme.test/return",
      }),
    ).toThrow(TypeError);
    expect(h.calls).toHaveLength(before);
    expect(h.navigations).toEqual([]);
    expect(h.storage.items.size).toBe(0);
  });
});

describe("where the browser is sent", () => {
  async function linking(authorizationUrl: string) {
    const h = harness({
      "social-links/google/start": () =>
        json({ data: { authorization_url: authorizationUrl } }),
    });

    await h.client.signInWithPassword({ email: IDENTITY.email, password: "x" });

    const linked = await h.client
      .linkSocialAccount("google", {
        returnUrl: "https://app.acme.test/account",
      })
      .then(
        () => null,
        (caught: unknown) => caught,
      );

    return { h, linked };
  }

  it.each([
    "javascript:alert(document.cookie)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "http://accounts.evil.test/auth",
    "//accounts.evil.test/auth",
    "not a url",
  ])("is never %s, from a link's authorization_url", async (address) => {
    const { h, linked } = await linking(address);

    expect(linked).toBeInstanceOf(CanopyAuthError);
    expect(linked).toMatchObject({ code: "insecure_redirect" });
    expect(h.navigations).toEqual([]);
    expect(h.storage.items.size).toBe(0);
  });

  it.each([
    "https://accounts.google.test/o/oauth2/auth?x=1",
    "http://localhost:4000/auth",
    "http://127.0.0.1:4000/auth",
    "http://[::1]:4000/auth",
  ])("follows %s", async (address) => {
    const { h, linked } = await linking(address);

    expect(linked).toBeNull();
    expect(h.navigations).toEqual([address]);
  });

  it("is not sent to a social or SSO start on plain http off this machine", () => {
    const h = harness({}, { publicBaseUrl: "http://canopy.acme.test" });

    expect(() =>
      h.client.signInWithSocial("google", {
        returnUrl: "https://app.acme.test/return",
      }),
    ).toThrow(expect.objectContaining({ code: "insecure_redirect" }));
    expect(() =>
      h.client.signInWithSso({
        connectionId: "conn-1",
        type: "oidc",
        returnUrl: "https://app.acme.test/return",
      }),
    ).toThrow(expect.objectContaining({ code: "insecure_redirect" }));
    expect(h.navigations).toEqual([]);
    expect(h.storage.items.size).toBe(0);
  });

  it("is sent to a start on a local API over http", () => {
    const h = harness({}, { publicBaseUrl: "http://localhost:8080" });

    h.client.signInWithSocial("google", {
      returnUrl: "http://localhost:4200/return",
    });

    expect(h.navigations[0]).toMatch(
      /^http:\/\/localhost:8080\/v1\/identity\/auth\/social\/google\/start\?/,
    );
  });
});

describe("sign-up fields", () => {
  const HOLD = {
    completion_token: "complete-1",
    fields: [
      { key: "first_name", type: "built_in", required: true },
      {
        key: "team",
        type: "short_text",
        label: "Team",
        required: true,
        help_text: null,
        max_length: null,
        min: null,
        max: null,
        pattern: null,
        pattern_message: null,
        choices: null,
        person_can_see: true,
        person_can_edit: true,
      },
    ],
    expires_at: "2027-01-15T08:10:00Z",
  };

  it("sends the answers with a sign-up", async () => {
    const h = harness({ register: () => json({ data: { message: "ok" } }) });

    await h.client.signUp({
      email: "a@b.test",
      password: "long password",
      firstName: "Ada",
      profile: { team: "Ops", seats: 4, news: true },
    });

    expect(h.calls[0]?.body).toMatchObject({
      email: "a@b.test",
      first_name: "Ada",
      profile: { team: "Ops", seats: 4, news: true },
    });
  });

  it("reads each refused field from a refusal, and none from any other error", async () => {
    const h = harness({
      register: () =>
        json(
          {
            error: {
              code: SIGNUP_FIELDS_INVALID,
              message: "Some fields need attention.",
              data: {
                fields: [
                  { key: "team", code: "required" },
                  { key: "seats", code: "too_high", max: 50 },
                ],
              },
            },
          },
          400,
        ),
    });
    const caught = await h.client
      .signUp({ email: "a@b.test", password: "long password" })
      .catch((error: unknown) => error);

    expect(signupFieldProblems(caught)).toEqual([
      { key: "team", code: "required" },
      { key: "seats", code: "too_high", max: 50 },
    ]);
    expect(signupFieldProblems(new Error("other"))).toEqual([]);
    expect(
      signupFieldProblems(new CanopyAuthError("auth.invalid_credentials")),
    ).toEqual([]);
  });

  it("holds a sign-in that must finish its profile, with no session, and the recovery codes that came with it", async () => {
    const h = harness({
      login: () =>
        json({
          data: {
            requires_mfa_challenge: false,
            expires_in: 0,
            identity: IDENTITY,
            requires_profile_completion: true,
            profile_completion: HOLD,
            recovery_codes: ["code-1"],
          },
        }),
    });

    const step = await h.client.signInWithPassword({
      email: IDENTITY.email,
      password: "x",
    });

    expect(step).toEqual({
      status: "profile-completion-required",
      completionToken: "complete-1",
      fields: HOLD.fields,
      expiresAt: "2027-01-15T08:10:00Z",
      identity: IDENTITY,
      recoveryCodes: ["code-1"],
    });
    expect(h.client.getSnapshot().status).not.toBe("signed-in");
  });

  it("finishes the held sign-in with the answers, and no publishable key", async () => {
    const h = harness({
      "login/profile": () =>
        json({
          data: {
            requires_mfa_challenge: false,
            access_token: h.token(),
            expires_in: 900,
            identity: IDENTITY,
            device_remembered: true,
          },
        }),
    });

    const done = await h.client.completeProfile({
      completionToken: "complete-1",
      firstName: "Ada",
      profile: { team: "Ops" },
    });

    expect(done).toMatchObject({ status: "signed-in", deviceRemembered: true });
    expect(h.calls[0]?.body).toEqual({
      completion_token: "complete-1",
      first_name: "Ada",
      profile: { team: "Ops" },
    });
    expect(h.calls[0]?.credentials).toBe("include");
    expect(h.client.getSnapshot().status).toBe("signed-in");
  });

  it("sends the answers when accepting an invitation, and changes them with the version", async () => {
    const h = harness({
      "accept-invite": () => json({ data: { message: "ok" } }),
    });

    await h.client.acceptInvitation({
      token: "invite-1",
      firstName: "Ada",
      profile: { team: "Ops" },
    });

    expect(h.calls[0]?.body).toMatchObject({
      token: "invite-1",
      first_name: "Ada",
      profile: { team: "Ops" },
    });
  });
});

describe("returnTo on a social or SSO return", () => {
  const RETURN_URL = "https://app.acme.test/return";

  async function returned(
    returnTo: string,
    answer: Record<string, string> = { sso_token: "sso-1" },
  ) {
    const h = harness({ "sso/authenticate": () => h.session() });

    h.client.signInWithSocial("google", { returnUrl: RETURN_URL, returnTo });

    const state = new URL(h.navigations[0] as string).searchParams.get(
      "state",
    ) as string;
    const stored = [...h.storage.items.values()].map(
      (raw) => (JSON.parse(raw) as { returnTo?: string }).returnTo,
    );
    const url = new URL(RETURN_URL);

    url.search = new URLSearchParams({ ...answer, state }).toString();

    const result = await h.client.handleRedirect(url.toString());

    return { stored, result };
  }

  it.each([
    "//evil.example/x",
    "/\\evil.example",
    "/\t/evil.example",
    "https://other.example/x",
    "javascript:alert(1)",
  ])("stores and hands back / for %j", async (returnTo) => {
    const signedIn = await returned(returnTo);
    const refused = await returned(returnTo, { error: "access_denied" });

    expect(signedIn.stored).toEqual(["/"]);
    expect(signedIn.result).toMatchObject({
      status: "signed-in",
      returnTo: "/",
    });
    expect(refused.result).toMatchObject({ status: "error", returnTo: "/" });
  });

  it("turns an address on the return page's origin into its path", async () => {
    const { result } = await returned("https://app.acme.test/reports?tab=2#x");

    expect(result).toMatchObject({ returnTo: "/reports?tab=2#x" });
  });

  it("keeps an ordinary path with its query and hash", async () => {
    const { result } = await returned("/reports/42?tab=2#notes");

    expect(result).toMatchObject({ returnTo: "/reports/42?tab=2#notes" });
  });

  it("hands back a path even when storage held another origin's address", async () => {
    const h = harness({ "sso/authenticate": () => h.session() });

    h.client.signInWithSso({
      connectionId: "conn-1",
      type: "saml",
      returnUrl: RETURN_URL,
    });

    const state = new URL(h.navigations[0] as string).searchParams.get(
      "state",
    ) as string;
    const [key] = [...h.storage.items.keys()];

    h.storage.items.set(
      key as string,
      JSON.stringify({ returnTo: "//evil.example/x" }),
    );

    const result = await h.client.handleRedirect(
      `${RETURN_URL}?sso_token=sso-1&state=${state}`,
    );

    expect(result).toMatchObject({ status: "signed-in", returnTo: "/" });
  });
});

describe("another OAuth provider's refusal", () => {
  const SLACK =
    "https://app.acme.test/integrations/slack?error=access_denied&state=s-1";

  it("is left in the address, and start() restores the session as on any page", async () => {
    const h = harness();
    const result = await h.client.start({ url: SLACK });

    expect(result).toMatchObject({ status: "signed-in", returnTo: undefined });
    expect(h.routesCalled()).toEqual(["refresh"]);
    expect(h.replaced).toEqual([]);
  });

  it("is not finished by handleRedirect()", async () => {
    const h = harness();

    expect(await h.client.handleRedirect(SLACK)).toEqual({
      status: "signed-out",
    });
    expect(h.replaced).toEqual([]);
    expect(h.calls).toHaveLength(0);
  });

  it("leaves the request it would have answered in storage", async () => {
    const h = harness();

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
    });

    const held = [...h.storage.items.keys()];

    await h.client.handleRedirect(SLACK);

    expect([...h.storage.items.keys()]).toEqual(held);
  });
});

describe("isReturn", () => {
  it("takes an error as Canopy's only with a state this browser holds a request for", () => {
    const h = harness();

    h.client.signInWithSocial("google", {
      returnUrl: "https://app.acme.test/return",
    });

    const state = new URL(h.navigations[0] as string).searchParams.get(
      "state",
    ) as string;

    expect(
      h.client.isReturn(
        `https://app.acme.test/return?error=access_denied&state=${state}`,
      ),
    ).toBe(true);
    expect(
      h.client.isReturn(
        "https://app.acme.test/return?error=access_denied&state=other",
      ),
    ).toBe(false);
    expect(h.storage.items.size).toBe(1);
  });

  it("takes Canopy's own parameters with any state", () => {
    const h = harness();

    expect(
      h.client.isReturn("https://app.acme.test/return?sso_token=t&state=x"),
    ).toBe(true);
    expect(
      h.client.isReturn("https://app.acme.test/account?link_code=c&state=x"),
    ).toBe(true);
    expect(h.client.isReturn("https://app.acme.test/return?state=x")).toBe(
      false,
    );
    expect(h.client.isReturn(new URL("https://app.acme.test/"))).toBe(false);
  });
});
