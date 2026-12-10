---
"@canopy-io/browser": patch
---

`DirectAuthConfig`, what `getConfig()` returns, names `native_passkeys_available`, which the configuration read now carries: whether a phone app holding the publishable key can run a passkey ceremony. It is always `false` for the `web` key a browser holds; `passkey_login_enabled` still governs passkeys in the browser. The Direct API client now also replays Canopy's published cases for a form drawn in a web page (`web_form`: the stylesheet read) and for forgetting every remembered device (`revokeAllTrustedDevices()`, accepted and refused), and passes them as it is. Nothing a caller writes changes.
