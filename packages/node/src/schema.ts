import type { components, operations } from "./generated/types.js";

/**
 * Type plumbing that pulls request and response shapes straight out of the
 * generated operations.
 *
 * Every resource method is typed through these rather than by hand-writing an
 * interface. That is the whole discipline of this package: if the API adds a
 * required field, `npm run generate` brings it in and the call site stops
 * compiling. A hand-written mirror would keep compiling and start lying.
 */

/** Any operation id in the public API. */
export type OperationId = keyof operations;

/** The JSON request body an operation accepts, or `never` if it takes none. */
export type RequestBody<Id extends OperationId> = operations[Id] extends {
  requestBody: { content: { "application/json": infer Body } };
}
  ? Body
  : operations[Id] extends {
        requestBody?: { content: { "application/json": infer Body } };
      }
    ? Body
    : never;

/**
 * The JSON payload of an operation's success response, with Canopy's envelope
 * already removed — `{ data }` unwrapped, collections left whole — matching
 * what `CanopyClient.request` actually returns.
 */
export type ResponseBody<Id extends OperationId> = Unwrap<SuccessJson<Id>>;

type SuccessJson<Id extends OperationId> =
  operations[Id]["responses"] extends infer Responses
    ? Responses extends Record<string, unknown>
      ? SuccessOf<Responses>
      : never
    : never;

// 200, 201 and 207 are the success codes this API returns; 204 carries nothing.
type SuccessOf<Responses> = Responses extends {
  200: { content: { "application/json": infer Json } };
}
  ? Json
  : Responses extends { 201: { content: { "application/json": infer Json } } }
    ? Json
    : Responses extends { 207: { content: { "application/json": infer Json } } }
      ? Json
      : undefined;

/** Mirrors the envelope handling in `CanopyClient.request`. */
type Unwrap<Json> = Json extends { data: infer Data } ? Data : Json;

/** Query parameters an operation accepts, when it declares any. */
export type QueryParams<Id extends OperationId> = operations[Id] extends {
  parameters: { query?: infer Query };
}
  ? NonNullable<Query>
  : Record<string, never>;

/** Shorthand for a named schema, e.g. `Schema<"EvaluateResponseDto">`. */
export type Schema<Name extends keyof components["schemas"]> =
  components["schemas"][Name];

/**
 * Optimistic concurrency, on the operations whose spec declares `If-Match`.
 *
 * Pass the `version` you read off the resource. If someone else has changed it
 * since, the API answers 409 rather than letting the write silently clobber
 * theirs — so this is how a read-modify-write is made safe.
 */
export interface ConcurrencyOptions {
  ifMatch?: string;
}

/**
 * The `If-Match` header for a call that supports it, shaped to be spread into
 * `RequestOptions`.
 *
 * Spreadable rather than returning `headers: undefined`, which
 * `exactOptionalPropertyTypes` rejects — an absent property and one explicitly
 * set to undefined are not the same thing here.
 */
export function withConcurrency(
  options: ConcurrencyOptions = {},
): { headers: Record<string, string> } | Record<string, never> {
  if (options.ifMatch === undefined) {
    return {};
  }

  return { headers: { "If-Match": options.ifMatch } };
}

/**
 * Idempotent replay, on the operations whose spec marks
 * `x-canopy-idempotent`.
 *
 * Pass a key you generate once per intended write, and send the same key on
 * every attempt at it. Canopy answers a repeat with the first attempt's
 * answer instead of writing twice, so the call is retried after a 5xx or a
 * dropped connection, and a `409 idempotency.request_in_progress` is asked
 * again until the first attempt finishes. Without a key the call is sent
 * once, as any other create.
 */
export interface IdempotencyOptions {
  idempotencyKey?: string;
}

/**
 * The `Idempotency-Key` header for a call that supports it, and the
 * declaration that the call is safe to repeat, shaped to be spread into
 * `RequestOptions`.
 */
export function withIdempotency(
  options: IdempotencyOptions = {},
):
  | { headers: Record<string, string>; idempotent: true }
  | Record<string, never> {
  if (options.idempotencyKey === undefined) {
    return {};
  }

  return {
    headers: { "Idempotency-Key": options.idempotencyKey },
    idempotent: true,
  };
}
