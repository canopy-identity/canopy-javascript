import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanopyConfigError, resolveConfig } from "./config";
import { accountFormProps, signInFormProps } from "./form-props";
import { canopyProxy } from "./proxy";
import {
  deviceWrite,
  readSession,
  readStepUp,
  sessionWrites,
  stepUpWrite,
  type DirectSession,
  type HostedLoginSession,
  type StoredSession,
} from "./session";
import {
  APP_URL,
  BASE,
  CLIENT_ID,
  ENVIRONMENT_ID,
  fakeCanopy,
  IDENTITY,
  ISSUER,
  json,
  PUBLISHABLE_KEY,
  type FakeCanopy,
} from "./testing/fake-canopy";

/** The cookies' names on this HTTPS app. */
const DEVICE_COOKIE = "__Host-canopy_device";
const STEP_UP_COOKIE = "__Host-canopy_step_up";

/** The cookies the form props read through `next/headers`, set per test. */
let jar: { name: string; value: string }[] = [];

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ getAll: () => jar }),
}));

const SECRET = "a-test-secret-that-is-at-least-32-characters";
const API_KEY = "cnpy_secret_key_for_tests";
const ID = "0b9f2a64-1c3e-4d5f-8a7b-9c0d1e2f3a4b";
const STEP_UP_TOKEN = "sut_held_by_the_server";

type Method = "GET" | "POST" | "PATCH" | "DELETE";

interface Forwarded {
  method: Method;
  route: string;
  /** `account`: needs the session; `either`: uses it when there is one; `none`: never. */
  session: "account" | "either" | "none";
  /** The API reads the step-up proof here. */
  stepUp?: true;
}

/**
 * Every call the two forms make through the direct route, as the browser
 * client sends them in `session: "server"` mode (`direct.ts` and
 * `account.ts` in `@canopy-io/browser`), with what each needs. Derived from
 * the client, not from the proxy, so a route the proxy drops fails here.
 */
const FORWARDED: Forwarded[] = [
  { method: "POST", route: "login", session: "none" },
  { method: "POST", route: "login/sso-recovery", session: "none" },
  { method: "POST", route: "login/email-otp/start", session: "none" },
  { method: "POST", route: "login/email-otp/verify", session: "none" },
  { method: "POST", route: "login/passkey/options", session: "none" },
  { method: "POST", route: "login/passkey/verify", session: "none" },
  { method: "POST", route: "login/mfa-enroll/totp/verify", session: "none" },
  {
    method: "POST",
    route: "login/mfa-enroll/webauthn/options",
    session: "none",
  },
  {
    method: "POST",
    route: "login/mfa-enroll/webauthn/verify",
    session: "none",
  },
  { method: "POST", route: "login/profile", session: "none" },
  { method: "POST", route: "register", session: "none" },
  { method: "POST", route: "mfa/challenge/totp", session: "none" },
  { method: "POST", route: "mfa/challenge/recovery-code", session: "none" },
  { method: "POST", route: "mfa/challenge/email-otp/send", session: "none" },
  { method: "POST", route: "mfa/challenge/email-otp/verify", session: "none" },
  { method: "POST", route: "mfa/challenge/webauthn/options", session: "none" },
  { method: "POST", route: "mfa/challenge/webauthn/verify", session: "none" },
  { method: "POST", route: "verify-email", session: "none" },
  { method: "POST", route: "verify-email-code", session: "none" },
  { method: "POST", route: "resend-verification", session: "none" },
  { method: "POST", route: "forgot-password", session: "none" },
  { method: "POST", route: "forgot-password-code", session: "none" },
  { method: "POST", route: "reset-password", session: "none" },
  { method: "POST", route: "reset-password-code", session: "none" },
  { method: "POST", route: "sso/resolve", session: "none" },
  { method: "POST", route: "sso/authenticate", session: "none" },
  { method: "POST", route: "verify-email/check", session: "none" },
  { method: "POST", route: "verify-email/resend-link", session: "none" },
  { method: "POST", route: "reset-password/check", session: "none" },
  { method: "POST", route: "invite-info", session: "either" },
  { method: "POST", route: "accept-invite", session: "either" },
  { method: "GET", route: "me", session: "account" },
  { method: "PATCH", route: "me", session: "account" },
  { method: "GET", route: "me/security", session: "account" },
  {
    method: "POST",
    route: "change-password",
    session: "account",
    stepUp: true,
  },
  { method: "POST", route: "set-password", session: "account", stepUp: true },
  { method: "POST", route: "change-email", session: "account", stepUp: true },
  { method: "POST", route: "change-email/confirm", session: "account" },
  { method: "GET", route: "sessions", session: "account" },
  { method: "DELETE", route: `sessions/${ID}`, session: "account" },
  { method: "POST", route: "sessions/revoke-others", session: "account" },
  { method: "POST", route: "sessions/revoke-all", session: "account" },
  { method: "GET", route: "mfa/factors", session: "account" },
  {
    method: "DELETE",
    route: `mfa/factors/${ID}`,
    session: "account",
    stepUp: true,
  },
  {
    method: "POST",
    route: "mfa/totp/enroll/start",
    session: "account",
    stepUp: true,
  },
  { method: "POST", route: "mfa/totp/enroll/verify", session: "account" },
  {
    method: "POST",
    route: "mfa/webauthn/enroll/options",
    session: "account",
    stepUp: true,
  },
  { method: "POST", route: "mfa/webauthn/enroll/verify", session: "account" },
  {
    method: "POST",
    route: "mfa/recovery-codes/regenerate",
    session: "account",
    stepUp: true,
  },
  { method: "GET", route: "mfa/trusted-devices", session: "account" },
  { method: "DELETE", route: "mfa/trusted-devices", session: "account" },
  {
    method: "DELETE",
    route: `mfa/trusted-devices/${ID}`,
    session: "account",
  },
  { method: "POST", route: "mfa/step-up", session: "account" },
  { method: "POST", route: "mfa/step-up/email", session: "account" },
  { method: "POST", route: "mfa/step-up/webauthn/options", session: "account" },
  { method: "POST", route: "mfa/step-up/webauthn/verify", session: "account" },
  { method: "GET", route: "social-links", session: "account" },
  {
    method: "POST",
    route: "social-links/google/start",
    session: "account",
    stepUp: true,
  },
  { method: "POST", route: "social-links/complete", session: "account" },
  {
    method: "DELETE",
    route: `social-links/${ID}`,
    session: "account",
    stepUp: true,
  },
  { method: "POST", route: "switch-organization", session: "account" },
];

/** The routes the proxy answers itself. */
const OWN: { method: Method; route: string }[] = [
  { method: "POST", route: "logout" },
  { method: "DELETE", route: "mfa/step-up" },
];

