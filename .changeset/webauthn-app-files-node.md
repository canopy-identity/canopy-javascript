---
"@canopy-io/node": patch
---

The generated API types describe the Environment's new passkey setting, `webauthn_rp_serves_app_files`: whether the domain named by `webauthn_rp_id` serves the files naming the Environment's phone apps, so phone apps run their passkeys under it. The auth settings read returns it, an update takes it, and an update that sets it without `webauthn_rp_id` is refused with `400 mfa.webauthn_app_files_without_rp_id`. No operation was added or removed.
