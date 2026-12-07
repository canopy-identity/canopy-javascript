import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanopyConfigError, environmentId, resolveConfig } from "./config";
import { canopyProxy } from "./proxy";
import {
  deviceWrite,
  readDevice,
  readSession,
  sessionWrites,
  type DirectSession,
} from "./session";
import { signInFormProps } from "./form-props";
import {
  APP_URL,
  BASE,
  CLIENT_ID,
  CUSTOM_DOMAIN_ISSUER,
  ENVIRONMENT_ID,
  fakeCanopy,
  IDENTITY,
  ISSUER,
  json,
  PUBLISHABLE_KEY,
  type FakeCanopy,
} from "./testing/fake-canopy";

/** The remembered device's cookie on this HTTPS app. */
const DEVICE_COOKIE = "__Host-canopy_device";

/** The cookies `signInFormProps()` reads through `next/headers`. */
let jar: { name: string; value: string }[] = [];

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ getAll: () => jar }),
}));

const SECRET = "a-test-secret-that-is-at-least-32-characters";
const API_KEY = "cnpy_secret_key_for_tests";

/**
 * Every Direct API call the embedded form sends through the direct route,
 * and whether its body names the Environment by the publishable key.
 */
const FORWARDED: [route: string, key: boolean][] = [
  ["login", true],
  ["login/sso-recovery", true],
  ["login/email-otp/start", true],
  ["login/email-otp/verify", true],
  ["login/passkey/options", true],
  ["login/passkey/verify", true],
  ["login/mfa-enroll/totp/verify", true],
  ["login/mfa-enroll/webauthn/options", true],
  ["login/mfa-enroll/webauthn/verify", true],
  ["login/profile", false],
  ["register", true],
  ["mfa/challenge/totp", false],
  ["mfa/challenge/recovery-code", false],
  ["mfa/challenge/email-otp/send", false],
  ["mfa/challenge/email-otp/verify", false],
  ["mfa/challenge/webauthn/options", false],
  ["mfa/challenge/webauthn/verify", false],
  ["verify-email", false],
  ["verify-email-code", true],
  ["resend-verification", true],
  ["forgot-password", true],
  ["forgot-password-code", true],
  ["reset-password", false],
  ["reset-password-code", true],
  ["sso/resolve", true],
  ["sso/authenticate", true],
];

/** The calls that take a remembered device. */
const WITH_DEVICE = new Set([
  "login",
  "login/email-otp/verify",
  "login/passkey/verify",
  "sso/authenticate",
]);

let canopy: FakeCanopy;

beforeEach(async () => {
  jar = [];
  canopy = await fakeCanopy();
  vi.stubGlobal("fetch", canopy.fetch);
  vi.stubEnv("CANOPY_ISSUER", ISSUER);
  vi.stubEnv("CANOPY_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("CANOPY_CLIENT_SECRET", "client-secret-value");
  vi.stubEnv("CANOPY_PUBLISHABLE_KEY", PUBLISHABLE_KEY);
  vi.stubEnv("CANOPY_API_KEY", API_KEY);
  vi.stubEnv("CANOPY_SECRET", SECRET);
  vi.stubEnv("CANOPY_APP_URL", APP_URL);
  vi.stubEnv("CANOPY_BASE_URL", BASE);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

interface Sent {
  origin?: string | null;
  headers?: Record<string, string>;
  cookies?: { name: string; value: string }[];
  body?: string;
  method?: string;
}

/** A call from this site's page, as the embedded form sends it. */
function post(path: string, body: unknown = {}, sent: Sent = {}): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "sec-fetch-site": "same-origin",
    ...(sent.origin === null ? {} : { origin: sent.origin ?? APP_URL }),
    ...(sent.cookies?.length
      ? {
          cookie: sent.cookies
            .map(({ name, value }) => `${name}=${value}`)
            .join("; "),
        }
      : {}),
    ...sent.headers,
  };
  const method = sent.method ?? "POST";

  return new NextRequest(`${APP_URL}${path}`, {
    method,
    headers,
    ...(method === "GET" ? {} : { body: sent.body ?? JSON.stringify(body) }),
  });
}

function getTo(
  path: string,
  cookies: { name: string; value: string }[] = [],
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`${APP_URL}${path}`, {
    headers: {
      ...headers,
      ...(cookies.length
        ? {
            cookie: cookies
              .map(({ name, value }) => `${name}=${value}`)
              .join("; "),
          }
        : {}),
    },
  });
}

