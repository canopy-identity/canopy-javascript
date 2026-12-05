---
"@canopy-io/node": patch
---

The generated API types carry a public OAuth client's phone app. `ios_app` (`team_id`, `bundle_id`) and `android_app` (`package_name`, `sha256_cert_fingerprints`) are accepted when creating or updating an OAuth client and returned on every client, `null` where the client names none. An Environment's custom auth domain names these apps in its `apple-app-site-association` and `assetlinks.json` files, so the app can return from sign-in on a verified `https` link. Only a public client may name one: any other is refused with `oauth.phone_app_requires_public_client`. No operation was added or removed.
