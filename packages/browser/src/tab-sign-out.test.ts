import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCanopyBrowserClient } from "./client.js";
import { createCanopyDirectClient } from "./direct.js";
import type { CanopyAuthError } from "./errors.js";

/**
 * Every tab of the app, in one test: a `BroadcastChannel` that hands a
 * message to every other open channel of the same name on a later turn, as
 * a browser does, and one page whose `pagehide` and `pageshow` the test
 * fires.
 */
class FakeChannel {
  static open: FakeChannel[] = [];
  static posted: Array<{ name: string; data: unknown }> = [];

  readonly name: string;
  onmessage: ((event: MessageEvent) => void) | null = null;
  closed = false;

  constructor(name: string) {
    this.name = name;
    FakeChannel.open.push(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) {
      throw new DOMException("closed", "InvalidStateError");
    }

    FakeChannel.posted.push({ name: this.name, data });

    const others = FakeChannel.open.filter(
      (channel) => channel !== this && channel.name === this.name,
    );

    setTimeout(() => {
      for (const channel of others) {
        if (!channel.closed) {
          channel.onmessage?.(new MessageEvent("message", { data }));
        }
      }
    }, 0);
  }

  close(): void {
    this.closed = true;
    FakeChannel.open = FakeChannel.open.filter((channel) => channel !== this);
  }
}

let page: EventTarget;

