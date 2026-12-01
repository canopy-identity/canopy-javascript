---
"@canopy-io/nextjs": minor
---

**Breaking:** `<SignInForm>` moves from `@canopy-io/nextjs/client` to its own import path, `@canopy-io/nextjs/sign-in-form`. `<CanopySessionProvider>` and `useCanopySession()` stay on `@canopy-io/nextjs/client`, which now holds nothing of the form, so a client component that reads only the session no longer bundles it. `signInFormProps()` and the `SignInFormConfig` and `SignInFormProps` types stay on `@canopy-io/nextjs`.
