---
"@canopy-io/browser": patch
---

`signInWithSocial` and `signInWithSso` take an optional `language`, sent on the start's address: a person their first sign-in creates keeps it as their own language when the Environment offers it, as `signUp` does, and someone who already exists keeps theirs. The embedded sign-in form sends the language it is shown in, so a person whose first sign-in through the form is with a social provider or single sign-on keeps that language. An empty `language` is not sent.