const STEP_UP_ROUTES = new Set(["mfa/step-up", "mfa/step-up/webauthn/verify"]);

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
});

interface Sent {
  body?: unknown;
  /** A raw body, sent as it is. */
  raw?: string;
  origin?: string | null;
  fetchSite?: string | null;
  cookies?: { name: string; value: string }[];
  headers?: Record<string, string>;
  query?: string;
}

/** A call from this site's page, as the browser client sends it. */
function call(method: Method, route: string, sent: Sent = {}): NextRequest {
  const withBody =
    method === "POST" ||
    method === "PATCH" ||
    (method === "DELETE" &&
      (sent.body !== undefined || sent.raw !== undefined));
  const headers: Record<string, string> = {
    ...(withBody ? { "content-type": "application/json" } : {}),
    ...(sent.fetchSite === null
      ? {}
      : { "sec-fetch-site": sent.fetchSite ?? "same-origin" }),
    // A browser sends no Origin on a same-origin GET.
    ...(sent.origin === null || (method === "GET" && sent.origin === undefined)
      ? {}
      : { origin: sent.origin ?? APP_URL }),
    ...(sent.cookies?.length
      ? {
          cookie: sent.cookies
            .map(({ name, value }) => `${name}=${value}`)
            .join("; "),
        }
      : {}),
    ...sent.headers,
  };

  return new NextRequest(
    `${APP_URL}/auth/direct/v1/identity/auth/${route}${sent.query ?? ""}`,
    {
      method,
      headers,
      ...(withBody
        ? { body: sent.raw ?? JSON.stringify(sent.body ?? {}) }
        : {}),
    },
  );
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

async function cookiesOf(
  session: StoredSession,
): Promise<{ name: string; value: string }[]> {
  const writes = await sessionWrites(
    session,
    { getAll: () => [] },
    resolveConfig(),
  );

  return writes.map(({ name, value }) => ({ name, value }));
}

async function stepUpCookie(
  sub = IDENTITY.id,
  exp = Math.floor(Date.now() / 1000) + 300,
): Promise<{ name: string; value: string }> {
  const write = await stepUpWrite(
    { token: STEP_UP_TOKEN, exp, sub },
    resolveConfig(),
  );

  return { name: write.name, value: write.value };
}

function toCanopy() {
  return canopy.requests.filter((r) =>
    r.url.pathname.startsWith("/v1/identity/auth/"),
  );
}

/** The whole response as the page receives it: status, every header, the body. */
async function serialised(response: Response): Promise<string> {
  const headers: string[] = [];

  response.headers.forEach((value, name) => {
    headers.push(`${name}: ${value}`);
  });

  return `${response.status}\n${headers.join("\n")}\n\n${await response.text()}`;
}

/** The linked account `POST social-links/complete` answers with. */
const LINKED_ACCOUNT = {
  id: ID,
  label: "Google",
  slug: "google",
  kind: "google",
  method: "social",
  email: "ada@gmail.test",
  linked_at: "2026-12-01T00:00:00.000Z",
  last_used_at: null,
};

/** What Canopy answers each route with, by default: its own shapes. */
function answerFor(route: string): Promise<Response> {
  if (route === "social-links/complete") {
    return Promise.resolve(json({ data: LINKED_ACCOUNT }));
  }

  if (STEP_UP_ROUTES.has(route)) {
    return Promise.resolve(
      json({
        data: {
          step_up_token: "sut_new_proof",
          expires_at: new Date(Date.now() + 300_000).toISOString(),
        },
      }),
    );
  }

  if (route === "login" || route === "refresh") {
    return canopy.directSession();
  }

  if (
    route.startsWith("sessions/") ||
    route.startsWith("mfa/trusted-devices") ||
    route.startsWith("social-links/") ||
    route.startsWith("mfa/factors/")
  ) {
    return Promise.resolve(new Response(null, { status: 204 }));
  }

  if (
    ["sessions", "mfa/factors", "mfa/trusted-devices", "social-links"].includes(
      route,
    )
  ) {
    return Promise.resolve(
      json({ items: [{ id: ID }], pagination: { page: 1 } }),
    );
  }

  return Promise.resolve(json({ data: { ok: true } }));
}

describe("the direct route's account calls", () => {
  it("forwards each call with its method to the same path, with the session's bearer and only the allowed headers", async () => {
    const proxy = canopyProxy({ trustedProxyHops: 1 });
    const session = await directSession();
    const cookies = [
      ...(await cookiesOf(session)),
      await stepUpCookie(),
      { name: "theirs", value: "page-cookie" },
    ];

    canopy.directAnswer = (route) => answerFor(route);

    for (const { method, route, session: needs } of FORWARDED) {
      const response = await proxy(
        call(method, route, {
          body: method === "GET" ? undefined : { name: "Ada" },
          cookies,
          headers: {
            authorization: "Bearer planted",
            "x-api-key": "cnpy_planted",
            "x-mfa-step-up-token": "planted",
            "x-canopy-client-ip": "198.51.100.1",
            "x-custom": "1",
            "if-none-match": '"tag"',
            "accept-language": "fr",
            "user-agent": "Browser/1.0",
            "x-forwarded-for": "203.0.113.7",
          },
        }),
      );
      const sent = toCanopy().at(-1);
      const label = `${method} ${route}`;
      const headers: Record<string, string> = {};

      sent?.headers.forEach((value, name) => {
        headers[name] = value;
      });

      expect(response.status, label).toBeLessThan(300);
      expect(response.headers.get("cache-control"), label).toBe("no-store");
      expect(sent?.method, label).toBe(method);
      expect(sent?.url.href, label).toBe(`${BASE}/v1/identity/auth/${route}`);
      expect(headers["authorization"], label).toBe(
        needs === "none" ? undefined : `Bearer ${session.at}`,
      );
      expect(headers["x-api-key"], label).toBe(API_KEY);
      expect(headers["x-canopy-client-ip"], label).toBe("203.0.113.7");
      expect(headers["x-canopy-client-user-agent"], label).toBe("Browser/1.0");
      expect(headers["accept-language"], label).toBe("fr");
      expect(headers["content-type"], label).toBe(
        method === "GET" ? undefined : "application/json",
      );
      expect(headers["cookie"], label).toBeUndefined();
      expect(headers["x-custom"], label).toBeUndefined();
      expect(headers["if-none-match"], label).toBeUndefined();
      expect(headers["x-mfa-step-up-token"], label).not.toBe("planted");
      expect(
        Object.keys(headers).every((name) =>
          [
            "authorization",
            "x-api-key",
            "x-canopy-client-ip",
            "x-canopy-client-user-agent",
            "accept-language",
            "content-type",
            "x-mfa-step-up-token",
          ].includes(name),
        ),
        label,
      ).toBe(true);
    }

    expect(toCanopy()).toHaveLength(FORWARDED.length);
  });

  it("sends the step-up proof it holds on exactly the routes the API reads it on, and only for the identity that earned it", async () => {
    const proxy = canopyProxy();
    const cookies = [
      ...(await cookiesOf(await directSession())),
      await stepUpCookie(),
    ];

    canopy.directAnswer = (route) => answerFor(route);

    for (const { method, route, stepUp } of FORWARDED) {
      await proxy(call(method, route, { cookies }));

      expect(
        toCanopy().at(-1)?.headers.get("x-mfa-step-up-token"),
        `${method} ${route}`,
      ).toBe(stepUp ? STEP_UP_TOKEN : null);
    }

    // A proof earned by someone else, or past its time, is not sent.
    for (const proof of [
      await stepUpCookie("identity_2"),
      await stepUpCookie(IDENTITY.id, Math.floor(Date.now() / 1000) - 1),
      { name: STEP_UP_COOKIE, value: "v1.forged" },
    ]) {
      await proxy(
        call("POST", "change-password", {
          cookies: [...(await cookiesOf(await directSession())), proof],
        }),
      );

      expect(toCanopy().at(-1)?.headers.get("x-mfa-step-up-token")).toBeNull();
    }
  });

  it("passes on the page's If-Match on PATCH me only, and refuses one that names no version", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(await directSession());

    canopy.directAnswer = () => Promise.resolve(json({ data: { version: 4 } }));

    await proxy(call("PATCH", "me", { cookies, headers: { "if-match": "3" } }));

    expect(toCanopy().at(-1)?.headers.get("if-match")).toBe("3");

    await proxy(
      call("POST", "change-password", {
        cookies,
        headers: { "if-match": "3" },
      }),
    );

    expect(toCanopy().at(-1)?.headers.get("if-match")).toBeNull();

    const before = toCanopy().length;
    const refused = await proxy(
      call("PATCH", "me", { cookies, headers: { "if-match": "3, *" } }),
    );

    expect(refused.status).toBe(400);
    expect(toCanopy()).toHaveLength(before);
  });

  it("passes on the sessions page's numbers and nothing else of the query", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(await directSession());

    canopy.directAnswer = () =>
      Promise.resolve(json({ items: [], pagination: { page: 2 } }));

    const response = await proxy(
      call("GET", "sessions", {
        cookies,
        query: "?page=2&take=50&publishable_key=pk_other&x=1",
      }),
    );

    expect(await response.json()).toEqual({
      items: [],
      pagination: { page: 2 },
    });
    expect(toCanopy().at(-1)?.url.search).toBe("?page=2&take=50");

    const refused = await proxy(
      call("GET", "sessions", { cookies, query: "?page=-1" }),
    );

    expect(refused.status).toBe(400);
  });

  it("answers 404 to a route, method or id outside the list, and sends nothing", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(await directSession());
    const refused: [Method, string][] = [
      ["GET", "change-password"],
      ["PATCH", "change-password"],
      ["DELETE", "me"],
      ["POST", "me"],
      ["GET", "mfa/step-up"],
      ["DELETE", "sessions"],
      ["POST", "sessions"],
      ["GET", `sessions/${ID}`],
      ["DELETE", "sessions/revoke-all"],
      ["DELETE", "sessions/not-a-uuid"],
      ["DELETE", `sessions/${ID}/extra`],
      ["DELETE", `sessions/${ID}x`],
      ["DELETE", `sessions/..%2F${ID}`],
      ["DELETE", "mfa/factors/1"],
      ["DELETE", `mfa/factors/${ID.slice(1)}`],
      ["DELETE", "social-links/github"],
      ["POST", "social-links/Google/start"],
      ["POST", "social-links/-google/start"],
      ["POST", "social-links/google%2Fx/start"],
      ["POST", `social-links/${"a".repeat(41)}/start`],
      ["POST", "social-links/google/start/again"],
      ["GET", "me/permissions"],
      ["POST", "me/permissions/evaluate"],
      ["GET", "organizations"],
      ["GET", "switch-organization"],
      ["PATCH", "switch-organization"],
      ["POST", "refresh"],
      ["GET", "logout"],
      ["POST", "mfa/recovery-codes"],
      ["GET", "me/"],
      ["GET", "ME"],
    ];

    for (const [method, route] of refused) {
      const response = await proxy(call(method, route, { cookies }));

      expect(response.status, `${method} ${route}`).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    expect(canopy.requests).toHaveLength(0);
  });

  it("refuses another origin, a missing or wrong Origin, and a cross-site Sec-Fetch-Site, on every method", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(await directSession());
    const routes = [...FORWARDED, ...OWN];

    for (const { method, route } of routes) {
      const label = `${method} ${route}`;

      for (const origin of [
        "https://evil.example",
        "http://app.example.com",
        "https://app.example.com.evil.example",
        "null",
        "",
      ]) {
        const response = await proxy(call(method, route, { cookies, origin }));

        expect(response.status, `${label} from ${origin}`).toBe(403);
      }

      for (const fetchSite of ["cross-site", "same-site", "none"]) {
        const response = await proxy(
          call(method, route, { cookies, fetchSite }),
        );

        expect(response.status, `${label} ${fetchSite}`).toBe(403);
      }

      // No Origin and no Sec-Fetch-Site: nothing says it is this site.
      const unmarked = await proxy(
        call(method, route, { cookies, origin: null, fetchSite: null }),
      );

      expect(unmarked.status, `${label} unmarked`).toBe(403);

      // Only a GET may come without Origin, on the browser's own word.
      if (method !== "GET") {
        const noOrigin = await proxy(
          call(method, route, { cookies, origin: null }),
        );

        expect(noOrigin.status, `${label} with no Origin`).toBe(403);
      }

      expect(unmarked.headers.get("cache-control")).toBe("no-store");
    }

    expect(canopy.requests).toHaveLength(0);
  });

  it("takes a same-origin GET without Origin, and one whose Origin is this app's", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(await directSession());

    canopy.directAnswer = () => Promise.resolve(json({ data: { id: "x" } }));

    expect((await proxy(call("GET", "me", { cookies }))).status).toBe(200);
    expect(
      (await proxy(call("GET", "me", { cookies, origin: APP_URL }))).status,
    ).toBe(200);
  });

  it("takes only one JSON object of at most 64 KB where there is a body, and a DELETE with none", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(await directSession());

    canopy.directAnswer = () =>
      Promise.resolve(new Response(null, { status: 204 }));

    const bad: [Method, string, Sent][] = [];

    for (const [method, route] of [
      ["POST", "change-password"],
      ["PATCH", "me"],
      ["DELETE", `mfa/factors/${ID}`],
      ["POST", "accept-invite"],
    ] as [Method, string][]) {
      bad.push(
        [method, route, { raw: "[1,2]" }],
        [method, route, { raw: "null" }],
        [method, route, { raw: '"a string"' }],
        [method, route, { raw: "{not json" }],
        [method, route, { body: { pad: "x".repeat(64 * 1024) } }],
        [
          method,
          route,
          { body: {}, headers: { "content-type": "text/plain" } },
        ],
      );
    }

    for (const [method, route, sent] of bad) {
      const response = await proxy(call(method, route, { cookies, ...sent }));

      expect(response.status, `${method} ${route}`).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    expect(canopy.requests).toHaveLength(0);

    const bare = await proxy(call("DELETE", `sessions/${ID}`, { cookies }));
    const withLanguage = await proxy(
      call("DELETE", `mfa/factors/${ID}`, {
        cookies,
        body: { language: "fr" },
      }),
    );

    expect(bare.status).toBe(204);
    expect(withLanguage.status).toBe(204);
    expect(toCanopy().map((r) => r.json)).toEqual([null, { language: "fr" }]);
  });

  it("answers 401 login_required to an account call with no session, and sends an invitation call without a bearer", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () => Promise.resolve(json({ data: { ok: true } }));

    for (const { method, route } of FORWARDED.filter(
      (each) => each.session === "account",
    )) {
      const response = await proxy(call(method, route));

      expect(response.status, `${method} ${route}`).toBe(401);
      expect(await response.json()).toMatchObject({
        error: { code: "login_required" },
      });
    }

    expect(canopy.requests).toHaveLength(0);

    await proxy(call("POST", "invite-info", { body: { token: "inv-1" } }));

    expect(toCanopy().at(-1)?.headers.get("authorization")).toBeNull();
  });

  it("never lets a token or a step-up proof reach the page, on any route", async () => {
    const proxy = canopyProxy();
    const session = await directSession();
    const cookies = [...(await cookiesOf(session)), await stepUpCookie()];
    const secrets = [
      session.at,
      session.rt,
      STEP_UP_TOKEN,
      "sut_new_proof",
      "sut_planted",
      "drt_planted",
      "eyJ",
    ];

    for (const planted of [false, true]) {
      canopy.directAnswer = (route) =>
        planted && !STEP_UP_ROUTES.has(route) && route !== "login"
          ? Promise.resolve(
              json({
                data: {
                  ok: true,
                  nested: { step_up_token: "sut_planted" },
                  list: [{ refresh_token: "drt_planted" }],
                },
                items: [{ access_token: "eyJplanted" }],
              }),
            )
          : answerFor(route);

      for (const { method, route } of [...FORWARDED, ...OWN]) {
        const response = await proxy(call(method, route, { cookies }));
        const whole = await serialised(response);

        for (const secret of secrets) {
          // A sealed cookie may hold any three characters; it is read
          // whole by `readSession`, never as a token.
          const readable = whole
            .split("\n")
            .filter((line) => !line.startsWith("set-cookie:"))
            .join("\n");

          expect(readable, `${method} ${route}`).not.toContain(secret);
          expect(whole, `${method} ${route}`).not.toContain(
            secret === "eyJ" ? session.at : secret,
          );
        }

        // Answered here, so nothing Canopy might plant reaches them.
        const own = OWN.some(
          (each) => each.method === method && each.route === route,
        );

        if (
          planted &&
          !own &&
          route !== "login" &&
          !STEP_UP_ROUTES.has(route)
        ) {
          expect(response.status, `${method} ${route}`).toBe(500);
        }
      }
    }
  });

  it("passes on a refusal's code, message and the data a form words it from, with no credential in it", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json(
          {
            error: {
              code: "invite.window_ended",
              message: "ended",
              data: { effective_to: "2026-10-31T00:00:00.000Z" },
              details: { internal: true },
            },
          },
          400,
        ),
      );

    const response = await proxy(
      call("POST", "invite-info", { body: { token: "inv-1" } }),
    );

    expect(await response.json()).toEqual({
      error: {
        code: "invite.window_ended",
        message: "ended",
        data: { effective_to: "2026-10-31T00:00:00.000Z" },
      },
    });

    canopy.directAnswer = () =>
      Promise.resolve(
        json(
          {
            error: {
              code: "x",
              message: "y",
              data: { access_token: "eyJleak" },
            },
          },
          400,
        ),
      );

    const stripped = await proxy(
      call("POST", "invite-info", { body: { token: "inv-1" } }),
    );

    expect(await stripped.json()).toEqual({
      error: { code: "x", message: "y" },
    });
  });
});

