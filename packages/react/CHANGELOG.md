# @canopy-io/react

## 0.2.0

### Minor Changes

- 09d63c0: Adds the embedded sign-in form from `@canopy-io/browser` as a component: `<SignInForm>` in `@canopy-io/react` and the standalone `<canopy-sign-in-form>` (`CanopySignInFormComponent`) in `@canopy-io/angular`. Each renders one element, mounts the form on it with `mountSignIn` once it is in the page, and unmounts it with the component. Pass the `CanopyDirectClient` the rest of the app reads the session from as `client`, or `publishableKey` and `baseUrl`; `language`, `initialScreen`, `appearance` and `returnUrl` are optional. React takes `onSignedIn` and `onScreenChange`, read when the form calls them, plus `className`, `style`, `id` and a `fallback` shown until the first screen is drawn; Angular has the `(signedIn)` and `(screenChange)` outputs, which run change detection with or without zone.js. A new `language` or `initialScreen` is shown where the form stands; a new client, `publishableKey`, `baseUrl`, `appearance` (compared by its tokens) or `returnUrl` mounts it again. Neither adds a request, timer, cache or storage of its own: rendering again or running change detection with the same inputs sends nothing. On the server both render the empty element and touch no browser global. The Direct API's session cookie refreshes only when `baseUrl` is on the page's own site: a custom auth domain or a same-site proxy.

### Patch Changes

- Updated dependencies [8abdc13]
- Updated dependencies [9893c6f]
- Updated dependencies [09d63c0]
  - @canopy-io/browser@0.6.0

## 0.1.0

### Minor Changes

- 34522a7: First release: `<CanopyProvider>`, the hooks `useAuth`, `useUser`, `useAccessToken`, `useAccessTokenClaims`, `useOrganization`, `useOrganizationList`, `usePermission` and `usePermissions`, and the components `<SignedIn>`, `<SignedOut>`, `<RequireAuth>` and `<Can>`, over `@canopy-io/browser`.

### Patch Changes

- Updated dependencies [34522a7]
  - @canopy-io/browser@0.5.0
