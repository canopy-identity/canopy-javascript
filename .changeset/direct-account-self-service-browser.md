---
"@canopy-io/browser": minor
---

The Direct API client manages the signed-in person's own account, for an app that draws its own account screens. New methods read and rename the profile (`getProfile`, `updateProfile` with the profile's `version` as `If-Match`), change or set the password, change the email by code, list and end sessions (`listSessions`, `revokeSession`, `revokeOtherSessions`, `revokeAllSessions`), list, add and remove second factors (`startTotpEnrollment`, `verifyTotpEnrollment`, `addSecurityKey`, `addSignInPasskey`, `removeMfaFactor`), get new recovery codes, list and stop trusting devices, read what the account screen may offer (`getSecurity`), list, link and unlink social accounts, read and accept invitations, check an emailed verification or reset link without spending it, ask for a new verification link, and switch organization.

A step-up (`stepUpWithTotp`, `stepUpWithRecoveryCode`, `stepUpWithPassword`, `stepUpWithEmailCode` after `sendStepUpEmailCode`, `stepUpWithPasskey`) is held in the client's memory until its expiry, never in storage, and sent as `x-mfa-step-up-token` on exactly the calls the API reads it on. It is dropped once it expires, on sign-out, and whenever the session ends or changes. `revokeAllSessions` ends this session too and calls `onSessionEnd` with the code `session_revoked`.

`start()` and `handleRedirect()` recognise the return from linking a social account: they answer `{ status: "linked", provider }`, or `error`, after checking `state` as for a sign-in. `start()` then restores the session as on any page load.

The identity the client holds follows the profile `getProfile` and `updateProfile` answer with, so `getIdentity()` and the snapshot show a rename, or the new address after an email change, with no request of their own.

`signInWithEmailCode`, `signInWithSocial` and `signInWithSso` take `organization`, and the calls that send an email take `language`: `signUp`, `requestEmailCode`, `resendVerificationEmail`, `requestPasswordReset`, `requestPasswordResetCode`, `sendMfaEmailCode` and the new `resendVerificationLink`, `requestEmailChange`, `sendStepUpEmailCode`, `verifyTotpEnrollment`, `addSecurityKey`, `addSignInPasskey`, `removeMfaFactor`, `regenerateRecoveryCodes` and `acceptInvitation`. With `session: "server"`, the account calls go to `baseUrl` with no token, as the sign-in calls do.