describe("the step-up proof", () => {
  it("is kept in a __Host- HttpOnly, SameSite=Strict, Secure cookie on / for its remaining life, and the page sees only its expiry", async () => {
    const proxy = canopyProxy();
    const expiresAt = new Date(Date.now() + 240_000).toISOString();

    for (const route of STEP_UP_ROUTES) {
      canopy.directAnswer = () =>
        Promise.resolve(
          json({
            data: { step_up_token: "sut_new_proof", expires_at: expiresAt },
          }),
        );

      const response = await proxy(
        call("POST", route, {
          cookies: await cookiesOf(await directSession()),
          body: { factor: "password", password: "pw" },
        }),
      );
      const written = setCookies(response).find(
        (cookie) => cookie.name === STEP_UP_COOKIE,
      );
      const maxAge = Number(/Max-Age=(\d+)/i.exec(written?.raw ?? "")?.[1]);

      expect(await response.json()).toEqual({
        data: { expires_at: expiresAt },
      });
      expect(written?.raw).toMatch(/HttpOnly/i);
      expect(written?.raw).toMatch(/SameSite=Strict/i);
      expect(written?.raw).toMatch(/Secure/i);
      expect(written?.raw).toMatch(/Path=\/(;|$)/);
      expect(written?.raw).not.toMatch(/Domain=/i);
      expect(maxAge).toBeGreaterThan(235);
      expect(maxAge).toBeLessThanOrEqual(240);
      expect(
        (await readStepUp(written?.value, IDENTITY.id, resolveConfig()))?.token,
      ).toBe("sut_new_proof");
    }
  });

  it("is never kept longer than five minutes, whatever the answer says", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json({
          data: {
            step_up_token: "sut_new_proof",
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          },
        }),
      );

    const response = await proxy(
      call("POST", "mfa/step-up", {
        cookies: await cookiesOf(await directSession()),
      }),
    );
    const raw = setCookies(response).find(
      (cookie) => cookie.name === STEP_UP_COOKIE,
    )?.raw;

    expect(Number(/Max-Age=(\d+)/i.exec(raw ?? "")?.[1])).toBe(300);
  });

  it("is refused, and nothing kept, when the answer carries none", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(json({ data: { expires_at: "2020-01-01T00:00:00Z" } }));

    const response = await proxy(
      call("POST", "mfa/step-up", {
        cookies: await cookiesOf(await directSession()),
      }),
    );

    expect(response.status).toBe(500);
    expect(
      setCookies(response).some((cookie) => cookie.name === STEP_UP_COOKIE),
    ).toBe(false);
  });

  it("is cleared by DELETE mfa/step-up, which sends nothing to Canopy", async () => {
    const proxy = canopyProxy();
    const response = await proxy(
      call("DELETE", "mfa/step-up", {
        cookies: [await stepUpCookie()],
      }),
    );
    const cleared = setCookies(response).find(
      (cookie) => cookie.name === STEP_UP_COOKIE,
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(cleared?.raw).toMatch(/Max-Age=0/);
    expect(cleared?.raw).toMatch(/Path=\/(;|$)/);
    expect(canopy.requests).toHaveLength(0);
  });
});

