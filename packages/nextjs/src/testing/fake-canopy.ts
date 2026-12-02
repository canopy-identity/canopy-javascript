/**
 * A stand-in for Canopy, answering every request the package makes through a
 * replaced `fetch`: discovery, the signing keys, the token and revocation
 * endpoints, the Direct API, an identity's grants and the hierarchy. Tokens are really
 * signed, so `auth()` verifies them exactly as it would in production. Every
 * request is recorded, so a test can say how many reached Canopy.
 */

export const BASE = "https://canopy.test";
export const ENVIRONMENT_ID = "3f0c7a52-8a4e-4f61-9d3b-2c1e5f6a7b80";
export const ISSUER = `${BASE}/environments/${ENVIRONMENT_ID}`;
/**
 * The same Environment's issuer on its custom auth domain, which names no
 * Environment and serves its signing keys at its root.
 */
export const CUSTOM_DOMAIN_ISSUER = "https://auth.acme.test";
export const CLIENT_ID = "client_1";
export const PUBLISHABLE_KEY = "pk_test_1";

/** The person the Direct API signs in, as it names them. */
export const IDENTITY = {
  id: "identity_1",
  email: "maya@acme.io",
  first_name: "Maya",
  last_name: "Chen",
};
export const APP_URL = "https://app.example.com";

export interface Recorded {
  method: string;
  url: URL;
  headers: Headers;
  body: URLSearchParams | null;
  /** The body as JSON, for a Direct API call. */
  json: Record<string, unknown> | null;
}

interface Signer {
  jwk: Record<string, unknown>;
  sign(claims: Record<string, unknown>): Promise<string>;
}

async function makeSigner(): Promise<Signer> {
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

  return {
    jwk: { ...exported, kid: "key_1", alg: "RS256", use: "sig" },
    async sign(claims) {
      const head = encode({ alg: "RS256", typ: "JWT", kid: "key_1" });
      const body = encode(claims);
      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        pair.privateKey,
        new TextEncoder().encode(`${head}.${body}`),
      );

      return `${head}.${body}.${bytesToBase64Url(new Uint8Array(signature))}`;
    },
  };
}

