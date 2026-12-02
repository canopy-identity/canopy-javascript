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

  return <SignInForm {...signInFormProps()} returnTo={returnTo ?? "/"} />;
}
```

After a sign-in the form goes to `returnTo` and refreshes the route, so server components render signed in. `auth()` and everything below work the same after either kind of sign-in.

## API

**Server** (`@canopy-io/nextjs`)

- `canopyProxy(options)` answers `/auth/sign-in`, `/auth/callback`, `/auth/sign-out` and the form's `/auth/direct` (`routes` renames them). On every other request it opens the session cookie, refreshes the access token shortly before it expires, and sends a signed-out visitor from a `protect`ed path to sign in, coming back to the page they asked for. A string in `protect` covers that path and everything under it; a function decides for itself. `signInPage` sends them to your own page instead of Hosted Login.
- `auth()`, in a server component, route handler or server action, returns `isSignedIn`, `userId`, `user` (for display), `claims` (the verified access token's), `organization` (`{ orgId, orgRoles, orgScope }`), `accessToken` for calling your own API, and `can(permission, { nodeId })`.
- `signInFormProps()` returns what the form needs from the server: the publishable key, Canopy's origin and the proxy's route. Never the secret key or the cookie secret.
- `clientSession(await auth())` is the part of the session a client component may hold.
- `canopyProxy` and `auth()` take the settings in code instead of the environment (`issuer`, `environmentId`, `clientId`, `clientSecret`, `publishableKey`, `apiKey`, `appUrl`, `secret`), plus `scopes`, `routes`, `afterSignOutPath` and `sessionMaxAgeSec`.
- Sign-out revokes the refresh token, clears the cookie, ends the session at Canopy and lands on `afterSignOutPath`.

**Sign-in form** (`@canopy-io/nextjs/sign-in-form`)

- `<SignInForm>` takes `signInFormProps()` and `returnTo` (a path on this site; anything else goes to `/`), plus `onSignedIn`, `onScreenChange`, `language`, `initialScreen` (`"sign-in"` or `"sign-up"`), `organization` (an organization's id to sign straight into; the proxy passes it on with each sign-in), `appearance` (published `--hp-*` tokens), `returnUrl` (where a social or SSO sign-in comes back to, one of the Environment's redirect URLs), `fallback` and `className`. Rendering again sends nothing.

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

- It forwards only the calls the form makes, only from a page whose `Origin` is `CANOPY_APP_URL`, with the configured publishable key and secret key. Of the browser's own, only its address, user agent and language go with them: no cookie and no `Authorization`. The tokens are sealed into the cookie and taken out of the answer.
- Canopy records and rate-limits each sign-in by the browser's address, which the proxy reads from the first entry of `X-Forwarded-For`. When your host does not set that header itself, pass `clientAddress: (request) => …` to `canopyProxy` with the address your host does provide.
- Where the Environment requires CAPTCHA, the form shows `<canopy-captcha>`: load its script on the sign-in page from `<Canopy's origin>/auth/static/canopy-captcha.js`.
- A remembered device (**Remember this device** on the second-factor challenge) is kept in its own encrypted cookie and offered on this browser's next sign-in.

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
- `CanopySessionError`: Canopy refused or could not answer a sign-in, a refresh or a sign-out. `code` is Canopy's error (`invalid_grant`), or `connection_failed` when no answer could be read.
- The form's proxy route answers a failure to reach Canopy with `502` in Canopy's `{ error }` shape.

## Learn more

- [Hosted Login for Next.js apps](https://canopy-io.com/docs/authentication/hosted-login#nextjs-apps)
- [Direct API](https://canopy-io.com/docs/authentication/direct-api)
- [Changelog](./CHANGELOG.md): the package is pre-1.0, so a minor version may carry a breaking change. Read the entry before upgrading.

## License

MIT © Canopy Identity Inc.