describe("a call that ends the session or the remembered device", () => {
  it("clears the session and the step-up proof when every session is ended", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(new Response(null, { status: 204 }));

    const response = await proxy(
      call("POST", "sessions/revoke-all", {
        cookies: [
          ...(await cookiesOf(await directSession())),
          await stepUpCookie(),
        ],
      }),
    );
    const written = setCookies(response);

    expect(response.status).toBe(204);
    expect(
      written
        .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
        .every((cookie) => /Max-Age=0/.test(cookie.raw)),
    ).toBe(true);
    expect(
      written.some((c) => c.name.startsWith("__Host-canopy_session.")),
    ).toBe(true);
    expect(
      written.find((cookie) => cookie.name === STEP_UP_COOKIE)?.raw,
    ).toMatch(/Max-Age=0/);
  });

  it("keeps the session when the refusal says nothing ended", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json({ error: { code: "rate_limited", message: "x" } }, 429),
      );

    const response = await proxy(
      call("POST", "sessions/revoke-all", {
        cookies: await cookiesOf(await directSession()),
      }),
    );

    expect(response.status).toBe(429);
    expect(setCookies(response)).toEqual([]);
  });

  it("clears the remembered device when every trusted device is revoked, or Canopy's answer clears its own", async () => {
    const proxy = canopyProxy();
    const device = await deviceWrite(
      { token: "device_1", exp: Math.floor(Date.now() / 1000) + 3600 },
      resolveConfig(),
    );
    const cookies = [
      ...(await cookiesOf(await directSession())),
      { name: DEVICE_COOKIE, value: device.value },
    ];

    canopy.directAnswer = () =>
      Promise.resolve(new Response(null, { status: 204 }));

    const all = await proxy(call("DELETE", "mfa/trusted-devices", { cookies }));

    expect(
      setCookies(all).find((cookie) => cookie.name === DEVICE_COOKIE)?.raw,
    ).toMatch(/Max-Age=0/);

    const one = await proxy(
      call("DELETE", `mfa/trusted-devices/${ID}`, { cookies }),
    );

    expect(setCookies(one)).toEqual([]);

    canopy.directAnswer = () =>
      Promise.resolve(
        new Response(null, {
          status: 204,
          headers: {
            "set-cookie":
              "ca_identity_mfa_trusted_device=; Path=/v1/identity/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          },
        }),
      );

    const cleared = await proxy(
      call("DELETE", `mfa/trusted-devices/${ID}`, { cookies }),
    );

    expect(
      setCookies(cleared).find((cookie) => cookie.name === DEVICE_COOKIE)?.raw,
    ).toMatch(/Max-Age=0/);
    expect(
      setCookies(cleared).some((cookie) => cookie.name.startsWith("ca_")),
    ).toBe(false);
  });
});

