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
  freshSession,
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
  revoke,
} from "./oidc";
import { safeReturnTo } from "./return-to";
import {
  applyCookies as apply,
  cookieNames,
  readSession,
  readTransaction,
  sessionWrites,
  stepUpClear,
  transactionClear,
  transactionWrite,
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
   * How many proxies of your own stand in front of the app and add to
   * `X-Forwarded-For`: the browser's address is the entry this many places
   * from the right end of the header, the one your outermost proxy saw.
   * Entries further left are whatever the caller sent. A positive whole
   * number; default `1`, the address the nearest proxy saw. With fewer
   * entries than this, or no header, no address is forwarded at all.
   */
  trustedProxyHops?: number;
  /**
   * The browser's address, which the direct route forwards so Canopy
   * records and rate-limits the person rather than this server. Replaces
   * the `X-Forwarded-For` reading `trustedProxyHops` describes, for a host
   * that provides the address some other way.
   */
  clientAddress?: (request: NextRequest) => string | undefined;
}

/**
 * The Next.js proxy (`proxy.ts`, or `middleware.ts` on Next.js 15.5 with
 * `runtime: "nodejs"`). It answers the sign-in, callback and sign-out routes
 * and the embedded forms' direct route, refreshes the session shortly before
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

  const hops = options.trustedProxyHops ?? 1;

  if (!Number.isInteger(hops) || hops < 1) {
    throw new CanopyConfigError(
      `trustedProxyHops must be a positive whole number, the proxies in front of the app; ${String(options.trustedProxyHops)} is not one.`,
    );
  }

  let config: CanopyNextConfig | undefined;

  return async (request) => {
    config ??= resolveConfig(options);

    const { pathname } = request.nextUrl;
    const client = clientOf(request, hops, options.clientAddress);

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
    request.cookies.get(cookieNames(config).transaction)?.value,
    config,
  );
  const cleared = transactionClear(config);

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
  // A link on this site's pages, or a typed address or bookmark (`none`),
  // signs out. Another site's link or form, a sibling subdomain's included
  // (`same-site`), carries the cookies on a top-level navigation too: it
  // lands on the home page still signed in. A browser that sends no
  // `Sec-Fetch-Site` signs out as asked.
  const fetchSite = request.headers.get("sec-fetch-site");

  if (
    fetchSite !== null &&
    fetchSite !== "same-origin" &&
    fetchSite !== "none"
  ) {
    return NextResponse.redirect(`${config.appUrl}/`);
  }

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

    apply(
      response,
      [
        ...(await sessionWrites(null, request.cookies, config)),
        stepUpClear(config),
      ],
      config,
    );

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

  apply(
    response,
    [
      ...(await sessionWrites(null, request.cookies, config)),
      stepUpClear(config),
    ],
    config,
  );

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
  const { session, writes, unavailable } = await freshSession(
    request.cookies,
    config,
    client,
  );

  // The access token has expired and Canopy could not refresh it just now:
  // the session is kept for the next request, and a protected page is not
  // rendered without it. An open page renders, signed out for this request.
  if (unavailable && signInPath !== null) {
    return new NextResponse(unavailable.message, {
      status: unavailable.status,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
        ...(unavailable.retryAfter
          ? { "Retry-After": unavailable.retryAfter }
          : {}),
      },
    });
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
 * The browser's address and user agent, which Canopy records for a call
 * this server makes on its behalf.
 */
function clientOf(
  request: NextRequest,
  hops: number,
  clientAddress: CanopyProxyOptions["clientAddress"],
): ClientOrigin {
  const ip = (
    clientAddress ? clientAddress(request) : forwardedFor(request, hops)
  )?.trim();

  return {
    ip: ip === "" ? undefined : ip,
    userAgent: request.headers.get("user-agent") ?? undefined,
  };
}

/**
 * The `X-Forwarded-For` entry `hops` places from the right: the address the
 * outermost of the app's own proxies saw. Every proxy adds its peer to the
 * right end, so entries further left are the caller's to choose, and none is
 * taken from there. Undefined with fewer entries than `hops`, or no header.
 */
function forwardedFor(request: NextRequest, hops: number): string | undefined {
  const entries = request.headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((entry) => entry.trim());

  if (!entries || entries.length < hops) {
    return undefined;
  }

  return entries[entries.length - hops];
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
