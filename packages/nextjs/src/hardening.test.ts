import { NextRequest } from "next/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";

import { CanopyConfigError, resolveConfig } from "./config";
import { accountFormProps } from "./form-props";
import { canopyProxy, type CanopyProxyOptions } from "./proxy";
import { open, seal } from "./seal";
import {
  readSession,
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

/** The cookies the form props read through `next/headers`, set per test. */
let jar: { name: string; value: string }[] = [];

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ getAll: () => jar }),
}));

const SECRET = "a-test-secret-that-is-at-least-32-characters";
const API_KEY = "cnpy_secret_key_for_tests";
const SESSION = "__Host-canopy_session";
const STEP_UP = "__Host-canopy_step_up";
const DEVICE = "__Host-canopy_device";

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

type Cookie = { name: string; value: string };

/**
 * A request as the Next.js runtime hands one to the proxy: a body is a
 * stream (`duplex: "half"`) with no `Content-Length`, a `GET` has none, and
 * the browser's own headers (`Sec-Fetch-Site`, `Origin` on anything but a
 * same-origin `GET`) are set as a browser sets them unless a test says
 * otherwise.
 */
function delivered(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  sent: {
    body?: unknown;
    cookies?: Cookie[];
    headers?: Record<string, string | null>;
  } = {},
): NextRequest {
  const headers: Record<string, string> = {
    "sec-fetch-site": "same-origin",
    ...(method === "GET" ? {} : { origin: APP_URL }),
    ...(sent.cookies?.length
      ? {
          cookie: sent.cookies
            .map(({ name, value }) => `${name}=${value}`)
            .join("; "),
        }
      : {}),
  };

  for (const [name, value] of Object.entries(sent.headers ?? {})) {
    if (value === null) {
      delete headers[name];
    } else {
      headers[name] = value;
    }
  }

  const init: RequestInit & { duplex?: "half" } = { method, headers };

  if (sent.body !== undefined) {
    const bytes = new TextEncoder().encode(JSON.stringify(sent.body));

    headers["content-type"] = "application/json";
    init.body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    init.duplex = "half";
  }

  const request = new NextRequest(
    `${APP_URL}${path}`,
    init as ConstructorParameters<typeof NextRequest>[1],
  );

  expect(request.headers.get("content-length")).toBeNull();

  return request;
}

/** A call to the direct route's Direct API path. */
function toDirect(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  route: string,
  sent: Parameters<typeof delivered>[2] = {},
): NextRequest {
  return delivered(method, `/auth/direct/v1/identity/auth/${route}`, sent);
}

function setCookies(response: Response): (Cookie & { raw: string })[] {
  return response.headers.getSetCookie().map((raw) => {
    const [pair = ""] = raw.split(";");
    const [name = "", ...rest] = pair.split("=");

    return { name, value: rest.join("="), raw };
  });
}

function sessionCookiesOf(response: Response): Cookie[] {
  return setCookies(response)
    .filter((cookie) => cookie.name.startsWith(`${SESSION}.`))
    .map(({ name, value }) => ({ name, value }));
}

