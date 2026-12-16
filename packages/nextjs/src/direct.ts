import { NextResponse, type NextRequest } from "next/server";

import {
  canopyOrigin,
  CanopyConfigError,
  directKeys,
  environmentId,
  type CanopyNextConfig,
} from "./config";
import {
  CanopySessionError,
  decodeClaims,
  expiryOf,
  refreshSession,
  revoke,
} from "./oidc";
import {
  applyCookies,
  cookieNames,
  deviceClear,
  deviceWrite,
  isDirectIdentity,
  readDevice,
  readSession,
  readStepUp,
  sessionWrites,
  stepUpClear,
  stepUpWrite,
  type CookieReader,
  type CookieWrite,
  type DirectIdentity,
  type DirectSession,
  type StoredSession,
} from "./session";

/** The browser a request came from, which Canopy records instead of this server. */
export interface ClientOrigin {
  ip: string | undefined;
  userAgent: string | undefined;
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";

interface Route {
  method: Method;
  /**
   * Whose call it is. `sign-in`: a step before any session, which may
   * answer with a new one, kept here. `account`: the signed-in person's
   * own, sent with the session's access token and refused without one.
   * `either`: sent with the access token when there is a session, and
   * without one when there is none. `link`: an emailed link's, keyed by its
   * token, sent with no session.
   */
  kind: "sign-in" | "account" | "either" | "link";
  /** The body names the Environment: `publishable_key` is set from config. */
  key?: true;
  /** The call accepts a remembered device, sent from this browser's cookie. */
  device?: true;
  /** The API reads `x-mfa-step-up-token` here: the proof kept here is sent. */
  stepUp?: true;
  /** The answer is a step-up proof, kept here and never sent on. */
  issuesStepUp?: true;
  /** The page's `If-Match`, a version, is sent on. */
  ifMatch?: true;
  /** The query parameters sent on, each a whole number. */
  query?: readonly string[];
  /** A success ends the session: every one the person holds in this Environment is ended. */
  endsSession?: true;
  /** A success ends every device remembered for this Environment, this browser's included. */
  endsDevice?: true;
  /**
   * A success answers with the person's profile, which keeps the name and
   * address the session cookie holds current.
   */
  profile?: true;
  /**
   * The call moves the session into another organization. The session's
   * refresh token is sent in the body, and the answer is read as a
   * sign-in's: a new session for the same person, kept here, or a second
   * factor to give first.
   */
  switchesOrganization?: true;
  /** Answered here, never sent to Canopy. */
  own?: "sign-out" | "clear-step-up";
}

const AUTH_PATH = "/v1/identity/auth";

/** A path segment that is one of Canopy's ids: a UUID. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A path segment that is a social provider's slug. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** What a `:name` segment of a route's path must be, by its name. */
const PARAMETERS: Readonly<Record<string, RegExp>> = {
  id: ID,
  provider: SLUG,
};

/**
 * Every call the embedded forms send through this server, by method and
 * path under the direct route, which is also the path at Canopy. A `:name`
 * segment is matched by the pattern `PARAMETERS` names, never by prefix.
 * Anything else is answered `404`. The forms' public reads (the
 * configuration, its words and its CSS) and the social and SSO starts go
 * from the browser straight to Canopy, and `refresh` is this server's own
 * call: none of them is here. `logout` and `DELETE mfa/step-up` are
 * answered here, from the cookies this server keeps.
 */
const ROUTES: ReadonlyMap<string, Route> = routeTable([
  // Signing in and up, and the steps before a session.
  ["POST login", { kind: "sign-in", key: true, device: true }],
  ["POST login/sso-recovery", { kind: "sign-in", key: true }],
  ["POST login/email-otp/start", { kind: "sign-in", key: true }],
  ["POST login/email-otp/verify", { kind: "sign-in", key: true, device: true }],
  ["POST login/passkey/options", { kind: "sign-in", key: true }],
  ["POST login/passkey/verify", { kind: "sign-in", key: true, device: true }],
  ["POST login/mfa-enroll/totp/verify", { kind: "sign-in", key: true }],
  ["POST login/mfa-enroll/webauthn/options", { kind: "sign-in", key: true }],
  ["POST login/mfa-enroll/webauthn/verify", { kind: "sign-in", key: true }],
  ["POST login/profile", { kind: "sign-in" }],
  ["POST register", { kind: "sign-in", key: true }],
  ["POST mfa/challenge/totp", { kind: "sign-in" }],
  ["POST mfa/challenge/recovery-code", { kind: "sign-in" }],
  ["POST mfa/challenge/email-otp/send", { kind: "sign-in" }],
  ["POST mfa/challenge/email-otp/verify", { kind: "sign-in" }],
  ["POST mfa/challenge/webauthn/options", { kind: "sign-in" }],
  ["POST mfa/challenge/webauthn/verify", { kind: "sign-in" }],
  ["POST verify-email", { kind: "sign-in" }],
  ["POST verify-email-code", { kind: "sign-in", key: true }],
  ["POST resend-verification", { kind: "sign-in", key: true }],
  ["POST forgot-password", { kind: "sign-in", key: true }],
  ["POST forgot-password-code", { kind: "sign-in", key: true }],
  ["POST reset-password", { kind: "sign-in" }],
  ["POST reset-password-code", { kind: "sign-in", key: true }],
  ["POST sso/resolve", { kind: "sign-in", key: true }],
  ["POST sso/authenticate", { kind: "sign-in", key: true, device: true }],
  // An emailed link's state, and a new link for a spent one.
  ["POST verify-email/check", { kind: "link" }],
  ["POST verify-email/resend-link", { kind: "link", key: true }],
  ["POST reset-password/check", { kind: "link" }],
  // An invitation: read and accepted with the session when there is one.
  ["POST invite-info", { kind: "either" }],
  ["POST accept-invite", { kind: "either" }],
  // The signed-in person's own account.
  ["GET me", { kind: "account", profile: true }],
  ["PATCH me", { kind: "account", ifMatch: true, profile: true }],
  ["GET me/security", { kind: "account" }],
  ["POST change-password", { kind: "account", stepUp: true }],
  ["POST set-password", { kind: "account", stepUp: true }],
  ["POST change-email", { kind: "account", stepUp: true }],
  ["POST change-email/confirm", { kind: "account" }],
  ["GET sessions", { kind: "account", query: ["page", "take"] }],
  ["DELETE sessions/:id", { kind: "account" }],
  ["POST sessions/revoke-others", { kind: "account" }],
  ["POST sessions/revoke-all", { kind: "account", endsSession: true }],
  ["GET mfa/factors", { kind: "account" }],
  ["DELETE mfa/factors/:id", { kind: "account", stepUp: true }],
  ["POST mfa/totp/enroll/start", { kind: "account", stepUp: true }],
  ["POST mfa/totp/enroll/verify", { kind: "account" }],
  ["POST mfa/webauthn/enroll/options", { kind: "account", stepUp: true }],
  ["POST mfa/webauthn/enroll/verify", { kind: "account" }],
  ["POST mfa/recovery-codes/regenerate", { kind: "account", stepUp: true }],
  ["GET mfa/trusted-devices", { kind: "account" }],
  ["DELETE mfa/trusted-devices", { kind: "account", endsDevice: true }],
  ["DELETE mfa/trusted-devices/:id", { kind: "account" }],
  ["POST mfa/step-up", { kind: "account", issuesStepUp: true }],
  ["POST mfa/step-up/email", { kind: "account" }],
  ["POST mfa/step-up/webauthn/options", { kind: "account" }],
  ["POST mfa/step-up/webauthn/verify", { kind: "account", issuesStepUp: true }],
  ["GET social-links", { kind: "account" }],
  ["POST social-links/:provider/start", { kind: "account", stepUp: true }],
  ["POST social-links/complete", { kind: "account" }],
  ["DELETE social-links/:id", { kind: "account", stepUp: true }],
  ["POST switch-organization", { kind: "account", switchesOrganization: true }],
  // Answered here.
  ["POST logout", { kind: "either", own: "sign-out" }],
  ["DELETE mfa/step-up", { kind: "either", own: "clear-step-up" }],
]);

/** The fields of a body this server sets itself, whatever the browser sent. */
const OWNED_FIELDS = ["publishable_key", "trusted_device_token"];

/** The fields that deliver a session to this server. */
const SESSION_FIELDS = [
  "access_token",
  "refresh_token",
  "trusted_device_token",
];

/**
 * The fields ending in `token` the page may receive: each one a single
 * ceremony's handle, which the forms send back to finish that ceremony and
 * which opens no session. Every other field whose name ends in `token`, at
 * any depth and in any case, is a credential and never reaches the page,
 * so one the API adds under a new name is held back until it is listed
 * here. The list is what `@canopy-io/browser` reads from the answers.
 */
const CEREMONY_TOKEN_FIELDS = new Set([
  // A sign-in's second-factor challenge (`mfa_challenge.challenge_token`),
  // sent back with the code, the recovery code or the security key.
  "challenge_token",
  // A second factor's enrollment in progress, at sign-in
  // (`mfa_enrollment.enrollment_token`) and in the account form, sent back
  // with the first code or the new security key.
  "enrollment_token",
  // A sign-in held for answers to the Environment's sign-up fields
  // (`profile_completion.completion_token`), sent back with the answers to
  // `login/profile`.
  "completion_token",
  // A passkey sign-in's ceremony, from `login/passkey/options` to
  // `login/passkey/verify`.
  "passkey_token",
  // A security-key step-up's ceremony, from `mfa/step-up/webauthn/options`
  // to `mfa/step-up/webauthn/verify`.
  "transit_token",
]);

/**
 * A JWT (JWS compact form): a header that is a JSON object, so begins
 * `eyJ`, a payload, and a signature, each base64url. A host name or a
 * version (`app.example.com`, `1.2.3`) has the dots but not the header.
 */
const JWT = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * What the browser receives of a signed-in answer: what the form draws the
 * next screen from, and nothing that opens the session.
 */
const SIGNED_IN_FIELDS = [
  "requires_mfa_challenge",
  "mfa_enrollment_pending",
  "grace_expires_at",
  "recovery_codes",
  "device_remembered",
];

/** The parts of an answer's body the page receives: the envelope's. */
const ENVELOPE_FIELDS = ["data", "items", "pagination"];

/** The API's cookie for a remembered device, which a clear in its answer ends here too. */
const CANOPY_DEVICE_COOKIE = "ca_identity_mfa_trusted_device";

/**
 * Canopy's refusals on the signed-in person's own routes that mean the
 * session itself is over, from its identity guard: a token that no longer
 * holds (`auth.invalid_token`, also a deleted Account), none
 * (`auth.missing_token`), one naming no Environment
 * (`auth.no_account_context`), and an identity no longer active in the
 * Environment (`auth.account_deactivated`). A wrong password or a missing
 * step-up is refused with other codes, and ends nothing.
 */
const SESSION_OVER_CODES = new Set([
  "auth.invalid_token",
  "auth.missing_token",
  "auth.no_account_context",
  "auth.account_deactivated",
]);

/**
 * The Direct API refresh route's refusals that end the session, each
 * `401` or `403`: the refresh token is unknown, belongs to an OAuth
 * client, or its Account is deleted (`auth.invalid_refresh_token`); it was
 * revoked, or replayed, which ends the session that token belongs to
 * (`auth.refresh_token_revoked`); it expired (`auth.refresh_token_expired`);
 * the identity is inactive (`auth.user_not_active`), or its Environment or
 * membership is gone (`auth.account_deactivated`); the Environment requires
 * an organization membership the identity no longer has
 * (`auth.organization_membership_required`), or its organization now
 * refuses staff (`organization.staff_entry_refused`). Any other answer, a
 * `429` and a `5xx` above all, leaves the session to be refreshed again.
 */
const REFRESH_REFUSED_CODES = new Set([
  "auth.invalid_refresh_token",
  "auth.refresh_token_revoked",
  "auth.refresh_token_expired",
  "auth.user_not_active",
  "auth.account_deactivated",
  "auth.organization_membership_required",
  "organization.staff_entry_refused",
]);

/** An `If-Match` naming a version, quoted or not. */
const IF_MATCH = /^"?\d{1,15}"?$/;

/** A query parameter's value: a whole number. */
const WHOLE_NUMBER = /^\d{1,6}$/;

const MAX_BODY_BYTES = 64 * 1024;
const TIMEOUT_MS = 10_000;

/** Refresh this long before the access token expires, so a call never meets an expired one. */
const REFRESH_LEEWAY_SEC = 60;

/**
 * The direct route: one of the embedded forms' calls, sent on to the Direct
 * API as this server, with the secret API key that has Canopy deliver a
 * session in the answer rather than in a cookie of its own. A session is
 * sealed into this app's cookie and taken out of the answer, so the browser
 * learns who signed in and holds no token. The signed-in person's own calls
 * carry the access token from that cookie, and a step-up proof is kept in a
 * cookie of its own and sent only where the API reads it.
 */
export async function direct(
  request: NextRequest,
  config: CanopyNextConfig,
  client: ClientOrigin,
): Promise<NextResponse> {
  const path = request.nextUrl.pathname.slice(config.routes.direct.length);
  const route = routeOf(request.method, path);

  if (!route) {
    return refuse(404, "not_found", "There is no such route.");
  }

  if (!fromThisSite(request, config)) {
    return refuse(
      403,
      "forbidden_origin",
      "Only this site's own pages may send this.",
    );
  }

  const sent = await bodyOf(request, route.method);

  if (sent === "refused") {
    return refuse(
      400,
      "invalid_request",
      "Send one JSON object of at most 64 KB.",
    );
  }

  const query = queryOf(request, route);
  const ifMatch = route.ifMatch ? request.headers.get("if-match") : null;

  if (query === null || (ifMatch !== null && !IF_MATCH.test(ifMatch))) {
    return refuse(400, "invalid_request", "The request is malformed.");
  }

  const { publishableKey, apiKey } = directKeys(config);

  // A session this route opens or uses is verified with the Environment as
  // its audience, so a configuration that names no Environment fails here,
  // before anyone signs in.
  environmentId(config);

  if (route.own === "sign-out") {
    return signOutHere(request, config, client);
  }

  if (route.own === "clear-step-up") {
    const response = reply(204, null, null);

    applyCookies(response, [stepUpClear(config)], config);

    return response;
  }

  // The account form's ceremonies bind a passkey or security key to this
  // app's domain, which a Hosted Login session's challenge, on Canopy's
  // hosted pages, cannot use: its person manages their account there.
  if (
    route.kind === "account" &&
    (await readSession(request.cookies, config))?.via === "oidc"
  ) {
    return refuse(
      403,
      "hosted_session",
      "This session was signed in through Hosted Login: manage the account on Canopy's hosted security page.",
    );
  }

  const fresh =
    route.kind === "account" || route.kind === "either"
      ? await freshSession(request.cookies, config, client)
      : { session: null, writes: [] };
  const { session, unavailable } = fresh;

  let { writes } = fresh;

  // There is a session, but its access token has expired and Canopy could
  // not refresh it just now: the call is not sent without it, and the
  // session is kept for the next one.
  if (unavailable) {
    return reply(
      unavailable.status,
      { error: { code: unavailable.code, message: unavailable.message } },
      unavailable.retryAfter,
    );
  }

  if (!session && route.kind === "account") {
    return withCookies(
      refuse(401, "login_required", "Nobody is signed in."),
      writes,
      config,
    );
  }

  const body: Record<string, unknown> | undefined = sent
    ? { ...sent }
    : undefined;

  // A switch is keyed by the session's refresh token, which only this
  // server holds: it is added here, over anything the page sent.
  if (body && route.switchesOrganization && session?.via === "direct") {
    body["refresh_token"] = session.rt;
  }

  if (body) {
    for (const field of OWNED_FIELDS) {
      delete body[field];
    }

    if (route.key) {
      body["publishable_key"] = publishableKey;
    }

    if (route.device) {
      const device = await readDevice(
        request.cookies.get(cookieNames(config).device)?.value,
        config,
      );

      if (device) {
        body["trusted_device_token"] = device.token;
      }
    }
  }

  const headers: Record<string, string> = {
    ...canopyHeaders(apiKey, client, body !== undefined),
    ...languageOf(request),
  };

  if (session) {
    headers["Authorization"] = `Bearer ${session.at}`;
  }

  if (session && route.stepUp) {
    const stepUp = await readStepUp(
      request.cookies.get(cookieNames(config).stepUp)?.value,
      subjectOf(session),
      config,
    );

    if (stepUp) {
      headers["x-mfa-step-up-token"] = stepUp.token;
    }
  }

  if (ifMatch !== null) {
    headers["If-Match"] = ifMatch;
  }

  const answer = await callCanopy(config, {
    method: route.method,
    path: `${path.slice(AUTH_PATH.length + 1)}${query}`,
    body,
    headers,
  });

  if (!answer) {
    return withCookies(
      refuse(502, "connection_failed", "Canopy could not be reached."),
      writes,
      config,
    );
  }

  if (answer.clearsDevice) {
    writes.push(deviceClear(config));
  }

  if (answer.status < 200 || answer.status >= 300) {
    const refusal = refusalOf(answer.body);

    // Canopy says the session itself is over: it ends here with the answer,
    // and the step-up proof it earned with it.
    if (
      route.kind === "account" &&
      SESSION_OVER_CODES.has(refusal.error.code)
    ) {
      writes = await sessionEnded(request.cookies, writes, config);
    }

    return withCookies(
      reply(answer.status, refusal, answer.retryAfter),
      writes,
      config,
    );
  }

  if (route.kind === "sign-in") {
    return signInAnswer(request, config, answer);
  }

  if (route.switchesOrganization && session?.via === "direct") {
    return signInAnswer(request, config, answer, { session, writes });
  }

  if (route.issuesStepUp && session) {
    return stepUpAnswer(config, answer, session, writes);
  }

  // A credential anywhere in the answer is one this server does not know
  // how to keep: it goes no further. A session refreshed for the call is
  // still kept.
  if (carriesCredential(answer.body)) {
    return withCookies(
      refuse(
        500,
        "session_not_delivered",
        "Canopy answered with a credential this server does not keep.",
      ),
      writes,
      config,
    );
  }

  if (route.endsSession) {
    writes = await sessionEnded(request.cookies, writes, config);
  }

  if (route.endsDevice) {
    writes.push(deviceClear(config));
  }

  if (route.profile && session?.via === "direct") {
    writes = await withProfile(
      request.cookies,
      writes,
      session,
      answer.body,
      config,
    );
  }

  return withCookies(
    reply(answer.status, envelopeOf(answer.body), null),
    writes,
    config,
  );
}

/**
 * Canopy could not refresh a session whose access token has expired: it
 * answered `429`, a server error, or nothing this server could read. The
 * session is kept for a later request; this one is answered with this.
 */
export interface RefreshUnavailable {
  status: 429 | 502;
  code: string;
  message: string;
  retryAfter: string | null;
}

/**
 * The session in `cookies`, refreshed first when its access token is within
 * a minute of expiring, and the cookie writes that keep (or clear) it. The
 * same path for a page and for a call the direct route forwards: a token
 * that is still valid sends nothing to Canopy, and requests in this process
 * that refresh the same session share one call.
 *
 * Only Canopy's refusal of the refresh token itself ends the session. When
 * the refresh fails any other way the cookies are left as they are: the
 * request goes on with the access token while it is still valid, and once
 * it has expired `session` is null and `unavailable` says why.
 */
export async function freshSession(
  cookies: CookieReader,
  config: CanopyNextConfig,
  client: ClientOrigin,
): Promise<{
  session: StoredSession | null;
  writes: CookieWrite[];
  unavailable?: RefreshUnavailable;
}> {
  const session = await readSession(cookies, config);

  if (!session || session.exp - nowSec() > REFRESH_LEEWAY_SEC) {
    return { session, writes: [] };
  }

  const refreshed = await tryRefresh(config, session, client);

  if (refreshed.outcome === "refreshed") {
    return {
      session: refreshed.session,
      writes: await sessionWrites(refreshed.session, cookies, config),
    };
  }

  if (refreshed.outcome === "refused") {
    // The session ended: the step-up proof it earned goes with it.
    return {
      session: null,
      writes: [
        ...(await sessionWrites(null, cookies, config)),
        stepUpClear(config),
      ],
    };
  }

  if (session.exp > nowSec()) {
    return { session, writes: [] };
  }

  return { session: null, writes: [], unavailable: refreshed.unavailable };
}

/**
 * The writes that end the session: every session chunk the request held or
 * a refresh in this call wrote is cleared, and the step-up proof with them.
 * Any other write (a remembered device's) stands.
 */
async function sessionEnded(
  cookies: CookieReader,
  writes: CookieWrite[],
  config: CanopyNextConfig,
): Promise<CookieWrite[]> {
  const cleared = await sessionWrites(
    null,
    {
      getAll: () => [
        ...cookies.getAll(),
        ...writes.map(({ name, value }) => ({ name, value })),
      ],
    },
    config,
  );
  const ending = new Set([
    ...cleared.map((write) => write.name),
    cookieNames(config).stepUp,
  ]);

  return [
    ...writes.filter((write) => !ending.has(write.name)),
    ...cleared,
    stepUpClear(config),
  ];
}

/**
 * The writes that keep the session with who it names brought up to date
 * from Canopy's answer to `GET me` or `PATCH me`, when that answer is the
 * session's own identity and its name or address changed. Only Canopy's
 * answer is read, never what the page sent. Any write of the session
 * already made for this call (a refresh's) is replaced by the new one.
 */
async function withProfile(
  cookies: CookieReader,
  writes: CookieWrite[],
  session: DirectSession,
  body: unknown,
  config: CanopyNextConfig,
): Promise<CookieWrite[]> {
  const profile = isRecord(body) ? body["data"] : undefined;

  if (!isDirectIdentity(profile) || profile.id !== session.who.id) {
    return writes;
  }

  const who = identityOf(profile);

  if (
    who.email === session.who.email &&
    who.first_name === session.who.first_name &&
    who.last_name === session.who.last_name
  ) {
    return writes;
  }

  const chunk = `${cookieNames(config).session}.`;
  const rewritten = await sessionWrites(
    { ...session, who },
    {
      getAll: () => [
        ...cookies.getAll(),
        ...writes.map(({ name, value }) => ({ name, value })),
      ],
    },
    config,
  );

  return [
    ...writes.filter((write) => !write.name.startsWith(chunk)),
    ...rewritten,
  ];
}

/**
 * The refreshed session; `refused` when Canopy refused the refresh token
 * itself; `unavailable` when it could not answer the refresh just now.
 * Through the Direct API for a session the embedded form opened, through
 * the token endpoint for a Hosted Login one.
 */
async function tryRefresh(
  config: CanopyNextConfig,
  session: StoredSession,
  client: ClientOrigin,
): Promise<
  | { outcome: "refreshed"; session: StoredSession }
  | { outcome: "refused" }
  | { outcome: "unavailable"; unavailable: RefreshUnavailable }
> {
  try {
    return {
      outcome: "refreshed",
      session:
        session.via === "direct"
          ? await refreshDirectSession(config, session, client)
          : await refreshSession(config, session),
    };
  } catch (caught) {
    // A missing key is the app's to fix, not the person's session ending.
    if (caught instanceof CanopyConfigError) {
      throw caught;
    }

    if (caught instanceof CanopySessionError && caught.refusesSession) {
      return { outcome: "refused" };
    }

    if (caught instanceof CanopySessionError && caught.status === 429) {
      return {
        outcome: "unavailable",
        unavailable: {
          status: 429,
          code: caught.code,
          message: "Canopy is limiting requests. Try again shortly.",
          retryAfter: caught.retryAfter,
        },
      };
    }

    // A server error, a timeout, an answer that is not Canopy's: the
    // session stands, and the next request tries again.
    return {
      outcome: "unavailable",
      unavailable: {
        status: 502,
        code: "connection_failed",
        message: "Canopy could not be reached.",
        retryAfter: null,
      },
    };
  }
}

/**
 * A sign-in step's answer: a step before any session passes through as
 * Canopy answered it; a session is sealed into this app's cookie, any
 * step-up proof of an earlier session is dropped, and the browser receives
 * who signed in and the next screen.
 *
 * `held` is the session a switch into another organization was sent with,
 * and the cookie writes already made for the call (a refresh's). Canopy's
 * answer to a switch names no identity: the new session is the same
 * person's, so it is kept with who the held session names, and replaces
 * that session's cookies.
 */
async function signInAnswer(
  request: NextRequest,
  config: CanopyNextConfig,
  answer: CanopyAnswer,
  held?: { session: DirectSession; writes: CookieWrite[] },
): Promise<NextResponse> {
  const data = (answer.body as { data?: unknown }).data;
  const earlier = held?.writes ?? [];

  if (
    !isRecord(data) ||
    !SESSION_FIELDS.some((field) => Object.hasOwn(data, field))
  ) {
    if (carriesCredential(data)) {
      return withCookies(
        refuse(
          500,
          "session_not_delivered",
          "Canopy answered with a credential this server does not keep.",
        ),
        earlier,
        config,
      );
    }

    // A step before any session: a second-factor challenge, an enrollment,
    // a passkey ceremony's options, or a plain acknowledgement.
    return withCookies(
      reply(answer.status, data === undefined ? {} : { data }, null),
      earlier,
      config,
    );
  }

  const delivered = held ? { identity: held.session.who, ...data } : data;
  const session = sessionOf(delivered);

  if (!session) {
    // The secret key is not from the publishable key's Environment, so
    // Canopy delivered the session to a browser cookie this server never
    // sees, or only part of it. Nothing of it goes further.
    return withCookies(
      refuse(
        500,
        "session_not_delivered",
        "Canopy did not hand the session to this server. CANOPY_API_KEY must be a secret API key of the publishable key's Environment.",
      ),
      earlier,
      config,
    );
  }

  const chunk = `${cookieNames(config).session}.`;
  const writes: CookieWrite[] = [
    ...earlier.filter(
      (write) =>
        !write.name.startsWith(chunk) &&
        write.name !== cookieNames(config).stepUp,
    ),
    ...(await sessionWrites(
      session,
      {
        getAll: () => [
          ...request.cookies.getAll(),
          ...earlier.map(({ name, value }) => ({ name, value })),
        ],
      },
      config,
    )),
    stepUpClear(config),
  ];
  const device = await rememberedDevice(delivered, config);

  if (device) {
    writes.push(device);
  }

  return withCookies(
    reply(answer.status, { data: signedInView(delivered) }, null),
    writes,
    config,
  );
}

/**
 * A step-up's answer: the proof is kept in its own cookie, bound to the
 * identity whose session earned it, and the browser receives only when it
 * expires.
 */
async function stepUpAnswer(
  config: CanopyNextConfig,
  answer: CanopyAnswer,
  session: StoredSession,
  writes: CookieWrite[],
): Promise<NextResponse> {
  const data = (answer.body as { data?: unknown }).data;
  const token = isRecord(data) ? data["step_up_token"] : undefined;
  const expiresAt = isRecord(data) ? data["expires_at"] : undefined;
  const exp =
    typeof expiresAt === "string"
      ? Math.floor(Date.parse(expiresAt) / 1000)
      : Number.NaN;

  if (
    typeof token !== "string" ||
    typeof expiresAt !== "string" ||
    !Number.isFinite(exp) ||
    exp <= nowSec()
  ) {
    return withCookies(
      refuse(
        500,
        "step_up_not_delivered",
        "Canopy's step-up answer carried no proof this server can keep.",
      ),
      writes,
      config,
    );
  }

  writes.push(
    await stepUpWrite({ token, exp, sub: subjectOf(session) }, config),
  );

  return withCookies(
    reply(answer.status, { data: { expires_at: expiresAt } }, null),
    writes,
    config,
  );
}

/**
 * Sign out without leaving the page: end the session this server holds at
 * Canopy, and clear its cookie and the step-up proof's. Answers as Canopy's
 * `logout` does, whether or not there was a session to end.
 */
async function signOutHere(
  request: NextRequest,
  config: CanopyNextConfig,
  client: ClientOrigin,
): Promise<NextResponse> {
  const session = await readSession(request.cookies, config);

  if (session?.via === "direct") {
    await endDirectSession(config, session, client);
  } else if (session?.rt) {
    await revoke(config, session.rt);
  }

  return withCookies(
    reply(200, { data: { message: "Logged out" } }, null),
    [
      ...(await sessionWrites(null, request.cookies, config)),
      stepUpClear(config),
    ],
    config,
  );
}

const refreshes = new Map<string, Promise<DirectSession>>();

/**
 * A new access token for a Direct API session, from its refresh token and
 * the secret key. Requests in this process that refresh the same token
 * share one call, as Hosted Login's refresh does.
 */
export function refreshDirectSession(
  config: CanopyNextConfig,
  session: DirectSession,
  client: ClientOrigin,
): Promise<DirectSession> {
  let pending = refreshes.get(session.rt);

  if (!pending) {
    pending = (async () => {
      const { apiKey } = directKeys(config);
      const answer = await callCanopy(config, {
        method: "POST",
        path: "refresh",
        body: { refresh_token: session.rt },
        headers: canopyHeaders(apiKey, client, true),
      });

      if (!answer) {
        throw new CanopySessionError(
          "connection_failed",
          "Canopy could not be reached.",
        );
      }

      const data = (answer.body as { data?: unknown }).data;

      if (answer.status < 200 || answer.status >= 300) {
        const { code } = refusalOf(answer.body).error;

        throw new CanopySessionError(
          code,
          `Canopy's refresh answered ${answer.status}.`,
          {
            refusesSession:
              (answer.status === 401 || answer.status === 403) &&
              REFRESH_REFUSED_CODES.has(code),
            status: answer.status,
            retryAfter: answer.retryAfter,
          },
        );
      }

      const at = isRecord(data) ? data["access_token"] : undefined;
      const rt = isRecord(data) ? data["refresh_token"] : undefined;

      // Canopy accepted the refresh token, and so has spent it, but handed
      // the new one elsewhere: the secret key is not of the session's
      // Environment. The spent token cannot be used again.
      if (!isRecord(data) || typeof at !== "string" || typeof rt !== "string") {
        throw new CanopySessionError(
          "session_not_delivered",
          "Canopy's refresh carried no refresh token for this server.",
          { refusesSession: true, status: answer.status },
        );
      }

      return {
        via: "direct" as const,
        at,
        rt,
        exp: expiryOf({ access_token: at, ...expiresIn(data) }),
        who: session.who,
      };
    })();
    refreshes.set(session.rt, pending);
    pending.then(
      () => refreshes.delete(session.rt),
      () => refreshes.delete(session.rt),
    );
  }

  return pending;
}

/** End a Direct API session at Canopy. A failure is not an error: the cookie is cleared either way. */
export async function endDirectSession(
  config: CanopyNextConfig,
  session: DirectSession,
  client: ClientOrigin,
): Promise<void> {
  const { apiKey } = directKeys(config);

  await callCanopy(config, {
    method: "POST",
    path: "logout",
    body: { refresh_token: session.rt },
    headers: canopyHeaders(apiKey, client, true),
  });
}

interface CanopyAnswer {
  status: number;
  body: unknown;
  retryAfter: string | null;
  /** The answer clears the API's own remembered-device cookie. */
  clearsDevice: boolean;
}

/**
 * One call to the Direct API, or null when no answer could be read: the
 * network failed, it took longer than 10 seconds, Canopy redirected, or the
 * body was not JSON.
 */
async function callCanopy(
  config: CanopyNextConfig,
  call: {
    method: Method;
    /** The path under `/v1/identity/auth/`, with its query. */
    path: string;
    body: Record<string, unknown> | undefined;
    headers: Record<string, string>;
  },
): Promise<CanopyAnswer | null> {
  let response: Response;

  try {
    response = await fetch(`${canopyOrigin(config)}${AUTH_PATH}/${call.path}`, {
      method: call.method,
      headers: call.headers,
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return null;
  }

  if (response.type === "opaqueredirect" || isRedirect(response.status)) {
    return null;
  }

  const text = await response.text().catch(() => null);

  if (text === null) {
    return null;
  }

  let parsed: unknown = {};

  if (text !== "") {
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
  }

  return {
    status: response.status,
    body: isRecord(parsed) ? parsed : {},
    retryAfter: response.headers.get("retry-after"),
    clearsDevice: response.headers
      .getSetCookie()
      .some((cookie) => clearsCookie(cookie, CANOPY_DEVICE_COOKIE)),
  };
}

/**
 * The headers every call to Canopy carries: the secret key, and of the
 * browser's only its address and user agent. `Content-Type` only with a
 * body.
 */
function canopyHeaders(
  apiKey: string,
  client: ClientOrigin,
  withBody: boolean,
): Record<string, string> {
  return {
    ...(withBody ? { "Content-Type": "application/json" } : {}),
    "X-API-Key": apiKey,
    ...(client.ip ? { "X-Canopy-Client-IP": client.ip } : {}),
    ...(client.userAgent
      ? { "X-Canopy-Client-User-Agent": client.userAgent }
      : {}),
  };
}

/** The browser's `Accept-Language`, so Canopy's emails and refusals are in the person's language. */
function languageOf(request: NextRequest): Record<string, string> {
  const language = request.headers.get("accept-language");

  return language ? { "Accept-Language": language } : {};
}

/**
 * Whether the request is from one of this site's own pages. Every method
 * is held to the same rule: a `Sec-Fetch-Site` the browser sets must say
 * `same-origin`, and an `Origin` must be this app's. A browser sends no
 * `Origin` on a same-origin `GET`, so a `GET` without one passes only on
 * the browser's own `Sec-Fetch-Site: same-origin`, which no page can set;
 * every other method must carry `Origin`.
 */
function fromThisSite(request: NextRequest, config: CanopyNextConfig): boolean {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");

  if (fetchSite !== null && fetchSite !== "same-origin") {
    return false;
  }

  if (origin !== null) {
    return origin === config.appUrl;
  }

  return request.method === "GET" && fetchSite === "same-origin";
}

/** The route a method and a path name, or undefined: matched segment by segment. */
function routeOf(method: string, path: string): Route | undefined {
  if (!path.startsWith(`${AUTH_PATH}/`)) {
    return undefined;
  }

  const segments = path.slice(AUTH_PATH.length + 1).split("/");

  for (const [pattern, route] of ROUTES) {
    const [routeMethod, routePath = ""] = pattern.split(" ");
    const expected = routePath.split("/");

    if (
      routeMethod === method &&
      expected.length === segments.length &&
      expected.every((part, index) => {
        const segment = segments[index] ?? "";

        return part.startsWith(":")
          ? (PARAMETERS[part.slice(1)]?.test(segment) ?? false)
          : part === segment;
      })
    ) {
      return route;
    }
  }

  return undefined;
}

function routeTable(
  entries: [pattern: string, route: Omit<Route, "method">][],
): ReadonlyMap<string, Route> {
  return new Map(
    entries.map(([pattern, route]) => [
      pattern,
      { ...route, method: pattern.split(" ")[0] as Method },
    ]),
  );
}

/**
 * The body a call carries: one JSON object for a `POST` or `PATCH`; for a
 * `DELETE`, one or none; never one for a `GET`. `"refused"` for anything
 * else. Whether there is a body is read from its bytes, never from the
 * stream's presence or `Content-Length`: a runtime may hand over an empty
 * stream with no length for a request that sent nothing.
 */
async function bodyOf(
  request: NextRequest,
  method: Method,
): Promise<Record<string, unknown> | undefined | "refused"> {
  const bytes = await bytesOf(request);

  if (bytes === null) {
    return "refused";
  }

  if (bytes.byteLength === 0) {
    return method === "GET" || method === "DELETE" ? undefined : "refused";
  }

  if (
    method === "GET" ||
    mediaType(request.headers.get("content-type")) !== "application/json"
  ) {
    return "refused";
  }

  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );

    return isRecord(parsed) ? parsed : "refused";
  } catch {
    return "refused";
  }
}

/**
 * The query a route sends on, as `?page=2`, or `""`; null when a parameter
 * it takes is not a whole number. Any other parameter is left behind.
 */
function queryOf(request: NextRequest, route: Route): string | null {
  const sent = new URLSearchParams();

  for (const name of route.query ?? []) {
    const value = request.nextUrl.searchParams.get(name);

    if (value === null) {
      continue;
    }

    if (!WHOLE_NUMBER.test(value)) {
      return null;
    }

    sent.set(name, value);
  }

  const search = sent.toString();

  return search ? `?${search}` : "";
}

/** The identity a session is for: its access token's `sub`. */
function subjectOf(session: StoredSession): string {
  if (session.via === "direct") {
    return session.who.id;
  }

  const sub = decodeClaims(session.at)?.["sub"];

  return typeof sub === "string" ? sub : "";
}

/** The session a signed-in answer delivers to this server, or null when it delivered none. */
function sessionOf(data: Record<string, unknown>): DirectSession | null {
  const at = data["access_token"];
  const rt = data["refresh_token"];
  const identity = data["identity"];

  if (
    typeof at !== "string" ||
    typeof rt !== "string" ||
    !isDirectIdentity(identity)
  ) {
    return null;
  }

  return {
    via: "direct",
    at,
    rt,
    exp: expiryOf({ access_token: at, ...expiresIn(data) }),
    who: identityOf(identity),
  };
}

/** The device a challenge answered with `remember_device` remembered, as this browser's cookie. */
async function rememberedDevice(
  data: Record<string, unknown>,
  config: CanopyNextConfig,
): Promise<CookieWrite | null> {
  const token = data["trusted_device_token"];
  const expiresAt = data["trusted_device_expires_at"];

  if (typeof token !== "string" || typeof expiresAt !== "string") {
    return null;
  }

  const exp = Math.floor(Date.parse(expiresAt) / 1000);

  if (!Number.isFinite(exp) || exp <= nowSec()) {
    return null;
  }

  return deviceWrite({ token, exp }, config);
}

/** A signed-in answer as the browser receives it: the allowed fields, and the identity. */
function signedInView(data: Record<string, unknown>): Record<string, unknown> {
  const view: Record<string, unknown> = {};

  for (const field of SIGNED_IN_FIELDS) {
    if (Object.hasOwn(data, field)) {
      view[field] = data[field];
    }
  }

  view["identity"] = identityOf(data["identity"] as DirectIdentity);

  return view;
}

/** An answer's envelope as the page receives it: `data`, or `items` and `pagination`. */
function envelopeOf(body: unknown): Record<string, unknown> {
  const envelope: Record<string, unknown> = {};

  if (!isRecord(body)) {
    return envelope;
  }

  for (const field of ENVELOPE_FIELDS) {
    if (Object.hasOwn(body, field)) {
      envelope[field] = body[field];
    }
  }

  return envelope;
}

function identityOf(identity: DirectIdentity): DirectIdentity {
  return {
    id: identity.id,
    email: identity.email,
    first_name: identity.first_name,
    last_name: identity.last_name,
  };
}

function expiresIn(data: Record<string, unknown>): { expires_in?: number } {
  const value = data["expires_in"];

  return typeof value === "number" ? { expires_in: value } : {};
}

/**
 * Canopy's refusal, reduced to its code, its message and, when it has one
 * that carries no credential, the `data` a form words the refusal from.
 */
function refusalOf(body: unknown): {
  error: { code: string; message: string; data?: Record<string, unknown> };
} {
  const error = isRecord(body) ? body["error"] : undefined;
  const code = isRecord(error) ? error["code"] : undefined;
  const message = isRecord(error) ? error["message"] : undefined;
  const data = isRecord(error) ? error["data"] : undefined;

  return {
    error: {
      code: typeof code === "string" ? code : "server_error",
      message: typeof message === "string" ? message : "Canopy refused.",
      ...(isRecord(data) && !carriesCredential(data) ? { data } : {}),
    },
  };
}

function refuse(status: number, code: string, message: string): NextResponse {
  return reply(status, { error: { code, message } }, null);
}

/**
 * Every answer of the route: JSON (no body for a `204`), never stored,
 * with `Retry-After` when Canopy sent one.
 */
function reply(
  status: number,
  body: unknown,
  retryAfter: string | null,
): NextResponse {
  const headers = {
    "Cache-Control": "no-store",
    ...(retryAfter && /^\d{1,6}$/.test(retryAfter)
      ? { "Retry-After": retryAfter }
      : {}),
  };

  if (status === 204 || status === 205) {
    return new NextResponse(null, { status, headers });
  }

  return NextResponse.json(body, { status, headers });
}

function withCookies(
  response: NextResponse,
  writes: CookieWrite[],
  config: CanopyNextConfig,
): NextResponse {
  applyCookies(response, writes, config);

  return response;
}

/**
 * Every byte of the body, read to its end, or null once it passes 64 KB
 * (a declared length over it is refused before reading). No stream at all
 * is zero bytes, as is a stream that ends at once.
 */
async function bytesOf(request: NextRequest): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return null;
  }

  if (!request.body) {
    return new Uint8Array(0);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];

  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    size += value.byteLength;

    if (size > MAX_BODY_BYTES) {
      await reader.cancel();

      return null;
    }

    chunks.push(value);
  }

  const bytes = new Uint8Array(size);

  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
}