function setCookies(
  response: Response,
): { name: string; value: string; raw: string }[] {
  return response.headers.getSetCookie().map((raw) => {
    const [pair = ""] = raw.split(";");
    const [name = "", ...rest] = pair.split("=");

    return { name, value: rest.join("="), raw };
  });
}

function asCookies(response: Response): { name: string; value: string }[] {
  return setCookies(response).map(({ name, value }) => ({ name, value }));
}

function sessionCookiesOf(response: Response) {
  return asCookies(response).filter((cookie) =>
    cookie.name.startsWith("__Host-canopy_session."),
  );
}

async function directSession(
  overrides: Partial<DirectSession> = {},
): Promise<DirectSession> {
  return {
    via: "direct",
    at: await canopy.accessToken({ aud: ENVIRONMENT_ID }),
    rt: "drt_live",
    exp: Math.floor(Date.now() / 1000) + 900,
    who: IDENTITY,
    ...overrides,
  };
}

async function sessionCookies(session: DirectSession) {
  const writes = await sessionWrites(
    session,
    { getAll: () => [] },
    resolveConfig(),
  );

  return writes.map(({ name, value }) => ({ name, value }));
}

function headersOf(headers: Headers | undefined): Record<string, string> {
  const all: Record<string, string> = {};

  headers?.forEach((value, name) => {
    all[name] = value;
  });

  return all;
}

function directCalls() {
  return canopy.requests.filter((r) =>
    r.url.pathname.startsWith("/v1/identity/auth/"),
  );
}

