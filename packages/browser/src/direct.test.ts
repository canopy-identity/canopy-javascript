import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type CanopyDirectClientOptions,
  createCanopyDirectClient,
  SERVER_HELD_SESSION,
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

    expect(new TextDecoder().decode(asked.challenge as Uint8Array)).toBe(
      "challenge",
    );
    expect(
      new TextDecoder().decode(asked.allowCredentials?.[0]?.id as Uint8Array),
    ).toBe("cred-1");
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

    expect(new TextDecoder().decode(asked.user.id as Uint8Array)).toBe(
      "user-1",
    );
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
    await heldByServer(h.client.signOut());
    expect(() => h.client.getClaims()).toThrow(CanopyAuthError);
    expect(() => h.client.getAccessTokenClaims()).toThrow(SERVER_HELD_SESSION);
    expect(() => h.client.getPermissionState("deals.update")).toThrow(
      SERVER_HELD_SESSION,
    );
    expect(() => h.client.getOrganizationsState()).toThrow(SERVER_HELD_SESSION);
    expect(h.calls).toHaveLength(before);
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
