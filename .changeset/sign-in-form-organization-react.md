---
"@canopy-io/react": patch
---

`<SignInForm>` passes `organization` to the form: its type took the prop, but the form never received it. A new `organization` mounts the form again, as a new `returnUrl` does, since the form's handle cannot change it.
