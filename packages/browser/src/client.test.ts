import { describe, expect, it, vi } from "vitest";

import {
  createCanopyBrowserClient,
  type CanopyBrowserClientOptions,
} from "./client.js";
import { type CanopyAuthError, CanopyConnectionError } from "./errors.js";

const ISSUER = "https://auth.test/environments/env-1";
const CLIENT_ID = "client-1";
const REDIRECT_URI = "https://app.test/callback";
const NOW = 1_800_000_000_000;

const DISCOVERY = {
  issuer: ISSUER,
  authorization_endpoint: "https://auth.test/oauth/authorize",
  token_endpoint: "https://auth.test/oauth/token",
  revocation_endpoint: "https://auth.test/oauth/revoke",
  end_session_endpoint: "https://auth.test/auth/logout",
};

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function idToken(claims: Record<string, unknown> = {}): string {
  return [
    encode({ alg: "RS256", kid: "k1" }),
    encode({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "identity-1",
      iat: NOW / 1000,
      exp: NOW / 1000 + 900,
      email: "ada@example.test",
      ...claims,
    }),
    "signature",
  ].join(".");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function urlOf(input: string | URL | Request): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

class MemoryStorage {
  readonly items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }
}

interface Call {
  url: string;
  body: URLSearchParams | undefined;
}

/**
 * A browser stand-in: answers discovery itself and replays `token` for every
 * POST, recording what was sent. `navigate` records where the page went.
 */
function harness(
  token: (
    body: URLSearchParams,
    nonce: string,
  ) => Response | Promise<Response> = (_body, nonce) =>
    tokens({ id_token: idToken({ nonce }) }),
  overrides: Partial<CanopyBrowserClientOptions> = {},
) {
  const calls: Call[] = [];
  const navigations: string[] = [];
  const replaced: string[] = [];
  const storage = new MemoryStorage();
  const fetch = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const body =
        init?.body instanceof URLSearchParams ? init.body : undefined;

      calls.push({ url, body });

      if (url.endsWith("/.well-known/openid-configuration")) {
        return json(DISCOVERY);
      }

      const authorize = [...navigations]
        .reverse()
        .find((nav) => nav.startsWith(DISCOVERY.authorization_endpoint));
      const nonce = authorize
        ? (new URL(authorize).searchParams.get("nonce") ?? "")
        : "";

      return token(body ?? new URLSearchParams(), nonce);
    },
  );
  const client = createCanopyBrowserClient({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    redirectUri: REDIRECT_URI,
    postLogoutRedirectUri: "https://app.test/signed-out",
    storage,
    navigate: (url) => navigations.push(url),
    replaceUrl: (url) => replaced.push(url),
    fetch,
    now: () => NOW,
    ...overrides,
  });

  return { client, calls, navigations, replaced, storage };
}

/** Start a sign-in and answer it the way Canopy's redirect would. */
async function callback(
  h: ReturnType<typeof harness>,
  answer: Record<string, string> = { code: "code-1" },
): Promise<{ url: string; authorize: URL }> {
  await h.client.signIn({ returnTo: "/reports" });

  const authorize = new URL(h.navigations.at(-1) as string);
  const url = new URL(REDIRECT_URI);

  url.search = new URLSearchParams({
    ...answer,
    state: authorize.searchParams.get("state") as string,
  }).toString();

  return { url: url.toString(), authorize };
}

function tokens(extra: Record<string, unknown> = {}): Response {
  return json({
    access_token: "access-1",
    id_token: idToken(),
    refresh_token: "refresh-1",
    token_type: "Bearer",
    expires_in: 900,
    ...extra,
  });
}

describe("signIn", () => {
  it("sends the browser to the authorize endpoint with PKCE S256, state and nonce", async () => {
    const h = harness();

    await h.client.signIn({ prompt: "login", organization: "org-1" });

    const authorize = new URL(h.navigations[0] as string);
    const params = authorize.searchParams;

    expect(authorize.origin + authorize.pathname).toBe(
      DISCOVERY.authorization_endpoint,
    );
    expect(params.get("client_id")).toBe(CLIENT_ID);
    expect(params.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(params.get("response_type")).toBe("code");
    expect(params.get("scope")).toBe("openid profile email");
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get("prompt")).toBe("login");
    expect(params.get("organization")).toBe("org-1");
    expect(params.get("nonce")).toBeTruthy();
    expect(h.storage.items.size).toBe(1);
  });

  it("names the hosted pages' language with ui_locales, and sends none unless asked", async () => {
    const asked = harness();
    const plain = harness();

    await asked.client.signIn({ uiLocales: "es fr" });
    await plain.client.signIn();

    expect(
      new URL(asked.navigations[0] as string).searchParams.get("ui_locales"),
    ).toBe("es fr");
    expect(
      new URL(plain.navigations[0] as string).searchParams.has("ui_locales"),
    ).toBe(false);
  });

  it("keeps no token in storage, only the verifier for the round trip", async () => {
    const h = harness();
    const { url } = await callback(h);

    await h.client.handleRedirect(url);

    expect(h.storage.items.size).toBe(0);
  });
});

