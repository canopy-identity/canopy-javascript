---
"@canopy-io/nextjs": minor
---

`<AccountForm>`, on its own import path, `@canopy-io/nextjs/account-form`, and `accountFormProps()` beside `signInFormProps()`: the embedded account form for the person the session cookie names, through the proxy's direct route, with no token in the browser.

**Breaking:** `signInFormProps()` is now async (`{...await signInFormProps()}`) and its result type, `SignInFormConfig` (now the same type as `EmbeddedFormConfig` and `AccountFormConfig`), adds `identity`: who the session cookie names (`{ id, email, first_name, last_name }`, or `null`), read from the cookie with no request and never a token. `<SignInForm>` hands it to its client, so an invitation knows who is signed in and offers **Sign out**.

The direct route forwards the account form's calls and the sign-in form's invitation and link checks (`invite-info`, `accept-invite`, `verify-email/check`, `verify-email/resend-link`, `reset-password/check`):

- Each call by its method (`GET`, `POST`, `PATCH`, `DELETE`) and path; a path with an id is matched by pattern and the id must be one. Anything else is `404`.
- The same checks on every method: `Sec-Fetch-Site`, when sent, must be `same-origin` and `Origin` must be the app's. A `GET`, which a browser sends without `Origin` on its own site, passes without one only on `Sec-Fetch-Site: same-origin`. A body must be one JSON object of at most 64 KB; a `DELETE` may have none.
- The session's access token goes as `Authorization: Bearer` on the person's own calls (`401` `login_required` without a session) and on `invite-info` and `accept-invite` when there is one. A call refreshes the session first when its token is within a minute of expiring, through the same shared refresh a page request uses. `If-Match` goes on with a profile save, and the sessions page's `page` and `take`.
- The step-up proof is taken out of the step-up answers and kept in the `canopy_step_up` cookie (encrypted, HttpOnly, `SameSite=Strict`, `Secure` over HTTPS, sent only on the direct route, for the proof's remaining life and at most five minutes), sent as `x-mfa-step-up-token` on exactly the routes the API reads it on, and only for the identity that earned it. The page receives `expires_at`. `DELETE …/mfa/step-up` drops it.
- `POST …/logout` ends the session at Canopy and clears the session and step-up cookies, with no redirect. Ending every session clears them the same way, revoking every trusted device (or an answer that clears Canopy's own remembered-device cookie) clears the remembered device, and a new sign-in or a refused refresh drops the step-up proof.
- The account calls serve a session the embedded sign-in form opened. A Hosted Login session is refused with `403` `hosted_session` and nothing is sent to Canopy, and `accountFormProps()` throws `CanopyConfigError` for one: a key added through the form is bound to the app's domain, which the hosted pages' challenge cannot use, so that person's account belongs on Canopy's hosted security page. `signInFormProps()` still names a Hosted Login session's person (from its ID token, when it carries an address), and `invite-info` and `accept-invite` still send its token.
- When Canopy refuses an account call because the session is over (`auth.invalid_token`, `auth.missing_token`, `auth.no_account_context`, `auth.account_deactivated`), the session and step-up cookies are cleared with that answer.
- A refusal now carries its `data` (the invitation's end date, for one) when it holds no credential. An answer that carries a token or a step-up proof anywhere is refused with `500`.
