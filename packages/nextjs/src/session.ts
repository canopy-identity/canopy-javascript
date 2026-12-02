import type { NextResponse } from "next/server";

import type { CanopyNextConfig } from "./config";
import { open, seal } from "./seal";

/**
 * What the session cookie holds, sealed. Never sent to browser JavaScript.
 * `via` says how the person signed in, which decides how the session is
 * refreshed, verified and ended.
 */
export type StoredSession = HostedLoginSession | DirectSession;

/** Signed in through Hosted Login, as the confidential OAuth client. */
export interface HostedLoginSession {
  via: "oidc";
  /** The access token. */
  at: string;
  /** The refresh token, when Canopy issued one. */
  rt?: string;
  /** The ID token, kept for sign-out's `id_token_hint`. */
  it?: string;
  /** When the access token expires, in seconds since the epoch. */
  exp: number;
}

/** Signed in through the embedded form, by the direct route. */
export interface DirectSession {
  via: "direct";
  /** The access token, whose audience is the Environment. */
  at: string;
  /** The refresh token, delivered to this server and nowhere else. */
  rt: string;
  /** When the access token expires, in seconds since the epoch. */
  exp: number;
  /** Who signed in, as the Direct API named them: a Direct API sign-in has no ID token. */
  who: DirectIdentity;
}

/** The signed-in person, as the Direct API names them. */
export interface DirectIdentity {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
}

/** A remembered device, kept for the Direct API's next sign-in on this browser. */
export interface StoredDevice {
  token: string;
  /** When Canopy stops honouring it, in seconds since the epoch. */
  exp: number;
}

/**
 * A step-up proof the Direct API issued, kept for the direct route's calls
 * that need one, so the page never holds it.
 */
export interface StoredStepUp {
  token: string;
  /** When the proof stops being accepted, in seconds since the epoch. */
  exp: number;
  /** The identity whose session earned it: the access token's `sub`. */
  sub: string;
}

/** What the sign-in round trip needs back at the callback. */
export interface StoredTransaction {
  state: string;
  verifier: string;
  nonce: string;
  returnTo: string;
}

/** The cookies a request carries, as Next.js reads them. */
export interface CookieReader {
  getAll(): { name: string; value: string }[];
}

/** A cookie to set (`value` and options) or to clear (`value` empty, `maxAge` 0). */
export interface CookieWrite {
  name: string;
  value: string;
  maxAge: number;
  /** `SameSite=Strict` rather than `Lax`. */
  strict?: true;
}

/** The names of the package's cookies, before any prefix. */
const SESSION_COOKIE = "canopy_session";
const TRANSACTION_COOKIE = "canopy_tx";
const DEVICE_COOKIE = "canopy_device";
const STEP_UP_COOKIE = "canopy_step_up";

/** The names this app's cookies go by. */
export interface CookieNames {
  /** The session's chunks are `<session>.0`, `<session>.1`, and so on. */
  session: string;
  transaction: string;
  device: string;
  stepUp: string;
}

/**
 * The cookies' names: `__Host-` prefixed when the app is served over HTTPS,
 * so the browser takes them only from this host, `Secure`, on `/` and with
 * no `Domain`, and a sibling subdomain can neither plant nor shadow one.
 * Over plain HTTP (local development) a browser refuses that prefix, so the
 * names go unprefixed there.
 */
export function cookieNames(config: CanopyNextConfig): CookieNames {
  const prefix = isHttps(config) ? "__Host-" : "";

  return {
    session: `${prefix}${SESSION_COOKIE}`,
    transaction: `${prefix}${TRANSACTION_COOKIE}`,
    device: `${prefix}${DEVICE_COOKIE}`,
    stepUp: `${prefix}${STEP_UP_COOKIE}`,
  };
}

/**
 * The most chunks a session is written in: 30,400 characters, beyond what
 * a host's request-header limit lets a browser send back anyway. Reading
 * stops here, and a clear covers every one of them.
 */
export const MAX_SESSION_CHUNKS = 8;

