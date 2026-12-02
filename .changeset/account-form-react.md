---
"@canopy-io/react": minor
---

`<AccountForm>`, on its own import path, `@canopy-io/react/account-form`: the embedded account form (`mountAccount` from `@canopy-io/browser/account-form`) in one `<div>`. It takes `client`, or `publishableKey` and `baseUrl`, and every option `mountAccount` takes: `language`, `initialScreen` (`"security"` or `"profile"`), `appearance`, `returnUrl`, `onSessionEnded` and `onScreenChange`, plus `className`, `style`, `id` and a `fallback` shown until the first screen is drawn. A new `language` or `initialScreen` is shown where the form stands; a new client, key, base URL, `appearance` or `returnUrl` mounts it again. Rendering again with the same props sends nothing. The entry also exports the browser form's types, its handle and `SESSION_ENDED_EVENT`. An app that imports only one of the two forms bundles only that one.