describe("handleRedirect", () => {
  it("exchanges the code with the client id and the verifier, and no secret", async () => {
    const h = harness();
    const { url } = await callback(h);
    const result = await h.client.handleRedirect(url);
    const exchange = h.calls.find(
      (call) => call.url === DISCOVERY.token_endpoint,
    );

    expect(result).toEqual({ status: "signed-in", returnTo: "/reports" });
    expect(exchange?.body?.get("grant_type")).toBe("authorization_code");
    expect(exchange?.body?.get("client_id")).toBe(CLIENT_ID);
    expect(exchange?.body?.get("code")).toBe("code-1");
    expect(exchange?.body?.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(exchange?.body?.has("client_secret")).toBe(false);
    expect(h.client.getClaims()?.email).toBe("ada@example.test");
    expect(await h.client.getAccessToken()).toBe("access-1");
  });

  it("reads the Environment's custom claims off the ID token, typed", async () => {
    const h = harness((_body, nonce) =>
      tokens({ id_token: idToken({ nonce, plan: "pro", amr: ["pwd"] }) }),
    );
    const { url } = await callback(h);

    await h.client.handleRedirect(url);

    const claims = h.client.getClaims<{ plan?: "free" | "pro" }>();

    expect(claims?.plan).toBe("pro");
    expect(claims?.amr).toEqual(["pwd"]);
  });

  it("takes the response parameters out of the URL", async () => {
    const h = harness();
    const { url } = await callback(h);

    await h.client.handleRedirect(`${url}&iss=x`);

    expect(h.replaced).toEqual([REDIRECT_URI]);
  });

  it("refuses a response to a sign-in this browser did not start", async () => {
    const h = harness();
    const result = await h.client.handleRedirect(
      `${REDIRECT_URI}?code=stolen&state=someone-elses`,
    );

    expect(result.status).toBe("error");
    expect(result.status === "error" && result.error.code).toBe(
      "state_mismatch",
    );
    expect(h.calls.some((call) => call.url === DISCOVERY.token_endpoint)).toBe(
      false,
    );
  });

  it("answers login_required and interaction_required as needing sign-in", async () => {
    for (const code of ["login_required", "interaction_required"]) {
      const h = harness();
      const { url } = await callback(h, { error: code });
      const result = await h.client.handleRedirect(url);

      expect(result.status).toBe("error");
      expect(result.status === "error" && result.error.needsSignIn).toBe(true);
      expect(h.client.isSignedIn()).toBe(false);
    }
  });

  it("refuses an ID token minted for another sign-in", async () => {
    const h = harness(() => tokens({ id_token: idToken({ nonce: "other" }) }));
    const { url } = await callback(h);
    const result = await h.client.handleRedirect(url);

    expect(result.status === "error" && result.error.code).toBe(
      "invalid_token",
    );
    expect(h.client.isSignedIn()).toBe(false);
  });

  it("refuses an ID token for another client or issuer", async () => {
    for (const claims of [
      { aud: "someone-else" },
      { iss: "https://evil.test" },
    ]) {
      const h = harness((_body, nonce) =>
        tokens({ id_token: idToken({ ...claims, nonce }) }),
      );
      const { url } = await callback(h);
      const result = await h.client.handleRedirect(url);

      expect(result.status === "error" && result.error.code).toBe(
        "invalid_token",
      );
    }
  });

  it("calls a successful exchange answer with no access token no answer, and signs nobody in", async () => {
    const h = harness((_body, nonce) =>
      json({
        id_token: idToken({ nonce }),
        refresh_token: "refresh-1",
        token_type: "Bearer",
        expires_in: 900,
      }),
    );
    const { url } = await callback(h);

    await expect(h.client.handleRedirect(url)).rejects.toBeInstanceOf(
      CanopyConnectionError,
    );
    expect(h.client.isSignedIn()).toBe(false);
  });

  it("keeps nothing from an exchange answered after sign-out, and refuses it with session_changed", async () => {
    let answer: (response: Response) => void = () => undefined;
    let nonce = "";
    const h = harness((body, sent) => {
      if (body.get("grant_type") === "authorization_code") {
        nonce = sent;

        return new Promise<Response>((resolve) => {
          answer = resolve;
        });
      }

      return json({});
    });
    const { url } = await callback(h);
    const redirect = h.client.handleRedirect(url);

    await vi.waitFor(() => {
      expect(
        h.calls.some((call) => call.url === DISCOVERY.token_endpoint),
      ).toBe(true);
    });
    await h.client.signOut();
    answer(
      tokens({ id_token: idToken({ nonce }), refresh_token: "refresh-late" }),
    );

    const result = await redirect;

    expect(result).toMatchObject({
      status: "error",
      error: { code: "session_changed" },
      returnTo: "/reports",
    });
    expect(h.client.isSignedIn()).toBe(false);
    expect(h.client.getSnapshot()).toMatchObject({
      status: "signed-out",
      error: { code: "session_changed" },
    });
    expect(await h.client.getAccessToken()).toBeNull();
    expect(
      h.calls
        .filter((call) => call.url === DISCOVERY.revocation_endpoint)
        .map((call) => call.body?.get("token")),
    ).toEqual(["refresh-late"]);
  });

  it("keeps a sign-in that replaces a session already held", async () => {
    let exchanged = 0;
    const h = harness((_body, nonce) => {
      exchanged += 1;

      return tokens({
        access_token: `access-${exchanged}`,
        id_token: idToken({ nonce }),
      });
    });
    const first = await callback(h);

    await h.client.handleRedirect(first.url);

    const second = await callback(h);
    const result = await h.client.handleRedirect(second.url);

    expect(result).toEqual({ status: "signed-in", returnTo: "/reports" });
    expect(await h.client.getAccessToken()).toBe("access-2");
  });

  it("is signed out when the URL carries no answer", async () => {
    const h = harness();

    expect(await h.client.handleRedirect(`${REDIRECT_URI}?tab=1`)).toEqual({
      status: "signed-out",
    });
  });

  it("keeps a session it holds when the URL carries no answer", async () => {
    const h = harness();
    const { url } = await callback(h);

    await h.client.handleRedirect(url);

    const snapshot = h.client.getSnapshot();
    const result = await h.client.handleRedirect(`${REDIRECT_URI}?tab=1`);

    expect(result).toEqual({ status: "signed-in", returnTo: undefined });
    expect(h.client.isSignedIn()).toBe(true);
    expect(h.client.getSnapshot()).toBe(snapshot);
  });
});

describe("start", () => {
  it("resumes Canopy's session with prompt=none when nothing is in memory", async () => {
    const h = harness();
    const result = await h.client.start({ url: "https://app.test/" });

    expect(result).toEqual({ status: "redirecting" });
    expect(new URL(h.navigations[0] as string).searchParams.get("prompt")).toBe(
      "none",
    );
  });

  it("finishes the sign-in when Canopy has just answered", async () => {
    const h = harness();
    const { url } = await callback(h);

    expect((await h.client.start({ url })).status).toBe("signed-in");
  });

  it("comes back to the page a silent resume left", async () => {
    const h = harness();

    await h.client.start({ url: "https://app.test/reports/42?tab=2#notes" });

    const authorize = new URL(h.navigations[0] as string);
    const back = new URL(REDIRECT_URI);

    back.search = new URLSearchParams({
      code: "code-1",
      state: authorize.searchParams.get("state") as string,
    }).toString();

    const fresh = createCanopyBrowserClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      storage: h.storage,
      navigate: () => undefined,
      replaceUrl: () => undefined,
      fetch: (input) =>
        Promise.resolve(
          urlOf(input).endsWith("/.well-known/openid-configuration")
            ? json(DISCOVERY)
            : tokens({
                id_token: idToken({
                  nonce: authorize.searchParams.get("nonce"),
                }),
              }),
        ),
      now: () => NOW,
    });

    expect(await fresh.start({ url: back.toString() })).toEqual({
      status: "signed-in",
      returnTo: "/reports/42?tab=2#notes",
    });
  });

  /** React's StrictMode runs an effect twice; the code must be spent once. */
  it("exchanges the code once and never redirects when called twice", async () => {
    const h = harness();
    const { url } = await callback(h);
    const navigated = h.navigations.length;

    const [first, second] = await Promise.all([
      h.client.start({ url }),
      h.client.start({ url }),
    ]);
    const exchanges = h.calls.filter(
      (call) => call.body?.get("grant_type") === "authorization_code",
    );

    expect(first).toBe(second);
    expect(first.status).toBe("signed-in");
    expect(exchanges).toHaveLength(1);
    expect(h.navigations).toHaveLength(navigated);
    expect(await h.client.start({ url })).toBe(first);
  });

  it("does not send a public page's visitor to Canopy when resume is off", async () => {
    const h = harness();

    expect(
      await h.client.start({ url: "https://app.test/pricing", resume: false }),
    ).toEqual({ status: "signed-out" });
    expect(h.navigations).toHaveLength(0);
    expect(h.client.getSnapshot().status).toBe("signed-out");
  });

  it("still finishes a sign-in with resume off", async () => {
    const h = harness();
    const { url } = await callback(h);

    expect((await h.client.start({ url, resume: false })).status).toBe(
      "signed-in",
    );
  });
});

