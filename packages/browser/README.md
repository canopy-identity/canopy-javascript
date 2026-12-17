# @canopy-io/browser

Sign people in to a single-page app with [Canopy](https://canopy-io.com), with no backend and no secret: through Canopy's hosted login, or through Canopy's sign-in form drawn inside your own page.

## Which package

- **A single-page app with no backend:** this package. In React use [`@canopy-io/react`](https://www.npmjs.com/package/@canopy-io/react), and in Angular [`@canopy-io/angular`](https://www.npmjs.com/package/@canopy-io/angular). Both install this one and re-export it.
- **A Next.js app:** [`@canopy-io/nextjs`](https://www.npmjs.com/package/@canopy-io/nextjs), which keeps the session on your server.
- **Any other app with a backend:** [`@canopy-io/node`](https://www.npmjs.com/package/@canopy-io/node) on the server, which signs in as a confidential client so the browser never holds a token.

## Install

```bash
npm install @canopy-io/browser
```

Runs in any browser with the Web Crypto API. ESM and CommonJS, typed, zero runtime dependencies.

## Hosted Login

The person signs in on Canopy's hosted pages and comes back to your app. The app is a **public** OAuth client: it has a `client_id` and nothing else to keep, PKCE binds each sign-in to the browser that started it, and the tokens are kept in memory, out of reach of anything reading `localStorage`.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → OAuth Clients** and register a client with **Client Type** set to **Public**, your callback URL as a redirect URI, and the page `signOut()` lands on as a post-logout redirect URL.
2. Add your app's origin, such as `https://app.example.com`, to the Environment's **Allowed web origins** (**Tenant → Authentication → Allowed URLs**). Without it the browser cannot read Canopy's token responses.

**Example**

```ts
import { createCanopyBrowserClient } from "@canopy-io/browser";

const canopy = createCanopyBrowserClient({
  issuer: "https://auth.canopy-io.com/environments/<environment_id>",
  clientId: "<public client_id>",
  redirectUri: `${location.origin}/callback`,
  postLogoutRedirectUri: `${location.origin}/`,
  onSessionEnd: () => showSignedOut(),
});

// Once per page load.
const result = await canopy.start();

if (result.status === "signed-in") {
  showSignedIn(canopy.getClaims());
} else if (result.status !== "redirecting") {
  showSignedOut();
}

signInButton.onclick = () => canopy.signIn();
signOutButton.onclick = () => canopy.signOut();

// On every call to your API.
const token = await canopy.getAccessToken();
```

## Embedded sign-in form

`mountSignIn` draws Canopy's sign-in and sign-up screens inside an element of your page, through the Direct API: the hosted pages' screens, in the Environment's words, languages and styles, with no redirect.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → Publishable Keys** and create a **Web** key. It is not a secret.
2. Reach the Direct API on your page's own site: a [custom auth domain](https://canopy-io.com/docs/authentication/custom-auth-domain) such as `https://auth.example.com`, or a same-site proxy. The session cookie refreshes only there.
3. Add your app's origin to the Environment's **Allowed web origins** (**Tenant → Authentication → Allowed URLs**).
4. If you offer social or SSO sign-in, add the page that holds the form to the Environment's **Redirect URLs**, on the same tab.

**Example**

```ts
import { createCanopyDirectClient } from "@canopy-io/browser";
import { mountSignIn } from "@canopy-io/browser/sign-in-form";

const direct = createCanopyDirectClient({
  publishableKey: "<web publishable key>",
  baseUrl: "https://auth.example.com",
});

const form = mountSignIn(document.getElementById("sign-in")!, {
  client: direct,
  onSignedIn: () => location.assign("/"),
});

// Once per page load, after the form is mounted: restores the session for
// the app's own reads, and answers a social or SSO return. The form shares
// this one run.
await direct.start();

// Later, to take it out of the page.
form.unmount();
```

The sign-up screen asks what the Environment's `signup_fields` lists, in its order and in the form's language, each field drawn as its kind with its error beside it; a checkbox label's `[words](https://address)` is drawn as a link that opens in a new tab. When a sign-in must finish the person's profile, the form asks for the missing answers before `onSignedIn`, after showing any recovery codes that came with it.

The form does not navigate after a sign-in: `onSignedIn` decides what follows; the form clears what was typed and shows its sign-in screen again until the app replaces the page. The rest of the app reads the session from the same `direct` client.

The form does not depend on the app calling `start()`: while the client's session is still unknown, it calls the shared `start()` itself and draws once the session is known, with no second refresh when the app has called it too. With `session: "server"`, that sends nothing. The app still calls `start()` to get the result of a social or SSO return and to restore the session before its own first read. A form that opens with someone already signed in shows its sign-in screen, offers no passkey from the email field, and calls nothing back.

Pass `organization` (an organization's id) to sign straight into it, by every way in that takes one. As the hosted sign-in page does, the form asks which ways in the typed address's organization allows and offers only those, and where passkey sign-in is on and the browser can, it offers the person's passkeys from the email field. Emails it asks for are written in the language the form is shown in.

**Emailed links.** When the Environment's **Auth email links land on** setting is your app's origin, its verification, password-reset and invitation emails link to `/verify-email`, `/reset-password` and `/accept-invite` there, with the link's `?token=`: mount the form on those pages. The form checks a verification or reset link as it opens, so a spent one says so at once, and offers a new verification link from an expired one. An invitation link opens "Accept your invitation", the screen `accept-invite`: the invited person sets up their account, or confirms it is them with their password or the session they hold with the same `direct` client (the API says whether that session is the invited person's), and is then led to sign in with the address filled in. The success screen says what accepting did: the organization joined and the access it brings, from when, or that the person was already a member.

## Embedded account form

`mountAccount` draws Canopy's account screens inside an element of your page, through the Direct API, for the person signed in there: the hosted security pages, in the Environment's words, languages and styles. It shows what the person may do and nothing else: an action they cannot take is not drawn. Its Profile tab is one form, as on the hosted page: the name, and the Environment's own fields the person may see, a field they may not change shown read-only with the line saying so. It saves them together, at the version it read, from one save bar that counts the unsaved changes and offers **Discard** and **Save**.

The setup is the sign-in form's. If you offer linking social accounts, the page that holds the form must also be one of the Environment's **Redirect URLs**.

```ts
import { createCanopyDirectClient } from "@canopy-io/browser";
import { mountAccount } from "@canopy-io/browser/account-form";

const direct = createCanopyDirectClient({
  publishableKey: "<web publishable key>",
  baseUrl: "https://auth.example.com",
});

const account = mountAccount(document.getElementById("account")!, {
  client: direct,
  onSessionEnded: () => location.assign("/sign-in"),
});

// Once per page load, after the form is mounted: restores the session and
// finishes a social account link the page came back from.
await direct.start();
```

The form reads what each screen needs when it opens, and after each change reads again what changed; it holds no copy of its own and runs no timer. A change that needs the person to prove themselves again asks for it first ("Verify it's you"), with the proofs `getSecurity().step_up_proofs` lists, every time, as the hosted pages do: the form drops the proof when the change is done or the person leaves it, and never carries one from one action to the next. Emails it sends are written in the language the form is shown in. With no session, or once the session ends while it is open (signing out everywhere included), it says so, calls `onSessionEnded` and dispatches `canopy-account:session-ended` from its root; it does not navigate.

## API

**Hosted Login client** (`createCanopyBrowserClient`)

- `start()` finishes a sign-in Canopy has just answered, or resumes the session silently with `prompt=none`, and returns `signed-in`, `signed-out`, `redirecting` or `error`. Call it once per page load; `result.returnTo` is the page the sign-in started on. Only an address at `redirectUri` (its origin and path, with or without a trailing slash) carries Canopy's answer: another OAuth provider's return elsewhere in the app, such as a "Connect Slack" page, is left in the address bar and `start()` goes on as on any page. `start({ resume: false })` never sends the browser to Canopy, for public pages.
- `signIn({ prompt, organization, loginHint, uiLocales, returnTo })` sends the browser to the hosted sign-in. `returnTo` is a path on your app's origin (the `redirectUri`'s), and comes back as one: an address on that origin becomes its path, and an address on another origin, or anything that is not an address on this one (`//host`, `javascript:`), comes back as `/`.
- `signOut()` revokes the refresh token and ends the session at Canopy too. The app's other open tabs signed in as the same person forget their session at once (see [Sessions](#sessions)).
- `getAccessToken()` returns a current access token, refreshed first when it is about to expire, or `null` when nobody is signed in or the session has ended. The session ends when Canopy refuses the refresh (a `4xx` naming why, other than `408` and `429`): then `onSessionEnd` is called once. A refresh that could not finish (no answer, a server fault, a rate limit, a timeout, an answer that is not JSON or carries no access token) keeps the session and throws its error, a `CanopyConnectionError` or a `CanopyAuthError` with its `status` and any `retryAfterSeconds`; the next call tries again. A refresh answered after `signOut()` or a new sign-in keeps nothing and ends nothing, and `onSessionEnd` is not called: `refresh()` rejects with `session_changed`, and `getAccessToken()` waiting on it returns `null` when nobody is signed in, or the new session's token. A code exchange answered after `signOut()` keeps nothing either: its refresh token is revoked and `handleRedirect()` returns an error with `session_changed`.
- `getClaims()` returns the ID token's claims, for display. `getAccessTokenClaims()` returns the access token's: `permissions`, `org_id`, `org_roles`, `org_permissions` and custom claims. Name custom claims to read them typed: `getClaims<{ plan?: string }>()?.plan`.
- `subscribe(listener)` and `getSnapshot()` let a framework render from the session: `{ status, claims, error }`.

**Direct API client** (`createCanopyDirectClient`)

- `publishableKey` and `baseUrl` are required. `session: "server"` is for a page whose own server keeps the tokens and the step-up proof, and `publicBaseUrl` is then where the browser reaches Canopy itself; `identity` (`{ id, email, first_name, last_name }`, no token) is who that server's session names as the page is drawn, so the client starts signed in as them. [`@canopy-io/nextjs`](https://www.npmjs.com/package/@canopy-io/nextjs) sets this up for you.
- `start()` restores the session on a page load and finishes a social or SSO return. `returnTo` comes back as a path on the `returnUrl`'s origin, as on the Hosted Login client: another origin's address comes back as `/`. Calls share one run, so the form on the page (which calls it too while the session is unknown) and the app never restore twice. With a form on the page, mount the form first: the two share one redemption. A return this browser did not start answers `state_mismatch`, and the session is restored as on any page load, so a crafted link cannot make the page look signed out. An `error` with a `state` is a return only when this browser holds a request for that `state`: another OAuth provider's refusal elsewhere in the app, such as `?error=access_denied&state=…` on a "Connect Slack" page, is left in the address bar, and `start()` restores the session as on any page. `isReturn(url)` answers by the same rule, and the embedded forms use it.
- `getAccessToken()`, `subscribe()` and `signOut()` work as on the Hosted Login client. With `session: "server"`, `signOut()` asks that server to end the session (`POST <baseUrl>/v1/identity/auth/logout`) and `getAccessToken()` throws `server_held_session`; an account call with nobody signed in is refused with `login_required` and sends nothing. In either mode, an account call refused because the session is over (`login_required`, `auth.invalid_token`, `auth.missing_token`, `auth.no_account_context`, `auth.account_deactivated`) ends the session in the client, as a refused refresh does: memory and the step-up proof are dropped and `onSessionEnd` is called once. The call is not retried: the token is refreshed before a call when it is within `refreshLeewaySeconds` of expiring. A sign-in, an organization switch or a step-up that answers after the session ended (a sign-out, every session revoked, a refused refresh) is not kept: it is refused with `session_changed`, the client stays signed out, and a session the late sign-in opened is signed out with one `logout` call. There is no ID token: `getIdentity()` returns who signed in, `getClaims()` and `getAccessTokenClaims()` both return the access token's claims, and `getSnapshot()` is `{ status, claims, identity, error }`.
- A method for each Direct API step (`signInWithPassword`, `signUp`, `verifyMfaCode` and the rest), for a form of your own.
- **Sign-up fields.** `getConfig().signup_fields` is what the Environment asks at sign-up, in order: the built-in `first_name`, `last_name`, `email` and `password` where it holds them, and its own fields (`short_text`, `long_text`, `number`, `dropdown`, `checkbox`). `signUp({ email, password, firstName, lastName, profile })` sends a name only where the list holds it, and the answers to its own fields in `profile`, by key. A refusal is `400 auth.signup_fields_invalid` (`SIGNUP_FIELDS_INVALID`); `signupFieldProblems(error)` returns each refused field with its code (`required`, `too_long`, `too_high`, `not_a_choice`, `pattern` and the rest), to show beside it.
- **Finishing a profile.** When the list asks for something a person signing in has not answered, any way in (a second factor included) answers `{ status: "profile-completion-required", completionToken, fields, expiresAt, identity, recoveryCodes }` and opens no session. Ask exactly `fields`, then `completeProfile({ completionToken, firstName, lastName, profile })`, which answers like a sign-in step, `deviceRemembered` included. A refused answer leaves the sign-in held: send again with the same token. After `expiresAt`, or once used, the token is refused with `401 auth.profile_completion_invalid`: the person signs in again. Show `recoveryCodes` when present: they are the only copy.
- The browser is sent only to an `https:` address, or to `http:` on `localhost`, `127.0.0.1` or `[::1]` for local development: a social or SSO start, and a link's provider page, anywhere else is refused with `insecure_redirect` and the page stays where it is. An id or a provider put into a request's path (`revokeSession`, `removeMfaFactor`, `revokeTrustedDevice`, `unlinkSocialAccount`, `linkSocialAccount`, `signInWithSocial`, `signInWithSso`) that is empty, `.` or `..`, or holds a slash or a backslash, throws a `TypeError` and sends nothing.

A form of your own that asks the Environment's fields, and finishes a sign-in held for them:

```ts
import {
  signupFieldProblems,
  type CanopyDirectClient,
  type SignInStep,
  type SignupAnswers,
} from "@canopy-io/browser";

async function signIn(
  direct: CanopyDirectClient,
  email: string,
  password: string,
  askFor: (
    step: SignInStep & { status: "profile-completion-required" },
  ) => Promise<SignupAnswers>,
): Promise<SignInStep> {
  let step = await direct.signInWithPassword({ email, password });

  while (step.status === "profile-completion-required") {
    // Ask step.fields, only the ones owed (after showing step.recoveryCodes, when present).
    const answers = await askFor(step);

    try {
      step = await direct.completeProfile({
        completionToken: step.completionToken,
        profile: answers,
      });
    } catch (caught) {
      // A refused answer leaves the sign-in held: show each beside its field, and ask again.
      if (signupFieldProblems(caught).length === 0) {
        throw caught;
      }
    }
  }

  return step;
}
```

**Embedded form** (`mountSignIn(element, options)`, from `@canopy-io/browser/sign-in-form`)

The options (`MountSignInOptions`):

| Option           | Type                                 | Required                                            | Default                                                                             | Description                                                                                                                                     |
| ---------------- | ------------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `client`         | `CanopyDirectClient`                 | Either `client`, or `publishableKey` with `baseUrl` | A client created from `publishableKey` and `baseUrl`                                | The Direct API client the form signs in with. Pass the one the rest of the app reads the session from.                                          |
| `publishableKey` | `string`                             | With `baseUrl`, when there is no `client`           | None                                                                                | The Environment's `web` publishable key.                                                                                                        |
| `baseUrl`        | `string`                             | With `publishableKey`, when there is no `client`    | None                                                                                | Where the Direct API is (see `createCanopyDirectClient`).                                                                                       |
| `language`       | `string`                             | No                                                  | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it.                                                                                           |
| `initialScreen`  | `"sign-in" \| "sign-up"`             | No                                                  | `"sign-in"`                                                                         | Open on signing in or on signing up.                                                                                                            |
| `organization`   | `string`                             | No                                                  | None                                                                                | An organization's id to sign straight into, on every way in that takes one: password, emailed code, passkey, social and SSO.                    |
| `appearance`     | ``Record<`--hp-${string}`, string>`` | No                                                  | None: the Environment's own look                                                    | Published tokens set on the form's root, such as `{ "--hp-button-radius": "999px" }`. A name that is not an `--hp-` token throws a `TypeError`. |
| `returnUrl`      | `string`                             | No                                                  | This page, without its query                                                        | Where a social or SSO sign-in comes back to: one of the Environment's **Redirect URLs**.                                                        |
| `onSignedIn`     | `(step: SignedInStep) => void`       | No                                                  | None                                                                                | Someone signed in. The form does not navigate; the app decides what follows. `step.recoveryCodes` is always `null`: the form has shown them.    |
| `onScreenChange` | `(screen: SignInScreen) => void`     | No                                                  | None                                                                                | The form moved to another screen.                                                                                                               |

Without a `client`, or a `publishableKey` and a `baseUrl`, `mountSignIn` throws a `TypeError`. `SignInScreen` names each screen as its hosted page is: `login`, `register`, `verify-first`, `verify-email`, `forgot-password`, `reset-password`, `mfa-challenge`, `mfa-enroll`, `mfa-enrollment-codes`, `finish-profile` or `accept-invite`.

The handle `mountSignIn` returns (`SignInFormHandle`):

| Member                  | Type                                       | Description                                                                                   |
| ----------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `ready`                 | `Promise<void>`                            | Settles once the first screen, or the failure to load one, is drawn.                          |
| `screen`                | `SignInScreen \| null`                     | The screen shown now, or `null` while loading or after a failed load. Read-only.              |
| `setLanguage(language)` | `(language: string) => Promise<void>`      | Shows the form in another language the Environment offers, where it stands.                   |
| `showScreen(screen)`    | `(screen: "sign-in" \| "sign-up") => void` | Starts over on signing in or on signing up. Before the first screen is drawn it does nothing. |
| `unmount()`             | `() => void`                               | Takes the form out of the page, with everything it added.                                     |

The event the form dispatches from its root:

| Event                      | Constant          | Detail         | Description                                                                                                                                                           |
| -------------------------- | ----------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `canopy-sign-in:signed-in` | `SIGNED_IN_EVENT` | `SignedInStep` | Someone signed in, after `onSignedIn` is called. It bubbles, and is `composed`, so it leaves a shadow root. It carries no recovery codes (`recoveryCodes` is `null`). |

- Where the Environment requires CAPTCHA, the form shows `<canopy-captcha>`: load its script from `<publicBaseUrl>/auth/static/canopy-captcha.js`. This package exports its types (`CanopyCaptchaElement` and its events).

**Embedded account form** (`mountAccount(element, options)`, from `@canopy-io/browser/account-form`)

The options (`MountAccountOptions`):

| Option           | Type                                   | Required                                            | Default                                                                             | Description                                                                                                                                                 |
| ---------------- | -------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client`         | `CanopyDirectClient`                   | Either `client`, or `publishableKey` with `baseUrl` | A client created from `publishableKey` and `baseUrl`                                | The Direct API client the person is signed in with. Pass the one the rest of the app reads the session from.                                                |
| `publishableKey` | `string`                               | With `baseUrl`, when there is no `client`           | None                                                                                | The Environment's `web` publishable key.                                                                                                                    |
| `baseUrl`        | `string`                               | With `publishableKey`, when there is no `client`    | None                                                                                | Where the Direct API is (see `createCanopyDirectClient`).                                                                                                   |
| `language`       | `string`                               | No                                                  | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it. Emails the form sends are written in the language shown.                                              |
| `initialScreen`  | `"security" \| "profile"`              | No                                                  | `"security"`                                                                        | Open on the security settings or on the profile.                                                                                                            |
| `appearance`     | ``Record<`--hp-${string}`, string>``   | No                                                  | None: the Environment's own look                                                    | Published tokens set on the form's root, such as `{ "--hp-button-radius": "999px" }`. A name that is not an `--hp-` token throws a `TypeError`.             |
| `returnUrl`      | `string`                               | No                                                  | This page, without its query                                                        | Where linking a social account comes back to: one of the Environment's **Redirect URLs**.                                                                   |
| `onSessionEnded` | `(ended: AccountSessionEnded) => void` | No                                                  | None                                                                                | There is no session, or it ended while the form was open. `ended.reason` is `"ended"` or `"signed-out-everywhere"`. The form says so and does not navigate. |
| `onScreenChange` | `(screen: AccountScreen) => void`      | No                                                  | None                                                                                | The form moved to another screen.                                                                                                                           |

Without a `client`, or a `publishableKey` and a `baseUrl`, `mountAccount` throws a `TypeError`. `AccountScreen` is one of `security`, `profile`, `change-password`, `set-password`, `change-email`, `confirm-email`, `link-account`, `unlink-account`, `verify`, `add-method`, `add-authenticator`, `add-security-key`, `add-passkey`, `recovery-codes`, `remove-method`, `regenerate-codes`, `sign-out-everywhere`, `stop-trusting-devices`, `session-ended` or `signed-out-everywhere`.

The handle `mountAccount` returns (`AccountFormHandle`):

| Member                  | Type                                        | Description                                                                                                                                             |
| ----------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                 | `Promise<void>`                             | Settles once the first screen, or the failure to load one, is drawn.                                                                                    |
| `screen`                | `AccountScreen \| null`                     | The screen shown now, or `null` while loading or after a failed load. Read-only.                                                                        |
| `setLanguage(language)` | `(language: string) => Promise<void>`       | Shows the form in another language the Environment offers, where it stands.                                                                             |
| `showScreen(screen)`    | `(screen: "security" \| "profile") => void` | Goes to the security settings or the profile, read afresh. Before the first screen is drawn, or once the session has ended, it does nothing.            |
| `unmount()`             | `() => void`                                | Takes the form out of the page, with everything it added, and drops the step-up proof (`clearStepUp()`), so one earned in the form does not outlive it. |

The event the form dispatches from its root:

| Event                          | Constant              | Detail                | Description                                                                                                                    |
| ------------------------------ | --------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `canopy-account:session-ended` | `SESSION_ENDED_EVENT` | `AccountSessionEnded` | There is no session, or it ended, after `onSessionEnded` is called. It bubbles, and is `composed`, so it leaves a shadow root. |

## Permissions

Both clients answer what the signed-in person may do, to decide what a page shows.

```ts
const [canEdit, canExport] = await Promise.all([
  canopy.checkPermission("deals.update", { nodeId: team.id }),
  canopy.checkPermission("deals.export"),
]);

// Without waiting: `loading`, `allowed`, `denied` or `error`.
canopy.getPermissionState("deals.update", { nodeId: team.id });
```

- `checkPermission(permission, { nodeId })` answers whether the person holds `permission` at `nodeId` (walking its ancestors), or anywhere in the Environment without one. `checkPermissions(checks)` asks several, and `listPermissions()` returns every key the person holds.
- `listOrganizations()` returns the organizations the person belongs to, by name, for a switcher. `getOrganizationsState()` reads it without asking.

**What a check costs.** A check with no node is answered from the token's `permissions` claim, and a check at the session's organization from `org_permissions`, with no request, whenever the token carries them. A Hosted Login token carries them with the `permissions` scope, which an OAuth client accepts only when registered with it (a client with the default scopes refuses it with `invalid_scope`); a Direct API token carries them when the Environment turns on `direct_api_permissions_claim_enabled`. Other checks go to Canopy, all those made in the same tick in one request. Answers are held until the access token is refreshed (about 15 minutes), the organization changes or the person signs out. A failed check is held for 30 seconds, or as long as `Retry-After` says.

These checks decide what a page shows. Your API still verifies the access token (`TokenVerifier` in `@canopy-io/node`, with `audience` set to the public `client_id` for Hosted Login, or to the Environment's id for the Direct API) and authorizes every request it receives.

## Account screens

The Direct API client manages the signed-in person's own account, for an app that draws its own account pages. Each method sends one request (a passkey sends two: its options, then its answer) and holds nothing but the step-up proof. Answers are the API's own shapes, typed by this package (`AccountProfile`, `AccountSecurity`, `AccountSessionsPage`, `AccountFactor` and the rest).

```ts
const security = await direct.getSecurity();

// A change that needs re-verification: step up first, then make it.
await direct.stepUpWithTotp(code);
await direct.regenerateRecoveryCodes();
```

- **Profile:** `getProfile()`, whose `profile` holds the person's answers to the Environment's own sign-up fields by key, and `updateProfile({ firstName, lastName, profile, version })` with the `version` the profile carried, sent as `If-Match` and refused with `409 version_mismatch` when someone saved since. Every part but `version` is optional: send the names only where they may change (`name_managed` false), and in `profile` only the fields the person may change (`person_can_edit`), `null` taking an answer away. A refused answer is `400 auth.signup_fields_invalid`, read with `signupFieldProblems(error)`. The identity the client holds follows the profile either call answers with, so `getIdentity()` and the session snapshot show a new name, or a new address after an email change, with no request of their own.
- **Password and email:** `changePassword({ currentPassword, newPassword })`, `setPassword(newPassword)` for a person with none, `requestEmailChange({ newEmail, currentPassword })` and `confirmEmailChange(code)`.
- **Sessions:** `listSessions({ page, take })`, `revokeSession(id)`, `revokeOtherSessions()` and `revokeAllSessions()`, each covering the person's sessions in this Environment; their sessions in the Account's other Environments go on. Ending every session ends this one too: the API clears this browser's refresh cookie, memory is cleared and `onSessionEnd` is called with the code `session_revoked`.
- **Second factors:** `listMfaFactors()`, `startTotpEnrollment()` then `verifyTotpEnrollment({ enrollmentToken, code, label })`, `addSecurityKey({ label })`, `addSignInPasskey({ label })`, `removeMfaFactor(id)` and `regenerateRecoveryCodes()`. A first second factor answers with recovery codes: show them once.
- **Trusted devices:** `listTrustedDevices()`, `revokeTrustedDevice(id)` and `revokeAllTrustedDevices()`, each covering the devices remembered for this Environment.
- **What the screen may offer:** `getSecurity()` names the second factors the person can add, whether they can set or change a password or the email, the step-up proofs they can give in the order to offer them, and the providers they can link.
- **Linked accounts:** `listLinkedAccounts()`, `linkSocialAccount(provider, { returnUrl, returnTo, currentPassword })` and `unlinkSocialAccount(id, { currentPassword })`. Linking sends the browser to the provider and back to `returnUrl`, one of the Environment's **Redirect URLs**, with a single-use `link_code` (or an `error`) and the `state` this browser sent. Nothing is linked yet: `start()` checks `state` as it does a sign-in's (a return this browser did not start is refused with `state_mismatch` and the code is sent nowhere), takes the return out of the address bar, restores the session as on any page load, and then claims the code for the person signed in (`POST social-links/complete`, through the page's server with `session: "server"`), so a link finishes only for the person who started it. It answers `{ status: "linked", provider, returnTo }`, or `{ status: "error", error, returnTo, provider }` with Canopy's refusal (`social.link_code_invalid`, `social.link_code_not_yours`, `social.link_taken`, `social.provider_already_linked` and the rest), the `error` the return carried, or `login_required` when nobody is signed in any more, which sends nothing. `handleRedirect()` does the same, restoring the session first only when none is in memory.
- **Invitations:** `getInvitation(token)`, whose `signup_fields` is what accepting an `activate` invitation asks, and `acceptInvitation({ token, firstName, lastName, profile, password })`. While the invited person is signed in here, their session proves who they are and no password is needed.
- **Emailed links:** `checkEmailVerificationLink(token)` and `checkPasswordResetLink(token)` say what a link would do without spending it, and `resendVerificationLink(token)` mails a new one in place of an expired one.
- **Organizations:** `switchOrganization(id)` moves the session into another of the person's organizations and answers like a sign-in step, a second factor included.

**The step-up proof.** Changing a password, the email, a factor, the recovery codes or a linked account asks the person to prove themselves again first. `stepUpWithTotp`, `stepUpWithRecoveryCode`, `stepUpWithPassword`, `stepUpWithEmailCode` (after `sendStepUpEmailCode`) and `stepUpWithPasskey` each answer with `expires_at`, and `getSecurity().step_up_proofs` says which to offer. The client holds the proof in memory only, never in `sessionStorage` or `localStorage`, and sends it as `x-mfa-step-up-token` on exactly the calls the API reads it on. It checks the expiry when a call is made, with no timer, and drops the proof once it has expired, on sign-out, whenever the session ends, changes organization or, on a refresh, names another person, and when a step-up answers after the session it was given in ended or changed (refused with `session_changed`; with `session: "server"`, your server is asked to drop the copy it kept, and if that request cannot be sent, the next call that would carry a proof asks again first). `hasStepUp()` says whether one is held, and `clearStepUp()` drops it, sending nothing, so the next call that needs one asks again. A call made without one is refused with the API's code: step up and call again.

With `session: "server"`, your server keeps the proof and adds it to the calls that read it; the step-up answers carry only `expires_at`, which is all the client holds, so `hasStepUp()` still answers. `clearStepUp()` then also asks your server to drop its copy (`DELETE <baseUrl>/v1/identity/auth/mfa/step-up`, one request, and only while a proof stands), and a later call that needs a proof waits for that first.

With `session: "server"`, these calls go to `baseUrl`, your server, with no token, as the sign-in calls do; your server adds the person's token. The calls that send an email take a `language`, the one your form is shown in: `signUp`, `requestEmailCode`, `resendVerificationEmail`, `requestPasswordReset`, `requestPasswordResetCode`, `sendMfaEmailCode` and `resendVerificationLink` when signing in, and `requestEmailChange`, `sendStepUpEmailCode`, `verifyTotpEnrollment`, `addSecurityKey`, `addSignInPasskey`, `removeMfaFactor`, `regenerateRecoveryCodes` and `acceptInvitation` on the account. The email is written in it when the Environment offers that language, as on the hosted pages. `signInWithSocial` and `signInWithSso` take a `language` too: a person their sign-in creates keeps it as their own language when the Environment offers it, as `signUp` does, and someone who already exists keeps theirs. The embedded sign-in form sends the language it is shown in. With `session: "server"`, these two still send the browser straight to Canopy, `language` with it. `signInWithEmailCode`, `signInWithSocial` and `signInWithSso` take an `organization` to start the session in.

## Sessions

A Hosted Login session ends a fixed time after sign-in, however often it refreshes: 30 days by default, set per Environment from 1 to 90 days (**Public app session lifetime**). Then `getAccessToken()` returns `null` and `onSessionEnd` is called.

Signing out in one tab signs the person out in the app's other open tabs, with either client. `signOut()` tells them over a `BroadcastChannel` named for the client (the issuer and client id, or the publishable key), naming only the person who signed out and never a token. A tab signed in as that person forgets its session at once, as a session that ended on its own: `getAccessToken()` returns `null`, subscribers are told, and `onSessionEnd` is called with `login_required`. It sends no request and goes nowhere. A tab holding another person's session, or none, is left as it is. Switching organization, or a refresh that fails, is not a sign-out and tells no other tab. The channel is open only while a tab holds a session, and is closed on `pagehide`, so a page can still enter the back/forward cache; a page restored from that cache refreshes once to find out whether its session ended while it was away. A session your server holds (`session: "server"`) is not checked that way, since the client never refreshes it: it learns on its next account call. Where `BroadcastChannel` is missing, each tab finds out when its next refresh is refused.

## Errors

- `CanopyAuthError`: Canopy answered with an error. Branch on `code`, such as `login_required`, `invalid_grant`, `state_mismatch`, `request.rate_limited`, `cross_site_cookie` (the Direct API is on another site, so its cookie cannot work), `session_changed` (an answer arrived after its session ended or was replaced, and was not kept) or `insecure_redirect` (the browser was not sent to an address that is neither https nor local). `needsSignIn` tells an expected "sign in again" from a fault, `retryAfterSeconds` says how long a `429` asks to wait, and `correlationId` is the id Canopy logged the request under (quote it to Canopy's support).
- `CanopyConnectionError`: no response could be read. A browser reports a cross-origin refusal the same way as a network failure, so check **Allowed web origins**.

## Learn more

- [Hosted Login for single-page apps](https://canopy-io.com/docs/authentication/hosted-login#single-page-and-mobile-apps)
- [Direct API](https://canopy-io.com/docs/authentication/direct-api)

## License

MIT © Canopy IO