describe("the direct route", () => {
  it("forwards each call the form makes to the same path at Canopy, with the configured key and only the allowed headers", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () => Promise.resolve(json({ data: { ok: true } }));

    for (const [route, key] of FORWARDED) {
      const response = await proxy(
        post(
          `/auth/direct/v1/identity/auth/${route}`,
          {
            publishable_key: "pk_someone_else",
            trusted_device_token: "forged",
            email: "maya@acme.io",
          },
          {
            cookies: [
              { name: "theirs", value: "session" },
              { name: "ca_identity_refresh_token", value: "planted" },
            ],
            headers: {
              authorization: "Bearer planted",
              "x-api-key": "cnpy_planted",
              "x-canopy-client-ip": "198.51.100.1",
              "x-custom": "1",
              "accept-language": "es-ES,es;q=0.9",
              "user-agent": "Browser/1.0",
              "x-forwarded-for": "203.0.113.7, 10.0.0.1",
            },
          },
        ),
      );
      const sent = canopy.requests.at(-1);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: { ok: true } });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(sent?.method).toBe("POST");
      expect(sent?.url.href).toBe(`${BASE}/v1/identity/auth/${route}`);
      expect(headersOf(sent?.headers)).toEqual({
        "content-type": "application/json",
        "x-api-key": API_KEY,
        // The nearest proxy's entry, the right end: the left is the caller's.
        "x-canopy-client-ip": "10.0.0.1",
        "x-canopy-client-user-agent": "Browser/1.0",
        "accept-language": "es-ES,es;q=0.9",
      });
      expect(sent?.json).toEqual({
        email: "maya@acme.io",
        ...(key ? { publishable_key: PUBLISHABLE_KEY } : {}),
      });
    }

    expect(directCalls()).toHaveLength(FORWARDED.length);
  });

  it("passes on the organization a sign-in names, on each sign-in that takes one", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () => Promise.resolve(json({ data: { ok: true } }));

    for (const route of [
      "login",
      "login/email-otp/verify",
      "login/passkey/verify",
      "sso/authenticate",
    ]) {
      await proxy(
        post(`/auth/direct/v1/identity/auth/${route}`, {
          email: "maya@acme.io",
          organization: "org_1",
        }),
      );

      expect(canopy.requests.at(-1)?.json).toMatchObject({
        organization: "org_1",
      });
    }
  });

  it("answers 404 to anything not on the list, refresh included, and sends nothing", async () => {
    const proxy = canopyProxy();

    for (const path of [
      "/auth/direct",
      "/auth/direct/",
      "/auth/direct/v1/identity/auth/refresh",
      "/auth/direct/v1/identity/auth/config",
      "/auth/direct/v1/identity/auth/switch-organization",
      "/auth/direct/v1/identity/auth/organizations",
      "/auth/direct/v1/identity/auth/login/",
      "/auth/direct/v1/identity/auth/LOGIN",
      "/auth/direct/v1/identity/auth/%6Cogin",
      "/auth/direct/v1/identity/auth/login/../refresh",
      "/auth/direct/login",
      "/auth/direct/v1/identity/auth/__proto__",
      "/auth/direct//v1/identity/auth/login",
    ]) {
      const response = await proxy(post(path));

      expect(response.status, path).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    const read = await proxy(
      post("/auth/direct/v1/identity/auth/login", {}, { method: "GET" }),
    );

    expect(read.status).toBe(404);
    expect(canopy.requests).toHaveLength(0);
  });

  it("refuses a write from any other origin, or none, with 403", async () => {
    const proxy = canopyProxy();
    const path = "/auth/direct/v1/identity/auth/login";

    for (const origin of [
      null,
      "null",
      "",
      "https://evil.example",
      "http://app.example.com",
      "https://app.example.com.evil.example",
      "https://app.example.com:8443",
      "https://app.example.com/",
    ]) {
      const response = await proxy(post(path, {}, { origin }));

      expect(response.status, String(origin)).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    for (const site of ["cross-site", "same-site", "none"]) {
      const response = await proxy(
        post(path, {}, { headers: { "sec-fetch-site": site } }),
      );

      expect(response.status, site).toBe(403);
    }

    expect(canopy.requests).toHaveLength(0);
  });

  it("takes only one JSON object of at most 64 KB, and refuses anything else with 400", async () => {
    const proxy = canopyProxy();
    const path = "/auth/direct/v1/identity/auth/login";
    const refused = [
      post(path, {}, { headers: { "content-type": "text/plain" } }),
      post(path, {}, { headers: { "content-type": "application/jsonx" } }),
      post(
        path,
        {},
        { headers: { "content-type": "application/x-www-form-urlencoded" } },
      ),
      post(path, [1, 2]),
      post(path, null),
      post(path, "a string"),
      post(path, {}, { body: "{not json" }),
      post(path, {}, { body: "" }),
      post(path, { pad: "x".repeat(64 * 1024) }),
    ];

    for (const request of refused) {
      const response = await proxy(request);

      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    expect(canopy.requests).toHaveLength(0);

    const accepted = await proxy(
      post(
        path,
        { email: "maya@acme.io" },
        { headers: { "content-type": "application/json; charset=utf-8" } },
      ),
    );

    expect(accepted.status).toBe(200);
  });

  it("never passes on a cookie Canopy sets", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json({ data: { message: "sent" } }, 200, {
          "set-cookie": "ca_identity_refresh_token=leaked; HttpOnly",
        }),
      );

    const response = await proxy(
      post("/auth/direct/v1/identity/auth/forgot-password", {
        email: "m@a.io",
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("passes on Canopy's refusal as its code and message, with Retry-After", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json(
          {
            error: {
              code: "auth.invalid_credentials",
              message: "Wrong email or password.",
              details: { field: "password" },
            },
            extra: "dropped",
          },
          429,
          { "retry-after": "120" },
        ),
      );

    const response = await proxy(post("/auth/direct/v1/identity/auth/login"));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("120");
    expect(await response.json()).toEqual({
      error: {
        code: "auth.invalid_credentials",
        message: "Wrong email or password.",
      },
    });
  });

  it("answers 502 in Canopy's error shape when Canopy cannot be reached or redirects", async () => {
    const proxy = canopyProxy();
    const signals: (AbortSignal | null | undefined)[] = [];

    vi.stubGlobal("fetch", (_input: unknown, init?: RequestInit) => {
      signals.push(init?.signal);

      return Promise.reject(new TypeError("fetch failed"));
    });

    const unreachable = await proxy(
      post("/auth/direct/v1/identity/auth/login"),
    );

    expect(unreachable.status).toBe(502);
    expect(await unreachable.json()).toEqual({
      error: {
        code: "connection_failed",
        message: "Canopy could not be reached.",
      },
    });
    expect(unreachable.headers.get("cache-control")).toBe("no-store");
    expect(signals[0]).toBeInstanceOf(AbortSignal);

    vi.stubGlobal("fetch", (_input: unknown, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");

      return Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://elsewhere.example/" },
        }),
      );
    });

    const redirected = await proxy(post("/auth/direct/v1/identity/auth/login"));

    expect(redirected.status).toBe(502);
    expect(redirected.headers.get("location")).toBeNull();
  });
});

