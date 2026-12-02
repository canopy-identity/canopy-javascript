---
"@canopy-io/browser": minor
---

A Direct API client whose session the page's own server holds (`session: "server"`) now works for the account form and the sign-in form's invitation screen:

- `identity` (`{ id, email, first_name, last_name }`, no token) is who that server's session names as the page is drawn. The client starts signed in as them, so `start()` settles signed in and the forms know who they are for, with nothing sent. It is refused without `session: "server"`.
- `signOut()` no longer throws `server_held_session`: it sends the sign-out to the page's server (`POST <baseUrl>/v1/identity/auth/logout`), which ends the session and clears its cookies.
- The page's server keeps the step-up proof. A step-up answers with `expires_at` alone, which the client holds, so `hasStepUp()` still answers; an answer that carries the proof is refused with `server_error`. The client never sends `x-mfa-step-up-token` itself. `clearStepUp()` also asks that server to drop its copy (`DELETE <baseUrl>/v1/identity/auth/mfa/step-up`), with one request and only while a proof stands, and a call that needs a proof waits for that request first.

With nobody signed in on the page's server, an account call is refused with `login_required` and sends nothing, so the account form opens on "session ended" with no reads. In either mode, an account call refused because the session is over (`login_required`, `auth.invalid_token`, `auth.missing_token`, `auth.no_account_context`, `auth.account_deactivated`) ends the session in the client, as a refused refresh does: memory and the step-up proof are dropped, the snapshot is signed out, `onSessionEnd` is called once, and later calls send nothing. A browser-held session no longer keeps a token Canopy has just refused until a refresh fails. The account form treats the same codes as the session having ended.

The sign-in form's invitation screen offers **Sign out** to someone signed in as another person whichever side holds the session, in place of the line telling them to sign out elsewhere and reopen the link.
