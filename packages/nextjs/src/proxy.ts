import { NextResponse, type NextRequest } from "next/server";

import {
  CanopyConfigError,
  oidcClient,
  resolveConfig,
  withoutTrailingSlash,
  type CanopyNextConfig,
  type CanopyNextOptions,
} from "./config";
import {
  direct,
  endDirectSession,
  refreshDirectSession,
  type ClientOrigin,
} from "./direct";
import {
  callbackUrl,
  CanopySessionError,
  codeChallenge,
  decodeClaims,
  discover,
  exchangeCode,
  randomToken,
  refreshSession,
  revoke,
} from "./oidc";
import { safeReturnTo } from "./return-to";
import {
  applyCookies as apply,
  readSession,
  readTransaction,
  sessionWrites,
  TRANSACTION_COOKIE,
  transactionWrite,
  type CookieWrite,
  type StoredSession,
} from "./session";

export interface CanopyProxyOptions extends CanopyNextOptions {
  /**
   * The paths that need a signed-in person: a signed-out visitor is sent to
   * Canopy's sign-in and back. A string protects that path and everything
   * under it (`"/reports"` covers `/reports/2026`); a function decides.
   */
  protect?: string[] | ((pathname: string) => boolean);
  /**
   * A page of this site that shows the embedded sign-in form
   * (`"/sign-in"`). When set, a signed-out visitor to a protected path is
   * sent there with `returnTo`, instead of to Hosted Login.
   */
  signInPage?: string;
  /**
   * The browser's address, which the direct route forwards so Canopy
   * records and rate-limits the person rather than this server. Defaults to
   * the first entry of `X-Forwarded-For`. Pass your own when your host does
   * not set that header itself, since a browser can send any value in it.
   */
  clientAddress?: (request: NextRequest) => string | undefined;
}

/** Refresh this long before the access token expires, so a page never meets an expired one. */
const REFRESH_LEEWAY_SEC = 60;

/**
 * The Next.js proxy (`proxy.ts`, or `middleware.ts` on Next.js 15.5 with
 * `runtime: "nodejs"`). It answers the sign-in, callback and sign-out routes
 * and the embedded form's direct route, refreshes the session shortly before
 * its access token expires, and turns a signed-out visitor away from a
 * protected path before anything renders.
 *
 * A request whose access token is still valid sends nothing to Canopy: the
 * cookie is opened and its expiry read, nothing more.
 */
export function canopyProxy(
  options: CanopyProxyOptions = {},
): (request: NextRequest) => Promise<NextResponse> {
  if (
    options.signInPage !== undefined &&
    safeReturnTo(options.signInPage) !== options.signInPage
  ) {
    throw new CanopyConfigError(
      `signInPage must be a path on this site, such as "/sign-in"; "${options.signInPage}" is not one.`,
    );
  }

  let config: CanopyNextConfig | undefined;

  return async (request) => {
    config ??= resolveConfig(options);

    const { pathname } = request.nextUrl;
    const client = clientOf(request, options.clientAddress);

    if (
      pathname === config.routes.direct ||
      pathname.startsWith(`${config.routes.direct}/`)
    ) {
      return direct(request, config, client);
    }

    if (pathname === config.routes.signIn) {
      return signIn(request, config);
    }

    if (pathname === config.routes.callback) {
      return callback(request, config);
    }

    if (pathname === config.routes.signOut) {
      return signOut(request, config, client);
    }

    return pass(
      request,
      config,
      client,
      // The sign-in page itself stays open even inside a protected path,
      // or a signed-out visitor would be sent to it without end.
      isProtected(pathname, options.protect) && pathname !== options.signInPage
        ? (options.signInPage ?? config.routes.signIn)
        : null,
    );
  };
}

async function signIn(
  request: NextRequest,
  config: CanopyNextConfig,
): Promise<NextResponse> {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const transaction = {
    state: randomToken(),
    verifier: randomToken(),
    nonce: randomToken(),
    returnTo,
  };
  const { authorization_endpoint } = await discover(config);
  const authorize = new URL(authorization_endpoint);

  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: oidcClient(config).clientId,
    redirect_uri: callbackUrl(config),
    scope: config.scopes.join(" "),
    state: transaction.state,
    nonce: transaction.nonce,
    code_challenge: await codeChallenge(transaction.verifier),
    code_challenge_method: "S256",
  }).toString();

  const response = NextResponse.redirect(authorize);

  apply(response, [await transactionWrite(transaction, config)], config);

  return response;
}

async function callback(
  request: NextRequest,
  config: CanopyNextConfig,
): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const transaction = await readTransaction(
    request.cookies.get(TRANSACTION_COOKIE)?.value,
    config,
  );
  const cleared: CookieWrite = {
    name: TRANSACTION_COOKIE,
    value: "",
    maxAge: 0,
  };

  if (!transaction || params.get("state") !== transaction.state) {
    const response = new NextResponse(
      "This sign-in has expired. Start it again.",
      {
        status: 400,
      },
    );

    apply(response, [cleared], config);

    return response;
  }

  const back = new URL(transaction.returnTo, config.appUrl);
  const code = params.get("code");

  // Canopy refused the sign-in (the person cancelled, or a silent one found
  // no session): back to the page it started on, still signed out.
  if (!code) {
    const response = NextResponse.redirect(back);

    apply(response, [cleared], config);

    return response;
  }

  const session = await exchangeCode(config, code, transaction.verifier);
  const idClaims = session.it ? decodeClaims(session.it) : null;

  if (session.it && idClaims?.["nonce"] !== transaction.nonce) {
    throw new CanopySessionError(
      "invalid_nonce",
      "The ID token's nonce does not match this sign-in.",
    );
  }

  const response = NextResponse.redirect(back);

  apply(
    response,
    [cleared, ...(await sessionWrites(session, request.cookies, config))],
    config,
  );

  return response;
}