/** Under the 4096-byte cookie limit with room for the name and attributes. */
const CHUNK_SIZE = 3800;
const TRANSACTION_MAX_AGE_SEC = 10 * 60;
/** The longest the Direct API accepts a step-up proof, and so the longest one is kept. */
const STEP_UP_MAX_AGE_SEC = 5 * 60;

/**
 * The session the cookies hold: chunks `0`, `1`, ... joined while they run
 * without a gap, so a chunk planted beside them, or one left past a gap,
 * is never part of it.
 */
export async function readSession(
  cookies: CookieReader,
  config: CanopyNextConfig,
): Promise<StoredSession | null> {
  const chunks = new Map<number, string>();

  for (const { name, value } of cookies.getAll()) {
    const index = chunkIndex(name, config);

    if (index !== null) {
      chunks.set(index, value);
    }
  }

  const parts: string[] = [];

  for (let index = 0; index < MAX_SESSION_CHUNKS; index += 1) {
    const part = chunks.get(index);

    if (part === undefined) {
      break;
    }

    parts.push(part);
  }

  if (parts.length === 0) {
    return null;
  }

  const session = await open<StoredSession>(
    parts.join(""),
    config.secret,
    "session",
  );

  return isStoredSession(session) ? session : null;
}

/** The shape a sealed session must have; anything else is no session. */
function isStoredSession(value: unknown): value is StoredSession {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const session = value as Record<string, unknown>;

  if (typeof session["at"] !== "string" || typeof session["exp"] !== "number") {
    return false;
  }

  if (session["via"] === "oidc") {
    return true;
  }

  return (
    session["via"] === "direct" &&
    typeof session["rt"] === "string" &&
    isDirectIdentity(session["who"])
  );
}

/** Whether `value` is an identity as the Direct API names one. */
export function isDirectIdentity(value: unknown): value is DirectIdentity {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const identity = value as Record<string, unknown>;

  return (
    typeof identity["id"] === "string" &&
    identity["id"] !== "" &&
    typeof identity["email"] === "string" &&
    typeof identity["first_name"] === "string" &&
    typeof identity["last_name"] === "string"
  );
}

/**
 * The cookies that store `session`, or clear it when it is `null`: one chunk
 * per 3,800 characters, and a clear for every chunk the request held beyond
 * the new count, so a shorter session never leaves a stale tail. Clearing
 * the session clears every chunk name this package could have written,
 * whether or not the request carried it.
 */
export async function sessionWrites(
  session: StoredSession | null,
  existing: CookieReader,
  config: CanopyNextConfig,
): Promise<CookieWrite[]> {
  const name = cookieNames(config).session;
  const stale = new Set(
    existing
      .getAll()
      .map((cookie) => chunkIndex(cookie.name, config))
      .filter((index): index is number => index !== null),
  );
  const writes: CookieWrite[] = [];

  let count = 0;

  if (session) {
    const sealed = await seal(session, config.secret, "session");

    if (sealed.length > CHUNK_SIZE * MAX_SESSION_CHUNKS) {
      throw new Error(
        `The session is too large for its cookies: ${sealed.length} characters, over ${CHUNK_SIZE * MAX_SESSION_CHUNKS}.`,
      );
    }

    for (let start = 0; start < sealed.length; start += CHUNK_SIZE) {
      writes.push({
        name: `${name}.${count}`,
        value: sealed.slice(start, start + CHUNK_SIZE),
        maxAge: config.sessionMaxAgeSec,
      });
      count += 1;
    }
  } else {
    for (let index = 0; index < MAX_SESSION_CHUNKS; index += 1) {
      stale.add(index);
    }
  }

  for (const index of [...stale].sort((a, b) => a - b)) {
    if (index >= count) {
      writes.push({ name: `${name}.${index}`, value: "", maxAge: 0 });
    }
  }

  return writes;
}

export async function transactionWrite(
  transaction: StoredTransaction,
  config: CanopyNextConfig,
): Promise<CookieWrite> {
  return {
    name: cookieNames(config).transaction,
    value: await seal(transaction, config.secret, "transaction"),
    maxAge: TRANSACTION_MAX_AGE_SEC,
  };
}

/** Clears the sign-in round trip's cookie. */
export function transactionClear(config: CanopyNextConfig): CookieWrite {
  return { name: cookieNames(config).transaction, value: "", maxAge: 0 };
}

