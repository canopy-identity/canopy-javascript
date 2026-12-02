---
"@canopy-io/react": minor
---

**Breaking:** `<SignInForm>` moves to its own import path, `@canopy-io/react/sign-in-form`, and is no longer exported from `@canopy-io/react`. That path also re-exports `@canopy-io/browser/sign-in-form` (`mountSignIn`, `SIGNED_IN_EVENT` and the form's types), which `@canopy-io/react` no longer re-exports. The provider, hooks, components, both clients and the errors stay on `@canopy-io/react`, so an app that never imports the form no longer bundles it. The package is now built for ES2022 rather than ES2020.
