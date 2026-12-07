---
"@canopy-io/angular": minor
---

Sign-up fields, with `@canopy-io/browser` 0.8: `<canopy-sign-in-form>` asks the Environment's own fields at sign-up and when a new person accepts an invitation, and a sign-in that must finish the person's profile shows a **Finish your profile** screen (`screenChange` emits `"finish-profile"`) before `signedIn`, after any recovery codes that came with it. `<canopy-account-form>`'s Profile tab shows the person's answers beside the name and saves them together from one save bar; the pencil beside each name is gone. Nothing to configure: both forms read the fields from the Environment.

The package re-exports what a form of your own needs: `completeProfile` on the Direct API client, `SIGNUP_FIELDS_INVALID`, `signupFieldProblems`, and the types `SignupField`, `BuiltInSignupField`, `BuiltInSignupFieldKey`, `CustomSignupField`, `SignupFieldType`, `SignupFieldChoice`, `SignupAnswer`, `SignupAnswers`, `SignupFieldProblem` and `SignupFieldProblemCode`. `SignInStep` has a new status, `profile-completion-required`: code that switches over it needs a branch for it.
