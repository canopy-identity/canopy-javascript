---
"@canopy-io/node": patch
---

The generated API types carry an SSO connection's Hosted Login addresses. A connection's setup values now include `hosted_acs_url` (SAML: where the identity provider posts assertions for a sign-in on Hosted Login) and `hosted_redirect_uri` (OpenID Connect: the redirect URI of a sign-in on Hosted Login), each `null` for the other protocol. They sit beside `acs_url` and `redirect_uri`, which are the addresses of a sign-in on the Direct API. No operation was added or removed.