/**
 * Whether a credential sits anywhere inside `value`, at any depth: a field
 * whose name ends in `token`, whatever its case, that is not a ceremony's
 * handle, or a string shaped like a JWT, under any name.
 */
function carriesCredential(value: unknown): boolean {
  if (typeof value === "string") {
    return JWT.test(value);
  }

  if (Array.isArray(value)) {
    return value.some(carriesCredential);
  }

  if (!isRecord(value)) {
    return false;
  }

  return Object.entries(value).some(
    ([field, inner]) => isCredentialField(field) || carriesCredential(inner),
  );
}

function isCredentialField(field: string): boolean {
  return (
    field.toLowerCase().endsWith("token") && !CEREMONY_TOKEN_FIELDS.has(field)
  );
}

/** Whether a `Set-Cookie` line clears the cookie `name`: empty, or already expired. */
function clearsCookie(line: string, name: string): boolean {
  const [pair = "", ...attributes] = line.split(";");
  const separator = pair.indexOf("=");

  if (separator < 0 || pair.slice(0, separator).trim() !== name) {
    return false;
  }

  if (pair.slice(separator + 1).trim() === "") {
    return true;
  }

  return attributes.some((attribute) => {
    const [key = "", value = ""] = attribute.split("=");
    const field = key.trim().toLowerCase();

    if (field === "max-age") {
      return Number(value.trim()) <= 0;
    }

    if (field === "expires") {
      return Date.parse(value.trim()) <= Date.now();
    }

    return false;
  });
}

function mediaType(value: string | null): string | null {
  return value?.split(";")[0]?.trim().toLowerCase() ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}
