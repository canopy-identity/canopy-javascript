import { CanopyAuthError } from "./errors.js";

/** The code of the refusal a Direct API client gives when its cookie cannot work. */
export const CROSS_SITE_COOKIE = "cross_site_cookie";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether `hostname` (a URL's, as `URL` writes it) names this machine:
 * exactly `localhost`, `127.0.0.1` or `[::1]`, the hosts the same-site check
 * already lets through. A local API or a local issuer is served over plain
 * http on one of them; any other host is not this machine.
 */
export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK.has(hostname);
}

/**
 * Whether `url` is an address the browser may be sent to or load from: an
 * absolute `https:` address, or `http:` on this machine for local
 * development. Anything else, a relative address included, is not.
 */
export function isSecureAddress(url: string): boolean {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  return (
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))
  );
}

/**
 * The refusal for a page and a Direct API that are plainly on different
 * sites, or null when they may be on the same one.
 *
 * The session's refresh token rides in an HttpOnly cookie the API sets. A
 * browser keeps a cookie from another site out of the requests a page makes
 * (third-party cookies), so a page on `app.acme.com` talking to
 * `api.canopy-io.com` signs in once and can never refresh or restore. Saying
 * so before the first call is kinder than a session that ends on reload.
 *
 * Without a public suffix list the line is drawn at the last two labels:
 * `app.acme.com` and `auth.acme.com` share `acme.com` and pass. That lets
 * through hosts that share two labels but are still different sites
 * (`a.co.uk` and `b.co.uk`, `x.github.io` and `y.github.io`), which the
 * browser will still treat as third-party: the check catches the plain
 * mistake, not every one. A relative `baseUrl` resolves against the page, so
 * a same-site proxy always passes, and loopback hosts pass whatever their
 * ports, as a local API on another port is the usual development setup.
 */
export function crossSiteRefusal(
  pageUrl: string,
  baseUrl: string,
): CanopyAuthError | null {
  const page = hostOf(pageUrl);
  const api = hostOf(new URL(baseUrl, pageUrl).href);

  if (page === api) {
    return null;
  }

  if (LOOPBACK.has(page) && LOOPBACK.has(api)) {
    return null;
  }

  if (lastTwoLabels(page) === lastTwoLabels(api)) {
    return null;
  }

  return new CanopyAuthError(
    CROSS_SITE_COOKIE,
    `This page (${page}) and the Direct API (${api}) are on different sites, ` +
      `so the browser will not send the session cookie back and the session ` +
      `cannot be refreshed or restored. Serve the Direct API on a custom auth ` +
      `domain under your app's own domain (such as auth.${lastTwoLabels(page)}), ` +
      `or through a same-site proxy and pass its path as baseUrl (such as ` +
      `/api/canopy).`,
  );
}

function hostOf(url: string): string {
  const hostname = new URL(url).hostname;

  return hostname.endsWith(".") ? hostname.slice(0, -1) : hostname;
}

function lastTwoLabels(host: string): string {
  return host.split(".").slice(-2).join(".");
}
