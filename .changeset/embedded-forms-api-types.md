---
"@canopy-io/node": minor
---

Types for the API as deployed with the embedded sign-in form: `direct_api_permissions_claim_enabled` on the sign-in settings, `hosted_product_name` and `hosted_logo` on the branding, and the embedded form's verification code screen in the branding preview. The SSO sign-in coverage list's `items` change shape, from Environment id strings to objects with `environment_id` and `apps_without_sso`; a caller reading the ids reads `item.environment_id` instead.
