import { NextResponse, type NextRequest } from "next/server";

import {
  canopyOrigin,
  directKeys,
  environmentId,
  type CanopyNextConfig,
} from "./config";
import { CanopySessionError, expiryOf } from "./oidc";
import {
  applyCookies,
  DEVICE_COOKIE,
  deviceWrite,
  isDirectIdentity,
  readDevice,
  sessionWrites,
  type CookieWrite,
  type DirectIdentity,
  type DirectSession,
} from "./session";

/** The browser a request came from, which Canopy records instead of this server. */
export interface ClientOrigin {
  ip: string | undefined;
  userAgent: string | undefined;
}

interface Route {
  /** The body names the Environment: `publishable_key` is set from config. */
  key: boolean;
  /** The call accepts a remembered device, sent from this browser's cookie. */
  device?: true;
}

const AUTH_PATH = "/v1/identity/auth";

/**
 * Every Direct API call the embedded form sends through this server, by its
 * path under the direct route, which is also its path at Canopy. All are
 * `POST`. Anything else is answered `404`. The form's public reads (the
 * configuration, its words and its CSS) and the social and SSO starts go
 * from the browser straight to Canopy, and `refresh` and `logout` are this
 * server's own calls: none of them is here.
 */
const ROUTES: ReadonlyMap<string, Route> = new Map<string, Route>([
  [`${AUTH_PATH}/login`, { key: true, device: true }],
  [`${AUTH_PATH}/login/sso-recovery`, { key: true }],
  [`${AUTH_PATH}/login/email-otp/start`, { key: true }],
  [`${AUTH_PATH}/login/email-otp/verify`, { key: true, device: true }],
  [`${AUTH_PATH}/login/passkey/options`, { key: true }],
  [`${AUTH_PATH}/login/passkey/verify`, { key: true, device: true }],
  [`${AUTH_PATH}/login/mfa-enroll/totp/verify`, { key: true }],
  [`${AUTH_PATH}/login/mfa-enroll/webauthn/options`, { key: true }],
  [`${AUTH_PATH}/login/mfa-enroll/webauthn/verify`, { key: true }],
  [`${AUTH_PATH}/register`, { key: true }],
  [`${AUTH_PATH}/mfa/challenge/totp`, { key: false }],
  [`${AUTH_PATH}/mfa/challenge/recovery-code`, { key: false }],
  [`${AUTH_PATH}/mfa/challenge/email-otp/send`, { key: false }],
  [`${AUTH_PATH}/mfa/challenge/email-otp/verify`, { key: false }],
  [`${AUTH_PATH}/mfa/challenge/webauthn/options`, { key: false }],
  [`${AUTH_PATH}/mfa/challenge/webauthn/verify`, { key: false }],
  [`${AUTH_PATH}/verify-email`, { key: false }],
  [`${AUTH_PATH}/verify-email-code`, { key: true }],
  [`${AUTH_PATH}/resend-verification`, { key: true }],
  [`${AUTH_PATH}/forgot-password`, { key: true }],
  [`${AUTH_PATH}/forgot-password-code`, { key: true }],
  [`${AUTH_PATH}/reset-password`, { key: false }],
  [`${AUTH_PATH}/reset-password-code`, { key: true }],
  [`${AUTH_PATH}/sso/resolve`, { key: true }],
  [`${AUTH_PATH}/sso/authenticate`, { key: true, device: true }],
]);

/** The fields of a body this server sets itself, whatever the browser sent. */
const OWNED_FIELDS = ["publishable_key", "trusted_device_token"];

/** The fields that are, or carry, a credential of the session. Never sent on. */
const CREDENTIAL_FIELDS = [
  "access_token",
  "refresh_token",
  "trusted_device_token",
];

/**
 * What the browser receives of a signed-in answer: what the form draws the
 * next screen from, and nothing that opens the session.
 */
const SIGNED_IN_FIELDS = [
  "requires_mfa_challenge",
  "mfa_enrollment_pending",
  "grace_expires_at",
  "recovery_codes",
  "device_remembered",
];

const MAX_BODY_BYTES = 64 * 1024;
const TIMEOUT_MS = 10_000;

/**
 * The direct route: one of the embedded form's calls, sent on to the Direct
 * API as this server, with the secret API key that has Canopy deliver the
 * session in the answer rather than in a cookie of its own. The session is
 * sealed into this app's cookie and taken out of the answer, so the
 * browser learns who signed in and holds no token.
 */
