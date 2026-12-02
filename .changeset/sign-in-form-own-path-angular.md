---
"@canopy-io/angular": minor
---

**Breaking:** `CanopySignInFormComponent` (`<canopy-sign-in-form>`) moves to a secondary entry point, `@canopy-io/angular/sign-in-form`, and is no longer exported from `@canopy-io/angular`. That entry point also re-exports `@canopy-io/browser/sign-in-form` (`mountSignIn`, `SIGNED_IN_EVENT` and the form's types), which `@canopy-io/angular` no longer re-exports. The providers, services, guard, interceptor, directives, both clients and the errors stay on `@canopy-io/angular`, so an app that never imports the form no longer bundles it.
