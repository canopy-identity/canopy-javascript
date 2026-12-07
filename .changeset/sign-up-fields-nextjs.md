---
"@canopy-io/nextjs": minor
---

Sign-up fields, with `@canopy-io/browser` 0.8: `<SignInForm>` asks the Environment's own fields at sign-up and when a new person accepts an invitation, and `<AccountForm>`'s Profile tab shows the person's answers beside the name and saves them together from one save bar. Nothing to configure: both forms read the fields from the Environment.

A sign-in that must finish the person's profile now works through the proxy. It shows a **Finish your profile** screen (`onScreenChange` is called with `"finish-profile"`), after any recovery codes that came with it, and the session is sealed into the cookie, and the form goes to `returnTo` or calls `onSignedIn`, only once the answers are saved. The direct route passes the held sign-in's `completion_token` to the page (with `challenge_token` and the other ceremony handles; before, such an answer was refused with `500` `session_not_delivered`), and forwards `POST …/login/profile`, keeping the session it answers with and the device remembered at the second factor, as any sign-in's.
