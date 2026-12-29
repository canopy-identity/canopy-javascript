---
"@canopy-io/node": minor
---

The types follow Canopy's current API. `client.request` reaches, typed, the SAML apps (`/api/v1/saml-apps`), an Environment's SAML signing certificates (`/api/v1/saml-signing-certificates`) and sending an app its people (`/api/v1/app-provisioning/:id`). OAuth clients gain `app_kind`, `sign_in_access` with its lists, `released_claims` and `release_roles`, and the `oauth_client.updated` webhook gains `refresh_tokens_revoked`. The descriptions of a client secret and a SCIM token say what Canopy stores: a SHA-256 hash alone.
