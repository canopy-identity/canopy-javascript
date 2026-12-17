# @canopy-io/react

## 0.4.4

### Patch Changes

- 55fc17b: `CanopyProvider` no longer turns a failure to go back to the sign-in's page into an unhandled promise rejection. If `history` refuses the address, the page stays where it is and the app goes on. If your `onRedirectCallback` throws, the error reaches the nearest error boundary, as other errors in your app do. `returnTo` is always a path on your app's origin (see `@canopy-io/browser`).
- Updated dependencies [55fc17b]
  - @canopy-io/browser@0.10.0

## 0.4.3

### Patch Changes

- Updated dependencies [4612996]
  - @canopy-io/browser@0.9.0

## 0.4.2

### Patch Changes

- Updated dependencies [4be8f49]
  - @canopy-io/browser@0.8.2

## 0.4.1

### Patch Changes

- Updated dependencies [fbc8846]
- Updated dependencies [9799644]
- Updated dependencies [517a1a3]
- Updated dependencies [94d2e3d]
  - @canopy-io/browser@0.8.1

## 0.4.0

### Minor Changes

- ae7b92c: Sign-up fields, with `@canopy-io/browser` 0.8: `<SignInForm>` asks the Environment's own fields at sign-up and when a new person accepts an invitation, and a sign-in that must finish the person's profile shows a **Finish your profile** screen (`onScreenChange` is called with `"finish-profile"`) before `onSignedIn`, after any recovery codes that came with it. `<AccountForm>`'s Profile tab shows the person's answers beside the name and saves them together from one save bar; the pencil beside each name is gone. Nothing to configure: both forms read the fields from the Environment.
  
  The package re-exports what a form of your own needs: `completeProfile` on the Direct API client, `SIGNUP_FIELDS_INVALID`, `signupFieldProblems`, and the types `SignupField`, `BuiltInSignupField`, `BuiltInSignupFieldKey`, `CustomSignupField`, `SignupFieldType`, `SignupFieldChoice`, `SignupAnswer`, `SignupAnswers`, `SignupFieldProblem` and `SignupFieldProblemCode`. `SignInStep` has a new status, `profile-completion-required`: code that switches over it needs a branch for it.

### Patch Changes

- Updated dependencies [ae7b92c]
  - @canopy-io/browser@0.8.0

## 0.3.1

### Patch Changes

- 6a3947f: The package's author and the licence's copyright holder are named Canopy IO. Nothing a caller writes changes.
- Updated dependencies [6a3947f]
- Updated dependencies [6be9bd2]
- Updated dependencies [3968953]
  - @canopy-io/browser@0.7.2

## 0.3.0

### Minor Changes

- e9172c9: `<AccountForm>`, on its own import path, `@canopy-io/react/account-form`: the embedded account form (`mountAccount` from `@canopy-io/browser/account-form`) in one `<div>`. It takes `client`, or `publishableKey` and `baseUrl`, and every option `mountAccount` takes: `language`, `initialScreen` (`"security"` or `"profile"`), `appearance`, `returnUrl`, `onSessionEnded` and `onScreenChange`, plus `className`, `style`, `id` and a `fallback` shown until the first screen is drawn. A new `language` or `initialScreen` is shown where the form stands; a new client, key, base URL, `appearance` or `returnUrl` mounts it again. Rendering again with the same props sends nothing. The entry also exports the browser form's types, its handle and `SESSION_ENDED_EVENT`. An app that imports only one of the two forms bundles only that one.
- 8a1f492: **Breaking:** `<SignInForm>` moves to its own import path, `@canopy-io/react/sign-in-form`, and is no longer exported from `@canopy-io/react`. That path also re-exports `@canopy-io/browser/sign-in-form` (`mountSignIn`, `SIGNED_IN_EVENT` and the form's types), which `@canopy-io/react` no longer re-exports. The provider, hooks, components, both clients and the errors stay on `@canopy-io/react`, so an app that never imports the form no longer bundles it. The package is now built for ES2022 rather than ES2020.

### Patch Changes

- a747547: `<SignInForm>` passes `organization` to the form: its type took the prop, but the form never received it. A new `organization` mounts the form again, as a new `returnUrl` does, since the form's handle cannot change it.
- Updated dependencies [ef254d1]
- Updated dependencies [e9172c9]
- Updated dependencies [bf8e975]
- Updated dependencies [8d8ca31]
- Updated dependencies [a747547]
- Updated dependencies [8a1f492]
  - @canopy-io/browser@0.7.0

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
