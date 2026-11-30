---
"@canopy-io/node": minor
---

Follows Canopy's release that makes organizations, multi-factor authentication for end users, passkey sign-in and more than two social sign-in providers per Environment depend on the Account's plan. The generated types change as follows.

- The plan entitlements answer (`GET /api/v1/billing/entitlements`) adds `limits` (`social_providers`, the providers each Environment may count, or null for no limit) and `required_plans` (for each feature that is off and each limit that is a number, the lowest plan that lifts it, or null when none does). The feature map, here and in the usage answer, adds `organizations`, `mfa`, `passkey_sign_in` and `brand_removal`.
- The schema `MfaFactorResponseDto` is renamed `IdentityEnrolledFactorResponseDto` and adds `second_factor`, false for a passkey added only to sign in with. A caller naming the schema, for example `Schema<"MfaFactorResponseDto">`, names `IdentityEnrolledFactorResponseDto` instead. `mfa_enrolled` and `mfa_factor_count` on an identity's auth state now count second factors only, and `mfa_admin_reset_at` records only a reset that removed a factor.
- A social provider adds `holds_place`: a custom provider turned off by a change to its discovery URL or client still counts against the plan's limit until it is turned on again or saved with `enabled: false`.
- What the caller administers in an organization (`GET /api/v1/organizations/{id}/me`) adds `plan_includes_mfa`, `sso_in_use` and `directory_in_use`.
- The routes that now refuse on the plan say so in their existing responses: `403 plan_feature_unavailable` on creating an organization, switching the organizations container on, turning on or tightening MFA in the auth settings or an organization's policy, turning on passkey sign-in in the auth settings, importing an Environment and creating one with `copy_from`; `409 plan_limit_exceeded` on turning on a social provider past the limit and on creating an organization past the plan's organization limit. No operation or response status is added or removed.
- Reading, removing, turning off and unlinking SSO connections, domains, SCIM directories, tokens and group mappings, on the Account and in an organization, no longer refuse on the plan; adding, changing and turning them on still do. An organization's own administrator, signed in with their own token, is refused with `auth.not_available` rather than a plan refusal.

The README says which organization calls depend on the Account's plan and how the refusal names the plan.