describe("signing out through the direct route", () => {
  it("ends the session at Canopy, clears its cookies and answers without a redirect", async () => {
    const proxy = canopyProxy();
    const response = await proxy(
      call("POST", "logout", {
        cookies: [
          ...(await cookiesOf(await directSession())),
          await stepUpCookie(),
        ],
      }),
    );
    const written = setCookies(response);
    const logout = toCanopy();

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.json()).toEqual({ data: { message: "Logged out" } });
    expect(logout).toHaveLength(1);
    expect(logout[0]?.url.href).toBe(`${BASE}/v1/identity/auth/logout`);
    expect(logout[0]?.json).toEqual({ refresh_token: "drt_live" });
    expect(logout[0]?.headers.get("x-api-key")).toBe(API_KEY);
    expect(
      written
        .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
        .every((cookie) => /Max-Age=0/.test(cookie.raw)),
    ).toBe(true);
    expect(
      written.find((cookie) => cookie.name === STEP_UP_COOKIE)?.raw,
    ).toMatch(/Max-Age=0/);
  });

  it("revokes a Hosted Login session's refresh token, and answers the same with no session at all", async () => {
    const proxy = canopyProxy();
    const hosted: HostedLoginSession = {
      via: "oidc",
      at: await canopy.accessToken(),
      rt: "rt_live",
      exp: Math.floor(Date.now() / 1000) + 900,
    };
    const response = await proxy(
      call("POST", "logout", { cookies: await cookiesOf(hosted) }),
    );

    expect(response.status).toBe(200);
    expect(
      canopy.requests.some((r) => r.url.pathname === "/oauth/revoke"),
    ).toBe(true);

    const nobody = await proxy(call("POST", "logout"));

    expect(nobody.status).toBe(200);
  });
});

