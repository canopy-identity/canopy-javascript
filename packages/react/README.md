# @canopy-io/react

Sign people in to a React single-page app with [Canopy](https://canopy-io.com), through Canopy's hosted login or through Canopy's sign-in form drawn inside your own page, and decide what each page shows from the person's permissions.

## Which package

- **A React single-page app with no backend:** this package. It is a provider, hooks and components over [`@canopy-io/browser`](https://www.npmjs.com/package/@canopy-io/browser), which does the work: the sign-in, the tokens in memory, refresh, and the permission checks.
- **A Next.js app:** [`@canopy-io/nextjs`](https://www.npmjs.com/package/@canopy-io/nextjs), which keeps the session on your server.
- **Any other app with a backend:** [`@canopy-io/node`](https://www.npmjs.com/package/@canopy-io/node) on the server.

## Install

```bash
npm install @canopy-io/react
```

React 18 or 19. `@canopy-io/browser` comes with it, and everything it exports is exported from here too.

## Hosted Login

The person signs in on Canopy's hosted pages and comes back to your app, which is a **public** OAuth client with no secret.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → OAuth Clients** and register a client with **Client Type** set to **Public**, your callback URL as a redirect URI, and the page `signOut()` lands on as a post-logout redirect URL.
2. Add your app's origin, such as `https://app.example.com`, to the Environment's **Allowed web origins** (**Tenant → Authentication → Allowed URLs**). Without it the browser cannot read Canopy's token responses.

**Example**

```tsx
import { CanopyProvider } from "@canopy-io/react";
import { createRoot } from "react-dom/client";

createRoot(document.getElementById("root")!).render(
  <CanopyProvider
    issuer="https://auth.canopy-io.com/environments/<environment_id>"
    clientId="<public client_id>"
    redirectUri={`${location.origin}/callback`}
    postLogoutRedirectUri={`${location.origin}/`}
  >
    <App />
  </CanopyProvider>,
);
```

```tsx
import { Can, SignedIn, SignedOut, useAuth, useUser } from "@canopy-io/react";

function Header() {
  const { signIn, signOut } = useAuth();
  const user = useUser();

  return (
    <header>
      <SignedOut>
        <button onClick={() => signIn()}>Sign in</button>
      </SignedOut>
      <SignedIn>
        {user?.email}
        <button onClick={() => signOut()}>Sign out</button>
      </SignedIn>
    </header>
  );
}

function Deal({ deal }: { deal: { id: string; teamId: string } }) {
  return (
    <Can permission="deals.update" nodeId={deal.teamId}>
      <button>Edit</button>
    </Can>
  );
}
```

## Embedded sign-in form

`<SignInForm>` draws Canopy's sign-in and sign-up screens inside your page, through the Direct API: the hosted pages' screens, in the Environment's words, languages and styles, with no redirect.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → Publishable Keys** and create a **Web** key. It is not a secret.
2. Reach the Direct API on your page's own site: a [custom auth domain](https://canopy-io.com/docs/authentication/custom-auth-domain) such as `https://auth.example.com`, or a same-site proxy. The session cookie refreshes only there.
3. Add your app's origin to the Environment's **Allowed web origins** (**Tenant → Authentication → Allowed URLs**).
4. If you offer social or SSO sign-in, add the page that holds the form to the Environment's **Redirect URLs**, on the same tab.

**Example**

```tsx
import { createCanopyDirectClient } from "@canopy-io/react";
import { SignInForm } from "@canopy-io/react/sign-in-form";
import { useNavigate } from "react-router";

const direct = createCanopyDirectClient({
  publishableKey: "<web publishable key>",
  baseUrl: "https://auth.example.com",
});

function SignInPage() {
  const navigate = useNavigate();

  return (
    <SignInForm
      client={direct}
      fallback={<p>Loading</p>}
      onSignedIn={() => navigate("/")}
    />
  );
}
```

`<AccountForm>`, from `@canopy-io/react/account-form`, draws the hosted security pages the same way for the person signed in with the client: `<AccountForm client={direct} onSessionEnded={() => navigate("/sign-in")} />`. With no session, or once it ends, it says so, calls `onSessionEnded` and dispatches `canopy-account:session-ended`, which bubbles out of its element; it does not navigate. An app that imports only one of the forms bundles only that one.

`<SignInForm>` does not need `<CanopyProvider>`. The hooks and components below read the Hosted Login client the provider holds; an app that signs in only through the form calls `direct.start()` once per page load to restore the session before its own first read and to get the result of a social or SSO return (the form shares that run, and restores the session itself if the app has not), and reads it from that client, whose `subscribe` and `getSnapshot` suit `useSyncExternalStore`.

**Sign-up fields.** Both forms follow the Environment's sign-up fields with nothing to configure. `<SignInForm>` asks them at sign-up and when a new person accepts an invitation, each refused answer's reason beside it. When a sign-in must finish the person's profile it shows a **Finish your profile** screen (`onScreenChange` is called with `"finish-profile"`), after any recovery codes that came with it, and calls `onSignedIn` only once the answers are saved. `<AccountForm>`'s Profile tab shows the person's answers beside the name and saves them together from one save bar, at the version it read.

For a form of your own, the client, `SIGNUP_FIELDS_INVALID`, `signupFieldProblems` and the types (`SignupField`, `SignupAnswers`, `SignupFieldProblem` and the rest) come from this package too. A sign-in held for answers is the step `profile-completion-required`, which opens no session until `completeProfile` is answered:

```ts
import {
  signupFieldProblems,
  type CanopyDirectClient,
  type SignInStep,
  type SignupAnswers,
} from "@canopy-io/react";

async function finishProfile(
  direct: CanopyDirectClient,
  step: SignInStep,
  answers: SignupAnswers,
): Promise<SignInStep> {
  if (step.status !== "profile-completion-required") {
    return step;
  }

  // Ask step.fields, only the ones owed, and send the answers by key.
  try {
    return await direct.completeProfile({
      completionToken: step.completionToken,
      profile: answers,
    });
  } catch (caught) {
    // Each refused answer, by its field's key: the sign-in stays held.
    for (const problem of signupFieldProblems(caught)) {
      console.warn(problem.key, problem.code);
    }

    throw caught;
  }
}
```

## API

**Provider**

- `<CanopyProvider>` takes the browser client's options, or `client={...}` with one you created to share with code outside React. It finishes a sign-in Canopy has just answered, or resumes the session silently, once (StrictMode's second run is shared). `resume={false}` never sends a visitor to Canopy, for public pages.
- `onRedirectCallback={(returnTo) => navigate(returnTo, { replace: true })}` sends your router to the page the sign-in started on. `returnTo` is always a path on your app's origin: an address on another origin comes back as `/`. Without it the provider replaces the address through `history`, which a router does not see. If `history` refuses the address, the page stays where it is and the app goes on; what `onRedirectCallback` throws reaches the nearest error boundary.
- During server rendering the provider does nothing; the client starts in an effect.

**Hooks**

- `useAuth()`: `{ status, isLoading, isSignedIn, userId, orgId, getAccessToken, signIn, signOut, error }`.
- `useUser<TCustom>()`: the ID token's claims, or `null`, for display. `useAccessTokenClaims<TCustom>()`: the access token's.
- `useAccessToken()`: a function returning a current access token, the same function for the provider's lifetime.
- `useOrganization()`: `{ orgId, orgRoles, orgScope, switchOrganization }`. `useOrganizationList()`: `{ organizations, isLoading, error }`, for a switcher.
- `usePermission(permission, { nodeId })` and `usePermissions(checks)`: `{ allowed, isLoading, error }`.
- `useCanopyClient()`: the browser client the provider holds, for anything the hooks do not cover.

**Components**

- `<SignedIn>` and `<SignedOut>` render their children for a signed-in person, and once the provider knows nobody is signed in. Neither renders while it is still finding out, so a sign-in button does not flash.
- `<RequireAuth fallback={...}>` renders its children for a signed-in person and sends anyone else to Canopy's sign-in, coming back to the same page.
- `<Can permission nodeId fallback={...}>` renders its children when the person holds the permission, and the fallback otherwise.

**`<SignInForm>`** (`SignInFormProps`, from `@canopy-io/react/sign-in-form`)

The form's props are [`mountSignIn`](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)'s options, and the component adds the four for its element.

| Prop             | Type                                 | Required                                                        | Default                                                                             | Description                                                                                                                                 |
| ---------------- | ------------------------------------ | --------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `client`         | `CanopyDirectClient`                 | Either `client`, or `publishableKey` with `baseUrl`, never both | None                                                                                | The Direct API client the rest of the app reads the session from.                                                                           |
| `publishableKey` | `string`                             | With `baseUrl`, when there is no `client`                       | None                                                                                | The Environment's `web` publishable key, to create a client from.                                                                           |
| `baseUrl`        | `string`                             | With `publishableKey`, when there is no `client`                | None                                                                                | Where the Direct API is.                                                                                                                    |
| `language`       | `string`                             | No                                                              | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it.                                                                                       |
| `initialScreen`  | `"sign-in" \| "sign-up"`             | No                                                              | `"sign-in"`                                                                         | Open on signing in or on signing up.                                                                                                        |
| `organization`   | `string`                             | No                                                              | None                                                                                | An organization's id to sign straight into, on every way in that takes one.                                                                 |
| `appearance`     | ``Record<`--hp-${string}`, string>`` | No                                                              | None: the Environment's own look                                                    | Published `--hp-*` tokens set on the form's root.                                                                                           |
| `returnUrl`      | `string`                             | No                                                              | This page, without its query                                                        | Where a social or SSO sign-in comes back to: one of the Environment's **Redirect URLs**.                                                    |
| `onSignedIn`     | `(step: SignedInStep) => void`       | No                                                              | None                                                                                | Someone signed in. The form does not navigate.                                                                                              |
| `onScreenChange` | `(screen: SignInScreen) => void`     | No                                                              | None                                                                                | The form moved to another screen ([the screen names](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)). |
| `className`      | `string`                             | No                                                              | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |
| `style`          | `CSSProperties`                      | No                                                              | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |
| `id`             | `string`                             | No                                                              | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |
| `fallback`       | `ReactNode`                          | No                                                              | `null`                                                                              | Shown inside the `<div>` until the form has drawn its first screen.                                                                         |

**`<AccountForm>`** (`AccountFormProps`, from `@canopy-io/react/account-form`)

The form's props are [`mountAccount`](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)'s options, and the component adds the four for its element.

| Prop             | Type                                   | Required                                                        | Default                                                                             | Description                                                                                                                                 |
| ---------------- | -------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `client`         | `CanopyDirectClient`                   | Either `client`, or `publishableKey` with `baseUrl`, never both | None                                                                                | The Direct API client the person is signed in with.                                                                                         |
| `publishableKey` | `string`                               | With `baseUrl`, when there is no `client`                       | None                                                                                | The Environment's `web` publishable key, to create a client from.                                                                           |
| `baseUrl`        | `string`                               | With `publishableKey`, when there is no `client`                | None                                                                                | Where the Direct API is.                                                                                                                    |
| `language`       | `string`                               | No                                                              | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it. Emails the form sends are written in it.                                              |
| `initialScreen`  | `"security" \| "profile"`              | No                                                              | `"security"`                                                                        | Open on the security settings or on the profile.                                                                                            |
| `appearance`     | ``Record<`--hp-${string}`, string>``   | No                                                              | None: the Environment's own look                                                    | Published `--hp-*` tokens set on the form's root.                                                                                           |
| `returnUrl`      | `string`                               | No                                                              | This page, without its query                                                        | Where linking a social account comes back to: one of the Environment's **Redirect URLs**.                                                   |
| `onSessionEnded` | `(ended: AccountSessionEnded) => void` | No                                                              | None                                                                                | There is no session, or it ended while the form was open. `ended.reason` is `"ended"` or `"signed-out-everywhere"`.                         |
| `onScreenChange` | `(screen: AccountScreen) => void`      | No                                                              | None                                                                                | The form moved to another screen ([the screen names](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)). |
| `className`      | `string`                               | No                                                              | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |
| `style`          | `CSSProperties`                        | No                                                              | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |
| `id`             | `string`                               | No                                                              | None                                                                                | Set on the `<div>` the form is drawn in.                                                                                                    |
| `fallback`       | `ReactNode`                            | No                                                              | `null`                                                                              | Shown inside the `<div>` until the form has drawn its first screen.                                                                         |

In both forms a new `language` or `initialScreen` is shown where the form stands; a new client, key, base URL, `appearance`, `returnUrl` or (on `<SignInForm>`) `organization` mounts it again. The same `--hp-*` tokens in a new object, or a new callback, do not: the form calls the callbacks of the latest render. Rendering again with the same props sends nothing.

**The handle and the events.** Neither component takes a ref: each holds the [browser form's handle](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api) itself, and exposes it through props.

| Browser handle or event                                    | In `<SignInForm>` and `<AccountForm>`                                                                                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                                                    | `fallback` is shown until it settles.                                                                                                                                                       |
| `screen`                                                   | `onScreenChange` is called with each screen the form moves to.                                                                                                                              |
| `setLanguage()`                                            | A new `language` prop. Taking it away follows the browser's language again.                                                                                                                 |
| `showScreen()`                                             | A new `initialScreen` prop. Before the first screen is drawn, it replaces only an opening screen: a social return, an emailed link or a social account link the page was opened by is kept. |
| `unmount()`                                                | Unmounting the component.                                                                                                                                                                   |
| `canopy-sign-in:signed-in`, `canopy-account:session-ended` | `onSignedIn` and `onSessionEnded`, and the DOM event, which bubbles out of the component's `<div>`.                                                                                         |

## Permissions

`usePermission`, `usePermissions` and `<Can>` answer whether the person holds `permission` at `nodeId` (walking its ancestors), or anywhere in the Environment without one. `allowed` is `false` until the answer arrives and on an error, so nothing appears that the person cannot use.

The checks are `@canopy-io/browser`'s: all those from one render go in one request, the commonest are answered from the token with no request, and answers are held until the token changes, so rendering again asks nothing new. [What a check costs](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#permissions) has the detail, including the `permissions` scope that lets the token answer.

These checks decide what a page shows. Your API still verifies the access token and authorizes every request it receives.

## Errors

`useAuth().error` is Canopy's last refusal (`CanopyAuthError`; `error.needsSignIn` means show the sign-in button), or a `CanopyConnectionError` when Canopy could not be reached, which a browser also reports for a cross-origin refusal: check **Allowed web origins**. A permission check's error is on its own result. The codes are listed under [Errors](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#errors) in `@canopy-io/browser`.

## Learn more

- [Hosted Login for single-page apps](https://canopy-io.com/docs/authentication/hosted-login#single-page-and-mobile-apps)
- [Direct API](https://canopy-io.com/docs/authentication/direct-api)

## License

MIT © Canopy IO
