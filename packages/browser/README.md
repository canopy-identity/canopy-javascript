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

// Once per page load, after the form is mounted: restores a session.
await direct.start();

// Later, to take it out of the page.
form.unmount();
```

The form does not navigate after a sign-in: `onSignedIn` decides what follows. The rest of the app reads the session from the same `direct` client.

## API

**Hosted Login client** (`createCanopyBrowserClient`)

- `start()` finishes a sign-in Canopy has just answered, or resumes the session silently with `prompt=none`, and returns `signed-in`, `signed-out`, `redirecting` or `error`. Call it once per page load; `result.returnTo` is the page the sign-in started on. `start({ resume: false })` never sends the browser to Canopy, for public pages.
- `signIn({ prompt, organization, loginHint, uiLocales, returnTo })` sends the browser to the hosted sign-in.
- `signOut()` revokes the refresh token and ends the session at Canopy too.
- `getAccessToken()` returns a current access token, refreshed first when it is about to expire, or `null` once the session has ended.
- `getClaims()` returns the ID token's claims, for display. `getAccessTokenClaims()` returns the access token's: `permissions`, `org_id`, `org_roles`, `org_permissions` and custom claims. Name custom claims to read them typed: `getClaims<{ plan?: string }>()?.plan`.
- `subscribe(listener)` and `getSnapshot()` let a framework render from the session: `{ status, claims, error }`.

**Direct API client** (`createCanopyDirectClient`)

- `publishableKey` and `baseUrl` are required. `session: "server"` is for a page whose own server keeps the tokens, and `publicBaseUrl` is then where the browser reaches Canopy itself. [`@canopy-io/nextjs`](https://www.npmjs.com/package/@canopy-io/nextjs) sets this up for you.
- `start()` restores the session on a page load and finishes a social or SSO return. With a form on the page, mount the form first: the two share one redemption.
- `getAccessToken()`, `subscribe()` and `signOut()` work as on the Hosted Login client. There is no ID token: `getIdentity()` returns who signed in, `getClaims()` and `getAccessTokenClaims()` both return the access token's claims, and `getSnapshot()` is `{ status, claims, identity, error }`.
- A method for each Direct API step (`signInWithPassword`, `signUp`, `verifyMfaCode` and the rest), for a form of your own.

**Embedded form** (`mountSignIn(element, options)`, from `@canopy-io/browser/sign-in-form`)

- Options: `client`, or `publishableKey` and `baseUrl`; `language`, `initialScreen` (`"sign-in"` or `"sign-up"`), `appearance` (published `--hp-*` tokens), `returnUrl` (where social and SSO sign-in come back to), `onSignedIn` and `onScreenChange`.
- The handle has `ready`, `screen`, `setLanguage()`, `showScreen()` and `unmount()`. After a sign-in the form also dispatches `canopy-sign-in:signed-in` from its root.
- Where the Environment requires CAPTCHA, the form shows `<canopy-captcha>`: load its script from `<publicBaseUrl>/auth/static/canopy-captcha.js`. This package exports its types (`CanopyCaptchaElement` and its events).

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

## Sessions

A Hosted Login session ends a fixed time after sign-in, however often it refreshes: 30 days by default, set per Environment from 1 to 90 days (**Public app session lifetime**). Then `getAccessToken()` returns `null` and `onSessionEnd` is called.

## Errors

- `CanopyAuthError`: Canopy answered with an error. Branch on `code`, such as `login_required`, `invalid_grant`, `state_mismatch`, `request.rate_limited` or `cross_site_cookie` (the Direct API is on another site, so its cookie cannot work). `needsSignIn` tells an expected "sign in again" from a fault, and `retryAfterSeconds` says how long a `429` asks to wait.
- `CanopyConnectionError`: no response could be read. A browser reports a cross-origin refusal the same way as a network failure, so check **Allowed web origins**.

## Learn more

- [Hosted Login for single-page apps](https://canopy-io.com/docs/authentication/hosted-login#single-page-and-mobile-apps)
- [Direct API](https://canopy-io.com/docs/authentication/direct-api)
- [Changelog](./CHANGELOG.md): the package is pre-1.0, so a minor version may carry a breaking change. Read the entry before upgrading.

## License

MIT © Canopy Identity Inc.
