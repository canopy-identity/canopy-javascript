---
"@canopy-io/browser": patch
---

A refresh answered after the session it was asked for has ended or been replaced keeps nothing, in the Hosted Login client and the Direct API client alike. When `signOut()` or a new sign-in runs while a refresh is on its way, the refresh's answer, a success or a refusal, no longer signs the person back in, no longer replaces the new session, and no longer calls `onSessionEnd` after a deliberate sign-out: `refresh()` rejects with a `CanopyAuthError` whose `code` is `session_changed`. `getAccessToken()` waiting on that refresh returns `null` when nobody is signed in afterwards, and the new session's access token when a new sign-in replaced the session.

- A successful token answer without an access token is an answer that could not be read, as a successful answer that is not JSON is: a refresh rejects with a `CanopyConnectionError`, keeps the session, and is tried again on the next call, and a code exchange rejects with a `CanopyConnectionError` and signs nobody in. Before, the session was kept with no access token and reported signed in.
- In the Hosted Login client, a code exchange answered after `signOut()` no longer signs the person back in: nothing is kept, its refresh token is revoked, and `handleRedirect()` returns `{ status: "error" }` with the code `session_changed`, as the Direct API client reports a late sign-in.
- The Hosted Login client's `signOut()` revokes the refresh token held when it signs out, the rotated one when a refresh finished just before, rather than the one it held when it was called.