describe("construction", () => {
  it("touches no browser global, so it can run during server rendering", () => {
    expect(typeof sessionStorage).toBe("undefined");
    expect(() =>
      createCanopyBrowserClient({
        issuer: ISSUER,
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        fetch: vi.fn(),
      }),
    ).not.toThrow();
  });
});

describe("snapshot", () => {
  it("is loading until start settles, then signed in with the ID token's claims", async () => {
    const h = harness();
    const seen: string[] = [];

    h.client.subscribe(() => seen.push(h.client.getSnapshot().status));

    expect(h.client.getSnapshot()).toEqual({
      status: "loading",
      claims: null,
      error: null,
    });

    const { url } = await callback(h);

    await h.client.start({ url });

    expect(h.client.getSnapshot().status).toBe("signed-in");
    expect(h.client.getSnapshot().claims?.sub).toBe("identity-1");
    expect(seen).toContain("signed-in");
  });

  it("stays the same object until something changes", async () => {
    const h = harness();
    const { url } = await callback(h);

    await h.client.start({ url });

    const first = h.client.getSnapshot();

    await h.client.getAccessToken();

    expect(h.client.getSnapshot()).toBe(first);

    await h.client.refresh();

    expect(h.client.getSnapshot()).not.toBe(first);
    expect(h.client.getSnapshot().status).toBe("signed-in");
  });

  it("carries the error when Canopy refuses, and is signed out", async () => {
    const h = harness();
    const { url } = await callback(h, { error: "login_required" });

    await h.client.start({ url });

    expect(h.client.getSnapshot().status).toBe("signed-out");
    expect(h.client.getSnapshot().error?.needsSignIn).toBe(true);
  });

  it("is signed out after sign-out, and stops calling a listener that left", async () => {
    const h = harness();
    const { url } = await callback(h);
    const listener = vi.fn();

    await h.client.start({ url });

    const stop = h.client.subscribe(listener);

    await h.client.signOut();
    stop();
    await h.client.refresh().catch(() => undefined);

    expect(h.client.getSnapshot().status).toBe("signed-out");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("refresh", () => {
  async function signedIn(
    refresh: () => Response | Promise<Response>,
    overrides: Partial<CanopyBrowserClientOptions> = {},
  ) {
    const h = harness(
      (body, nonce) =>
        body.get("grant_type") === "refresh_token"
          ? refresh()
          : tokens({ id_token: idToken({ nonce }) }),
      overrides,
    );
    const { url } = await callback(h);

    await h.client.handleRedirect(url);

    return h;
  }

  it("refreshes with the client id alone before the token expires", async () => {
    let clock = NOW;
    const h = await signedIn(
      () =>
        json({
          access_token: "access-2",
          refresh_token: "refresh-2",
          expires_in: 900,
        }),
      { now: () => clock },
    );

    clock += 850 * 1000;

    expect(await h.client.getAccessToken()).toBe("access-2");

    const refresh = h.calls.at(-1);

    expect(refresh?.body?.get("grant_type")).toBe("refresh_token");
    expect(refresh?.body?.get("refresh_token")).toBe("refresh-1");
    expect(refresh?.body?.has("client_secret")).toBe(false);
    expect(h.client.getClaims()?.sub).toBe("identity-1");
  });

  it("sends one request for concurrent refreshes, so the rotated token is presented once", async () => {
    const h = await signedIn(() =>
      json({
        access_token: "access-2",
        refresh_token: "refresh-2",
        expires_in: 900,
      }),
    );

    await Promise.all([
      h.client.refresh(),
      h.client.refresh(),
      h.client.refresh(),
    ]);

    const refreshes = h.calls.filter(
      (call) => call.body?.get("grant_type") === "refresh_token",
    );

    expect(refreshes).toHaveLength(1);
  });

  it("ends the session in memory and says so when Canopy refuses the refresh", async () => {
    const ended: CanopyAuthError[] = [];
    let clock = NOW;
    const h = await signedIn(
      () => json({ error: "invalid_grant", error_description: "expired" }, 400),
      { now: () => clock, onSessionEnd: (error) => ended.push(error) },
    );

    clock += 900 * 1000;

    expect(await h.client.getAccessToken()).toBeNull();
    expect(h.client.isSignedIn()).toBe(false);
    expect(ended.map((error) => error.code)).toEqual(["invalid_grant"]);
  });

  it("ends the session when the token endpoint refuses the client", async () => {
    const ended: CanopyAuthError[] = [];
    const h = await signedIn(
      () => json({ error: "invalid_client", error_description: "gone" }, 401),
      { onSessionEnd: (error) => ended.push(error) },
    );

    await expect(h.client.refresh()).rejects.toMatchObject({
      code: "invalid_client",
      status: 401,
    });
    expect(h.client.isSignedIn()).toBe(false);
    expect(ended).toHaveLength(1);
  });

  it.each([
    [
      "a server fault",
      () =>
        json(
          {
            error: {
              statusCode: 500,
              code: "server.error",
              message: "Internal server error",
            },
          },
          500,
        ),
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
        new Response(
          JSON.stringify({
            error: {
              statusCode: 429,
              code: "request.rate_limited",
              message: "Too many requests",
            },
          }),
          {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after": "17",
            },
          },
        ),
      { code: "request.rate_limited", status: 429, retryAfterSeconds: 17 },
    ],
    [
      "a timeout",
      () => json({ error: "temporarily_unavailable" }, 408),
      { code: "temporarily_unavailable", status: 408 },
    ],
    [
      "a successful answer with no access token",
      () => json({ refresh_token: "refresh-2", expires_in: 900 }),
      { name: "CanopyConnectionError" },
    ],
  ])(
    "keeps the session and throws on %s, then refreshes on the next call",
    async (_name, failure, expected) => {
      const ended: CanopyAuthError[] = [];
      let clock = NOW;
      let failing = true;
      const h = await signedIn(
        () =>
          failing
            ? failure()
            : json({
                access_token: "access-2",
                refresh_token: "refresh-2",
                expires_in: 900,
              }),
        { now: () => clock, onSessionEnd: (error) => ended.push(error) },
      );

      clock += 900 * 1000;

      await expect(h.client.getAccessToken()).rejects.toMatchObject(expected);
      expect(h.client.isSignedIn()).toBe(true);
      expect(h.client.getSnapshot().status).toBe("signed-in");
      expect(ended).toHaveLength(0);

      failing = false;

      expect(await h.client.getAccessToken()).toBe("access-2");
      expect(
        h.calls
          .filter((call) => call.body?.get("grant_type") === "refresh_token")
          .map((call) => call.body?.get("refresh_token")),
      ).toEqual(["refresh-1", "refresh-1"]);
    },
  );

  it("keeps the session and throws when no answer arrives", async () => {
    const ended: CanopyAuthError[] = [];
    let clock = NOW;
    const h = await signedIn(
      () => {
        throw new TypeError("Failed to fetch");
      },
      { now: () => clock, onSessionEnd: (error) => ended.push(error) },
    );

    clock += 900 * 1000;

    await expect(h.client.getAccessToken()).rejects.toBeInstanceOf(
      CanopyConnectionError,
    );
    expect(h.client.isSignedIn()).toBe(true);
    expect(ended).toHaveLength(0);
  });

  it("ends the session and says so once when it holds no refresh token", async () => {
    const ended: CanopyAuthError[] = [];
    const h = harness(
      (_body, nonce) =>
        tokens({ id_token: idToken({ nonce }), refresh_token: undefined }),
      { onSessionEnd: (error) => ended.push(error) },
    );
    const { url } = await callback(h);

    await h.client.handleRedirect(url);

    await expect(h.client.refresh()).rejects.toMatchObject({
      code: "invalid_grant",
    });
    expect(h.client.isSignedIn()).toBe(false);
    expect(h.client.getSnapshot().status).toBe("signed-out");
    expect(ended.map((error) => error.code)).toEqual(["invalid_grant"]);
    expect(
      h.calls.filter(
        (call) => call.body?.get("grant_type") === "refresh_token",
      ),
    ).toHaveLength(0);
  });

  describe("answered after the session it was asked for", () => {
    const fresh = () =>
      json({
        access_token: "access-stale",
        refresh_token: "refresh-stale",
        expires_in: 900,
      });

    /** A response the test hands over when it chooses. */
    function later() {
      let answer: (response: Response) => void = () => undefined;
      const promise = new Promise<Response>((resolve) => {
        answer = resolve;
      });

      return { promise, answer: (response: Response) => answer(response) };
    }

    async function refreshSent(h: ReturnType<typeof harness>) {
      await vi.waitFor(() => {
        expect(
          h.calls.filter(
            (call) => call.body?.get("grant_type") === "refresh_token",
          ),
        ).toHaveLength(1);
      });
    }

    it.each([
      ["kept", fresh],
      [
        "refused",
        () => json({ error: "invalid_grant", error_description: "gone" }, 400),
      ],
    ])(
      "keeps nothing and reports no end when %s after sign-out",
      async (_name, response) => {
        const ended: CanopyAuthError[] = [];
        const refresh = later();
        const h = await signedIn(() => refresh.promise, {
          onSessionEnd: (error) => ended.push(error),
        });
        const refreshing = h.client.refresh();

        await refreshSent(h);
        await h.client.signOut();
        refresh.answer(response());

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
      let clock = NOW;
      const h = await signedIn(() => refresh.promise, { now: () => clock });

      clock += 900 * 1000;

      const token = h.client.getAccessToken();

      await refreshSent(h);
      await h.client.signOut();
      refresh.answer(fresh());

      expect(await token).toBeNull();
      expect(h.client.isSignedIn()).toBe(false);
    });

    it("gives a caller waiting on it the token of the sign-in that replaced its session", async () => {
      const ended: CanopyAuthError[] = [];
      const refresh = later();
      let clock = NOW;
      let exchanged = 0;
      const h = harness(
        (body, nonce) => {
          if (body.get("grant_type") === "refresh_token") {
            return refresh.promise;
          }

          exchanged += 1;

          return tokens({
            access_token: `access-sign-in-${exchanged}`,
            id_token: idToken({
              nonce,
              iat: clock / 1000,
              exp: clock / 1000 + 900,
            }),
          });
        },
        { now: () => clock, onSessionEnd: (error) => ended.push(error) },
      );
      const first = await callback(h);

      await h.client.handleRedirect(first.url);
      clock += 900 * 1000;

      const token = h.client.getAccessToken();

      await refreshSent(h);

      const second = await callback(h);

      await h.client.handleRedirect(second.url);
      refresh.answer(fresh());

      expect(await token).toBe("access-sign-in-2");
      expect(h.client.getSnapshot().status).toBe("signed-in");
      expect(ended).toHaveLength(0);
    });
  });

  it("refuses a refresh with nobody signed in, and reports no end", async () => {
    const ended: CanopyAuthError[] = [];
    const h = harness(undefined, {
      onSessionEnd: (error) => ended.push(error),
    });

    await expect(h.client.refresh()).rejects.toMatchObject({
      code: "invalid_grant",
    });
    expect(ended).toHaveLength(0);
  });
});

describe("signOut", () => {
  it("revokes the refresh token of the session held once discovery is read, after a refresh that finished meanwhile", async () => {
    const seen: Array<{ kept: boolean; revoked: string | null | undefined }> =
      [];

    // Discovery is read once and held, so signing out waits on it for one
    // turn. Each offset hands the refresh its answer that many turns before
    // signing out, so one of them lands the refresh inside that wait.
    for (let offset = 0; offset < 40; offset += 1) {
      let answer: (response: Response) => void = () => undefined;
      const h = harness((body, nonce) => {
        if (body.get("grant_type") === "refresh_token") {
          return new Promise<Response>((resolve) => {
            answer = resolve;
          });
        }

        return tokens({ id_token: idToken({ nonce }) });
      });
      const { url } = await callback(h);

      await h.client.handleRedirect(url);

      const refreshing = h.client.refresh().then(
        () => true,
        () => false,
      );

      await vi.waitFor(() => {
        expect(
          h.calls.some(
            (call) => call.body?.get("grant_type") === "refresh_token",
          ),
        ).toBe(true);
      });
      answer(
        json({
          access_token: "access-2",
          refresh_token: "refresh-2",
          expires_in: 900,
        }),
      );

      for (let turn = 0; turn < offset; turn += 1) {
        await Promise.resolve();
      }

      await h.client.signOut();

      const revoke = h.calls.find(
        (call) => call.url === DISCOVERY.revocation_endpoint,
      );

      seen.push({
        kept: await refreshing,
        revoked: revoke?.body?.get("token"),
      });
    }

    const kept = seen.filter((each) => each.kept);

    expect(kept.length).toBeGreaterThan(0);
    expect(kept.map((each) => each.revoked)).toEqual(
      kept.map(() => "refresh-2"),
    );
  });

  it("revokes the refresh token, then ends Canopy's session with the ID token hint", async () => {
    const h = harness();
    const { url } = await callback(h);

    await h.client.handleRedirect(url);
    h.navigations.length = 0;
    await h.client.signOut();

    const revoke = h.calls.find(
      (call) => call.url === DISCOVERY.revocation_endpoint,
    );
    const endSession = new URL(h.navigations[0] as string);

    expect(revoke?.body?.get("token")).toBe("refresh-1");
    expect(revoke?.body?.has("client_secret")).toBe(false);
    expect(endSession.origin + endSession.pathname).toBe(
      DISCOVERY.end_session_endpoint,
    );
    expect(endSession.searchParams.get("id_token_hint")).toBeTruthy();
    expect(endSession.searchParams.get("post_logout_redirect_uri")).toBe(
      "https://app.test/signed-out",
    );
    expect(h.client.isSignedIn()).toBe(false);
  });
});

describe("errors", () => {
  async function exchangeAnswered(answer: () => Response) {
    const h = harness(() => answer());
    const { url } = await callback(h);

    return { h, result: h.client.handleRedirect(url) };
  }

  it("reads the OAuth shape, with any Retry-After", async () => {
    const { result } = await exchangeAnswered(
      () =>
        new Response(
          JSON.stringify({ error: "invalid_grant", error_description: "used" }),
          {
            status: 400,
            headers: { "retry-after": "5", "x-correlation-id": "corr-1" },
          },
        ),
    );
    const answer = await result;

    expect(answer.status === "error" && answer.error).toMatchObject({
      code: "invalid_grant",
      description: "used",
      status: 400,
      retryAfterSeconds: 5,
      correlationId: "corr-1",
    });
  });

  it("reads Canopy's envelope as its code, message and data", async () => {
    const { result } = await exchangeAnswered(() =>
      json(
        {
          error: {
            statusCode: 503,
            code: "server.unavailable",
            message: "Try again shortly",
            data: { region: "eu" },
          },
        },
        503,
      ),
    );
    const answer = await result;

    expect(answer.status === "error" && answer.error).toMatchObject({
      code: "server.unavailable",
      description: "Try again shortly",
      status: 503,
      data: { region: "eu" },
    });
  });

  it.each([
    ["no error at all", {}],
    ["an error that is neither", { error: 42 }],
    ["an envelope without a code", { error: { message: "no" } }],
  ])("calls %s a server_error", async (_name, body) => {
    const { result } = await exchangeAnswered(() => json(body, 500));
    const answer = await result;

    expect(answer.status === "error" && answer.error).toMatchObject({
      code: "server_error",
      status: 500,
    });
  });

  it("calls a failed answer that is not JSON a server_error with its status", async () => {
    const { result } = await exchangeAnswered(
      () => new Response("<html>Bad gateway</html>", { status: 502 }),
    );
    const answer = await result;

    expect(answer.status === "error" && answer.error).toMatchObject({
      code: "server_error",
      status: 502,
    });
  });

  it("calls a successful answer that is not JSON no answer", async () => {
    const { result } = await exchangeAnswered(
      () => new Response("<html>OK</html>", { status: 200 }),
    );

    await expect(result).rejects.toBeInstanceOf(CanopyConnectionError);
  });

  it("names the allowed web origins when no response can be read", async () => {
    const h = harness(() => {
      throw new TypeError("Failed to fetch");
    });
    const { url } = await callback(h);

    const failure = h.client.handleRedirect(url);

    await expect(failure).rejects.toBeInstanceOf(CanopyConnectionError);
    await expect(failure).rejects.toThrow(/Allowed web origins/);
  });

  it("refuses a discovery document for another issuer", async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(json({ ...DISCOVERY, issuer: "https://evil.test" })),
    );
    const client = createCanopyBrowserClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      storage: new MemoryStorage(),
      navigate: () => undefined,
      fetch,
    });

    await expect(client.signIn()).rejects.toMatchObject({
      code: "invalid_issuer",
    });
  });

  it("treats an issuer with trailing slashes as the same issuer", async () => {
    const h = harness(undefined, { issuer: `${ISSUER}///` });

    await h.client.signIn();

    expect(h.calls[0]?.url).toBe(`${ISSUER}/.well-known/openid-configuration`);
    expect(h.navigations).toHaveLength(1);
  });

  it("refuses to build without an issuer, client id and redirect URI", () => {
    expect(() =>
      createCanopyBrowserClient({
        issuer: "",
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
      }),
    ).toThrow(TypeError);
  });
});

