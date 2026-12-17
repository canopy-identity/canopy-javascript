/**
 * The path a sign-in hands back as `returnTo`: `value` read as an address
 * on `origin`, answered as its path, query and hash. An address on another
 * origin, or anything that is not an address on this one (`//host`, a
 * backslash the URL parser reads as a slash, a tab or line break it drops,
 * `javascript:`), answers `/`, so an app can navigate to the answer without
 * leaving its own site.
 */
export function returnPath(value: unknown, origin: string): string {
  if (typeof value !== "string") {
    return "/";
  }

  let base: URL;
  let url: URL;

  try {
    base = new URL(origin);
    url = new URL(value, base);
  } catch {
    return "/";
  }

  if (url.origin !== base.origin) {
    return "/";
  }

  // `/x/..//host` normalises to the path `//host`, which a browser reads as
  // another origin's address: one leading slash is all a path needs.
  const path = url.pathname.replace(/^[/\\]+/, "/");

  return `${path}${url.search}${url.hash}`;
}