export async function direct(
  request: NextRequest,
  config: CanopyNextConfig,
  client: ClientOrigin,
): Promise<NextResponse> {
  const path = request.nextUrl.pathname.slice(config.routes.direct.length);
  const route = ROUTES.get(path);

  if (!route || request.method !== "POST") {
    return refuse(404, "not_found", "There is no such route.");
  }

  const fetchSite = request.headers.get("sec-fetch-site");

  if (
    request.headers.get("origin") !== config.appUrl ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return refuse(
      403,
      "forbidden_origin",
      "Only this site's own pages may send this.",
    );
  }

  if (mediaType(request.headers.get("content-type")) !== "application/json") {
    return refuse(400, "invalid_request", "Send a JSON body.");
  }

  const sent = await jsonObjectOf(request);

  if (!sent) {
    return refuse(
      400,
      "invalid_request",
      "Send one JSON object of at most 64 KB.",
    );
  }

  const { publishableKey, apiKey } = directKeys(config);

  // A session this route opens is verified with the Environment as its
  // audience, so a configuration that names no Environment fails here,
  // before anyone signs in.
  environmentId(config);

  const body: Record<string, unknown> = { ...sent };

  for (const field of OWNED_FIELDS) {
    delete body[field];
  }

  if (route.key) {
    body["publishable_key"] = publishableKey;
  }

  if (route.device) {
    const device = await readDevice(
      request.cookies.get(DEVICE_COOKIE)?.value,
      config,
    );

    if (device) {
      body["trusted_device_token"] = device.token;
    }
  }

  const answer = await callCanopy(config, path, body, {
    ...canopyHeaders(apiKey, client),
    ...languageOf(request),
  });

  if (!answer) {
    return refuse(502, "connection_failed", "Canopy could not be reached.");
  }

  if (answer.status < 200 || answer.status >= 300) {
    return reply(answer.status, refusalOf(answer.body), answer.retryAfter);
  }

  const data = (answer.body as { data?: unknown }).data;

  if (
    !isRecord(data) ||
    !CREDENTIAL_FIELDS.some((field) => Object.hasOwn(data, field))
  ) {
    // A credential anywhere inside an answer that opened no session here is
    // one this server does not know how to keep: it goes no further.
    if (carriesCredential(data)) {
      return refuse(
        500,
        "session_not_delivered",
        "Canopy answered with a credential this server does not keep.",
      );
    }

    // A step before any session: a second-factor challenge, an enrollment,
    // a passkey ceremony's options, or a plain acknowledgement.
    return reply(answer.status, data === undefined ? {} : { data }, null);
  }

  const session = sessionOf(data);

  if (!session) {
    // The secret key is not from the publishable key's Environment, so
    // Canopy delivered the session to a browser cookie this server never
    // sees, or only part of it. Nothing of it goes further.
    return refuse(
      500,
      "session_not_delivered",
      "Canopy did not hand the session to this server. CANOPY_API_KEY must be a secret API key of the publishable key's Environment.",
    );
  }

  const writes: CookieWrite[] = await sessionWrites(
    session,
    request.cookies,
    config,
  );
  const device = await rememberedDevice(data, config);

  if (device) {
    writes.push(device);
  }

  const response = reply(answer.status, { data: signedInView(data) }, null);

  applyCookies(response, writes, config);

  return response;
}

const refreshes = new Map<string, Promise<DirectSession>>();

/**
 * A new access token for a Direct API session, from its refresh token and
 * the secret key. Requests in this process that refresh the same token
 * share one call, as Hosted Login's refresh does.
 */
export function refreshDirectSession(
  config: CanopyNextConfig,
  session: DirectSession,
  client: ClientOrigin,
): Promise<DirectSession> {
  let pending = refreshes.get(session.rt);

  if (!pending) {
    pending = (async () => {
      const { apiKey } = directKeys(config);
      const answer = await callCanopy(
        config,
        `${AUTH_PATH}/refresh`,
        { refresh_token: session.rt },
        canopyHeaders(apiKey, client),
      );

      if (!answer) {
        throw new CanopySessionError(
          "connection_failed",
          "Canopy could not be reached.",
        );
      }

      const data = (answer.body as { data?: unknown }).data;

      if (answer.status < 200 || answer.status >= 300 || !isRecord(data)) {
        throw new CanopySessionError(
          refusalOf(answer.body).error.code,
          `Canopy's refresh answered ${answer.status}.`,
        );
      }

      const at = data["access_token"];
      const rt = data["refresh_token"];

      if (typeof at !== "string" || typeof rt !== "string") {
        throw new CanopySessionError(
          "session_not_delivered",
          "Canopy's refresh carried no refresh token for this server.",
        );
      }

      return {
        via: "direct" as const,
        at,
        rt,
        exp: expiryOf({ access_token: at, ...expiresIn(data) }),
        who: session.who,
      };
    })();
    refreshes.set(session.rt, pending);
    pending.then(
      () => refreshes.delete(session.rt),
      () => refreshes.delete(session.rt),
    );
  }

  return pending;
}

/** End a Direct API session at Canopy. A failure is not an error: the cookie is cleared either way. */
export async function endDirectSession(
  config: CanopyNextConfig,
  session: DirectSession,
  client: ClientOrigin,
): Promise<void> {
  const { apiKey } = directKeys(config);

  await callCanopy(
    config,
    `${AUTH_PATH}/logout`,
    { refresh_token: session.rt },
    canopyHeaders(apiKey, client),
  );
}

interface CanopyAnswer {
  status: number;
  body: unknown;
  retryAfter: string | null;
}

/**
 * One call to the Direct API, or null when no answer could be read: the
 * network failed, it took longer than 10 seconds, Canopy redirected, or the
 * body was not JSON.
 */