describe("returnTo", () => {
  /** Start a sign-in with `returnTo` and answer it as Canopy would. */
  async function returned(
    returnTo: string,
    answer: Record<string, string> = { code: "code-1" },
  ) {
    const h = harness();

    await h.client.signIn({ returnTo });

    const authorize = new URL(h.navigations.at(-1) as string);
    const url = new URL(REDIRECT_URI);

    url.search = new URLSearchParams({
      ...answer,
      state: authorize.searchParams.get("state") as string,
    }).toString();

    const stored = [...h.storage.items.values()].map(
      (raw) => (JSON.parse(raw) as { returnTo?: string }).returnTo,
    );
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
    expect(signedIn.result).toEqual({ status: "signed-in", returnTo: "/" });
    expect(refused.result).toMatchObject({ status: "error", returnTo: "/" });
  });

  it("turns an address on the app's own origin into its path", async () => {
    const { result } = await returned("https://app.test/reports?tab=2#notes");

    expect(result).toEqual({
      status: "signed-in",
      returnTo: "/reports?tab=2#notes",
    });
  });

  it("keeps an ordinary path with its query and hash", async () => {
    const { result } = await returned("/reports/42?tab=2#notes");

    expect(result).toEqual({
      status: "signed-in",
      returnTo: "/reports/42?tab=2#notes",
    });
  });

  it("hands back a path even when storage held another origin's address", async () => {
    const h = harness();

    await h.client.signIn({ returnTo: "/reports" });

    const authorize = new URL(h.navigations.at(-1) as string);
    const state = authorize.searchParams.get("state") as string;
    const [key] = [...h.storage.items.keys()];
    const pending = JSON.parse(h.storage.items.get(key as string) as string);

    h.storage.items.set(
      key as string,
      JSON.stringify({ ...pending, returnTo: "//evil.example/x" }),
    );

    const result = await h.client.handleRedirect(
      `${REDIRECT_URI}?code=code-1&state=${state}`,
    );

    expect(result).toEqual({ status: "signed-in", returnTo: "/" });
  });
});