describe("a sign-in answer", () => {
  it("seals the session into the cookie and sends the browser only who signed in and the next screen", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      canopy.directSession({
        mfa_enrollment_pending: true,
        grace_expires_at: "2030-01-01T00:00:00.000Z",
        recovery_codes: null,
        device_remembered: true,
        trusted_device_token: "device_1",
        trusted_device_expires_at: new Date(
          Date.now() + 30 * 86_400_000,
        ).toISOString(),
        identity: { ...IDENTITY, password_hash: "never" },
      });

    const response = await proxy(
      post("/auth/direct/v1/identity/auth/mfa/challenge/totp", {
        challenge_token: "challenge_1",
        code: "123456",
        remember_device: true,
      }),
    );
    const body = (await response.json()) as { data: Record<string, unknown> };
    const raw = JSON.stringify(body);
    const written = setCookies(response);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(body)).toEqual(["data"]);
    expect(Object.keys(body.data).sort()).toEqual([
      "device_remembered",
      "grace_expires_at",
      "identity",
      "mfa_enrollment_pending",
      "recovery_codes",
      "requires_mfa_challenge",
    ]);
    expect(body.data["identity"]).toEqual(IDENTITY);
    expect(raw).not.toContain("eyJ");
    expect(raw).not.toContain("drt_");
    expect(raw).not.toContain("device_1");
    expect(written.every((cookie) => /HttpOnly/i.test(cookie.raw))).toBe(true);
    expect(
      written
        .filter((cookie) => cookie.name !== "__Host-canopy_step_up")
        .every((cookie) => /SameSite=lax/i.test(cookie.raw)),
    ).toBe(true);
    // A new session carries no step-up proof of an earlier one.
    expect(
      written.find((cookie) => cookie.name === "__Host-canopy_step_up")?.raw,
    ).toMatch(/Max-Age=0/);

    const stored = await readSession(
      { getAll: () => sessionCookiesOf(response) },
      resolveConfig(),
    );

    expect(stored).toMatchObject({
      via: "direct",
      rt: canopy.refreshTokens.at(-1),
      who: IDENTITY,
    });
    // Sealed: the tokens are not in any cookie, and it opens with the app's
    // secret alone. ("eyJ" is not looked for in the cookie: sealed bytes
    // hold any three characters about once in a hundred cookies.)
    expect(stored?.at).toMatch(/^eyJ/);
    expect(response.headers.get("set-cookie")).not.toContain(stored?.at);
    expect(
      await readSession(
        { getAll: () => sessionCookiesOf(response) },
        resolveConfig({ secret: "another-secret-that-is-at-least-32-chars" }),
      ),
    ).toBeNull();
    expect(stored && "who" in stored && Object.keys(stored.who)).toEqual([
      "id",
      "email",
      "first_name",
      "last_name",
    ]);

    const device = written.find((cookie) => cookie.name === DEVICE_COOKIE);

    expect((await readDevice(device?.value, resolveConfig()))?.token).toBe(
      "device_1",
    );

    // The next sign-in on this browser presents the remembered device.
    canopy.directAnswer = () => canopy.directSession();
    await proxy(
      post(
        "/auth/direct/v1/identity/auth/login",
        { email: IDENTITY.email, password: "pw" },
        { cookies: [{ name: DEVICE_COOKIE, value: device?.value ?? "" }] },
      ),
    );

    expect(directCalls().at(-1)?.json).toEqual({
      email: IDENTITY.email,
      password: "pw",
      publishable_key: PUBLISHABLE_KEY,
      trusted_device_token: "device_1",
    });
  });

  it("sends the remembered device only to the calls that take one, and none it cannot open", async () => {
    const proxy = canopyProxy();
    const device = await deviceWrite(
      { token: "device_1", exp: Math.floor(Date.now() / 1000) + 3600 },
      resolveConfig(),
    );

    canopy.directAnswer = () => Promise.resolve(json({ data: {} }));

    for (const [route] of FORWARDED) {
      await proxy(
        post(
          `/auth/direct/v1/identity/auth/${route}`,
          {},
          { cookies: [{ name: DEVICE_COOKIE, value: device.value }] },
        ),
      );

      expect(directCalls().at(-1)?.json?.["trusted_device_token"], route).toBe(
        WITH_DEVICE.has(route) ? "device_1" : undefined,
      );
    }

    await proxy(
      post(
        "/auth/direct/v1/identity/auth/login",
        {},
        { cookies: [{ name: DEVICE_COOKIE, value: "v1.forged" }] },
      ),
    );

    expect(directCalls().at(-1)?.json).not.toHaveProperty(
      "trusted_device_token",
    );
  });

  it("answers 500 and sets no cookie when Canopy delivers no refresh token to this server", async () => {
    const proxy = canopyProxy();

    for (const answer of [
      async () =>
        json({
          data: {
            requires_mfa_challenge: false,
            expires_in: 900,
            identity: IDENTITY,
            access_token: await canopy.accessToken({ aud: ENVIRONMENT_ID }),
            token_type: "Bearer",
          },
        }),
      () =>
        Promise.resolve(
          json({ data: { identity: IDENTITY, refresh_token: "drt_orphan" } }),
        ),
    ]) {
      canopy.directAnswer = answer;

      const response = await proxy(
        post("/auth/direct/v1/identity/auth/login", {
          email: IDENTITY.email,
          password: "pw",
        }),
      );
      const raw = await response.text();

      expect(response.status).toBe(500);
      expect(JSON.parse(raw)).toMatchObject({
        error: { code: "session_not_delivered" },
      });
      expect(raw).not.toContain("eyJ");
      expect(raw).not.toContain("drt_");
      expect(response.headers.getSetCookie()).toEqual([]);
    }
  });

  it("answers 500 when a credential sits inside an answer that opened no session", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json({
          data: {
            requires_mfa_challenge: true,
            mfa_challenge: { session: { refresh_token: "drt_nested" } },
          },
        }),
      );

    const response = await proxy(
      post("/auth/direct/v1/identity/auth/login", {
        email: IDENTITY.email,
        password: "pw",
      }),
    );
    const raw = await response.text();

    expect(response.status).toBe(500);
    expect(raw).not.toContain("drt_");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("leaves the sign-in page open when it sits inside a protected path", async () => {
    const proxy = canopyProxy({ protect: ["/"], signInPage: "/sign-in" });
    const response = await proxy(getTo("/sign-in", []));

    expect(response.headers.get("location")).toBeNull();
  });

  it("passes a step before any session through as Canopy answered it", async () => {
    const proxy = canopyProxy();
    const challenge = {
      requires_mfa_challenge: true,
      expires_in: 0,
      identity: IDENTITY,
      mfa_challenge: {
        challenge_token: "challenge_1",
        available_factors: ["totp", "email_otp"],
        expires_at: "2030-01-01T00:00:00.000Z",
      },
    };

    canopy.directAnswer = () => Promise.resolve(json({ data: challenge }));

    const response = await proxy(
      post("/auth/direct/v1/identity/auth/login", {
        email: IDENTITY.email,
        password: "pw",
      }),
    );

    expect(await response.json()).toEqual({ data: challenge });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("passes a sign-in held for answers through, then seals the session its answers finish with", async () => {
    const proxy = canopyProxy();
    const hold = {
      requires_mfa_challenge: false,
      requires_profile_completion: true,
      expires_in: 600,
      identity: IDENTITY,
      recovery_codes: ["aaaa-bbbb"],
      profile_completion: {
        completion_token: "completion_1",
        fields: [
          {
            key: "company",
            type: "short_text",
            required: true,
            label: "Company",
          },
        ],
        expires_at: "2030-01-01T00:00:00.000Z",
      },
    };

    canopy.directAnswer = (route) =>
      route === "login/profile"
        ? canopy.directSession({
            device_remembered: true,
            trusted_device_token: "device_1",
            trusted_device_expires_at: new Date(
              Date.now() + 30 * 86_400_000,
            ).toISOString(),
          })
        : Promise.resolve(json({ data: hold }));

    const held = await proxy(
      post("/auth/direct/v1/identity/auth/login", {
        email: IDENTITY.email,
        password: "pw",
      }),
    );

    expect(held.status).toBe(200);
    expect(await held.json()).toEqual({ data: hold });
    expect(held.headers.getSetCookie()).toEqual([]);

    const finished = await proxy(
      post("/auth/direct/v1/identity/auth/login/profile", {
        completion_token: "completion_1",
        profile: { company: "Acme" },
        publishable_key: "pk_someone_else",
      }),
    );
    const body = (await finished.json()) as { data: Record<string, unknown> };

    expect(finished.status).toBe(200);
    // The answers go as the page sent them, naming no Environment: the
    // held sign-in already names it.
    expect(directCalls().at(-1)?.json).toEqual({
      completion_token: "completion_1",
      profile: { company: "Acme" },
    });
    expect(body.data["identity"]).toEqual(IDENTITY);
    expect(body.data["device_remembered"]).toBe(true);
    expect(JSON.stringify(body)).not.toContain("device_1");
    expect(
      await readSession(
        { getAll: () => sessionCookiesOf(finished) },
        resolveConfig(),
      ),
    ).toMatchObject({ via: "direct", who: IDENTITY });

    const device = setCookies(finished).find(
      (cookie) => cookie.name === DEVICE_COOKIE,
    );

    expect((await readDevice(device?.value, resolveConfig()))?.token).toBe(
      "device_1",
    );
  });
});