async function cookiesOf(session: StoredSession): Promise<Cookie[]> {
  const writes = await sessionWrites(
    session,
    { getAll: () => [] },
    resolveConfig(),
  );

  return writes.map(({ name, value }) => ({ name, value }));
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

async function hostedSession(
  overrides: Partial<HostedLoginSession> = {},
): Promise<HostedLoginSession> {
  return {
    via: "oidc",
    at: await canopy.accessToken(),
    rt: "rt_live",
    exp: Math.floor(Date.now() / 1000) + 900,
    ...overrides,
  };
}

function directCalls() {
  return canopy.requests.filter((r) =>
    r.url.pathname.startsWith("/v1/identity/auth/"),
  );
}

const inSec = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;

/** The refresh answers that are not a refusal of the refresh token. */
const TRANSIENT: [label: string, answer: () => Promise<Response>][] = [
  [
    "429 with Retry-After",
    () =>
      Promise.resolve(
        json({ error: { code: "rate_limited", message: "Too many" } }, 429, {
          "retry-after": "30",
        }),
      ),
  ],
  [
    "500",
    () =>
      Promise.resolve(
        json({ error: { code: "server_error", message: "x" } }, 500),
      ),
  ],
  [
    "503 that is not JSON",
    () => Promise.resolve(new Response("<html>busy</html>", { status: 503 })),
  ],
  [
    "401 that is not Canopy's JSON",
    () => Promise.resolve(new Response("Unauthorized", { status: 401 })),
  ],
  [
    "401 with a code that is not a refresh token's refusal",
    () =>
      Promise.resolve(
        json({ error: { code: "auth.invalid_token", message: "x" } }, 401),
      ),
  ],
  [
    "a timeout or a dropped connection",
    () => Promise.reject(new TypeError("fetch failed")),
  ],
];

/** The refresh route's refusals of the refresh token, by status. */
const REFUSED: [status: number, code: string][] = [
  [401, "auth.invalid_refresh_token"],
  [401, "auth.refresh_token_revoked"],
  [401, "auth.refresh_token_expired"],
  [401, "auth.user_not_active"],
  [401, "auth.account_deactivated"],
  [403, "auth.organization_membership_required"],
  [403, "organization.staff_entry_refused"],
];

describe("a Direct API refresh that fails for a reason other than the refresh token", () => {
  it.each(TRANSIENT)(
    "%s: keeps the session, and the call goes on with the access token while it holds",
    async (_label, answer) => {
      const proxy = canopyProxy();
      const session = await directSession({ exp: inSec(30) });

      canopy.directAnswer = (route) =>
        route === "refresh"
          ? answer()
          : Promise.resolve(json({ data: { ok: true } }));

      const response = await proxy(
        toDirect("GET", "me/security", {
          cookies: [
            ...(await cookiesOf(session)),
            { name: STEP_UP, value: "kept" },
          ],
        }),
      );
      const calls = directCalls();

      expect(response.status).toBe(200);
      expect(calls.map((r) => r.url.pathname)).toEqual([
        "/v1/identity/auth/refresh",
        "/v1/identity/auth/me/security",
      ]);
      expect(calls[1]?.headers.get("authorization")).toBe(
        `Bearer ${session.at}`,
      );
      expect(setCookies(response)).toEqual([]);
    },
  );

  it.each(TRANSIENT)(
    "%s: once the access token has expired, answers that Canopy is unavailable and keeps every cookie",
    async (label, answer) => {
      const proxy = canopyProxy();

      canopy.directAnswer = answer;

      const response = await proxy(
        toDirect("GET", "me", {
          cookies: await cookiesOf(await directSession({ exp: inSec(-5) })),
        }),
      );
      const body = (await response.json()) as { error: { code: string } };

      if (label.startsWith("429")) {
        expect(response.status).toBe(429);
        expect(response.headers.get("retry-after")).toBe("30");
        expect(body.error.code).toBe("rate_limited");
      } else {
        expect(response.status).toBe(502);
        expect(body.error.code).toBe("connection_failed");
      }

      expect(setCookies(response)).toEqual([]);
      expect(directCalls().map((r) => r.url.pathname)).toEqual([
        "/v1/identity/auth/refresh",
      ]);
    },
  );

  it("on a page: a protected path is answered 429 with Retry-After, an open one renders, and no cookie is touched", async () => {
    const proxy = canopyProxy({ protect: ["/reports"] });
    const cookies = await cookiesOf(await directSession({ exp: inSec(-5) }));

    canopy.directAnswer = () =>
      Promise.resolve(
        json({ error: { code: "rate_limited", message: "x" } }, 429, {
          "retry-after": "12",
        }),
      );

    const protectedPage = await proxy(
      delivered("GET", "/reports", { cookies }),
    );
    const openPage = await proxy(delivered("GET", "/", { cookies }));

    expect(protectedPage.status).toBe(429);
    expect(protectedPage.headers.get("retry-after")).toBe("12");
    expect(protectedPage.headers.get("location")).toBeNull();
    expect(setCookies(protectedPage)).toEqual([]);
    expect(openPage.status).toBe(200);
    expect(setCookies(openPage)).toEqual([]);
  });

  it.each(REFUSED)(
    "%i %s: ends the session and its step-up proof",
    async (status, code) => {
      const proxy = canopyProxy();

      canopy.directAnswer = () =>
        Promise.resolve(json({ error: { code, message: "x" } }, status));

      const response = await proxy(
        toDirect("GET", "me", {
          cookies: await cookiesOf(await directSession({ exp: inSec(30) })),
        }),
      );
      const written = setCookies(response);

      expect(response.status).toBe(401);
      expect(
        written.find((cookie) => cookie.name === `${SESSION}.0`)?.raw,
      ).toMatch(/Max-Age=0/);
      expect(written.find((cookie) => cookie.name === STEP_UP)?.raw).toMatch(
        /Max-Age=0/,
      );
    },
  );
});

describe("a Hosted Login refresh", () => {
  async function pageWith(answer: Response) {
    const proxy = canopyProxy({ protect: ["/reports"] });

    canopy.tokenAnswer = () => Promise.resolve(answer);

    return proxy(
      delivered("GET", "/reports", {
        cookies: await cookiesOf(await hostedSession({ exp: inSec(30) })),
      }),
    );
  }

  it.each([
    ["429", json({ error: "slow_down" }, 429, { "retry-after": "5" })],
    ["500", json({ error: "server_error" }, 500)],
    ["401 invalid_client", json({ error: "invalid_client" }, 401)],
    ["502 that is not JSON", new Response("bad gateway", { status: 502 })],
  ])("%s: keeps the session and renders the page", async (_label, answer) => {
    const response = await pageWith(answer);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(setCookies(response)).toEqual([]);
  });

  it("400 invalid_grant: ends the session", async () => {
    const response = await pageWith(json({ error: "invalid_grant" }, 400));

    expect(response.headers.get("location")).toContain("/auth/sign-in");
    expect(
      setCookies(response).find((cookie) => cookie.name === `${SESSION}.0`)
        ?.raw,
    ).toMatch(/Max-Age=0/);
  });
});

describe("the client address sent to Canopy", () => {
  // The address a caller writes into X-Forwarded-For when nothing stands in
  // front of the app.
  const FORGED = "6.6.6.6";

  let warn: MockInstance<typeof console.warn>;

  beforeEach(() => {
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("NODE_ENV", "production");
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** One call through the direct route to Canopy, and what it carried of the browser. */
  async function sendThrough(
    proxy: ReturnType<typeof canopyProxy>,
    headers: Record<string, string | null>,
  ): Promise<{ ip: string | null; userAgent: string | null }> {
    canopy.directAnswer = () => Promise.resolve(json({ data: {} }));

    await proxy(
      toDirect("POST", "forgot-password", {
        body: { email: "maya@acme.io" },
        headers: { "user-agent": "Browser/1.0", ...headers },
      }),
    );

    const sent = directCalls().at(-1);

    return {
      ip: sent?.headers.get("x-canopy-client-ip") ?? null,
      userAgent: sent?.headers.get("x-canopy-client-user-agent") ?? null,
    };
  }

  function sentAddress(
    options: CanopyProxyOptions,
    headers: Record<string, string | null>,
  ): Promise<{ ip: string | null; userAgent: string | null }> {
    return sendThrough(canopyProxy(options), headers);
  }

  function warnings(): string[] {
    return warn.mock.calls.map(([message]) => String(message));
  }

  it("with nothing set off Vercel: sends no address, whatever the caller wrote, and still the user agent", async () => {
    expect(
      await sentAddress({}, { "x-forwarded-for": `${FORGED}, 203.0.113.7` }),
    ).toEqual({ ip: null, userAgent: "Browser/1.0" });
    expect(await sentAddress({}, { "x-forwarded-for": FORGED })).toEqual({
      ip: null,
      userAgent: "Browser/1.0",
    });
    expect(await sentAddress({}, {})).toEqual({
      ip: null,
      userAgent: "Browser/1.0",
    });
  });

  it("with nothing set on Vercel: is the right-hand entry, the one Vercel wrote", async () => {
    vi.stubEnv("VERCEL", "1");

    expect(
      await sentAddress({}, { "x-forwarded-for": `${FORGED}, 203.0.113.7` }),
    ).toEqual({ ip: "203.0.113.7", userAgent: "Browser/1.0" });
    expect(await sentAddress({}, { "x-forwarded-for": "203.0.113.7" })).toEqual(
      { ip: "203.0.113.7", userAgent: "Browser/1.0" },
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("counts trustedProxyHops from the right, never taking an entry the caller wrote in front", async () => {
    expect(
      await sentAddress(
        { trustedProxyHops: 1 },
        { "x-forwarded-for": `${FORGED}, 203.0.113.7` },
      ),
    ).toEqual({ ip: "203.0.113.7", userAgent: "Browser/1.0" });
    expect(
      await sentAddress(
        { trustedProxyHops: 2 },
        { "x-forwarded-for": `${FORGED}, 203.0.113.7, 198.51.100.2` },
      ),
    ).toEqual({ ip: "203.0.113.7", userAgent: "Browser/1.0" });
  });

  it("forwards an IPv6 address", async () => {
    expect(
      await sentAddress(
        { trustedProxyHops: 1 },
        { "x-forwarded-for": `${FORGED}, 2001:db8::7` },
      ),
    ).toEqual({ ip: "2001:db8::7", userAgent: "Browser/1.0" });
    expect(
      await sentAddress({ clientAddress: () => "2001:db8::9" }, {}),
    ).toEqual({ ip: "2001:db8::9", userAgent: "Browser/1.0" });
  });

  it("sends no address, and still the user agent, with fewer entries than hops or no header", async () => {
    expect(
      await sentAddress(
        { trustedProxyHops: 2 },
        { "x-forwarded-for": "203.0.113.7" },
      ),
    ).toEqual({ ip: null, userAgent: "Browser/1.0" });
    expect(await sentAddress({ trustedProxyHops: 1 }, {})).toEqual({
      ip: null,
      userAgent: "Browser/1.0",
    });
  });

  it.each([
    "not-an-address",
    "203.0.113.7:443",
    "[2001:db8::7]",
    "203.0.113.7 <script>",
    "unknown",
  ])(
    "never forwards %j from the header or from clientAddress",
    async (value) => {
      expect(
        await sentAddress(
          { trustedProxyHops: 1 },
          { "x-forwarded-for": `203.0.113.7, ${value}` },
        ),
      ).toEqual({ ip: null, userAgent: "Browser/1.0" });
      expect(await sentAddress({ clientAddress: () => value }, {})).toEqual({
        ip: null,
        userAgent: "Browser/1.0",
      });
    },
  );

  it("is what clientAddress says, when the host provides one, over trustedProxyHops", async () => {
    expect(
      await sentAddress(
        { clientAddress: () => "192.0.2.9" },
        { "x-forwarded-for": `${FORGED}, 203.0.113.7` },
      ),
    ).toEqual({ ip: "192.0.2.9", userAgent: "Browser/1.0" });
    expect(
      await sentAddress(
        { clientAddress: () => "192.0.2.9", trustedProxyHops: 1 },
        { "x-forwarded-for": "203.0.113.7" },
      ),
    ).toEqual({ ip: "192.0.2.9", userAgent: "Browser/1.0" });
  });

  it("with nothing set off Vercel, in production: warns once, naming both settings and the shared limit", async () => {
    const proxy = canopyProxy();

    await sendThrough(proxy, { "x-forwarded-for": FORGED });
    await sendThrough(proxy, { "x-forwarded-for": FORGED });

    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain("trustedProxyHops");
    expect(warnings()[0]).toContain("clientAddress");
    expect(warnings()[0]).toContain("X-Forwarded-For");
    expect(warnings()[0]).toContain("share one sign-in limit");
    expect(warnings()[0]).not.toContain(FORGED);
  });

  it("with a setting that yields no IP address, in production: warns once, without the value it received", async () => {
    const proxy = canopyProxy({ trustedProxyHops: 1 });

    await sendThrough(proxy, { "x-forwarded-for": "evil-value" });
    await sendThrough(proxy, {});

    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain("not an IP address");
    expect(warnings()[0]).not.toContain("evil-value");

    const fromHost = canopyProxy({ clientAddress: () => "evil-value" });

    await sendThrough(fromHost, {});
    await sendThrough(fromHost, {});

    expect(warnings()).toHaveLength(2);
    expect(warnings()[1]).toContain("clientAddress");
    expect(warnings()[1]).not.toContain("evil-value");
  });

  it("warns once for each proxy", async () => {
    await sendThrough(canopyProxy(), {});
    await sendThrough(canopyProxy(), {});

    expect(warnings()).toHaveLength(2);
  });

  it("does not warn outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");

    await sentAddress({}, { "x-forwarded-for": FORGED });
    await sentAddress({ trustedProxyHops: 1 }, { "x-forwarded-for": "bad" });
    await sentAddress({ clientAddress: () => "bad" }, {});

    expect(warn).not.toHaveBeenCalled();
  });

  it("does not warn for a page view that sends nothing to Canopy", async () => {
    const proxies = [
      canopyProxy(),
      canopyProxy({ trustedProxyHops: 1 }),
      canopyProxy({ clientAddress: () => "bad" }),
    ];

    for (const proxy of proxies) {
      const response = await proxy(
        delivered("GET", "/reports", {
          cookies: await cookiesOf(await directSession()),
          headers: { "x-forwarded-for": FORGED },
        }),
      );

      expect(response.status).toBe(200);
      await proxy(delivered("GET", "/"));
    }

    expect(canopy.requests).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns for a page view whose refresh does call Canopy", async () => {
    const proxy = canopyProxy();

    await proxy(
      delivered("GET", "/reports", {
        cookies: await cookiesOf(await directSession({ exp: inSec(30) })),
      }),
    );

    expect(directCalls().map((r) => r.url.pathname)).toEqual([
      "/v1/identity/auth/refresh",
    ]);
    expect(directCalls()[0]?.headers.get("x-canopy-client-ip")).toBeNull();
    expect(warnings()).toHaveLength(1);
  });

  it("refuses a trustedProxyHops that is not a positive whole number", () => {
    for (const hops of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => canopyProxy({ trustedProxyHops: hops })).toThrow(
        CanopyConfigError,
      );
    }
  });
});

describe("GET /auth/sign-out from another site", () => {
  async function signOutWith(fetchSite: string | null) {
    const proxy = canopyProxy();

    return proxy(
      delivered("GET", "/auth/sign-out", {
        cookies: await cookiesOf(await directSession()),
        headers: { "sec-fetch-site": fetchSite },
      }),
    );
  }

  it.each(["cross-site", "same-site"])(
    "%s: lands on the home page still signed in, and ends nothing at Canopy",
    async (fetchSite) => {
      const response = await signOutWith(fetchSite);

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(`${APP_URL}/`);
      expect(setCookies(response)).toEqual([]);
      expect(canopy.requests).toHaveLength(0);
    },
  );

  it.each([["same-origin"], ["none"], [null]])(
    "Sec-Fetch-Site %s: signs out",
    async (fetchSite) => {
      const response = await signOutWith(fetchSite);

      expect(
        setCookies(response).find((cookie) => cookie.name === `${SESSION}.0`)
          ?.raw,
      ).toMatch(/Max-Age=0/);
      expect(directCalls().map((r) => r.url.pathname)).toEqual([
        "/v1/identity/auth/logout",
      ]);
    },
  );
});

describe("the cookies' names and attributes", () => {
  it("over HTTPS: every cookie is __Host- prefixed, Secure, on / and with no Domain", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      canopy.directSession({
        trusted_device_token: "tdt_1",
        trusted_device_expires_at: new Date(
          Date.now() + 86_400_000,
        ).toISOString(),
      });

    const signedIn = await proxy(
      toDirect("POST", "login", {
        body: { email: "maya@acme.io", password: "pw" },
      }),
    );
    const hostedStart = await proxy(delivered("GET", "/auth/sign-in"));
    const written = [...setCookies(signedIn), ...setCookies(hostedStart)];

    expect(written.map((cookie) => cookie.name).sort()).toEqual(
      [`${SESSION}.0`, STEP_UP, DEVICE, "__Host-canopy_tx"].sort(),
    );

    for (const cookie of written) {
      expect(cookie.raw, cookie.name).toMatch(/; Secure/);
      expect(cookie.raw, cookie.name).toMatch(/; Path=\/(;|$)/);
      expect(cookie.raw, cookie.name).not.toMatch(/Domain=/i);
    }
  });

  it("over HTTP: the names go unprefixed, and not Secure", async () => {
    vi.stubEnv("CANOPY_APP_URL", "http://localhost:3000");

    const proxy = canopyProxy();
    const response = await proxy(
      new NextRequest(
        "http://localhost:3000/auth/direct/v1/identity/auth/login",
        {
          method: "POST",
          headers: {
            "sec-fetch-site": "same-origin",
            origin: "http://localhost:3000",
            "content-type": "application/json",
          },
          body: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("{}"));
              controller.close();
            },
          }),
          duplex: "half",
        },
      ),
    );
    const written = setCookies(response);

    expect(written.map((cookie) => cookie.name)).toEqual([
      "canopy_session.0",
      "canopy_step_up",
    ]);
    expect(written.every((cookie) => !/Secure/.test(cookie.raw))).toBe(true);
  });

  it("over HTTPS: a session under the unprefixed name, as a sibling subdomain could plant it, is not read", async () => {
    const proxy = canopyProxy();
    const planted = (await cookiesOf(await directSession())).map(
      ({ name, value }) => ({ name: name.replace("__Host-", ""), value }),
    );
    const response = await proxy(toDirect("GET", "me", { cookies: planted }));

    expect(response.status).toBe(401);
    expect(directCalls()).toHaveLength(0);
  });

  it("reads chunks only while they run without a gap, so a chunk past one changes nothing", async () => {
    const config = resolveConfig();
    const cookies = await cookiesOf(await directSession());

    expect(cookies).toHaveLength(1);
    expect(
      await readSession(
        {
          getAll: () => [
            ...cookies,
            { name: `${SESSION}.2`, value: "planted" },
          ],
        },
        config,
      ),
    ).toMatchObject({ via: "direct", who: IDENTITY });
    expect(
      await readSession(
        { getAll: () => [{ name: `${SESSION}.1`, value: cookies[0]!.value }] },
        config,
      ),
    ).toBeNull();
  });

  it("clears every chunk name it could have written when a session ends, whether the request carried it or not", async () => {
    const proxy = canopyProxy();
    const response = await proxy(
      toDirect("POST", "logout", {
        body: {},
        cookies: await cookiesOf(await directSession()),
      }),
    );
    const cleared = setCookies(response)
      .filter((cookie) => cookie.name.startsWith(`${SESSION}.`))
      .filter((cookie) => /Max-Age=0/.test(cookie.raw))
      .map((cookie) => cookie.name);

    expect(cleared).toEqual(
      Array.from({ length: 8 }, (_, index) => `${SESSION}.${index}`),
    );
  });
});