beforeEach(() => {
  FakeChannel.open = [];
  FakeChannel.posted = [];
  page = new EventTarget();
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function turn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function pageEvent(type: "pagehide" | "pageshow", persisted: boolean): void {
  const event = new Event(type);

  Object.defineProperty(event, "persisted", { value: persisted });
  page.dispatchEvent(event);
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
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

describe("the Hosted Login client across tabs", () => {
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

  function idToken(sub: string, nonce: string, aud: string): string {
    return [
      encode({ alg: "RS256", kid: "k1" }),
      encode({
        iss: ISSUER,
        aud,
        sub,
        nonce,
        iat: NOW / 1000,
        exp: NOW / 1000 + 900,
      }),
      "signature",
    ].join(".");
  }

  /** One tab's client, signed in as `sub` unless `null`. */
  async function tab(
    sub: string | null,
    options: { refresh?: () => Response; clientId?: string } = {},
  ) {
    const navigations: string[] = [];
    const sent: string[] = [];
    const ended: CanopyAuthError[] = [];
    const client = createCanopyBrowserClient({
      issuer: ISSUER,
      clientId: options.clientId ?? CLIENT_ID,
      redirectUri: REDIRECT_URI,
      storage: new MemoryStorage(),
      navigate: (url) => navigations.push(url),
      replaceUrl: () => undefined,
      now: () => NOW,
      onSessionEnd: (error) => ended.push(error),
      fetch: (input, init) => {
        const url = urlOf(input);
        const body = init?.body as URLSearchParams | undefined;

        sent.push(url);

        if (url.endsWith("/.well-known/openid-configuration")) {
          return Promise.resolve(json({ ...DISCOVERY, issuer: ISSUER }));
        }

        if (body?.get("grant_type") === "refresh_token" && options.refresh) {
          return Promise.resolve(options.refresh());
        }

        const authorize = new URL(navigations.at(-1) as string);

        return Promise.resolve(
          json({
            access_token: "access-1",
            id_token: idToken(
              sub ?? "nobody",
              authorize.searchParams.get("nonce") ?? "",
              options.clientId ?? CLIENT_ID,
            ),
            refresh_token: "refresh-1",
            expires_in: 900,
          }),
        );
      },
    });

    if (sub !== null) {
      await client.signIn();

      const state = new URL(navigations.at(-1) as string).searchParams.get(
        "state",
      );

      await client.handleRedirect(`${REDIRECT_URI}?code=c&state=${state}`);
    }

    return { client, navigations, sent, ended };
  }

  it("signs the person out in the app's other tabs, which send nothing and go nowhere", async () => {
    const here = await tab("identity-1");
    const there = await tab("identity-1");
    const seen = vi.fn();

    there.client.subscribe(seen);

    const sentBefore = there.sent.length;
    const navigatedBefore = there.navigations.length;

    await here.client.signOut();
    await turn();

    expect(there.client.isSignedIn()).toBe(false);
    expect(there.client.getSnapshot().status).toBe("signed-out");
    expect(there.ended.map((error) => error.code)).toEqual(["login_required"]);
    expect(seen).toHaveBeenCalled();
    expect(there.sent).toHaveLength(sentBefore);
    expect(there.navigations).toHaveLength(navigatedBefore);
    expect(here.ended).toEqual([]);
  });

  it("names only the person whose session ended, never a token", async () => {
    const here = await tab("identity-1");

    await here.client.signOut();

    expect(FakeChannel.posted).toHaveLength(1);
    expect(FakeChannel.posted[0]?.data).toEqual({
      type: "canopy.signed-out",
      sub: "identity-1",
    });
    expect(FakeChannel.posted[0]?.name).toContain(ISSUER);
    expect(FakeChannel.posted[0]?.name).toContain(CLIENT_ID);
  });

  it("leaves a tab holding another person's session, or none, as it is", async () => {
    const here = await tab("identity-1");
    const other = await tab("identity-2");
    const none = await tab(null);

    await here.client.signOut();
    await turn();

    expect(other.client.isSignedIn()).toBe(true);
    expect(other.ended).toEqual([]);
    expect(none.ended).toEqual([]);
    expect(none.client.getSnapshot().status).toBe("loading");
  });

  it("leaves another client's tabs as they are", async () => {
    const here = await tab("identity-1");
    const elsewhere = await tab("identity-1", { clientId: "client-2" });

    await here.client.signOut();
    await turn();

    expect(elsewhere.client.isSignedIn()).toBe(true);
  });

  it("sends nothing when a refresh fails: that is no sign-out", async () => {
    const here = await tab("identity-1", {
      refresh: () => json({ error: "invalid_grant" }, 400),
    });

    await here.client.refresh().catch(() => undefined);

    expect(here.client.isSignedIn()).toBe(false);
    expect(FakeChannel.posted).toEqual([]);
  });

  it("holds a channel open only while there is a session, and not across pagehide", async () => {
    await tab(null);

    expect(FakeChannel.open).toHaveLength(0);

    const signedIn = await tab("identity-1");

    expect(FakeChannel.open).toHaveLength(1);

    pageEvent("pagehide", true);

    expect(FakeChannel.open).toHaveLength(0);

    pageEvent("pageshow", false);

    expect(FakeChannel.open).toHaveLength(1);

    await signedIn.client.signOut();

    expect(FakeChannel.open).toHaveLength(0);
  });

  it("checks the session when the page comes back from the back/forward cache, and ends one that ended meanwhile", async () => {
    const restored = await tab("identity-1", {
      refresh: () => json({ error: "invalid_grant" }, 400),
    });

    pageEvent("pagehide", true);
    pageEvent("pageshow", true);
    await turn();

    expect(restored.client.isSignedIn()).toBe(false);
    expect(restored.ended.map((error) => error.code)).toEqual([
      "invalid_grant",
    ]);
  });

  it("signs out as before where there is no BroadcastChannel", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);

    const here = await tab("identity-1");

    await expect(here.client.signOut()).resolves.toBeUndefined();
    expect(here.client.isSignedIn()).toBe(false);
  });
});

describe("the Direct API client across tabs", () => {
  const BASE = "https://auth.acme.test";
  const KEY = "pk_test_1";

  function identity(id: string) {
    return { id, email: `${id}@example.test`, first_name: "A", last_name: "B" };
  }

  async function tab(
    id: string | null,
    options: { session?: "server"; refresh?: () => Response } = {},
  ) {
    const sent: string[] = [];
    const navigations: string[] = [];
    const ended: CanopyAuthError[] = [];
    const answer = () =>
      json({
        data: {
          requires_mfa_challenge: false,
          access_token: `${encode({ alg: "none" })}.${encode({ sub: id, exp: 9e9 })}.s`,
          token_type: "Bearer",
          expires_in: 900,
          identity: identity(id ?? "nobody"),
        },
      });
    const client = createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: BASE,
      ...(options.session === "server"
        ? { session: "server" as const, identity: id ? identity(id) : null }
        : {}),
      storage: new MemoryStorage(),
      navigate: (url) => navigations.push(url),
      replaceUrl: () => undefined,
      onSessionEnd: (error) => ended.push(error),
      fetch: (input) => {
        const url = urlOf(input);

        sent.push(url);

        if (url.endsWith("/refresh") && options.refresh) {
          return Promise.resolve(options.refresh());
        }

        if (url.endsWith("/logout")) {
          return Promise.resolve(json({ data: { message: "Logged out" } }));
        }

        return Promise.resolve(answer());
      },
    });

    if (id !== null && options.session !== "server") {
      await client.signInWithPassword({ email: "a@b.test", password: "pw" });
    }

    return { client, sent, navigations, ended };
  }

  it("signs the person out in the app's other tabs, which send nothing", async () => {
    const here = await tab("identity-1");
    const there = await tab("identity-1");
    const sentBefore = there.sent.length;

    await here.client.signOut();
    await turn();

    expect(there.client.isSignedIn()).toBe(false);
    expect(there.ended.map((error) => error.code)).toEqual(["login_required"]);
    expect(there.sent).toHaveLength(sentBefore);
    expect(FakeChannel.posted).toEqual([
      expect.objectContaining({
        data: { type: "canopy.signed-out", sub: "identity-1" },
      }),
    ]);
    expect(FakeChannel.posted[0]?.name).toContain(KEY);
  });

  it("does the same for a session the page's server holds", async () => {
    const here = await tab("identity-1", { session: "server" });
    const there = await tab("identity-1", { session: "server" });

    await here.client.signOut();
    await turn();

    expect(there.client.isSignedIn()).toBe(false);
    expect(there.ended.map((error) => error.code)).toEqual(["login_required"]);
  });

  it("leaves another person's tab as it is", async () => {
    const here = await tab("identity-1");
    const other = await tab("identity-2");

    await here.client.signOut();
    await turn();

    expect(other.client.isSignedIn()).toBe(true);
  });

  it("sends nothing on an organization switch or a failed refresh", async () => {
    const here = await tab("identity-1", {
      refresh: () =>
        json({ error: { code: "auth.invalid_token", message: "x" } }, 401),
    });

    await here.client.switchOrganization("org-2");
    await here.client.refresh().catch(() => undefined);

    expect(here.client.isSignedIn()).toBe(false);
    expect(FakeChannel.posted).toEqual([]);
  });

  it("checks the session when the page comes back from the back/forward cache", async () => {
    const restored = await tab("identity-1", {
      refresh: () =>
        json({ error: { code: "auth.invalid_token", message: "x" } }, 401),
    });

    pageEvent("pagehide", true);
    pageEvent("pageshow", true);
    await turn();

    expect(restored.client.isSignedIn()).toBe(false);
    expect(restored.ended).toHaveLength(1);
  });
});
