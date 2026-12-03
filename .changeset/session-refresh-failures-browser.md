---
"@canopy-io/browser": patch
---

A refresh ends the session only when Canopy refuses it, in the Hosted Login client and the Direct API client alike. A `4xx` answer naming why (other than `408` and `429`) ends it in memory and calls `onSessionEnd` once, as before. A server fault, a rate limit, a timeout, an answer that is not JSON and no answer at all now keep the session: `refresh()` and `getAccessToken()` throw the error (a `CanopyAuthError` with its status, or a `CanopyConnectionError`), and the next call tries the refresh again. `getAccessToken()` returns `null` only when nobody is signed in or the session has ended. In an Angular app, `canopyAuthInterceptor` therefore fails the request when a refresh could not finish, instead of sending it without a token.

- An error from the token or revocation endpoint always has a string `code`: the OAuth `error`, or Canopy's `error.code` (with `error.message` as the description and `error.data` as `data`) when the request was turned away before the endpoint answered, else `server_error`. `retryAfterSeconds` is read from `Retry-After`.
- An answer whose body is not JSON, from the token endpoint, the Direct API or the permission and organization reads, is a `CanopyAuthError` `server_error` with its status when it is a failure, and a `CanopyConnectionError` when it is a success, never a `SyntaxError`.
- The Direct API client's `start()` answers `signed-out` at page load only when Canopy refuses the restore: one that could not finish (a server fault, a rate limit, a timeout, an answer that is not JSON) rejects with its error, as no answer at all always has, so a brief fault is never reported as signed out and the next `start()` tries again.
- A Hosted Login session that holds no refresh token ends, and says so through `onSessionEnd`, when a refresh is asked for, instead of staying signed in with no access token.
- `handleRedirect()` on an address that carries no answer keeps a session the client holds and returns `signed-in`, instead of reporting the page signed out.
