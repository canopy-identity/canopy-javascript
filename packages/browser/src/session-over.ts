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
 * The code of the refusal for an answer that arrived after the session it
 * was asked in had ended or become another person's: a sign-in or an
 * organization switch answered after a sign-out, or a step-up answered
 * after the session it was given in ended. The answer is not kept.
 */
export const SESSION_CHANGED = "session_changed";