describe("a credential under a name the proxy does not know", () => {
  it.each([
    ["a new field ending in token", { data: { session_token: "s" } }],
    ["any case", { data: { nested: [{ ApiToken: "s" }] } }],
    [
      "a JWT under any name",
      {
        data: {
          note: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl",
        },
      },
    ],
  ])("%s: is refused on an account route", async (_label, body) => {
    const proxy = canopyProxy();

    canopy.directAnswer = () => Promise.resolve(json(body));

    const response = await proxy(
      toDirect("GET", "me/security", {
        cookies: await cookiesOf(await directSession()),
      }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: "session_not_delivered" },
    });
  });

  it("is refused on an invitation's read too", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = () =>
      Promise.resolve(json({ data: { invitation_token: "it_1" } }));

    const response = await proxy(
      toDirect("POST", "invite-info", { body: { token: "invite" } }),
    );

    expect(response.status).toBe(500);
  });

  it.each([
    [
      "mfa/webauthn/enroll/options",
      {
        enrollment_token: "sealed",
        options: { rp: { id: "app.example.com", name: "Acme" } },
      },
    ],
    [
      "mfa/step-up/webauthn/options",
      { transit_token: "sealed", options: { rpId: "app.example.com" } },
    ],
  ])("%s: a ceremony's own handle reaches the page", async (route, data) => {
    const proxy = canopyProxy();

    canopy.directAnswer = () => Promise.resolve(json({ data }));

    const response = await proxy(
      toDirect("POST", route, {
        body: {},
        cookies: await cookiesOf(await directSession()),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data });
  });

  it("the sign-in steps' handles reach the page", async () => {
    const proxy = canopyProxy();
    const challenge = {
      requires_mfa_challenge: true,
      mfa_challenge: { challenge_token: "ct_1", available_factors: ["totp"] },
    };

    canopy.directAnswer = (route) =>
      Promise.resolve(
        json({
          data:
            route === "login"
              ? challenge
              : { passkey_token: "pt_1", options: { challenge: "abc" } },
        }),
      );

    const login = await proxy(
      toDirect("POST", "login", { body: { email: "maya@acme.io" } }),
    );
    const passkey = await proxy(
      toDirect("POST", "login/passkey/options", { body: {} }),
    );

    expect(await login.json()).toEqual({ data: challenge });
    expect(passkey.status).toBe(200);
  });
});

