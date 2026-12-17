# @canopy-io/nextjs

Sign people in to a Next.js app with [Canopy](https://canopy-io.com), on your own server: through Canopy's hosted login, or through Canopy's sign-in form drawn inside a page of your app. Decide what each page shows from the person's permissions before anything renders.

## Which package

- **A Next.js App Router app:** this package. The session lives in an encrypted, HttpOnly cookie that only your server can read, so a page arrives already signed in and a protected route turns a signed-out visitor away before any HTML is sent. Token verification and permission checks are [`@canopy-io/node`](https://www.npmjs.com/package/@canopy-io/node)'s; this package connects them to Next.js.
- **A React single-page app with no backend:** [`@canopy-io/react`](https://www.npmjs.com/package/@canopy-io/react).
- **Any other app with a backend:** [`@canopy-io/node`](https://www.npmjs.com/package/@canopy-io/node).

## Install

```bash
npm install @canopy-io/nextjs
```

Next.js 15.5 or 16, App Router, on the Node.js runtime. `@canopy-io/node`, `@canopy-io/react` and `@canopy-io/browser` come with it.

## Hosted Login

The person signs in on Canopy's hosted pages and comes back to your app, whose server signs in as a **confidential** OAuth client.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → OAuth Clients** and register a client with **Client Type** set to **Confidential**. Add `https://app.example.com/auth/callback` as a redirect URI, and the page sign-out lands on (`https://app.example.com/` by default) as a post-logout redirect URL.
2. Set these environment variables on the server:

```bash
CANOPY_ISSUER=https://auth.canopy-io.com/environments/<environment_id>
CANOPY_CLIENT_ID=<client_id>
CANOPY_CLIENT_SECRET=<client_secret>
CANOPY_APP_URL=https://app.example.com
# Seals the session cookie: at least 32 characters (openssl rand -base64 32).
CANOPY_SECRET=<random secret>
# For permission checks the token cannot answer: a secret API key from the same Environment.
CANOPY_API_KEY=<secret API key>
```

**Example**

```ts
// proxy.ts (Next.js 16)
import { canopyProxy } from "@canopy-io/nextjs";

export default canopyProxy({ protect: ["/reports"] });

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
```

On Next.js 15.5 the same file is `middleware.ts`, and its `config` adds `runtime: "nodejs"`.

```tsx
// app/reports/[teamId]/page.tsx, a server component
import { auth } from "@canopy-io/nextjs";

export default async function ReportsPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  const { teamId } = await params;
  const { user, can } = await auth();

  return (
    <>
      <p>Signed in as {user?.email}</p>
      {(await can("deals.update", { nodeId: teamId })) && <button>Edit</button>}
    </>
  );
}
```

```tsx
// Sign in and out are links to the routes the proxy answers.
<a href="/auth/sign-in?returnTo=/reports">Sign in</a>
<a href="/auth/sign-out">Sign out</a>
```

A `<Link href="/auth/sign-out">` works too. Only a navigation signs out: the router's prefetch of the link, and any other fetch or prefetch of the route, is answered `403` with `Cache-Control: no-store` and ends nothing, and when the `<Link>` is clicked the router, refused, navigates to the address in full, which signs out. A browser that sends no `Sec-Fetch-Mode` header signs out on any `GET`.

## Embedded sign-in form

`<SignInForm>` draws Canopy's sign-in and sign-up screens inside a page of your app: the hosted pages' screens, in the Environment's words, languages and styles. Its calls go to the proxy, which signs the person in as your server and keeps the session in the same encrypted cookie. No token ever reaches the browser.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → Publishable Keys** and create a **Web** key. It is not a secret.
2. If you offer social or SSO sign-in, add the sign-in page's URL to the Environment's **Redirect URLs** (**Tenant → Authentication → Allowed URLs**).
3. Set these environment variables on the server, beside `CANOPY_ISSUER`, `CANOPY_APP_URL` and `CANOPY_SECRET` above. `CANOPY_CLIENT_ID` and `CANOPY_CLIENT_SECRET` are needed only if the app also signs in through Hosted Login.

```bash
# The Environment's web publishable key (pk_…). Not a secret.
CANOPY_PUBLISHABLE_KEY=<publishable key>
# A secret API key from the publishable key's Environment. Required here.
CANOPY_API_KEY=<secret API key>
# Only when CANOPY_ISSUER is a custom auth domain (https://auth.example.com): the Environment's id.
CANOPY_ENVIRONMENT_ID=<environment_id>
```

4. On Vercel, nothing more. On any other host, set `trustedProxyHops` or `clientAddress` on `canopyProxy`, so Canopy rate-limits each visitor by their own address (see **The browser's address**).

**Example**

```ts
// proxy.ts: send signed-out visitors to your own page.
export default canopyProxy({ protect: ["/reports"], signInPage: "/sign-in" });
```

```tsx
// app/sign-in/page.tsx, a server component
import { signInFormProps } from "@canopy-io/nextjs";
import { SignInForm } from "@canopy-io/nextjs/sign-in-form";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string }>;
}) {
  const { returnTo } = await searchParams;

  return <SignInForm {...await signInFormProps()} returnTo={returnTo ?? "/"} />;
}
```

After a sign-in the form goes to `returnTo` and refreshes the route, so server components render signed in. `auth()` and everything below work the same after either kind of sign-in. On an invitation for someone else, the form knows who is signed in (`signInFormProps()` names them) and offers **Sign out**, which ends the session through the proxy.

**Sign-up fields.** The form follows the Environment's sign-up fields with nothing to configure: it asks them at sign-up and when a new person accepts an invitation, each refused answer's reason beside it. When a sign-in must finish the person's profile, it shows a **Finish your profile** screen (`onScreenChange` is called with `"finish-profile"`), after any recovery codes that came with it. The session is sealed into the cookie, and the form goes to `returnTo` or calls `onSignedIn`, only once the answers are saved: the proxy passes the held sign-in's `completion_token` to the page, forwards the answers (`POST /auth/direct/v1/identity/auth/login/profile`) and keeps the session they finish with, and a device remembered at the second factor, like any other sign-in.

## Embedded account form

`<AccountForm>` draws Canopy's security pages for the signed-in person inside a page of your app, through the same proxy route: the proxy adds the session's access token to each call and keeps the step-up proof, so neither reaches the browser.

```tsx
// app/account/page.tsx, a server component
import { accountFormProps } from "@canopy-io/nextjs";
import { AccountForm } from "@canopy-io/nextjs/account-form";

export default async function AccountPage() {
  return <AccountForm {...await accountFormProps()} />;
}
```

The form serves a session the embedded sign-in form opened. A security key or passkey added through it is bound to your app's domain, which the hosted pages' challenge cannot use, so for a person signed in through Hosted Login, link to Canopy's hosted security page instead: `accountFormProps()` throws `CanopyConfigError` for such a session, and the proxy refuses the account calls with `403` `hosted_session`.

The form's Profile tab shows the person's answers to the Environment's own sign-up fields beside the name, a field they may not change read-only, and saves them together from one save bar, through the proxy (`PATCH /auth/direct/v1/identity/auth/me`, with the version it read as `If-Match`).

`accountFormProps()` names the person the session cookie holds, so the form opens for them with no request to find out; with nobody signed in it opens on "session ended" and sends nothing to the proxy. With no session, or once it ends (signing out everywhere included, which also clears the session cookie), the form says so and calls `onSessionEnded`; it does not navigate. If you offer linking social accounts, add the page to the Environment's **Redirect URLs**. The provider sends the browser back there with a single-use `link_code`, which the form claims through the proxy with the session's token (`POST /auth/direct/v1/identity/auth/social-links/complete`), so a link finishes only for the person who started it.

## API

**Server** (`@canopy-io/nextjs`)

- `canopyProxy(options)` answers `/auth/sign-in`, `/auth/callback`, `/auth/sign-out` and the form's `/auth/direct` (`routes` renames them). On every other request it opens the session cookie, refreshes the access token shortly before it expires, and sends a signed-out visitor from a `protect`ed path to sign in, coming back to the page they asked for. `returnTo` on `/auth/sign-in` is only ever a path on this site: anything else, an address a URL parser reads as another site included (`//host`, `/\host`, a path with a tab or line break in it), comes back to `/`. A string in `protect` covers that path and everything under it; a function decides for itself. `signInPage` sends them to your own page instead of Hosted Login. `trustedProxyHops` and `clientAddress` say where the browser's address is read: on Vercel neither is needed, and on any other host the proxy forwards no address until one is set (see **The browser's address**).
- Only Canopy's refusal of the refresh token ends a session: on the Direct API, a `401` or `403` with `auth.invalid_refresh_token`, `auth.refresh_token_revoked`, `auth.refresh_token_expired`, `auth.user_not_active`, `auth.account_deactivated`, `auth.organization_membership_required` or `organization.staff_entry_refused`, or a successful refresh that delivers no new refresh token to this server; on Hosted Login, `400` `invalid_grant`. Any other failure (a `429`, a server error, a timeout, an answer that is not Canopy's) keeps the session and its cookies: the request goes on with the access token while it is valid, and once it has expired a protected page and the form's account calls are answered `429` (with `Retry-After`) or `502`, and an open page renders signed out for that request. The next request tries the refresh again.
- `auth()`, in a server component, route handler or server action, returns `isSignedIn`, `userId`, `user` (for display), `claims` (the verified access token's), `organization` (`{ orgId, orgRoles, orgScope }`), `accessToken` for calling your own API, and `can(permission, { nodeId })`.
- `signInFormProps()` and `accountFormProps()` (both async) return what each form needs from the server: the publishable key, Canopy's origin, the proxy's route, and `identity`, who the session cookie names (`{ id, email, first_name, last_name }`, or `null`), read from the cookie with no request. Never a token, the secret key or the cookie secret. The cookie's name and address follow Canopy's answer whenever the account form reads or saves the profile.
- `clientSession(await auth())` is the part of the session a client component may hold.
- `canopyProxy` and `auth()` take the settings in code instead of the environment (`issuer`, `environmentId`, `clientId`, `clientSecret`, `publishableKey`, `apiKey`, `appUrl`, `secret`), plus `scopes`, `routes`, `afterSignOutPath` and `sessionMaxAgeSec`.
- Sign-out revokes the refresh token, clears the cookie, ends the session at Canopy and lands on `afterSignOutPath`. It signs out from a link on this site's own pages, or an address typed or bookmarked; another site's link to it, a sibling subdomain's included, lands on the home page still signed in (by the browser's `Sec-Fetch-Site`; a browser that sends none signs out).
- The cookies are encrypted and HttpOnly, on `/` with no `Domain`. Over HTTPS each name carries the `__Host-` prefix and the `Secure` flag, so only this host can set one: `__Host-canopy_session.0` (`.1` and on, up to `.7`, for a session too large for one cookie), `__Host-canopy_tx` for a Hosted Login sign-in in progress, `__Host-canopy_device` for a remembered device and `__Host-canopy_step_up` for a step-up proof. Over HTTP (local development) the names go without the prefix. Each value is sealed for its own cookie and opens in no other.

**Sign-in form** (`@canopy-io/nextjs/sign-in-form`)

`<SignInForm>` (`SignInFormProps`). The first four props are what `signInFormProps()` returns: spread it in, and the app passes none of them itself.

| Prop             | Type                                 | Required                      | Default                                                                             | Description                                                                                                                                 |
| ---------------- | ------------------------------------ | ----------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `publishableKey` | `string`                             | Yes, from `signInFormProps()` | None                                                                                | The Environment's `web` publishable key.                                                                                                    |
| `canopyOrigin`   | `string`                             | Yes, from `signInFormProps()` | None                                                                                | Canopy's origin, where the browser reads the form's configuration, words and CSS.                                                           |
| `directPath`     | `string`                             | Yes, from `signInFormProps()` | None                                                                                | The proxy's direct route, where the form's calls go. A value that is not a path on this site throws a `TypeError`.                          |
| `identity`       | `DirectIdentity \| null`             | Yes, from `signInFormProps()` | None                                                                                | Who the session cookie names as signed in (`{ id, email, first_name, last_name }`), or `null`. Another person mounts the form again.        |
| `returnTo`       | `string`                             | No                            | `"/"`                                                                               | A path on this site to go to after a sign-in. Anything else is `/`.                                                                         |
| `language`       | `string`                             | No                            | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it.                                                                                       |
| `initialScreen`  | `"sign-in" \| "sign-up"`             | No                            | `"sign-in"`                                                                         | Open on signing in or on signing up.                                                                                                        |
| `organization`   | `string`                             | No                            | None                                                                                | An organization's id to sign straight into, on every way in that takes one. The proxy passes it on with each sign-in.                       |
| `appearance`     | ``Record<`--hp-${string}`, string>`` | No                            | None: the Environment's own look                                                    | Published `--hp-*` tokens set on the form's root.                                                                                           |
| `returnUrl`      | `string`                             | No                            | This page, without its query                                                        | Where a social or SSO sign-in comes back to: one of the Environment's **Redirect URLs**.                                                    |
| `onSignedIn`     | `(step: SignedInStep) => void`       | No                            | Go to `returnTo` and refresh the route                                              | Called after a sign-in in place of going to `returnTo`.                                                                                     |
| `onScreenChange` | `(screen: SignInScreen) => void`     | No                            | None                                                                                | The form moved to another screen ([the screen names](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)). |
| `fallback`       | `ReactNode`                          | No                            | `null`                                                                              | Shown until the form has drawn its first screen.                                                                                            |
| `className`      | `string`                             | No                            | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |

Rendering again with the same keys and the same person sends nothing.

**Account form** (`@canopy-io/nextjs/account-form`)

`<AccountForm>` (`AccountFormProps`). The first four props are what `accountFormProps()` returns: spread it in, and the app passes none of them itself.

| Prop             | Type                                   | Required                       | Default                                                                             | Description                                                                                                                                 |
| ---------------- | -------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `publishableKey` | `string`                               | Yes, from `accountFormProps()` | None                                                                                | The Environment's `web` publishable key.                                                                                                    |
| `canopyOrigin`   | `string`                               | Yes, from `accountFormProps()` | None                                                                                | Canopy's origin, where the browser reads the form's configuration, words and CSS.                                                           |
| `directPath`     | `string`                               | Yes, from `accountFormProps()` | None                                                                                | The proxy's direct route, where the form's calls go. A value that is not a path on this site throws a `TypeError`.                          |
| `identity`       | `DirectIdentity \| null`               | Yes, from `accountFormProps()` | None                                                                                | Who the session cookie names as signed in (`{ id, email, first_name, last_name }`), or `null`. Another person mounts the form again.        |
| `language`       | `string`                               | No                             | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it. Emails the form sends are written in it.                                              |
| `initialScreen`  | `"security" \| "profile"`              | No                             | `"security"`                                                                        | Open on the security settings or on the profile.                                                                                            |
| `appearance`     | ``Record<`--hp-${string}`, string>``   | No                             | None: the Environment's own look                                                    | Published `--hp-*` tokens set on the form's root.                                                                                           |
| `returnUrl`      | `string`                               | No                             | This page, without its query                                                        | Where linking a social account comes back to: one of the Environment's **Redirect URLs**.                                                   |
| `onSessionEnded` | `(ended: AccountSessionEnded) => void` | No                             | None                                                                                | There is no session, or it ended while the form was open. `ended.reason` is `"ended"` or `"signed-out-everywhere"`.                         |
| `onScreenChange` | `(screen: AccountScreen) => void`      | No                             | None                                                                                | The form moved to another screen ([the screen names](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)). |
| `fallback`       | `ReactNode`                            | No                             | `null`                                                                              | Shown until the form has drawn its first screen.                                                                                            |
| `className`      | `string`                               | No                             | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |

Rendering again for the same person sends nothing; another person mounts the form again.

**The handle and the events.** Neither component takes a ref: each is `@canopy-io/react`'s component of the same name around a client of its own, which holds the [browser form's handle](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api) and exposes it through props.

| Browser handle or event                                    | In `<SignInForm>` and `<AccountForm>`                                                                                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                                                    | `fallback` is shown until it settles.                                                                                                                                                       |
| `screen`                                                   | `onScreenChange` is called with each screen the form moves to.                                                                                                                              |
| `setLanguage()`                                            | A new `language` prop. Taking it away follows the browser's language again.                                                                                                                 |
| `showScreen()`                                             | A new `initialScreen` prop. Before the first screen is drawn, it replaces only an opening screen: a social return, an emailed link or a social account link the page was opened by is kept. |
| `unmount()`                                                | Unmounting the component.                                                                                                                                                                   |
| `canopy-sign-in:signed-in`, `canopy-account:session-ended` | `onSignedIn` and `onSessionEnded`, and the DOM event, which bubbles out of the component's `<div>`.                                                                                         |

**Client** (`@canopy-io/nextjs/client`)

- `<CanopySessionProvider session>` and `useCanopySession()` give client components the session from the server. They hold no token and send no request.

```tsx
// app/layout.tsx
import { auth, clientSession } from "@canopy-io/nextjs";
import { CanopySessionProvider } from "@canopy-io/nextjs/client";

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html>
      <body>
        <CanopySessionProvider session={clientSession(await auth())}>
          {children}
        </CanopySessionProvider>
      </body>
    </html>
  );
}
```

**The form's proxy route**

- It forwards only the calls the two forms make, and the Direct API client's organization switch, each by its method and path (an id in the path must be one), and answers anything else `404`. It takes them only from this site's own pages: `Sec-Fetch-Site`, when the browser sends it, must be `same-origin`, and `Origin` must be `CANOPY_APP_URL`. A browser sends no `Origin` on a same-origin `GET`, so a `GET` passes without one only on the browser's `Sec-Fetch-Site: same-origin`. A body must be one JSON object of at most 64 KB. Every answer is `Cache-Control: no-store`.
- It sends them with the configured publishable key and secret key, and the session's access token as `Authorization: Bearer` on the signed-in person's own calls and on reading or accepting an invitation. Of the browser's own, only its address, user agent and language go with them, and `If-Match` on a profile save: no cookie and no `Authorization` of its own. Tokens are sealed into the cookie and taken out of every answer. An answer carrying any other field whose name ends in `token`, or any value shaped like a JWT, is refused with `500`; only a ceremony's own handle (`challenge_token`, `enrollment_token`, `completion_token`, `passkey_token`, `transit_token`) reaches the page.
- A forwarded call refreshes the session first when its access token is within a minute of expiring, as a page request does: one refresh, shared by the calls that need it together, and judged the same way. Without a session, the account calls are answered `401` `login_required`; with a Hosted Login session, `403` `hosted_session`, and nothing is sent to Canopy. When Canopy refuses an account call because the session is over (`auth.invalid_token`, `auth.missing_token`, `auth.no_account_context`, `auth.account_deactivated`), the session cookie and the step-up proof are cleared with that answer.
- The step-up proof is taken out of the step-up answers and kept in its own encrypted cookie, `__Host-canopy_step_up` over HTTPS: HttpOnly, `SameSite=Strict`, on `/` as the prefix requires, and kept for the proof's remaining life (at most five minutes). It goes only on the calls the API reads it on, and only for the person who earned it. The page receives the proof's `expires_at`. `DELETE /auth/direct/v1/identity/auth/mfa/step-up` drops it.
- `POST /auth/direct/v1/identity/auth/logout` ends the session at Canopy and clears its cookies without a redirect, for the forms' **Sign out**. Ending every session in the Environment clears the session cookie and the step-up proof the same way, and revoking every trusted device in the Environment clears the remembered device.
- `POST /auth/direct/v1/identity/auth/switch-organization`, the Direct API client's `switchOrganization(id)` (`@canopy-io/browser`, `session: "server"`), is sent with the session's refresh token, which only this server holds. Its answer is read as a sign-in's: a new session for the same person replaces the one in the cookie and drops the step-up proof, and the page receives who is signed in and no token; a second factor the organization asks for first passes on as a sign-in's step does. Call `router.refresh()` after it, so `auth()` in your server components reads the new organization. `useOrganization().switchOrganization` in `@canopy-io/react` is for its own provider's Hosted Login client in the browser, not for a session this server holds.
- Where the Environment requires CAPTCHA, the form shows `<canopy-captcha>`: load its script on the sign-in page from `<Canopy's origin>/auth/static/canopy-captcha.js`.
- A remembered device (**Remember this device** on the second-factor challenge) is kept in its own encrypted cookie and offered on this browser's next sign-in.

## The browser's address

Canopy records each sign-in, session and audit entry with the browser's address and rate-limits each person by it, so the proxy forwards it with every call (`X-Canopy-Client-IP`, honoured only beside the secret key). It forwards only the address the app's settings point to, and only when that is an IP address. Anything else is dropped, not repaired.

On Vercel there is nothing to set. Vercel replaces `X-Forwarded-For` with the address it saw, so the proxy reads that entry. On any other host, set `trustedProxyHops` or `clientAddress`. Without either, the proxy forwards no address, whatever headers arrive. The app keeps working, but Canopy records and rate-limits every call by this server's own address: it counts every visitor as one caller, so they share one sign-in limit. In production the proxy says so once, through `console.warn`, the first time it calls Canopy for a visitor.

`trustedProxyHops` reads `X-Forwarded-For`, where each proxy in front of the app adds the address it saw to the right end. Everything left of what your own proxies added is whatever the caller sent, so the proxy counts from the right: `trustedProxyHops` is how many proxies of yours add to the header, and the address is the entry that many places from the right end. With fewer entries than that, no header, or an entry that is not an IP address, it forwards no address, and in production it warns once.

- Vercel: nothing to set. The proxy reads the header as `1` there.
- Other platforms that replace the header with the address they saw: `1`.
- One reverse proxy (nginx with `$proxy_add_x_forwarded_for`, a cloud load balancer) that appends to it: `1`.
- A CDN in front of such a reverse proxy, both appending: `2`.

Set too low, the address is one of your own proxies' (the CDN's edge), so many people share one rate limit and the records name the proxy. Set too high, it is an entry the caller wrote, so a caller picks a new address for every request, escapes the per-person limits and writes the address the records keep. Where the app can also be reached without passing through your proxies, the caller writes the whole header: close that path, or pass `clientAddress: (request) => …` with the address your host provides some other way, which replaces the header's reading. `clientAddress` wins when both are set. An answer that is not an IP address is not forwarded, and in production the proxy warns once.

## Permissions

`can(permission, { nodeId })` from `auth()` answers whether the person holds `permission` at `nodeId` (walking its ancestors), or anywhere in the Environment without one. Pass the answer to a client component as a prop.

**What a request costs.**

- **A page with a valid session sends nothing to Canopy.** The proxy opens the cookie and reads the expiry, and `auth()` verifies the access token with signing keys read once and cached.
- **A refresh happens about every 15 minutes per session.** Requests that refresh within 30 seconds of each other, on one instance or several, are answered with the same new refresh token, so a race between them does not sign the person out.
- **The commonest checks cost nothing.** A check with no node is answered from the token's `permissions` claim, and a check at the session's organization from `org_permissions`. On Hosted Login that needs the `permissions` scope (`scopes` option), which an OAuth client accepts only when registered with it: a client created with the defaults refuses it with `invalid_scope`. A session from the form carries them when the Environment turns on `direct_api_permissions_claim_enabled`.
- **A check at a node reads the identity's grants once,** with `CANOPY_API_KEY`, and holds them for 60 seconds, revalidating with an `ETag` that Canopy answers with an empty `304` when nothing changed.
- **On a serverless host, the cache lives as long as the instance.** A cold start reads the grants and the hierarchy in full, so a host that starts a new instance for every page reads them on every page. Keep instances warm (for example Vercel's Fluid compute, or a minimum instance count) when pages check permissions at nodes.

These checks decide what a page shows. Your API still verifies the access token (`TokenVerifier` in `@canopy-io/node`, with `audience` set to the `client_id` for Hosted Login, or to the Environment's id for a session from the form) and authorizes every request it receives.

## Errors

- `CanopyConfigError`: something the package needs is missing or wrong, such as an unset environment variable or, on a custom auth domain, no `CANOPY_ENVIRONMENT_ID`. Its message names what is missing.
- `CanopySessionError`: Canopy refused or could not answer a sign-in, a refresh or a sign-out. `code` is Canopy's error (`invalid_grant`), or `connection_failed` when no answer could be read. `refusesSession` is true only when Canopy refused the refresh token itself; `status` and `retryAfter` are Canopy's answer's.
- The form's proxy route answers a failure to reach Canopy with `502` in Canopy's `{ error }` shape, and a rate limit on a refresh it needed with `429` and `Retry-After`.

## Learn more

- [Hosted Login for Next.js apps](https://canopy-io.com/docs/authentication/hosted-login#nextjs-apps)
- [Direct API](https://canopy-io.com/docs/authentication/direct-api)

## License

MIT © Canopy IO