describe("a forwarded call near the access token's expiry", () => {
  it("refreshes once, as a page request does, and makes the call with the new token", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(
      await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
    );

    canopy.directAnswer = (route) =>
      route === "refresh"
        ? canopy.directSession()
        : Promise.resolve(json({ data: { id: IDENTITY.id } }));

    const responses = await Promise.all(
      ["me", "me/security", "mfa/factors"].map((route) =>
        proxy(call("GET", route, { cookies })),
      ),
    );
    const calls = toCanopy();
    const refreshes = calls.filter((r) => r.url.pathname.endsWith("/refresh"));
    const reads = calls.filter((r) => !r.url.pathname.endsWith("/refresh"));
    const stored = await readSession(
      {
        getAll: () =>
          setCookies(responses[0] as Response).filter((cookie) =>
            cookie.name.startsWith("__Host-canopy_session."),
          ),
      },
      resolveConfig(),
    );

    expect(refreshes).toHaveLength(1);
    expect(refreshes[0]?.json).toEqual({ refresh_token: "drt_live" });
    expect(calls.indexOf(refreshes[0] as (typeof calls)[number])).toBe(0);
    expect(reads).toHaveLength(3);
    expect(stored?.rt).toBe(canopy.refreshTokens.at(-1));
    expect(
      reads.every(
        (r) => r.headers.get("authorization") === `Bearer ${stored?.at}`,
      ),
    ).toBe(true);
  });

  it("sends no refresh while the token is valid", async () => {
    const proxy = canopyProxy();
    const cookies = await cookiesOf(await directSession());

    canopy.directAnswer = () => Promise.resolve(json({ data: {} }));

    for (let i = 0; i < 3; i += 1) {
      await proxy(call("GET", "me", { cookies }));
    }

    expect(toCanopy().map((r) => r.url.pathname)).toEqual([
      "/v1/identity/auth/me",
      "/v1/identity/auth/me",
      "/v1/identity/auth/me",
    ]);
  });

  it("answers login_required and clears the session and the step-up proof when Canopy refuses the refresh", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json(
          { error: { code: "auth.refresh_token_revoked", message: "x" } },
          401,
        ),
      );

    const response = await proxy(
      call("GET", "me", {
        cookies: [
          ...(await cookiesOf(
            await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
          )),
          await stepUpCookie(),
        ],
      }),
    );
    const written = setCookies(response);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "login_required" },
    });
    expect(toCanopy().map((r) => r.url.pathname)).toEqual([
      "/v1/identity/auth/refresh",
    ]);
    expect(
      written
        .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
        .every((cookie) => /Max-Age=0/.test(cookie.raw)),
    ).toBe(true);
    expect(
      written.find((cookie) => cookie.name === STEP_UP_COOKIE)?.raw,
    ).toMatch(/Max-Age=0/);
  });
});

describe("who the forms are told is signed in", () => {
  it("is the identity a Direct API session names, and nothing else of the session", async () => {
    const session = await directSession();

    jar = await cookiesOf(session);

    for (const props of [await signInFormProps(), await accountFormProps()]) {
      expect(props).toEqual({
        publishableKey: PUBLISHABLE_KEY,
        canopyOrigin: BASE,
        directPath: "/auth/direct",
        identity: IDENTITY,
      });

      const raw = JSON.stringify(props);

      expect(raw).not.toContain(session.at);
      expect(raw).not.toContain(session.rt);
      expect(raw).not.toContain("eyJ");
      expect(raw).not.toContain(API_KEY);
      expect(raw).not.toContain(SECRET);
    }

    canopy.requests.length = 0;
    await accountFormProps();

    expect(canopy.requests).toHaveLength(0);
  });

  it("is, for the sign-in form, read from a Hosted Login session's ID token, and nobody when it names no address", async () => {
    const hosted: HostedLoginSession = {
      via: "oidc",
      at: await canopy.accessToken(),
      rt: "rt_live",
      it: await canopy.idToken("n"),
      exp: Math.floor(Date.now() / 1000) + 900,
    };

    jar = await cookiesOf(hosted);

    expect((await signInFormProps()).identity).toEqual({
      id: "identity_1",
      email: "maya@acme.io",
      first_name: "",
      last_name: "",
    });

    jar = await cookiesOf({
      via: "oidc",
      at: hosted.at,
      rt: "rt_live",
      exp: hosted.exp,
    });

    expect((await signInFormProps()).identity).toBeNull();
  });

  it("refuses the account form a Hosted Login session, on the server, sending nothing", async () => {
    jar = await cookiesOf({
      via: "oidc",
      at: await canopy.accessToken(),
      rt: "rt_live",
      it: await canopy.idToken("n"),
      exp: Math.floor(Date.now() / 1000) + 900,
    });

    await expect(accountFormProps()).rejects.toThrow(CanopyConfigError);
    await expect(accountFormProps()).rejects.toThrow(/hosted security page/);
    expect(canopy.requests).toHaveLength(0);
  });

  it("is nobody without a session, or with a cookie this app did not seal", async () => {
    expect((await accountFormProps()).identity).toBeNull();

    jar = [{ name: "__Host-canopy_session.0", value: "v1.forged" }];

    expect((await signInFormProps()).identity).toBeNull();
  });
});

describe("a Hosted Login session on the direct route", () => {
  async function hostedCookies(expiresIn = 900) {
    return cookiesOf({
      via: "oidc",
      at: await canopy.accessToken(),
      rt: "rt_live",
      exp: Math.floor(Date.now() / 1000) + expiresIn,
    });
  }

  it("is refused 403 hosted_session on every account route, with nothing sent to Canopy, not even a refresh", async () => {
    const proxy = canopyProxy();

    for (const cookies of [await hostedCookies(), await hostedCookies(30)]) {
      for (const { method, route } of FORWARDED.filter(
        (each) => each.session === "account",
      )) {
        const response = await proxy(call(method, route, { cookies }));

        expect(response.status, `${method} ${route}`).toBe(403);
        expect(await response.json()).toMatchObject({
          error: { code: "hosted_session" },
        });
        expect(setCookies(response)).toEqual([]);
      }
    }

    expect(canopy.requests).toHaveLength(0);
  });

  it("still proves who is signed in on an invitation's read and acceptance", async () => {
    const proxy = canopyProxy();
    const cookies = await hostedCookies();
    const at = (await readSession({ getAll: () => cookies }, resolveConfig()))
      ?.at;

    canopy.directAnswer = () => Promise.resolve(json({ data: { ok: true } }));

    for (const route of ["invite-info", "accept-invite"]) {
      const response = await proxy(
        call("POST", route, { cookies, body: { token: "inv-1" } }),
      );

      expect(response.status).toBe(200);
      expect(toCanopy().at(-1)?.headers.get("authorization")).toBe(
        `Bearer ${at}`,
      );
    }
  });
});