describe("a value sealed for one cookie", () => {
  it("never opens as another", async () => {
    const sealed = await seal(
      { token: "t", exp: inSec(60) },
      SECRET,
      "step-up",
    );

    expect(await open(sealed, SECRET, "step-up")).toMatchObject({ token: "t" });
    expect(await open(sealed, SECRET, "device")).toBeNull();
    expect(await open(sealed, SECRET, "session")).toBeNull();
  });

  it("a step-up proof placed in the device cookie is not sent as a remembered device", async () => {
    const proxy = canopyProxy();
    const stepUp = await stepUpWrite(
      { token: "sut_proof", exp: inSec(120), sub: IDENTITY.id },
      resolveConfig(),
    );

    await proxy(
      toDirect("POST", "login", {
        body: { email: "maya@acme.io", password: "pw" },
        cookies: [{ name: DEVICE, value: stepUp.value }],
      }),
    );

    expect(directCalls()[0]?.json).not.toHaveProperty("trusted_device_token");
  });
});

describe("who the session cookie names", () => {
  const RENAMED = {
    ...IDENTITY,
    email: "maya.chen@acme.io",
    first_name: "Maya R.",
  };

  it.each([
    ["GET", "me"],
    ["PATCH", "me"],
  ] as const)(
    "%s %s: follows Canopy's answer for the session's own identity",
    async (method, route) => {
      const proxy = canopyProxy();
      const session = await directSession();

      canopy.directAnswer = () =>
        Promise.resolve(
          json({ data: { ...RENAMED, version: 2, email_verified: true } }),
        );

      const response = await proxy(
        toDirect(method, route, {
          cookies: await cookiesOf(session),
          ...(method === "PATCH"
            ? { body: { first_name: "Maya R." }, headers: { "if-match": "1" } }
            : {}),
        }),
      );
      const stored = await readSession(
        { getAll: () => sessionCookiesOf(response) },
        resolveConfig(),
      );

      expect(response.status).toBe(200);
      expect(stored).toMatchObject({
        via: "direct",
        rt: "drt_live",
        who: RENAMED,
      });

      jar = sessionCookiesOf(response);

      expect((await accountFormProps()).identity).toEqual(RENAMED);
    },
  );

  it("updates the session a refresh for the same call wrote, and keeps its new tokens", async () => {
    const proxy = canopyProxy();

    canopy.directAnswer = (route) =>
      route === "refresh"
        ? canopy.directSession()
        : Promise.resolve(json({ data: RENAMED }));

    const response = await proxy(
      toDirect("GET", "me", {
        cookies: await cookiesOf(await directSession({ exp: inSec(30) })),
      }),
    );
    const chunks = sessionCookiesOf(response);
    const stored = await readSession({ getAll: () => chunks }, resolveConfig());

    expect(chunks.map((cookie) => cookie.name)).toEqual([`${SESSION}.0`]);
    expect(stored).toMatchObject({
      rt: canopy.refreshTokens.at(-1),
      who: RENAMED,
    });
  });

  it("is not changed by an answer for another identity, nor by what the page sent", async () => {
    const proxy = canopyProxy();

    for (const answer of [
      { ...RENAMED, id: "identity_2" },
      // The page asked for a new name; Canopy's answer still has the old one.
      IDENTITY,
    ]) {
      canopy.directAnswer = () => Promise.resolve(json({ data: answer }));

      const response = await proxy(
        toDirect("PATCH", "me", {
          body: { first_name: "Mallory", email: "mallory@evil.test" },
          headers: { "if-match": "1" },
          cookies: await cookiesOf(await directSession()),
        }),
      );

      expect(response.status).toBe(200);
      expect(sessionCookiesOf(response)).toEqual([]);
    }
  });
});
