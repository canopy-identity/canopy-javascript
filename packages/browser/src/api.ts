import { CanopyAuthError, CanopyConnectionError } from "./errors.js";

/** What a held read needs from the client: where the API is and a token. */
export interface ApiDeps {
  /** The API origin: the issuer's. */
  apiOrigin: () => string;
  /** A current access token, or null when nobody is signed in. */
  accessToken: () => Promise<string | null>;
  fetch: typeof globalThis.fetch;
  now: () => number;
  /** Something held changed: a wrapper re-reads. */
  changed: () => void;
}

/**
 * How long a failed read waits before a new call may ask again. A failure is
 * kept rather than retried on every render, so a page that renders often
 * cannot turn an outage or a rate limit into a stream of requests.
 */
export const FAILED_CHECK_RETRY_MS = 30_000;

/**
 * One call to the signed-in person's own routes, with the token as a bearer.
 * A refusal throws `CanopyAuthError` with the API's code and any
 * `Retry-After`; no answer at all throws `CanopyConnectionError`.
 */
export async function apiRequest(
  deps: Pick<ApiDeps, "apiOrigin" | "fetch">,
  path: string,
  token: string,
  init: { method: string; body?: string },
): Promise<unknown> {
  const url = `${deps.apiOrigin()}${path}`;
  let response: Response;

  try {
    response = await deps.fetch(url, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(init.body ? { body: init.body } : {}),
    });
  } catch (caught) {
    throw new CanopyConnectionError(url, caught);
  }

  const parsed = await readJson(response, url);

  if (!response.ok) {
    throw refusalOf(response, parsed);
  }

  return parsed;
}

/**
 * A response's JSON body, `{}` when it has none. A body that is not JSON (a
 * proxy's error page) is no answer from Canopy: a failure is still a failure,
 * `server_error` with its status, and a success is an answer that could not
 * be read. Never a `SyntaxError`.
 */
export async function readJson(
  response: Response,
  url: string,
): Promise<unknown> {
  try {
    const text = await response.text();

    return text ? (JSON.parse(text) as unknown) : {};
  } catch (caught) {
    if (!response.ok) {
      throw new CanopyAuthError(
        "server_error",
        undefined,
        response.status,
        retryAfterOf(response),
        undefined,
        correlationIdOf(response),
      );
    }

    throw new CanopyConnectionError(url, caught);
  }
}

/**
 * A successful token answer, held to carrying what makes it one: an access
 * token, as a non-empty string. One without it is an answer that could not
 * be read, as a successful body that is not JSON is (`readJson`): nothing is
 * kept, and a refresh is tried again on the next call.
 */
export function tokenAnswerOf<T extends { access_token: string }>(
  parsed: unknown,
  url: string,
): T {
  const accessToken = (parsed as { access_token?: unknown } | null)
    ?.access_token;

  if (typeof accessToken !== "string" || accessToken === "") {
    throw new CanopyConnectionError(
      url,
      new TypeError("The answer carried no access token."),
    );
  }

  return parsed as T;
}

/**
 * The API's refusal as a `CanopyAuthError`: its `{ error: { code, message } }`
 * envelope, the status, any `Retry-After`, and the correlation id.
 */
export function refusalOf(
  response: Response,
  parsed: unknown,
): CanopyAuthError {
  const failure = (
    parsed as {
      error?: {
        code?: unknown;
        message?: unknown;
        data?: unknown;
        correlation_id?: unknown;
      } | null;
    } | null
  )?.error;
  const code = failure?.code;
  const message = failure?.message;
  const data = failure?.data;
  const correlationId = failure?.correlation_id;

  return new CanopyAuthError(
    typeof code === "string" ? code : "server_error",
    typeof message === "string" ? message : undefined,
    response.status,
    retryAfterOf(response),
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : undefined,
    typeof correlationId === "string" && correlationId !== ""
      ? correlationId
      : correlationIdOf(response),
  );
}

/**
 * A response's `X-Correlation-Id`, which Canopy sends on every answer and
 * exposes to a page on another origin.
 */
export function correlationIdOf(response: Response): string | undefined {
  return response.headers.get("x-correlation-id") || undefined;
}

/** A response's `Retry-After`, in seconds, when it gives a positive number of them. */
export function retryAfterOf(response: Response): number | undefined {
  const retryAfter = Number(response.headers.get("retry-after"));

  return Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined;
}

/** Any failure as one of the package's two errors. */
export function asCanopyError(
  caught: unknown,
): CanopyAuthError | CanopyConnectionError {
  return caught instanceof CanopyAuthError ||
    caught instanceof CanopyConnectionError
    ? caught
    : new CanopyAuthError("server_error", String(caught));
}

/** When a failed read may be asked again: 30 seconds, or longer if `Retry-After` says so. */
export function retryAtFor(
  error: CanopyAuthError | CanopyConnectionError,
  now: number,
): number {
  const retryAfterMs =
    error instanceof CanopyAuthError && error.retryAfterSeconds !== undefined
      ? error.retryAfterSeconds * 1000
      : 0;

  return now + Math.max(FAILED_CHECK_RETRY_MS, retryAfterMs);
}

/**
 * The value with any trailing slashes removed, so `…/env-1/` and `…/env-1`
 * name the same place. A loop rather than a regular expression: the value is
 * the caller's, and an anchored `/+$` backtracks on a long run of slashes.
 */
export function withoutTrailingSlashes(value: string): string {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
}

/**
 * `value` as one segment of a request's path, encoded. Refused, before any
 * request is built, when it is empty, `.` or `..`, or holds a slash or a
 * backslash, as written or once decoded: `fetch` collapses dot segments,
 * and a server may read an encoded slash as a slash, so any of them would
 * send the request, its bearer and any step-up proof to another route.
 */
export function pathSegment(value: string, name: string): string {
  const decoded = decodedOnce(value);

  for (const each of [value, decoded]) {
    if (
      typeof each !== "string" ||
      each === "" ||
      each === "." ||
      each === ".." ||
      each.includes("/") ||
      each.includes("\\")
    ) {
      throw new TypeError(
        `${name} must be one path segment: not empty, not "." or "..", and with no slash or backslash.`,
      );
    }
  }

  return encodeURIComponent(value);
}

/** `value` percent-decoded once, or as it is when it is not valid percent-encoding. */
function decodedOnce(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