describe("a Direct API session", () => {
  it("sends nothing to Canopy while the access token is valid", async () => {
    const proxy = canopyProxy({ protect: ["/reports"] });
    const cookies = await sessionCookies(await directSession());

    for (let i = 0; i < 5; i += 1) {
      const response = await proxy(getTo("/reports", cookies));

      expect(response.headers.get("location")).toBeNull();
    }

    expect(canopy.requests).toHaveLength(0);
  });

  it("refreshes through the Direct API shortly before expiry, keeps who signed in, and re-seals", async () => {
    const proxy = canopyProxy();
    const cookies = await sessionCookies(
      await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
    );
    const response = await proxy(
      getTo("/reports", cookies, {
        "user-agent": "Browser/1.0",
        "x-forwarded-for": "203.0.113.7",
      }),
    );
    const refreshes = directCalls();

    expect(refreshes).toHaveLength(1);
    expect(refreshes[0]?.url.href).toBe(`${BASE}/v1/identity/auth/refresh`);
    expect(refreshes[0]?.json).toEqual({ refresh_token: "drt_live" });
    expect(headersOf(refreshes[0]?.headers)).toEqual({
      "content-type": "application/json",
      "x-api-key": API_KEY,
      "x-canopy-client-ip": "203.0.113.7",
      "x-canopy-client-user-agent": "Browser/1.0",
    });
    expect(
      canopy.requests.filter((r) => r.url.pathname === "/oauth/token"),
    ).toHaveLength(0);

    const stored = await readSession(
      { getAll: () => sessionCookiesOf(response) },
      resolveConfig(),
    );

    expect(stored).toMatchObject({
      via: "direct",
      rt: canopy.refreshTokens.at(-1),
      who: IDENTITY,
    });
    expect(response.headers.get("x-middleware-request-cookie")).toContain(
      "__Host-canopy_session.0=",
    );
  });

  it("sends one refresh for requests of one page that arrive together", async () => {
    const proxy = canopyProxy();
    const cookies = await sessionCookies(
      await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
    );

    await Promise.all(
      ["/reports", "/reports/a", "/reports/b"].map((path) =>
        proxy(getTo(path, cookies)),
      ),
    );

    expect(directCalls()).toHaveLength(1);
  });

  it("clears the session when Canopy refuses the refresh, and sends a protected page to the sign-in page", async () => {
    canopy.directAnswer = () =>
      Promise.resolve(
        json(
          { error: { code: "auth.refresh_token_revoked", message: "ended" } },
          401,
        ),
      );

    const proxy = canopyProxy({
      protect: ["/reports"],
      signInPage: "/sign-in",
    });
    const cookies = await sessionCookies(
      await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
    );
    const response = await proxy(getTo("/reports/2026?tab=q1", cookies));
    const location = new URL(response.headers.get("location") ?? "");

    expect(location.origin).toBe(APP_URL);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("returnTo")).toBe("/reports/2026?tab=q1");
    expect(
      setCookies(response)
        .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
        .every((cookie) => /Max-Age=0/.test(cookie.raw)),
    ).toBe(true);
  });

  it("keeps the session while Canopy cannot be reached and the token is still valid", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));

    const proxy = canopyProxy({ protect: ["/reports"] });
    const cookies = await sessionCookies(
      await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
    );
    const response = await proxy(getTo("/reports", cookies));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    // Nothing is written: the browser keeps the cookies it holds.
    expect(setCookies(response)).toEqual([]);
  });

  it("signs out through the Direct API's logout, clears the cookie and lands on this site", async () => {
    const proxy = canopyProxy();
    const response = await proxy(
      getTo("/auth/sign-out", await sessionCookies(await directSession())),
    );
    const logout = directCalls();

    expect(logout).toHaveLength(1);
    expect(logout[0]?.url.href).toBe(`${BASE}/v1/identity/auth/logout`);
    expect(logout[0]?.json).toEqual({ refresh_token: "drt_live" });
    expect(logout[0]?.headers.get("x-api-key")).toBe(API_KEY);
    expect(response.headers.get("location")).toBe(`${APP_URL}/`);
    expect(
      canopy.requests.some((r) => r.url.pathname === "/oauth/revoke"),
    ).toBe(false);
    expect(
      setCookies(response)
        .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
        .every((cookie) => /Max-Age=0/.test(cookie.raw)),
    ).toBe(true);
  });

  it("works with no Hosted Login client configured at all", async () => {
    vi.stubEnv("CANOPY_CLIENT_ID", "");
    vi.stubEnv("CANOPY_CLIENT_SECRET", "");

    const proxy = canopyProxy({
      protect: ["/reports"],
      signInPage: "/sign-in",
    });
    const signedIn = await proxy(
      post("/auth/direct/v1/identity/auth/login", {
        email: IDENTITY.email,
        password: "pw",
      }),
    );
    const guarded = await proxy(getTo("/reports"));
    const signedOut = await proxy(getTo("/auth/sign-out"));

    expect(sessionCookiesOf(signedIn).length).toBeGreaterThan(0);
    expect(new URL(guarded.headers.get("location") ?? "").pathname).toBe(
      "/sign-in",
    );
    expect(signedOut.headers.get("location")).toBe(`${APP_URL}/`);
    await expect(proxy(getTo("/auth/sign-in"))).rejects.toThrow(
      /CANOPY_CLIENT_ID/,
    );
  });
});

