/** An origin nothing is ever served from, to read a path against. */
const PLACEHOLDER = "https://return-to.invalid";

/**
 * Only a path on this site: never another origin, and never `//host`.
 * Anything else answers `/`. A control character or a backslash, which a
 * URL parser drops or reads as a slash (`/<tab>/host` and `/\host` are both
 * `//host` to it), is refused outright; what is left is read against a
 * placeholder origin and must stay on it, and is answered as its path,
 * query and hash, which never begins with `//`.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || hasControlOrBackslash(value)) {
    return "/";
  }

  let url: URL;

  try {
    url = new URL(value, PLACEHOLDER);
  } catch {
    return "/";
  }

  if (url.origin !== PLACEHOLDER) {
    return "/";
  }

  const path = `${url.pathname}${url.search}${url.hash}`;

  // `/x/..//host` normalises to `//host`.
  if (path.startsWith("//")) {
    return "/";
  }

  return path;
}

/**
 * Whether `value` holds a C0 control character, DEL or a backslash. A URL
 * parser drops tab, CR and LF wherever they stand, and reads a backslash
 * as a slash.
 */
function hasControlOrBackslash(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (code < 0x20 || code === 0x7f || code === 0x5c) {
      return true;
    }
  }

  return false;
}
