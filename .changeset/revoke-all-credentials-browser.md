---
"@canopy-io/browser": patch
---

Signing out everywhere with the Direct API client (`revokeAllSessions()`) now clears the browser's refresh cookie. The API answers the call by clearing that cookie, but the client sent the call without credentials, and a browser ignores the cookies of an answer to such a request, so after signing out everywhere the browser kept a refresh cookie that no longer worked. The call is now sent with credentials, as sign-out and refresh are: the browser applies the cleared cookie, and nothing is left to restore a session from. The session still ends in the client as before (memory is cleared and `onSessionEnd` is called with `session_revoked`), and nothing a caller writes or receives changes.
