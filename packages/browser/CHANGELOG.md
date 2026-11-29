# @canopy-io/browser

## 0.6.0

### Minor Changes

- 9893c6f: Adds `mountSignIn(element, options)`, a sign-in and sign-up form drawn inside your own page through the Direct API. It draws the screens the hosted pages draw (sign in, sign up, check your email, verify email, forgot password, reset password, the second-factor challenge, setting up a second factor, and the recovery codes) with their `hp-*` markup (the branding's notice above the card; its footer content, support, terms and privacy links and the attribution mark under it; each hyphenated word of a heading kept on one line), in the Environment's own words and languages (right to left where the language is) and wearing its stylesheet and custom CSS, injected once and removed with the last form. It offers only the sign-in methods the Environment has on, in the hosted page's order, and shows `<canopy-captcha>` where the Environment requires one (load its script on the page). Pass the `CanopyDirectClient` the rest of the app reads the session from as `client`, or `publishableKey` and `baseUrl`; `language`, `initialScreen` (`"sign-in"` or `"sign-up"`), `appearance` (published `--hp-*` tokens set on the form's root), `returnUrl` for social and SSO sign-in, `onSignedIn` and `onScreenChange` are optional. After a sign-in the form calls `onSignedIn` and dispatches `canopy-sign-in:signed-in` from its root, and does not navigate. It finishes a social or SSO return (mount it before calling the client's `start()` on that page; the two share one redemption) and an emailed verification or reset link the page was opened with. The Direct API emails a six-digit code at sign-up, so the check-your-email screen takes the code too. The handle has `ready`, `screen`, `setLanguage()`, `showScreen()` and `unmount()`. The form adds no runtime dependency. `CanopyDirectClient` now exposes the `publishableKey` and `baseUrl` it was created with; nothing else about the client changed.
- 09d63c0: Adds the embedded sign-in form to `@canopy-io/nextjs`, with the session kept on the server. `<SignInForm>` from `@canopy-io/nextjs/client` draws the form in a page of the app; a server component hands it `signInFormProps()`, which returns the publishable key, Canopy's origin and the proxy's route and never a secret. `canopyProxy` answers the form at `/auth/direct` (`routes.direct`): only the Direct API calls the form makes, only from a page whose `Origin` is `CANOPY_APP_URL` (and whose `Sec-Fetch-Site`, when sent, is `same-origin`), only as one JSON object of at most 64 KB. Each is forwarded to Canopy with the configured publishable key and the secret `CANOPY_API_KEY`, the browser's address, user agent and language, and nothing else of the browser's. The access and refresh tokens are sealed into the session cookie and taken out of the answer, so the browser receives who signed in and the next screen; an answer with an access token and no refresh token (a secret key from another Environment) is refused with `500` and sets no cookie. Canopy's cookies are never passed on, every answer is `Cache-Control: no-store`, and a failure to reach Canopy is a `502` in its `{ error }` shape. A remembered device is kept in its own encrypted cookie and sent back on the next sign-in. Refresh and sign-out of such a session go through the Direct API from the proxy; `auth()` verifies its token with the Environment's id as the audience (a Hosted Login session's with the client id, never either for both) and fills `user` from the identity kept in the cookie. `signInPage` sends a signed-out visitor from a protected path to the app's own sign-in page, and `clientAddress` reads the browser's address where `X-Forwarded-For` is not the host's. On a custom auth domain, whose issuer names no Environment, `CANOPY_ENVIRONMENT_ID` (option `environmentId`) gives the Environment's id; it must be a UUID, and the same Environment as an issuer that names one. `CANOPY_CLIENT_ID` and `CANOPY_CLIENT_SECRET` are now required only by Hosted Login, `CANOPY_PUBLISHABLE_KEY` and `CANOPY_API_KEY` only by the form, each naming what needs it when missing. The session cookie now records how the person signed in, so a session sealed by an earlier version reads as signed out.
  
  `createCanopyDirectClient` takes `session: "server"` for a page whose own server keeps the session: a sign-in carries no token, the client reports `signed-in` with the identity, never refreshes, and anything that would need the access token throws `CanopyAuthError` with the code `server_held_session` (`SERVER_HELD_SESSION`). `publicBaseUrl` (default `baseUrl`) is where the browser reaches Canopy itself: the configuration, the form's words and CSS, and the social and SSO starts; `mountSignIn` gives it to `<canopy-captcha>`. With neither option set, nothing changes.

### Patch Changes

- 8abdc13: Adds `createCanopyDirectClient`, a client for a sign-in form your own page draws through Canopy's Direct API with a `web` publishable key, beside the redirect client. Create it with `publishableKey` and `baseUrl` (your custom auth domain's origin, or the path of a same-site proxy). It covers the configuration and the form's words and custom CSS (read with `If-None-Match`, the held copy kept on `304`), sign-in with a password, an emailed code, a passkey or an SSO recovery code, sign-up, the second-factor challenge for each factor, enrolling a first factor during sign-in with its recovery codes, email verification, password reset by link or code, social and SSO sign-in with `handleRedirect()` for the return, refresh and sign-out. Each sign-in step resolves to a typed `SignInStep` (`signed-in`, `mfa-required`, `mfa-enrollment-required` or `verify-email`) a form can draw from alone; a refusal throws `CanopyAuthError` with the API's code.
  
  The access token is held in memory only and the refresh token never reaches the page: the API keeps it in its HttpOnly cookie, and only the calls that set or read that cookie are sent with credentials. `start()` restores a session with one refresh and settles to signed in or signed out; `getAccessToken()` refreshes inside the leeway with one request shared by concurrent callers, and nothing runs on a timer. Permission checks and the organizations list behave as on the redirect client, answered from the token's `permissions` and `org_permissions` when it carries them. Before the first cookie call, a page and a `baseUrl` plainly on different sites are refused with `cross_site_cookie`, whose message names the two fixes. The redirect client's behaviour and types are unchanged; `AccessTokenClaims` is still exported from the package index.

## 0.5.0

### Minor Changes

- 34522a7: `listOrganizations()` and `getOrganizationsState()`: the organizations the signed-in person belongs to, by name, for an organization switcher. Read once and held like a permission answer, until the token is refreshed, the organization changes or the person signs out; a failure is held for 30 seconds or its `Retry-After`.

## 0.4.0

### Minor Changes

- a5b221a: Ready for a framework layer, with a permission client. `start()` takes `{ url, resume }`: a silent resume comes back to the page it left (`returnTo` is the path, query and hash), calls share one run so a framework that runs its effects twice exchanges the code once and never redirects, and `resume: false` finishes a sign-in without sending a public page's visitor to Canopy. `subscribe(listener)` and `getSnapshot()` (`status`, `claims`, `error`) report the session as a stable object replaced only when it changes, for `useSyncExternalStore` and Angular signals. The constructor reads no browser global, so the client can be built during server rendering. `getAccessTokenClaims()` reads the access token's claims (`permissions`, `org_id`, `org_roles`, `org_permissions`, custom claims) for display and gating. `checkPermission(permission, { nodeId })`, `checkPermissions(checks)`, `getPermissionState()` and `listPermissions()` answer what the signed-in person may do: from the token when it can say (an Environment-wide check from `permissions`, a check at the session's organization from `org_permissions`), else from `POST /v1/identity/auth/me/permissions/evaluate`, with the checks of one tick in one request and every answer held until the token is refreshed, the organization changes or the person signs out. `CanopyAuthError` gains `retryAfterSeconds`. Breaking: `start(url)` is now `start({ url })`.

## 0.3.0

### Minor Changes

- a7d473f: Follows Canopy's hosted page languages and safe retries release.
  
  - `@canopy-io/node`: the generated types add `locale` to identities and invitations, `default_language` and `available_languages` to the sign-in settings, the branding `languages`, `default_language`, `page_template` and `page_template_sources`, and the `409` and `503` `Idempotency-Key` answers. A call declared `idempotent` is now also retried on `409 idempotency.request_in_progress`, the answer Canopy gives while an earlier attempt with the same `Idempotency-Key` is still running; `idempotency.outcome_unknown` is never retried.
  - `@canopy-io/browser`: `signIn({ uiLocales })` names the language the hosted pages are shown in, sent as `ui_locales`.
  
  The agent skill says how an application names the hosted pages' language, and how to make a create safe to retry with an `Idempotency-Key`.

## 0.2.1

### Patch Changes

- 206547c: Follows Canopy's November 8 release. Canopy now sends an error `code` on every error, so an authorizer pointed at a Canopy that does not serve an endpoint it reads (`request.not_found`) reports the misconfiguration again instead of denying; `code` is null only for a response that did not come from Canopy's API. The generated types add `invited_by_identity_id` on organization invites and `previous_role_id`, `previous_node_id` and `organization_id` on `assignment.updated`, and bulk rows' `error.code` is a string. `@canopy-io/browser` exports types for the `<canopy-captcha>` element. No caller changes are needed.

## 0.2.0

### Minor Changes

- 1326269: `getClaims<TCustom>()` returns `IdTokenClaims & TCustom`, so the Environment's custom claims marked for the ID token read typed. `IdTokenClaims` now names `amr`, `org_scope` and `custom_claims_overflow`, which the ID token carries, and drops `sid`, which it never did.

## 0.1.0

### Minor Changes

- 0a59da5: First release. `createCanopyBrowserClient` signs a single-page app in through Canopy's hosted login as a public OAuth client: PKCE with no secret, tokens kept in memory, a reload resumed with `prompt=none`, refreshes shared so a rotated token is never presented twice, and a sign-out that ends Canopy's session too. Zero runtime dependencies.