async function signOut(
  request: NextRequest,
  config: CanopyNextConfig,
  client: ClientOrigin,
): Promise<NextResponse> {
  const session = await readSession(request.cookies, config);
  const landing = `${config.appUrl}${config.afterSignOutPath}`;

  // A Direct API sign-in opened no session at Canopy's hosted pages, so
  // ending the refresh token's session is all there is to end. An app with
  // no Hosted Login client has nothing else to end either.
  if (
    session?.via === "direct" ||
    (!session && config.clientId === undefined)
  ) {
    if (session?.via === "direct") {
      await endDirectSession(config, session, client);
    }

    const response = NextResponse.redirect(landing);

    apply(response, await sessionWrites(null, request.cookies, config), config);

    return response;
  }

  const { clientId } = oidcClient(config);

  let destination = landing;

  if (session?.rt) {
    await revoke(config, session.rt);
  }

  const { end_session_endpoint } = await discover(config).catch(() => ({
    end_session_endpoint: undefined,
  }));

  // Canopy's own session ends too, or the next sign-in would return the
  // person without a password.
  if (end_session_endpoint) {
    const end = new URL(end_session_endpoint);

    end.search = new URLSearchParams({
      client_id: clientId,
      post_logout_redirect_uri: landing,
      ...(session?.it ? { id_token_hint: session.it } : {}),
    }).toString();
    destination = end.toString();
  }

  const response = NextResponse.redirect(destination);

  apply(response, await sessionWrites(null, request.cookies, config), config);

  return response;
}

/**
 * Every other request: refresh the session shortly before it expires, and
 * send a signed-out visitor from a protected path to `signInPath`, which is
 * null on an open path.
 */
async function pass(
  request: NextRequest,
  config: CanopyNextConfig,
  client: ClientOrigin,
  signInPath: string | null,
): Promise<NextResponse> {
  let session = await readSession(request.cookies, config);
  let writes: CookieWrite[] = [];

  if (session && session.exp - nowSec() <= REFRESH_LEEWAY_SEC) {
    const refreshed = await tryRefresh(config, session, client);

    session = refreshed;
    writes = await sessionWrites(refreshed, request.cookies, config);
  }

  if (!session && signInPath !== null) {
    const signInUrl = new URL(signInPath, config.appUrl);

    signInUrl.searchParams.set(
      "returnTo",
      `${request.nextUrl.pathname}${request.nextUrl.search}`,
    );

    const response = NextResponse.redirect(signInUrl);

    apply(response, writes, config);

    return response;
  }

  if (writes.length === 0) {
    return NextResponse.next();
  }

  // The page rendering this request reads the new session too, not only
  // the browser's next request.
  for (const write of writes) {
    if (write.maxAge === 0) {
      request.cookies.delete(write.name);
    } else {
      request.cookies.set(write.name, write.value);
    }
  }

  const response = NextResponse.next({ request: { headers: request.headers } });

  apply(response, writes, config);

  return response;
}

/**
 * The refreshed session, or null when Canopy no longer honours it: through
 * the Direct API for a session the embedded form opened, through the token
 * endpoint for a Hosted Login one.
 */
async function tryRefresh(
  config: CanopyNextConfig,
  session: StoredSession,
  client: ClientOrigin,
): Promise<StoredSession | null> {
  try {
    return session.via === "direct"
      ? await refreshDirectSession(config, session, client)
      : await refreshSession(config, session);
  } catch (caught) {
    // A missing key is the app's to fix, not the person's session ending.
    if (caught instanceof CanopyConfigError) {
      throw caught;
    }

    if (
      caught instanceof CanopySessionError &&
      caught.code === "connection_failed"
    ) {
      // Canopy could not be reached: keep the session while its token is
      // still valid, and try again on the next request.
      return session.exp > nowSec() ? session : null;
    }

    return null;
  }
}

/**
 * The browser's address and user agent, which Canopy records for a call
 * this server makes on its behalf.
 */
function clientOf(
  request: NextRequest,
  clientAddress: CanopyProxyOptions["clientAddress"],
): ClientOrigin {
  const ip = (clientAddress ?? firstForwardedFor)(request)?.trim();

  return {
    ip: ip === "" ? undefined : ip,
    userAgent: request.headers.get("user-agent") ?? undefined,
  };
}

function firstForwardedFor(request: NextRequest): string | undefined {
  return request.headers.get("x-forwarded-for")?.split(",")[0];
}

function isProtected(
  pathname: string,
  protect: CanopyProxyOptions["protect"],
): boolean {
  if (!protect) {
    return false;
  }

  if (typeof protect === "function") {
    return protect(pathname);
  }

  return protect.some((prefix) => {
    const base = withoutTrailingSlash(prefix);

    return base === "" || pathname === base || pathname.startsWith(`${base}/`);
  });
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}
