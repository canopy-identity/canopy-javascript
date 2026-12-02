---
"@canopy-io/angular": minor
---

`CanopyAccountFormComponent` (`<canopy-account-form>`), standalone, on its own import path, `@canopy-io/angular/account-form`: the embedded account form (`mountAccount` from `@canopy-io/browser/account-form`) inside the element. It takes `client`, or `publishableKey` and `baseUrl`, and `language`, `initialScreen` (`"security"` or `"profile"`), `appearance` and `returnUrl`; `(sessionEnded)` and `(screenChange)` run change detection with or without zone.js. A new `language` or `initialScreen` is shown where the form stands; a new client, key, base URL, `appearance` or `returnUrl` mounts it again. Change detection with the same inputs sends nothing. On the server it renders its empty element. An app that imports only one of the two forms bundles only that one.