function encode(value: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function meta(itemCount: number) {
  return {
    page: 1,
    take: 100,
    item_count: itemCount,
    page_count: 1,
    has_previous_page: false,
    has_next_page: false,
  };
}

/** root ─ engineering ─ frontend, and root ─ sales. */
const EDGES = [
  { id: "root", parent_node_id: null },
  { id: "engineering", parent_node_id: "root" },
  { id: "frontend", parent_node_id: "engineering" },
  { id: "sales", parent_node_id: "root" },
];

export interface FakeCanopy {
  requests: Recorded[];
  /** Requests other than the signing keys, which verification reads once. */
  callsToCanopy(): Recorded[];
  fetch: typeof fetch;
  accessToken(overrides?: Record<string, unknown>): Promise<string>;
  idToken(nonce: string): Promise<string>;
  /** The nonce the next ID token carries: the one the sign-in sent. */
  nonce: string;
  /** What the next token request answers; a function sees the request. */
  tokenAnswer: (body: URLSearchParams) => Promise<Response>;
  refreshTokens: string[];
  /** The `iss` every token carries: `ISSUER` unless a test moves it. */
  issuer: string;
  /**
   * What a Direct API call answers, by its path under `/v1/identity/auth/`.
   * By default a sign-in and a refresh answer a session delivered in the
   * body, as Canopy does for a caller with the Environment's secret key.
   */
  directAnswer: (
    route: string,
    body: Record<string, unknown>,
  ) => Promise<Response>;
  /** A Direct API session, delivered in the body: what `login` answers by default. */
  directSession(extra?: Record<string, unknown>): Promise<Response>;
}

export async function fakeCanopy(): Promise<FakeCanopy> {
  const signer = await makeSigner();
  const requests: Recorded[] = [];
  let issued = 0;

  const accessToken = (overrides: Record<string, unknown> = {}) => {
    const now = Math.floor(Date.now() / 1000);

    return signer.sign({
      iss: fake.issuer,
      aud: CLIENT_ID,
      sub: "identity_1",
      type: "identity",
      environment_id: ENVIRONMENT_ID,
      iat: now,
      exp: now + 900,
      ...overrides,
    });
  };

  const fake: FakeCanopy = {
    requests,
    callsToCanopy: () =>
      requests.filter((r) => !r.url.pathname.endsWith("/jwks.json")),
    accessToken,
    idToken: (nonce) =>
      signer.sign({
        iss: fake.issuer,
        aud: CLIENT_ID,
        sub: "identity_1",
        nonce,
        name: "Maya Chen",
        email: "maya@acme.io",
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    refreshTokens: [],
    issuer: ISSUER,
    nonce: "",
    tokenAnswer: async (body) => {
      issued += 1;

      const refreshToken = `rt_${issued}`;

      fake.refreshTokens.push(refreshToken);

      return json({
        access_token: await accessToken(),
        refresh_token: refreshToken,
        token_type: "Bearer",
        expires_in: 900,
        ...(body.get("grant_type") === "authorization_code"
          ? { id_token: await fake.idToken(fake.nonce) }
          : {}),
      });
    },
    directSession: async (extra = {}) => {
      issued += 1;

      const refreshToken = `drt_${issued}`;

      fake.refreshTokens.push(refreshToken);

      return json({
        data: {
          requires_mfa_challenge: false,
          expires_in: 900,
          identity: IDENTITY,
          access_token: await accessToken({ aud: ENVIRONMENT_ID }),
          token_type: "Bearer",
          refresh_token: refreshToken,
          ...extra,
        },
      });
    },
    directAnswer: (route) => {
      switch (route) {
        case "login":
        case "refresh":
          return fake.directSession();
        case "logout":
          return Promise.resolve(json({ data: { message: "Logged out" } }));
        default:
          return Promise.resolve(
            json({ error: { code: "not_found", message: "Not found" } }, 404),
          );
      }
    },
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const headers = new Headers(
        input instanceof Request ? input.headers : init?.headers,
      );
      const body =
        init?.body instanceof URLSearchParams
          ? init.body
          : typeof init?.body === "string"
            ? new URLSearchParams(init.body)
            : null;

      const directRoute = url.pathname.startsWith("/v1/identity/auth/")
        ? url.pathname.slice("/v1/identity/auth/".length)
        : null;
      const sentJson =
        directRoute !== null && typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : null;

      requests.push({
        method:
          (input instanceof Request ? input.method : init?.method) ?? "GET",
        url,
        headers,
        body: directRoute === null ? body : null,
        json: sentJson,
      });

      if (directRoute !== null) {
        return fake.directAnswer(directRoute, sentJson ?? {});
      }

      if (
        url.origin === CUSTOM_DOMAIN_ISSUER &&
        url.pathname === "/.well-known/jwks.json"
      ) {
        return json({ keys: [signer.jwk] });
      }

      switch (url.pathname) {
        case `/environments/${ENVIRONMENT_ID}/.well-known/openid-configuration`:
          return json({
            issuer: ISSUER,
            authorization_endpoint: `${BASE}/oauth/authorize`,
            token_endpoint: `${BASE}/oauth/token`,
            revocation_endpoint: `${BASE}/oauth/revoke`,
            end_session_endpoint: `${BASE}/auth/logout`,
          });
        case `/environments/${ENVIRONMENT_ID}/.well-known/jwks.json`:
          return json({ keys: [signer.jwk] });
        case "/oauth/token":
          return fake.tokenAnswer(body ?? new URLSearchParams());
        case "/oauth/revoke":
          return new Response(null, { status: 200 });
        case "/api/v1/identities/identity_1/grants":
          return conditional(headers, 'W/"grants-1"', {
            model_version: 1,
            items: [{ permission: "deals.update", node_id: "engineering" }],
            denies: [],
            pagination: meta(1),
            refused_organizations: [],
          });
        case "/api/v1/nodes/parents":
          return conditional(headers, 'W/"tree-1"', {
            model_version: 1,
            items: EDGES,
            pagination: meta(EDGES.length),
          });
        default:
          return json({ error: "not_found" }, 404);
      }
    },
  };

  return fake;
}

function conditional(headers: Headers, etag: string, body: unknown): Response {
  if (headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { etag } });
  }

  return json(body, 200, { etag });
}

export function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