describe("configuration", () => {
  it("asks for the publishable key and the secret key only where the direct route needs them", async () => {
    const route = () =>
      canopyProxy()(post("/auth/direct/v1/identity/auth/login"));

    vi.stubEnv("CANOPY_PUBLISHABLE_KEY", "");
    await expect(route()).rejects.toThrow(CanopyConfigError);
    await expect(route()).rejects.toThrow(/CANOPY_PUBLISHABLE_KEY is not set/);
    expect((await canopyProxy()(getTo("/pricing"))).status).toBe(200);

    vi.stubEnv("CANOPY_PUBLISHABLE_KEY", PUBLISHABLE_KEY);
    vi.stubEnv("CANOPY_API_KEY", "");
    await expect(route()).rejects.toThrow(/CANOPY_API_KEY is not set/);

    vi.stubEnv("CANOPY_API_KEY", API_KEY);
    vi.stubEnv("CANOPY_PUBLISHABLE_KEY", "cnpy_secret_key_for_tests");
    await expect(route()).rejects.toThrow(/CANOPY_PUBLISHABLE_KEY must be/);
    expect(canopy.requests).toHaveLength(0);
  });

  it("throws, rather than ending the session, when a refresh is missing its key", async () => {
    const cookies = await sessionCookies(
      await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
    );

    vi.stubEnv("CANOPY_API_KEY", "");
    await expect(canopyProxy()(getTo("/reports", cookies))).rejects.toThrow(
      /CANOPY_API_KEY is not set/,
    );
    expect(canopy.requests).toHaveLength(0);
  });

  it("asks for the OAuth client only where Hosted Login needs it", async () => {
    vi.stubEnv("CANOPY_CLIENT_ID", "");
    await expect(canopyProxy()(getTo("/auth/sign-in"))).rejects.toThrow(
      /CANOPY_CLIENT_ID is not set/,
    );

    vi.stubEnv("CANOPY_CLIENT_ID", CLIENT_ID);
    vi.stubEnv("CANOPY_CLIENT_SECRET", "");
    await expect(canopyProxy()(getTo("/auth/sign-in"))).rejects.toThrow(
      /CANOPY_CLIENT_SECRET is not set/,
    );
    expect(canopy.requests).toHaveLength(0);
  });

  it("asks for the Environment's id when a Direct API session needs it and the issuer is a custom auth domain", async () => {
    vi.stubEnv("CANOPY_ISSUER", CUSTOM_DOMAIN_ISSUER);

    await expect(
      canopyProxy()(post("/auth/direct/v1/identity/auth/login")),
    ).rejects.toThrow(/Set CANOPY_ENVIRONMENT_ID/);
    await expect(signInFormProps()).rejects.toThrow(
      /Set CANOPY_ENVIRONMENT_ID to it when CANOPY_ISSUER is a custom auth domain/,
    );
    expect(canopy.requests).toHaveLength(0);
  });

  it("takes the Environment's id from CANOPY_ENVIRONMENT_ID on a custom auth domain, and calls Canopy there", async () => {
    vi.stubEnv("CANOPY_ISSUER", CUSTOM_DOMAIN_ISSUER);
    vi.stubEnv("CANOPY_ENVIRONMENT_ID", ENVIRONMENT_ID.toUpperCase());

    expect(environmentId(resolveConfig())).toBe(ENVIRONMENT_ID);
    expect((await signInFormProps()).canopyOrigin).toBe(CUSTOM_DOMAIN_ISSUER);

    const response = await canopyProxy()(
      post("/auth/direct/v1/identity/auth/login", {
        email: IDENTITY.email,
        password: "pw",
      }),
    );

    expect(response.status).toBe(200);
    expect(directCalls().map((r) => r.url.href)).toEqual([
      `${CUSTOM_DOMAIN_ISSUER}/v1/identity/auth/login`,
    ]);
  });

  it("refuses a CANOPY_ENVIRONMENT_ID that is not an Environment's id", async () => {
    vi.stubEnv("CANOPY_ENVIRONMENT_ID", "production");

    expect(() => resolveConfig()).toThrow(
      /CANOPY_ENVIRONMENT_ID must be the Environment's id, a UUID/,
    );
    await expect(signInFormProps()).rejects.toThrow(CanopyConfigError);
  });

  it("refuses a CANOPY_ENVIRONMENT_ID that names another Environment than the issuer", async () => {
    vi.stubEnv("CANOPY_ENVIRONMENT_ID", "00000000-0000-4000-8000-000000000000");

    await expect(signInFormProps()).rejects.toThrow(
      /CANOPY_ENVIRONMENT_ID .* and CANOPY_ISSUER .* name different Environments/,
    );
    await expect(
      canopyProxy()(post("/auth/direct/v1/identity/auth/login")),
    ).rejects.toThrow(/name different Environments/);
    expect(canopy.requests).toHaveLength(0);

    vi.stubEnv("CANOPY_ENVIRONMENT_ID", ENVIRONMENT_ID);
    expect(environmentId(resolveConfig())).toBe(ENVIRONMENT_ID);
  });

  it("refuses a sign-in page that is not a path on this site", () => {
    for (const signInPage of [
      "https://evil.example/sign-in",
      "//evil.example",
      "sign-in",
    ]) {
      expect(() => canopyProxy({ signInPage })).toThrow(CanopyConfigError);
    }
  });

  it("gives the form the publishable key, Canopy's origin and the route, and nobody signed in without a session", async () => {
    const props = await signInFormProps();

    expect(props).toEqual({
      publishableKey: PUBLISHABLE_KEY,
      canopyOrigin: BASE,
      directPath: "/auth/direct",
      identity: null,
    });
    expect(JSON.stringify(props)).not.toContain(API_KEY);
    expect(JSON.stringify(props)).not.toContain(SECRET);
  });
});