describe("a refusal that says the session is over", () => {
  const OVER = [
    "auth.invalid_token",
    "auth.missing_token",
    "auth.no_account_context",
    "auth.account_deactivated",
  ];

  it.each(OVER)(
    "clears the session and the step-up proof with the answer: %s",
    async (code) => {
      const proxy = canopyProxy();

      canopy.directAnswer = () =>
        Promise.resolve(json({ error: { code, message: "over" } }, 401));

      const response = await proxy(
        call("GET", "me", {
          cookies: [
            ...(await cookiesOf(await directSession())),
            await stepUpCookie(),
          ],
        }),
      );
      const written = setCookies(response);

      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: { code } });
      expect(
        written.filter((cookie) =>
          cookie.name.startsWith("__Host-canopy_session."),
        ),
      ).not.toHaveLength(0);
      expect(
        written
          .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
          .every((cookie) => /Max-Age=0/.test(cookie.raw)),
      ).toBe(true);
      expect(
        written.find((cookie) => cookie.name === STEP_UP_COOKIE)?.raw,
      ).toMatch(/Max-Age=0/);
    },
  );

  it("clears a session refreshed for the same call", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = (route) =>
      route === "refresh"
        ? canopy.directSession()
        : Promise.resolve(
            json(
              { error: { code: "auth.account_deactivated", message: "x" } },
              401,
            ),
          );

    const response = await proxy(
      call("GET", "me", {
        cookies: await cookiesOf(
          await directSession({ exp: Math.floor(Date.now() / 1000) + 30 }),
        ),
      }),
    );

    expect(
      await readSession(
        {
          getAll: () =>
            setCookies(response).filter((cookie) =>
              cookie.name.startsWith("__Host-canopy_session."),
            ),
        },
        resolveConfig(),
      ),
    ).toBeNull();
    expect(
      setCookies(response)
        .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
        .every((cookie) => /Max-Age=0/.test(cookie.raw)),
    ).toBe(true);
  });

  it("ends nothing on a refusal about the call: a wrong password, a missing step-up", async () => {
    const proxy = canopyProxy();
    const cookies = [
      ...(await cookiesOf(await directSession())),
      await stepUpCookie(),
    ];

    for (const [code, status] of [
      ["auth.current_password_incorrect", 401],
      ["mfa.step_up_required", 401],
      ["mfa.step_up_invalid", 401],
      ["auth.wrong_principal_type", 403],
    ] as [string, number][]) {
      canopy.directAnswer = () =>
        Promise.resolve(json({ error: { code, message: "no" } }, status));

      const response = await proxy(
        call("POST", "change-password", {
          cookies,
          body: { current_password: "wrong", new_password: "new" },
        }),
      );

      expect(response.status, code).toBe(status);
      expect(setCookies(response), code).toEqual([]);
    }
  });

  it("ends nothing when an invitation's read is refused, whatever the code", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json({ error: { code: "auth.invalid_token", message: "x" } }, 401),
      );

    const response = await proxy(
      call("POST", "invite-info", {
        cookies: await cookiesOf(await directSession()),
        body: { token: "inv-1" },
      }),
    );

    expect(setCookies(response)).toEqual([]);
  });
});

describe("bodies as the Next.js runtime delivers them", () => {
  type Delivered =
    /** `body: null`, no `Content-Length`. */
    | { kind: "none" }
    /** A stream that ends at once, no `Content-Length`: a browser's bodiless DELETE. */
    | { kind: "empty-stream" }
    /** No bytes, with `Content-Length: 0`. */
    | { kind: "length-zero" }
    /** These bytes, streamed, with no `Content-Length`. */
    | { kind: "bytes"; text: string; contentType?: string };

  /** A stream of `bytes` in one chunk, or none, that then ends. */
  function stream(bytes: Uint8Array): ReadableStream<Uint8Array> {
    return new ReadableStream({
      start(controller) {
        if (bytes.byteLength > 0) {
          controller.enqueue(bytes);
        }

        controller.close();
      },
    });
  }

  /**
   * A request built the way the runtime hands one to the proxy: the body a
   * stream (`duplex: "half"`, which `Request` needs for one), its length
   * not declared unless the client sent it.
   */
  async function delivered(
    method: Method,
    route: string,
    body: Delivered,
  ): Promise<NextRequest> {
    const headers: Record<string, string> = {
      "sec-fetch-site": "same-origin",
      ...(method === "GET" ? {} : { origin: APP_URL }),
      cookie: (await cookiesOf(await directSession()))
        .map(({ name, value }) => `${name}=${value}`)
        .join("; "),
    };
    const init: RequestInit & { duplex?: "half" } = { method, headers };

    if (body.kind === "empty-stream") {
      init.body = stream(new Uint8Array(0));
      init.duplex = "half";
    }

    if (body.kind === "length-zero") {
      headers["content-length"] = "0";
      init.body = stream(new Uint8Array(0));
      init.duplex = "half";
    }

    if (body.kind === "bytes") {
      headers["content-type"] = body.contentType ?? "application/json";
      init.body = stream(new TextEncoder().encode(body.text));
      init.duplex = "half";
    }

    const request = new NextRequest(
      `${APP_URL}/auth/direct/v1/identity/auth/${route}`,
      init as ConstructorParameters<typeof NextRequest>[1],
    );

    expect(request.headers.get("content-length")).toBe(
      body.kind === "length-zero" ? "0" : null,
    );
    expect(request.body === null).toBe(body.kind === "none");

    return request;
  }

  const DELETES = [
    ...FORWARDED.filter((each) => each.method === "DELETE"),
    ...OWN.filter((each) => each.method === "DELETE"),
  ];
  const OVERSIZED = JSON.stringify({ pad: "x".repeat(64 * 1024) });

  it.each(DELETES.map(({ route }) => [route]))(
    "DELETE %s: with no bytes it goes on with no body, whatever the stream or the length says",
    async (route) => {
      const proxy = canopyProxy();

      canopy.directAnswer = () =>
        Promise.resolve(new Response(null, { status: 204 }));

      for (const kind of ["none", "empty-stream", "length-zero"] as const) {
        const before = toCanopy().length;
        const response = await proxy(
          await delivered("DELETE", route, { kind }),
        );

        expect(response.status, `${route} ${kind}`).toBe(204);

        if (route !== "mfa/step-up") {
          const sent = toCanopy().slice(before);

          expect(sent, `${route} ${kind}`).toHaveLength(1);
          expect(sent[0]?.json).toBeNull();
          expect(sent[0]?.headers.get("content-type")).toBeNull();
        }
      }
    },
  );

  it.each(DELETES.map(({ route }) => [route]))(
    "DELETE %s: with bytes they must be one JSON object of at most 64 KB",
    async (route) => {
      const proxy = canopyProxy();

      canopy.directAnswer = () =>
        Promise.resolve(new Response(null, { status: 204 }));

      const json = await proxy(
        await delivered("DELETE", route, {
          kind: "bytes",
          text: JSON.stringify({ language: "fr" }),
        }),
      );

      expect(json.status, `${route} json`).toBe(204);

      if (route !== "mfa/step-up") {
        expect(toCanopy().at(-1)?.json).toEqual({ language: "fr" });
      }

      const before = canopy.requests.length;

      for (const body of [
        { kind: "bytes", text: "language=fr", contentType: "text/plain" },
        { kind: "bytes", text: '{"language":"fr"}', contentType: "text/plain" },
        { kind: "bytes", text: "[1,2]" },
        { kind: "bytes", text: "{not json" },
        { kind: "bytes", text: OVERSIZED },
      ] as const) {
        const response = await proxy(await delivered("DELETE", route, body));

        expect(response.status, `${route} ${body.text.slice(0, 20)}`).toBe(400);
      }

      expect(canopy.requests).toHaveLength(before);
    },
  );

  it.each(
    FORWARDED.filter((each) => each.method === "GET").map(({ route }) => [
      route,
    ]),
  )("GET %s: taken with no body, as a browser sends it", async (route) => {
    const proxy = canopyProxy();

    canopy.directAnswer = () => answerFor(route);

    const response = await proxy(
      await delivered("GET", route, { kind: "none" }),
    );

    expect(response.status, route).toBeLessThan(300);
    expect(toCanopy().at(-1)?.method).toBe("GET");
  });

  it("GET: refuses one that carries bytes, sending nothing", async () => {
    // `Request` itself refuses a GET with a body, so a runtime cannot hand
    // the proxy one through it; the body is put on the request here to
    // show that the proxy refuses one all the same.
    const proxy = canopyProxy();

    for (const text of ["{}", '{"a":1}', OVERSIZED]) {
      const request = await delivered("GET", "me", { kind: "none" });

      Object.defineProperty(request, "body", {
        value: stream(new TextEncoder().encode(text)),
      });

      const response = await proxy(request);

      expect(response.status).toBe(400);
    }

    const empty = await delivered("GET", "me", { kind: "none" });

    Object.defineProperty(empty, "body", {
      value: stream(new Uint8Array(0)),
    });
    canopy.directAnswer = () => Promise.resolve(json({ data: {} }));

    expect((await proxy(empty)).status).toBe(200);
    expect(toCanopy()).toHaveLength(1);
  });

  it("POST social-links/complete: the link code goes on as streamed, with the bearer, and the linked account comes back whole", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = (route) => answerFor(route);

    const response = await proxy(
      await delivered("POST", "social-links/complete", {
        kind: "bytes",
        text: JSON.stringify({ link_code: "code-1" }),
      }),
    );
    const sent = toCanopy();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: LINKED_ACCOUNT });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url.href).toBe(
      `${BASE}/v1/identity/auth/social-links/complete`,
    );
    expect(sent[0]?.json).toEqual({ link_code: "code-1" });
    // The session `delivered` seals: its own access token, as a bearer.
    expect(sent[0]?.headers.get("authorization")).toMatch(
      /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/,
    );
    expect(sent[0]?.headers.get("x-mfa-step-up-token")).toBeNull();
  });

  it("POST and PATCH: an empty stream with no length is no JSON object, and is refused", async () => {
    const proxy = canopyProxy();

    for (const [method, route] of [
      ["POST", "change-password"],
      ["PATCH", "me"],
      ["POST", "login"],
    ] as const) {
      for (const kind of ["none", "empty-stream", "length-zero"] as const) {
        const response = await proxy(await delivered(method, route, { kind }));

        expect(response.status, `${method} ${route} ${kind}`).toBe(400);
      }

      const oversized = await proxy(
        await delivered(method, route, { kind: "bytes", text: OVERSIZED }),
      );

      expect(oversized.status).toBe(400);
    }

    expect(canopy.requests).toHaveLength(0);
  });
});

