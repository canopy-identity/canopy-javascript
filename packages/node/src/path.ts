/**
 * One id as one path segment.
 *
 * `encodeURIComponent` alone is not enough: it leaves `.` and `..` as they
 * are, and an empty id leaves nothing, so `URL` then resolves them and the
 * request reaches a different route (`DELETE /api/v1/organizations/` for an
 * empty organization id). Those, whitespace and anything that is not a string
 * (`undefined` from untyped JavaScript) are refused with a `TypeError`.
 *
 * A percent-encoded dot (`%2e`) needs no check of its own: the `%` is
 * encoded too, so it reaches the server as text.
 */
export function segment(value: string, name = "id"): string {
  if (typeof value !== "string") {
    throw new TypeError(`The ${name} is missing.`);
  }

  if (value.trim() === "" || value === "." || value === "..") {
    throw new TypeError(`${name} ${JSON.stringify(value)} is not an id.`);
  }

  return encodeURIComponent(value);
}

/** A dot segment as `URL` reads it, raw or percent-encoded. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** Control characters, which `URL` strips before it parses. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The path part of a raw request path, checked before it is joined to the
 * base URL: every segment present, none a dot segment, no backslash (which
 * `URL` reads as a slash) and no control character. Throws a `TypeError`.
 */
export function assertPlainPath(path: string): void {
  const end = path.search(/[?#]/);
  const pathname = end === -1 ? path : path.slice(0, end);
  const segments = pathname.replace(/^\//, "").split("/");

  const plain =
    !CONTROL.test(pathname) &&
    !pathname.includes("\\") &&
    segments.every((part) => part !== "" && !DOT_SEGMENT.test(part));

  if (!plain) {
    throw new TypeError(
      `${JSON.stringify(path)} is not a Canopy API path: it has an empty segment, a dot segment, a backslash or a control character.`,
    );
  }
}
