# @canopy-io/angular

## 0.4.4

### Patch Changes

- 55fc17b: `provideCanopy` no longer stops the app starting when the page the sign-in began on cannot be put in the address bar: the page stays where it is and bootstrap goes on. `returnTo` is always a path on your app's origin (see `@canopy-io/browser`).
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

- ae7b92c: Sign-up fields, with `@canopy-io/browser` 0.8: `<canopy-sign-in-form>` asks the Environment's own fields at sign-up and when a new person accepts an invitation, and a sign-in that must finish the person's profile shows a **Finish your profile** screen (`screenChange` emits `"finish-profile"`) before `signedIn`, after any recovery codes that came with it. `<canopy-account-form>`'s Profile tab shows the person's answers beside the name and saves them together from one save bar; the pencil beside each name is gone. Nothing to configure: both forms read the fields from the Environment.
  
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

- e9172c9: `CanopyAccountFormComponent` (`<canopy-account-form>`), standalone, on its own import path, `@canopy-io/angular/account-form`: the embedded account form (`mountAccount` from `@canopy-io/browser/account-form`) inside the element. It takes `client`, or `publishableKey` and `baseUrl`, and `language`, `initialScreen` (`"security"` or `"profile"`), `appearance` and `returnUrl`; `(sessionEnded)` and `(screenChange)` run change detection with or without zone.js. A new `language` or `initialScreen` is shown where the form stands; a new client, key, base URL, `appearance` or `returnUrl` mounts it again. Change detection with the same inputs sends nothing. On the server it renders its empty element. An app that imports only one of the two forms bundles only that one.
- a747547: `<canopy-sign-in-form>` takes `organization` (an organization's id), which the form signs straight into on every way in that takes one. A new `organization` mounts the form again, as a new `returnUrl` does, since the form's handle cannot change it.
- 8a1f492: **Breaking:** `CanopySignInFormComponent` (`<canopy-sign-in-form>`) moves to a secondary entry point, `@canopy-io/angular/sign-in-form`, and is no longer exported from `@canopy-io/angular`. That entry point also re-exports `@canopy-io/browser/sign-in-form` (`mountSignIn`, `SIGNED_IN_EVENT` and the form's types), which `@canopy-io/angular` no longer re-exports. The providers, services, guard, interceptor, directives, both clients and the errors stay on `@canopy-io/angular`, so an app that never imports the form no longer bundles it.

### Patch Changes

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

- d7f6c77: First release: `provideCanopy`, the `CanopyAuth` and `CanopyPermissions` signal services, `canopyAuthGuard`, `canopyAuthInterceptor`, and the `*canopyCan`, `*canopySignedIn` and `*canopySignedOut` directives, over `@canopy-io/browser`. Angular 20, 21 and 22.