describe("another provider's return", () => {
  const SLACK = "https://app.test/integrations/slack?code=slack-1&state=s-1";

  it("is left in the address, and start() goes on as on any page", async () => {
    const h = harness();
    const result = await h.client.start({ url: SLACK });

    expect(result).toEqual({ status: "redirecting" });
    expect(h.replaced).toEqual([]);
    expect(h.calls.some((call) => call.url === DISCOVERY.token_endpoint)).toBe(
      false,
    );
  });

  it("is not finished by handleRedirect()", async () => {
    const h = harness();
    const result = await h.client.handleRedirect(
      "https://app.test/integrations/slack?error=access_denied&state=s-1",
    );

    expect(result).toEqual({ status: "signed-out" });
    expect(h.replaced).toEqual([]);
  });

  it("is not Canopy's on the same path at another origin", async () => {
    const h = harness();
    const result = await h.client.handleRedirect(
      "https://other.test/callback?code=x&state=s-1",
    );

    expect(result).toEqual({ status: "signed-out" });
    expect(h.replaced).toEqual([]);
  });

  it("does not stop the redirect page answering with or without its trailing slash", async () => {
    const h = harness();
    const { url } = await callback(h);
    const slashed = new URL(url);

    slashed.pathname = "/callback/";

    expect(await h.client.handleRedirect(slashed.toString())).toEqual({
      status: "signed-in",
      returnTo: "/reports",
    });
  });
});