export async function readTransaction(
  value: string | undefined,
  config: CanopyNextConfig,
): Promise<StoredTransaction | null> {
  return value
    ? open<StoredTransaction>(value, config.secret, "transaction")
    : null;
}

export async function deviceWrite(
  device: StoredDevice,
  config: CanopyNextConfig,
): Promise<CookieWrite> {
  return {
    name: cookieNames(config).device,
    value: await seal(device, config.secret, "device"),
    maxAge: Math.max(0, device.exp - Math.floor(Date.now() / 1000)),
  };
}

/** Clears the remembered device's cookie. */
export function deviceClear(config: CanopyNextConfig): CookieWrite {
  return { name: cookieNames(config).device, value: "", maxAge: 0 };
}

/** The remembered device this browser holds, while Canopy still honours it. */
export async function readDevice(
  value: string | undefined,
  config: CanopyNextConfig,
): Promise<StoredDevice | null> {
  const device = value
    ? await open<StoredDevice>(value, config.secret, "device")
    : null;

  return device &&
    typeof device.token === "string" &&
    typeof device.exp === "number" &&
    device.exp > Math.floor(Date.now() / 1000)
    ? device
    : null;
}

/**
 * The step-up proof's cookie, sent only from this site's own pages
 * (`SameSite=Strict`), for the proof's remaining life and never more than
 * five minutes. It is on `/`, as a `__Host-` name must be: a narrower path
 * would need the `__Secure-` prefix instead, which a sibling subdomain can
 * still set.
 */
export async function stepUpWrite(
  stepUp: StoredStepUp,
  config: CanopyNextConfig,
): Promise<CookieWrite> {
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(stepUp.exp, now + STEP_UP_MAX_AGE_SEC);

  return {
    name: cookieNames(config).stepUp,
    value: await seal({ ...stepUp, exp }, config.secret, "step-up"),
    maxAge: Math.max(0, exp - now),
    strict: true,
  };
}

/** Clears the step-up proof's cookie. */
export function stepUpClear(config: CanopyNextConfig): CookieWrite {
  return {
    name: cookieNames(config).stepUp,
    value: "",
    maxAge: 0,
    strict: true,
  };
}

/** The step-up proof this browser holds, while it stands, for the identity `sub`. */
export async function readStepUp(
  value: string | undefined,
  sub: string,
  config: CanopyNextConfig,
): Promise<StoredStepUp | null> {
  const stepUp = value
    ? await open<StoredStepUp>(value, config.secret, "step-up")
    : null;

  return stepUp &&
    typeof stepUp.token === "string" &&
    typeof stepUp.exp === "number" &&
    stepUp.exp > Math.floor(Date.now() / 1000) &&
    stepUp.sub === sub
    ? stepUp
    : null;
}

/**
 * HttpOnly, SameSite=Lax (Strict where the write asks for it), on `/` with
 * no `Domain`, and Secure whenever the app is served over HTTPS: what a
 * `__Host-` name requires.
 */
export function cookieOptions(config: CanopyNextConfig, write: CookieWrite) {
  return {
    httpOnly: true,
    sameSite: write.strict ? ("strict" as const) : ("lax" as const),
    secure: isHttps(config),
    path: "/",
    maxAge: write.maxAge,
  };
}

/** Set (or clear) each cookie on `response`, HttpOnly. */
export function applyCookies(
  response: NextResponse,
  writes: CookieWrite[],
  config: CanopyNextConfig,
): void {
  for (const write of writes) {
    response.cookies.set(write.name, write.value, cookieOptions(config, write));
  }
}

function isHttps(config: CanopyNextConfig): boolean {
  return config.appUrl.startsWith("https:");
}

function chunkIndex(name: string, config: CanopyNextConfig): number | null {
  const prefix = `${cookieNames(config).session}.`;

  if (!name.startsWith(prefix)) {
    return null;
  }

  const digits = name.slice(prefix.length);

  // `0`, `1`, ... as written: never `01` or `1e0`, which name the same number.
  if (!/^(?:0|[1-9]\d{0,5})$/.test(digits)) {
    return null;
  }

  return Number(digits);
}
