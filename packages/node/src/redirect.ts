/**
 * Every request this package makes is sent with `redirect: "manual"`, because
 * `fetch` would otherwise follow a redirect to any origin and carry the
 * credential and the body with it. A redirect is then answered here as a
 * misconfiguration: Canopy's address is set to one that is not the final one.
 *
 * Not `redirect: "error"`: Workers do not support it, and the error it raises
 * says nothing useful.
 */
export const NO_REDIRECTS = { redirect: "manual" } as const;

/** `304`, the answer to a conditional read, which is not a redirect. */
const NOT_MODIFIED = 304;

/**
 * Whether a response is a redirect left unfollowed: a 3xx other than `304`,
 * or the opaque answer a browser or Worker gives in its place (status 0).
 */
export function isRedirect(response: Response): boolean {
  if (response.type === "opaqueredirect") {
    return true;
  }

  return (
    response.status >= 300 &&
    response.status < 400 &&
    response.status !== NOT_MODIFIED
  );
}

/**
 * What to say about a redirect: who answered with it, the origin it pointed
 * at when the response names one (never its path or query, which may carry
 * anything), and which option to correct.
 */
export function redirectMessage(
  what: string,
  url: string,
  response: Response,
  option: string,
): string {
  const target = redirectOrigin(response, url);
  const to = target === null ? "" : ` to ${target}`;

  return (
    `${what}: ${new URL(url).origin} answered with a redirect${to}. ` +
    `Set ${option} to the final address; a redirect is never followed, so the credential is not sent elsewhere.`
  );
}

function redirectOrigin(response: Response, url: string): string | null {
  const location = response.headers.get("location");

  if (!location) {
    return null;
  }

  try {
    return new URL(location, url).origin;
  } catch {
    return null;
  }
}