/**
 * Moving the session into another organization. Canopy keys the switch by
 * the session's refresh token, which only this server holds, and answers
 * like a sign-in: a new session for the same person, or a second factor the
 * organization asks for first.
 */
describe("switching organization", () => {
  const ORG = "6a1f0c2e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";

  function sessionCookies(response: Response) {
    return setCookies(response)
      .filter((cookie) => cookie.name.startsWith("__Host-canopy_session."))
      .map(({ name, value }) => ({ name, value }));
  }

  it("sends the session's refresh token, keeps the new session here, and gives the page no token", async () => {
    const proxy = canopyProxy();
    const session = await directSession();
    const cookies = [...(await cookiesOf(session)), await stepUpCookie()];

    canopy.directAnswer = () =>
      canopy.directSession({ identity: undefined, org_id: ORG });

    const response = await proxy(
      call("POST", "switch-organization", {
        body: { org_id: ORG, refresh_token: "drt_planted" },
        cookies,
      }),
    );
    const raw = await response.text();
    const body = JSON.parse(raw) as { data: Record<string, unknown> };
    const written = setCookies(response);

    expect(response.status).toBe(200);
    expect(toCanopy().at(-1)?.json).toEqual({
      org_id: ORG,
      refresh_token: "drt_live",
    });
    expect(body).toEqual({
      data: { requires_mfa_challenge: false, identity: IDENTITY },
    });
    expect(raw).not.toContain("eyJ");
    expect(raw).not.toContain("drt_");

    const stored = await readSession(
      { getAll: () => sessionCookies(response) },
      resolveConfig(),
    );

    expect(stored).toMatchObject({
      via: "direct",
      rt: canopy.refreshTokens.at(-1),
      who: IDENTITY,
    });
    // The old session's step-up proof does not stand for the new one.
    expect(
      written.find((cookie) => cookie.name === STEP_UP_COOKIE)?.raw,
    ).toMatch(/Max-Age=0/);
  });

  it("passes the organization's second-factor step on as a sign-in does, and keeps the session", async () => {
    const proxy = canopyProxy();
    const challenge = {
      requires_mfa_challenge: true,
      expires_in: 0,
      mfa_challenge: {
        challenge_token: "challenge_1",
        available_factors: ["totp"],
        expires_at: "2030-01-01T00:00:00.000Z",
      },
    };

    canopy.directAnswer = () => Promise.resolve(json({ data: challenge }));

    const response = await proxy(
      call("POST", "switch-organization", {
        body: { org_id: ORG },
        cookies: await cookiesOf(await directSession()),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: challenge });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("passes Canopy's refusal on and keeps the session", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(
        json(
          {
            error: {
              code: "organization.not_a_member",
              message: "Not a member of this organization",
            },
          },
          403,
        ),
      );

    const response = await proxy(
      call("POST", "switch-organization", {
        body: { org_id: ORG },
        cookies: await cookiesOf(await directSession()),
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: {
        code: "organization.not_a_member",
        message: "Not a member of this organization",
      },
    });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("sends nothing while nobody is signed in", async () => {
    const proxy = canopyProxy();

    const response = await proxy(
      call("POST", "switch-organization", { body: { org_id: ORG } }),
    );

    expect(response.status).toBe(401);
    expect(toCanopy()).toHaveLength(0);
  });
});
