import { CanopyAuthError } from "./errors.js";

/**
 * The refusals that mean the session itself is over, not that the call was
 * wrong: what Canopy's identity guard answers on the signed-in person's own
 * routes for an access token that no longer holds (`auth.invalid_token`: a
 * bad or expired token, or a deleted Account; `auth.missing_token`;
 * `auth.no_account_context`: a token naming no Environment) and for an
 * identity no longer active in the Environment (`auth.account_deactivated`),
 * and what the page's own server answers when it holds no session
 * (`login_required`). A wrong password or a missing step-up is refused
 * with other codes, and ends nothing.
 */
export const SESSION_OVER_CODES: ReadonlySet<string> = new Set([
  "login_required",
  "auth.invalid_token",
  "auth.missing_token",
  "auth.no_account_context",
  "auth.account_deactivated",
]);

/**
 * Whether a failed refresh means the session is over: Canopy answered and
 * refused it, a `4xx` naming why other than `408` and `429`. A server fault,
 * a rate limit, a timeout, an answer that could not be read (`server_error`),
 * no answer at all, and a refusal the client made before sending anything
 * pass: the refresh still stands to be tried again.
 */
export function refreshEndsSession(caught: unknown): caught is CanopyAuthError {
  if (!(caught instanceof CanopyAuthError)) {
    return false;
  }

  const status = caught.status;

  return (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429 &&
    caught.code !== "server_error"
  );
}

/**
 * The code of the refusal for an answer that arrived after the session it
 * was asked in had ended or become another person's: a sign-in or an
 * organization switch answered after a sign-out, or a step-up answered
 * after the session it was given in ended. The answer is not kept.
 */
export const SESSION_CHANGED = "session_changed";