async function callCanopy(
  config: CanopyNextConfig,
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string>,
): Promise<CanopyAnswer | null> {
  let response: Response;

  try {
    response = await fetch(`${canopyOrigin(config)}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return null;
  }

  if (response.type === "opaqueredirect" || isRedirect(response.status)) {
    return null;
  }

  const text = await response.text().catch(() => null);

  if (text === null) {
    return null;
  }

  let parsed: unknown = {};

  if (text !== "") {
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
  }

  return {
    status: response.status,
    body: isRecord(parsed) ? parsed : {},
    retryAfter: response.headers.get("retry-after"),
  };
}

/** The headers every call to Canopy carries, and no other: nothing of the browser's but its address, user agent and language. */
function canopyHeaders(
  apiKey: string,
  client: ClientOrigin,
): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-API-Key": apiKey,
    ...(client.ip ? { "X-Canopy-Client-IP": client.ip } : {}),
    ...(client.userAgent
      ? { "X-Canopy-Client-User-Agent": client.userAgent }
      : {}),
  };
}

/** The browser's `Accept-Language`, so Canopy's emails and refusals are in the person's language. */
function languageOf(request: NextRequest): Record<string, string> {
  const language = request.headers.get("accept-language");

  return language ? { "Accept-Language": language } : {};
}

/** The session a signed-in answer delivers to this server, or null when it delivered none. */
function sessionOf(data: Record<string, unknown>): DirectSession | null {
  const at = data["access_token"];
  const rt = data["refresh_token"];
  const identity = data["identity"];

  if (
    typeof at !== "string" ||
    typeof rt !== "string" ||
    !isDirectIdentity(identity)
  ) {
    return null;
  }

  return {
    via: "direct",
    at,
    rt,
    exp: expiryOf({ access_token: at, ...expiresIn(data) }),
    who: identityOf(identity),
  };
}

/** The device a challenge answered with `remember_device` remembered, as this browser's cookie. */
async function rememberedDevice(
  data: Record<string, unknown>,
  config: CanopyNextConfig,
): Promise<CookieWrite | null> {
  const token = data["trusted_device_token"];
  const expiresAt = data["trusted_device_expires_at"];

  if (typeof token !== "string" || typeof expiresAt !== "string") {
    return null;
  }

  const exp = Math.floor(Date.parse(expiresAt) / 1000);

  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }

  return deviceWrite({ token, exp }, config);
}

/** A signed-in answer as the browser receives it: the allowed fields, and the identity. */
function signedInView(data: Record<string, unknown>): Record<string, unknown> {
  const view: Record<string, unknown> = {};

  for (const field of SIGNED_IN_FIELDS) {
    if (Object.hasOwn(data, field)) {
      view[field] = data[field];
    }
  }

  view["identity"] = identityOf(data["identity"] as DirectIdentity);

  return view;
}

function identityOf(identity: DirectIdentity): DirectIdentity {
  return {
    id: identity.id,
    email: identity.email,
    first_name: identity.first_name,
    last_name: identity.last_name,
  };
}

function expiresIn(data: Record<string, unknown>): { expires_in?: number } {
  const value = data["expires_in"];

  return typeof value === "number" ? { expires_in: value } : {};
}

/** Canopy's refusal, reduced to its code and message. */
function refusalOf(body: unknown): {
  error: { code: string; message: string };
} {
  const error = isRecord(body) ? body["error"] : undefined;
  const code = isRecord(error) ? error["code"] : undefined;
  const message = isRecord(error) ? error["message"] : undefined;

  return {
    error: {
      code: typeof code === "string" ? code : "server_error",
      message: typeof message === "string" ? message : "Canopy refused.",
    },
  };
}

function refuse(status: number, code: string, message: string): NextResponse {
  return reply(status, { error: { code, message } }, null);
}

/** Every answer of the route: JSON, never stored, with `Retry-After` when Canopy sent one. */
function reply(
  status: number,
  body: unknown,
  retryAfter: string | null,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(retryAfter && /^\d{1,6}$/.test(retryAfter)
        ? { "Retry-After": retryAfter }
        : {}),
    },
  });
}

/** The body as one JSON object, or null: too large, not UTF-8, not JSON, or not an object. */
async function jsonObjectOf(
  request: NextRequest,
): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return null;
  }

  if (!request.body) {
    return null;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];

  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    size += value.byteLength;

    if (size > MAX_BODY_BYTES) {
      await reader.cancel();

      return null;
    }

    chunks.push(value);
  }

  const bytes = new Uint8Array(size);

  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );

    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Whether a credential field sits anywhere inside `value`, at any depth. */
function carriesCredential(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(carriesCredential);
  }

  if (!isRecord(value)) {
    return false;
  }

  return Object.entries(value).some(
    ([field, inner]) =>
      CREDENTIAL_FIELDS.includes(field) || carriesCredential(inner),
  );
}

function mediaType(value: string | null): string | null {
  return value?.split(";")[0]?.trim().toLowerCase() ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}
