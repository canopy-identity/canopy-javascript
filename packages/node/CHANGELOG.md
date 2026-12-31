# @canopy-io/node

## 0.35.0

### Minor Changes

- 494df3c: The types follow Canopy's current API. The body of `PATCH /api/v1/account` no longer has `settings`: the route changes the Account's `name` alone, and Canopy answers `400` to a body that carries `settings`. If your code sends it through `client.request`, remove it. `POST /api/v1/auth-domain/verify` types the `409` (`auth.domain_taken`) it answers when another Environment verified the domain first.

## 0.34.0

### Minor Changes

- 8fd8f48: The types follow Canopy's current API. `client.request` reaches, typed, the SAML apps (`/api/v1/saml-apps`), an Environment's SAML signing certificates (`/api/v1/saml-signing-certificates`) and sending an app its people (`/api/v1/app-provisioning/:id`). OAuth clients gain `app_kind`, `sign_in_access` with its lists, `released_claims` and `release_roles`, and the `oauth_client.updated` webhook gains `refresh_tokens_revoked`. The descriptions of a client secret and a SCIM token say what Canopy stores: a SHA-256 hash alone.
- 8fd8f48: `TokenVerifier` refuses a token issued to an outside app (an OAuth client registered as another company's app, `app_kind: "third_party"`) with the new code `token.third_party_app_not_allowed`, which `tokenErrorStatus` answers `401`. `CanopyTokenGuard` in `@canopy-io/nestjs` answers it `401` too. Before, such a token was refused by its audience alone, so an API that listed the outside app's `client_id` in `audience` let that company call it as the person who signed in. The outside app's own code, verifying the tokens issued to it, sets `allowThirdPartyAppTokens: true`. `CanopyTokenClaims` types `app_kind`.

## 0.33.0

### Minor Changes

- 55fc17b: Requests can no longer reach a route other than the one named, or a host other than Canopy's.
  
  - Every resource method refuses an id that is missing, empty, whitespace, `.` or `..` with a `TypeError`, through the promise it returns (or the first page of a paginated list), and sends nothing. Before, `organizations.delete("")` sent `DELETE /api/v1/organizations/`, which deletes every organization. If your code can pass an id it has not checked, it now rejects instead of reaching another route.
  - `client.request` refuses a path that would leave Canopy's address (`//elsewhere.example/x`), or that has an empty segment, a `.` or `..` segment (raw or percent-encoded), a backslash or a control character, with a `TypeError` before anything is sent.
  - No request follows a redirect any more, so the API key, an agent's credential and a request body are never sent to the address a redirect names. A redirect from Canopy's address rejects with `CanopyConnectionError` (`redirected: true`), is not retried, and `authorizationErrorStatus` answers it `500`; a redirect from the signing keys' address rejects verification with the new code `token.jwks_redirected`, which `tokenErrorStatus` answers `500`. Each means `baseUrl`, `issuer` or `jwksUri` is not the final address: set it to the address the redirect names.
  - `JSON.stringify` and `util.inspect` of a `CanopyClient`, a `Canopy`, a `LocalAuthorizer` or a `CanopyAgent` no longer print the API key, the access token, the headers passed in `headers`, an agent's secret or private key, or a token an agent holds.
  - `verifyWebhookSignature` rejects with a `TypeError` when `toleranceSeconds` is not a finite number of 0 or more. Before, `NaN` (an unset environment variable read through `Number()`) or `Infinity` accepted a delivery of any age. It also checks at most the first five signatures in the header.
  - A check at a node the hierarchy does not contain no longer raises `authorizer.hierarchy_incomplete`. `LocalAuthorizer` reads the hierarchy again (at most once every five seconds, shared by concurrent checks), so a node created since the last read is found; one still missing is refused with the new reason `node_unknown`, and `holdsAnywhereUnder`, `permissionsAt` and `permissionsAtMany` answer it as holding nothing. Before, anyone signed in could cause a `500` by editing a node id in a URL. A grant or deny naming a node the hierarchy still lacks raises `authorizer.hierarchy_incomplete` as before. An exhaustive `switch` over `LocalDenialReason` needs a `node_unknown` case.

## 0.32.0

### Minor Changes

- 4612996: The wrapped creates that Canopy replays on an `Idempotency-Key` take `{ idempotencyKey }` as their last argument: `organizations.create`, `organizations.createInvite`, `organizations.mintDirectoryToken`, `organizations.rotateDirectoryToken`, `agents.addCredential` and `agents.assignRole`. With a key, the call is retried after a `5xx` or a dropped connection and Canopy answers the repeat with the first answer; without one it is sent once, as before. `withIdempotency` and `IdempotencyOptions` are exported for calls made through `client.request`. A test holds the wrappers to the operations the published spec marks `x-canopy-idempotent`, listed in `src/generated/idempotent-operations.json` by `npm run generate`.
  
  `roles.setPermissions`, `organizations.mapDirectoryGroup` and `organizations.unmapDirectoryGroup` take `{ ifMatch }`, as the other writes Canopy versions do: a concurrent change answers `409` instead of being overwritten.
  
  `CanopyError` has `correlationId`, the id Canopy logged the request under, from the error body or the `X-Correlation-Id` header, to quote to Canopy's support. `CanopyAgent` sets it too, from the header on an OAuth refusal.
  
  `CanopyAgent` reads the token endpoint's per-address rate limit, which Canopy answers in its own `{ error }` envelope: the error's `code` is `request.rate_limited` and its message Canopy's, where it was `null` and a generic message. The agent's own limits stay `oauth.invalid_request` with status `429`; `isRateLimited` catches both.
  
  `LocalAuthorizer.applyEvent` and `invalidationFor` drop only the holders an `assignment.bulk_created` event lists in `metadata.affected`, as for the other bulk events, and everything when one is missing. They dropped everything on every bulk create.
  
  `CanopyTokenClaims` types `org_permissions`, `org_permissions_overflow` and `sid`, and the `amr` description names `hwk` (a passkey) and `rba` (a recovery code).
  
  Corrected descriptions, with no change to behaviour: a bearer `accessToken` on the public API is a Console user's token, and an identity's token is accepted on the organization routes only. A scoped key for `LocalAuthorizer` needs `oauth_client.view` for a machine client's grants and `rbac.view_assignments` for an AI agent's, and a key without `hierarchy.view` is refused the tree with `403`, which rejects the check, rather than reading an empty tree; the `authorizer.hierarchy_incomplete` message says what does raise it. The `Idempotency-Key` descriptions name which operations honour it: `identities/bulk-create` and `identity-invites/bulk-create` do, `assignments/bulk-create` does not.

## 0.31.0

### Minor Changes

- 4be8f49: `accept_url` on the answers to creating, bulk creating and resending an invitation (`organizations.createInvite()` and the `/api/v1/identity-invites` operations) is now optional in the types: Canopy returns it to an API key and a Console user, never to a caller signed in with an identity access token, such as an organization's administrator. Code that read it as a `string` now has to handle its absence. An invitation's `intent` now includes `grant`, an invitation into an organization for someone already in the Environment. `identities.sessions()` and `identities.revokeSessions()` are described as what they are: the identity's sessions in the caller's Environment, leaving its sessions in the Account's other Environments alone.
  
  The Direct API client's `listSessions()`, `revokeOtherSessions()`, `revokeAllSessions()` and `revokeAllTrustedDevices()` are described as covering the person's sessions and remembered devices in this Environment, as Canopy does, and `revokeAllSessions()` ends the session in the client with the message "Every session in this Environment was ended, this one with them." The client replays Canopy's current published sign-in cases, whose security page copy now names this application. The Next.js proxy's README says the same of ending every session and every trusted device. Nothing else a caller writes changes.

## 0.30.0

### Minor Changes

- e68f435: AI agents. An agent is a principal of its own on your Account, with its own credentials, roles and suspend, and it can act for a signed-in person.
  
  - `CanopyAgent` signs an agent in with one of its credentials, a key pair (a signed client assertion) or a secret. `token()` answers the agent's own token, held until a minute before it expires; `actFor(personAccessToken)` exchanges a person's access token for one the agent acts for them with, held for that person's token and never past it. `clear()` drops both.
  - `TokenVerifier` accepts the `agent` type and the `delegated` type per call (`alsoAllow: ["agent", "delegated"]`). Both are held to the Environment that issued them: `aud` must be the token's own `environment_id`, and the verifier's `environmentId` when it has one. A delegated token must name an AI agent in `act`. `delegation(claims)` answers `{ identityId, agentId, credentialId }`, and `principalOf(claims)` answers the subject of a check for any token: the person, the machine client, the agent, or the person with the agent acting for them.
  - `LocalAuthorizer` decides an agent from its own grants (`principal_type: "agent"`, read from `GET /api/v1/agents/:id/grants`, which needs the `rbac.view_assignments` scope), and a person with an agent acting for them from both (`acting_agent_id`, refused with `acting_agent_not_granted`). An agent's grants are held for at most a minute (`AGENT_TTL_MS`). `applyEvent` drops an agent's grants on `agent.suspended` and `agent.resumed` and on an assignment naming `agent_id`.
  - `canopy.agents` manages agents: the record, suspend and resume in the Account, an Environment or an organization, Environment membership, credentials, and role assignments. Every list walks its pages.
  - NestJS: `@AllowAgentTokens()` admits an agent's own token on a route, and `@AllowDelegatedTokens()` admits an agent acting for a person; `CanopyGuard` authorizes each from the grants above.
  - The generated types and the conformance vectors follow the published API. Internal `@canopy-io/*` dependencies are pinned to exact versions.

### Patch Changes

- 517a1a3: The generated API types describe what turning organizations off now does. `PUT` on an Environment's organizations setting with `{ enabled: false }` also turns `organizations_create_on_signup` and `organizations_membership_required` off in the same write, and the `environment.organizations_disabled` event names the ones that were on in `settings_turned_off`. Creating an Environment with `copy_from`, and importing one, answer `400 environment.import_organization_signup_without_organizations` when either setting is on while organizations are off; a `copy_from` Environment whose languages a save on the auth settings would refuse is answered `400` with the same codes an import gives. Only descriptions changed: no type, field or operation was added or removed.
- 9799644: The generated API types describe the Environment's new passkey setting, `webauthn_rp_serves_app_files`: whether the domain named by `webauthn_rp_id` serves the files naming the Environment's phone apps, so phone apps run their passkeys under it. The auth settings read returns it, an update takes it, and an update that sets it without `webauthn_rp_id` is refused with `400 mfa.webauthn_app_files_without_rp_id`. No operation was added or removed.

## 0.29.3

### Patch Changes

- 4d31de9: The generated API types carry an Environment's sign-up fields. The Environment's stored branding (the new `EnvironmentStoredBrandingDto`) and its effective branding now include `signup_fields`, the questions the sign-up form asks, in order, each a `SignupFieldResponseDto` with `key`, `type`, `required`, `label`, `help_text`, `person_can_see`, `person_can_edit`, `choices`, `max_length`, `min`, `max`, `pattern` and `pattern_message`. A branding change takes `signup_fields` as a list of `SignupFieldInputDto`. An identity carries the person's answers in `profile`: on its detail, and optionally when it is created or updated. The `identity.created` and `identity.updated` webhook events name the answered or changed fields in `profile_fields`, without the answers. A branding preview and a preview link carry `note` (`self_signup_off`, `no_required_field` or `null`), saying when the page drawn is one a real visitor does not meet. No operation was added or removed.
- 6d4bed9: The generated API types carry an SSO connection's Hosted Login addresses. A connection's setup values now include `hosted_acs_url` (SAML: where the identity provider posts assertions for a sign-in on Hosted Login) and `hosted_redirect_uri` (OpenID Connect: the redirect URI of a sign-in on Hosted Login), each `null` for the other protocol. They sit beside `acs_url` and `redirect_uri`, which are the addresses of a sign-in on the Direct API. No operation was added or removed.

## 0.29.2

### Patch Changes

- 5ca1a97: The generated API types carry a public OAuth client's phone app. `ios_app` (`team_id`, `bundle_id`) and `android_app` (`package_name`, `sha256_cert_fingerprints`) are accepted when creating or updating an OAuth client and returned on every client, `null` where the client names none. An Environment's custom auth domain names these apps in its `apple-app-site-association` and `assetlinks.json` files, so the app can return from sign-in on a verified `https` link. Only a public client may name one: any other is refused with `oauth.phone_app_requires_public_client`. No operation was added or removed.

## 0.29.1

### Patch Changes

- 6a3947f: The package's author and the licence's copyright holder are named Canopy IO. Nothing a caller writes changes.
- 428beca: The generated API types follow Canopy's documents as now published. The error body's type declares `data`, the optional object some refusals carry (a version mismatch's `current` and `attempted_version`, a plan limit's `dimension` and `limit`), which the API already sent. Whole numbers are declared as integers in the documents and real decimals as doubles; in TypeScript both stay `number`. Nothing a caller writes changes.

## 0.29.0

### Minor Changes

- 87156a8: A local refusal by a deny names the deny. `LocalAuthorizer.evaluate` answers `{ allowed, reason, deny_id }`: `deny_id` is the deny that refuses when `reason` is `denied`, and null on every other answer, as the API's `evaluate` answers it. The authorizer keeps each deny root's id from the grants read and names the deny the API names: on a `node` check, the deny at the node nearest the root on the lineage; on an `app_wide` check, the deny root with the lowest node id; where several denies share that node, the lowest deny id. So a refusal logged in-process carries the same id as the API's `403` (`error.data.deny_id`). The `onDecision` and `onDenied` hooks receive it on the decision they are handed.
  
  The order of checks now matches the API's for each kind of principal, so the reason and the `deny_id` agree with the API in every case. An identity's deny refuses on a node before any grant is read, as before. A machine client's deny refuses only where a grant in effect on the lineage would otherwise allow, as the API's check for a client does: a client granted nothing there (or only off the lineage, or only by an ended grant) is refused as not granted with no `deny_id`, where it was refused with `denied`. That is `permission_not_held`, `outside_grants`, `expired` or `not_yet_effective`. A client granted and denied is still `denied`, naming its deny.
  
  `LocalDenialReason` gains `identity_missing`, `org_missing` and `identity_unknown`. `evaluate` never answers them: they are the refusals a guard reaches before there is a question to put, reported to the same hooks so one hook sees every refusal (`@canopy-io/nestjs` reports them). An exhaustive `switch` over `LocalDenialReason` needs the new cases, and code that builds a `LocalDecision` (a test double, say) needs `deny_id`. The conformance replay now holds a refusal by a deny to the vectors: the deny it names is one of the subject's deny roots, at the check's effective node.
- 9a6ac67: `LocalAuthorizer` now enforces an organization's refusal of staff, as the API does. Inside an organization whose policy refuses staff, a grant at the Environment root grants nothing, for every identity, members included: only grants at the organization or beneath it count there. A `node` check refused that way answers `{ allowed: false, reason: "staff_entry_refused", deny_id: null, organization_id }`, naming the refusing organization, the id the API's `403` carries in `error.data.organization_id`. The refusal is weighed after denies and before windows, and is the reason only when it decided: where the grants without the root's refuse anyway, their own reason answers (`expired`, `permission_not_held`, and so on), and a deny answers `denied` first. `app_wide` checks and machine clients are not refused, and a delegated token is refused through the person's half.
  
  The grants read's `refused_organizations` is kept with the grants and applied by every read that answers from them: `grantRoots` and `accessibleNodes` name each refusing organization in `excludedRoots` under a grant at the Environment root (unless a grant at the organization itself reaches it), and a grant at or beneath one is a root of its own; `holdsAnywhereUnder` holds a subtree inside one only through grants inside it; `permissionsAt` and `permissionsAtMany` leave out what only a root grant gives there. `applyEvent` drops everything on `organization.staff_entry.changed`, which names none of the staff it affects.
  
  The authorizer understands authorization model 3, which Canopy answers for an identity holding a role at the Environment root while an organization of the Environment refuses staff. An older version of this package fails closed for those identities with `authorizer.model_version_unknown`. `LocalDecision` gains `organization_id`, null on every answer but `staff_entry_refused`, and `LocalDenialReason` gains `staff_entry_refused`: an exhaustive `switch` needs the new case, and code that builds a `LocalDecision` (a test double, say) needs the new field. The conformance replay now holds every check's deny, the delegated checks and `holdsAnywhereUnder`'s `excludedRoots` to the vectors exactly.

## 0.28.1

### Patch Changes

- 8d8ca31: The generated API types follow the deployed API: a usage meter carries `extra_billed` (true for monthly active users on a plan that bills extra users instead of holding them at the limit), and the description of the SSO connection limit `409` says only an Enterprise contract caps them.

## 0.28.0

### Minor Changes

- 30c915c: Follows Canopy's release that makes organizations, multi-factor authentication for end users, passkey sign-in and more than two social sign-in providers per Environment depend on the Account's plan. The generated types change as follows.
  
  - The plan entitlements answer (`GET /api/v1/billing/entitlements`) adds `limits` (`social_providers`, the providers each Environment may count, or null for no limit) and `required_plans` (for each feature that is off and each limit that is a number, the lowest plan that lifts it, or null when none does). The feature map, here and in the usage answer, adds `organizations`, `mfa`, `passkey_sign_in` and `brand_removal`.
  - The schema `MfaFactorResponseDto` is renamed `IdentityEnrolledFactorResponseDto` and adds `second_factor`, false for a passkey added only to sign in with. A caller naming the schema, for example `Schema<"MfaFactorResponseDto">`, names `IdentityEnrolledFactorResponseDto` instead. `mfa_enrolled` and `mfa_factor_count` on an identity's auth state now count second factors only, and `mfa_admin_reset_at` records only a reset that removed a factor.
  - A social provider adds `holds_place`: a custom provider turned off by a change to its discovery URL or client still counts against the plan's limit until it is turned on again or saved with `enabled: false`.
  - What the caller administers in an organization (`GET /api/v1/organizations/{id}/me`) adds `plan_includes_mfa`, `sso_in_use` and `directory_in_use`.
  - The routes that now refuse on the plan say so in their existing responses: `403 plan_feature_unavailable` on creating an organization, switching the organizations container on, turning on or tightening MFA in the auth settings or an organization's policy, turning on passkey sign-in in the auth settings, importing an Environment and creating one with `copy_from`; `409 plan_limit_exceeded` on turning on a social provider past the limit and on creating an organization past the plan's organization limit. No operation or response status is added or removed.
  - Reading, removing, turning off and unlinking SSO connections, domains, SCIM directories, tokens and group mappings, on the Account and in an organization, no longer refuse on the plan; adding, changing and turning them on still do. An organization's own administrator, signed in with their own token, is refused with `auth.not_available` rather than a plan refusal.
  
  The README says which organization calls depend on the Account's plan and how the refusal names the plan.

## 0.27.0

### Minor Changes

- f1fca62: Types for the API as deployed with the embedded sign-in form: `direct_api_permissions_claim_enabled` on the sign-in settings, `hosted_product_name` and `hosted_logo` on the branding, and the embedded form's verification code screen in the branding preview. The SSO sign-in coverage list's `items` change shape, from Environment id strings to objects with `environment_id` and `apps_without_sso`; a caller reading the ids reads `item.environment_id` instead.
- eaee2f6: Follows Canopy's release that gives Direct API tokens an audience: a Direct API access token names the id of the Environment that issued it in `aud`, as a Hosted Login token names its OAuth client. `TokenVerifier`'s `audience` (and `verify.audience` in `CanopyModule`) now takes a list as well as one value, and accepts a token whose `aud` includes any of them, so one verifier with `[clientId, environmentId]` accepts both sign-in kinds of one Environment and refuses a token for another client. A verifier with no `audience` still refuses a token that carries `aud` (`token.audience_unverified`), and its message now names what to set for each sign-in kind; a token with no `aud` is still refused when an audience is set. Machine tokens are still held to `serviceAudience` alone.

## 0.26.2

### Patch Changes

- 658e24d: Follows Canopy's release that splits the Console's Authentication page and lets a directory refuse clearing its roles. The generated types add `environment_grantable_roles_set` to an organization's directory (whether the Environment sets a list the organization falls back to; without one, clearing the organization's list while its directory is connected is refused), add `sample` to each branding preview state and `client_id` to the preview, and say that the single-client OAuth routes take the client's `client_id` in their path.

## 0.26.1

### Patch Changes

- 00db823: Follows Canopy's release that lets each Environment choose the languages its hosted pages and emails are offered in, and adds ten languages. The generated types add `languages` to the sign-in settings and their change (a new Environment offers its default language alone until a list is saved), widen the branding preview's `language` to the twelve languages, and name the refusals `environment.languages_invalid`, `environment.default_language_invalid` and `environment.default_language_not_offered`.

## 0.26.0

### Minor Changes

- 907bfbb: `LocalAuthorizer` revalidates a subject's grants instead of re-reading them. A refresh sends the `ETag` the held grants came with as `If-None-Match`, and Canopy answers an unchanged subject with `304` after reading only its access versions, so the grants stay in memory and only their expiry moves. Changed grants are read in full, as before. The cache time and what it promises are unchanged: a change still takes effect within `ttlMs`, and a grant still starts or ends at its window's edge. `snapshot()` adds `grantNotModified`. The generated types follow Canopy's current spec, which adds the grants `304` and two branding operations (`ApiBrandingController_uploadImage`, `ApiBrandingController_previewLink`), not wrapped yet. No caller changes are needed.

## 0.25.1

### Patch Changes

- 9ac3465: Follows Canopy's release that makes a retried write safe across the public API's `POST` routes. The generated types add the `Idempotency-Key` header to every operation that honours it (33, up from a handful), with the `409`, `422` and `503` answers it brings. The agent skill says which writes honour the key, that a key names one request (body, `If-Match` and Environment), and that a key cannot retry its own rotation. No caller changes are needed.

## 0.25.0

### Minor Changes

- a7d473f: Follows Canopy's hosted page languages and safe retries release.
  
  - `@canopy-io/node`: the generated types add `locale` to identities and invitations, `default_language` and `available_languages` to the sign-in settings, the branding `languages`, `default_language`, `page_template` and `page_template_sources`, and the `409` and `503` `Idempotency-Key` answers. A call declared `idempotent` is now also retried on `409 idempotency.request_in_progress`, the answer Canopy gives while an earlier attempt with the same `Idempotency-Key` is still running; `idempotency.outcome_unknown` is never retried.
  - `@canopy-io/browser`: `signIn({ uiLocales })` names the language the hosted pages are shown in, sent as `ui_locales`.
  
  The agent skill says how an application names the hosted pages' language, and how to make a create safe to retry with an `Idempotency-Key`.

## 0.24.1

### Patch Changes

- e895215: Follows Canopy's custom CSS release for hosted pages. The generated types add `custom_css` to the branding change and response, and to a web OAuth client's `branding`. The agent skill says what the CSS may name (the published `--hp-*` tokens and `hp-*` classes, `data-page` and `data-provider`), how to write the dark look, and what a save refuses. No caller changes are needed.

## 0.24.0

### Minor Changes

- e515be3: Follows Canopy's hosted page customization release. The generated types add the new branding fields (the color scheme and dark look, text and card colors, layout, background and side panel, corner radius, card style and shadow, heading and body fonts, reworded texts, and the header, notice and footer content) and four branding routes: `GET /api/v1/branding/fonts`, `GET /api/v1/branding/text-keys`, `GET /api/v1/branding/preview-pages` and `POST /api/v1/branding/preview`. A web OAuth client's `branding` carries its own look over its Environment's. The agent skill shows how to read the fonts and texts, preview, and then save. The operation count moves from 299 to 303. No caller changes are needed.

## 0.23.4

### Patch Changes

- 7b022e1: Follows Canopy's November 12 release. The generated types add `require_sso_ready` to an organization's policy, which says whether `require_sso` can be turned on (an active SSO connection bound to the organization and a verified domain), and `conferred_capabilities` to administrator roles. Turning `require_sso` on before then, or removing an organization's last verified domain or disabling, unbinding or deleting its last active connection while it is on, answers `409`. An identity's session list now names a hosted sign-in no application has exchanged a code for yet by its session id, and `identities.revokeSession` ends it. No caller changes are needed.
- bd162f7: Document verifying tokens when a backend reaches Canopy at a different address than the one its tokens name: `issuer` as the token's `iss` reads, with `jwksUri` at the address the backend can reach, which must be a loopback address or a `*.localhost` name because Canopy refuses any other hostname. The agent skill also says a backend relaying the passkey sign-in calls sends no `Origin` header, since forwarding the browser's is refused with `403 auth.origin_not_allowed`.

## 0.23.3

### Patch Changes

- 9f196bc: Follows Canopy's November 12 release. The generated types add `POST /api/v1/scim-tokens/{id}/rotate`, which replaces a directory token and keeps the old one working for seven days, and carry the fields and error codes earlier releases added. The agent skill teaches that allowed web origins are each Environment's own list: a browser app's site listed only on another Environment is refused with `403 auth.origin_not_allowed` on the Direct API, and a public client's token request with `403 access_denied` (`@canopy-io/browser` raises `CanopyAuthError` with that code). It also says a backend calling Canopy for its browser sends no `Origin` of its own, forwarding one only with the Environment's secret API key, and gives the passkey calls' `{ data }` answers in full. No caller changes are needed.

## 0.23.2

### Patch Changes

- 206547c: Follows Canopy's November 8 release. Canopy now sends an error `code` on every error, so an authorizer pointed at a Canopy that does not serve an endpoint it reads (`request.not_found`) reports the misconfiguration again instead of denying; `code` is null only for a response that did not come from Canopy's API. The generated types add `invited_by_identity_id` on organization invites and `previous_role_id`, `previous_node_id` and `organization_id` on `assignment.updated`, and bulk rows' `error.code` is a string. `@canopy-io/browser` exports types for the `<canopy-captcha>` element. No caller changes are needed.

## 0.23.1

### Patch Changes

- 68ef429: `identities.update` takes `{ ifMatch }`, so a save over someone else's newer change answers 409 instead of overwriting it. The generated types add `version` to identities, API keys, publishable keys, SCIM groups and the access model, `binding_version` to an organization's SSO connection, and the `If-Match` header on the routes that compare them. Nothing existing changes shape: a call that sends no version behaves as before.

## 0.23.0

### Minor Changes

- 739ee6b: The billing types follow the Starter plan. A plan code can be `starter`, and `DimensionUsage.limit` can be `null`, meaning no limit, so read it before comparing. The usage response gains `organizations`, and the entitlements response loses it. `plan_prices` lists `starter` and `pro`, each with its monthly and annual price. A subscription gains `scheduled_plan_code`, `promotion_code`, `discount` and `grace_ends_at`, and `GET /api/v1/organizations/:id/me` gains `plan_includes_sso` and `plan_includes_scim`.

## 0.22.0

## 0.21.0

### Minor Changes

- a7fda0b: An `environmentId` option on the client sends `X-Canopy-Environment`, so an account API key can reach the routes that act in an Environment; `RequestOptions.environmentId` names another Environment for one call, or `null` none. The generated types cover the management API: Applications and Environments with their settings, single sign-on, the auth domain and SCIM, administrator roles, grants and administrators, billing reads, the Account and account webhooks (298 operations, up from 201). The skill's choosing, node and mistakes references say which key goes where and how to provision an Environment with an account key.

## 0.20.0

### Minor Changes

- 1326269: `TokenVerifier.verify<TCustom>()` returns `CanopyTokenClaims & TCustom`, so an Environment's custom claims (a `plan` mapped from metadata, say) read typed off the verified token: `verify<{ plan?: "free" | "pro" }>(token)`. `custom_claims_overflow` is named on the claims: true when the mapped claims did not all fit, in which case a missing one is unknown rather than unset. The generated types cover `GET` and `PUT /api/v1/token-claims`, the Environment's mapping (`token_claims.view` / `token_claims.manage`).

## 0.19.0

### Minor Changes

- 7acc0ca: OAuth client types now carry public clients: `client_type` (`confidential` or `public`) and `token_endpoint_auth_method` (`client_secret_basic` or `none`) on every client, `client_type` on create, and `client_secret` in the create response is `string | null`, null for a public client, which has none. Code that reads `client_secret` from a create response now has to handle null. Rotating a public client's secret answers `409 oauth.client_public_has_no_secret`.

## 0.18.2

### Patch Changes

- 0bbe512: The generated types describe `passkey` as a sign-in method an organization's policy keeps or refuses. The agent skill now covers passkey sign-in on both sign-in shapes (the Direct API's `login/passkey/options` and `/verify` with the browser ceremony and autofill, the hosted page's button), the `hwk` `amr`, and the passkey refusals.

## 0.18.1

### Patch Changes

- 9413c1c: `LocalAuthorizer.applyEvent` treats `identity.social_link.added` and `identity.social_link.removed` as changes that move no one's access. Before, they were unknown events and emptied the whole cache, which a social sign-up, linking an account every time, did on every delivery. The agent skill now covers social sign-in on both sign-in shapes, linked accounts on the Direct API, and the social refusals.

## 0.18.0

### Minor Changes

- 4a092d0: `CANOPY_BASE_URL` sets the Canopy origin for the whole process: `Canopy` and `CanopyClient` call it instead of the hosted API, and `TokenVerifier` resolves `environmentId` to an issuer under it. A self-hosted instance, a proxy or a test stack sets the one variable and keeps the code it would write for hosted Canopy. An explicit `baseUrl` or `issuer` still wins. Read through `globalThis`, so browsers, Workers and Deno are unaffected.

### Patch Changes

- 056f64d: Generated types follow the API as Canopy now publishes it: an audit event carries `channel` (`"mcp"` for a change an AI assistant made through the account MCP server, `null` for a direct call), the audit event list takes a `channel` filter, and the API key scope list matches the current catalogue.

## 0.17.0

### Minor Changes

- 3b4bc7f: Generated types follow the API as Canopy now publishes it. The spec has 199 operations.
  
  - Access previews are stored: the node move and delete, role permission and organization node previews answer an `id` and `expires_at` with their counts and no longer carry `people`. The people are read from `GET /api/v1/access-previews/{previewId}/people`, or as CSV from `.../people.csv`, by the principal that made the preview. Code that read `people` from a preview's type reads the new route instead.
  - Identities can be created with a password hash: `password_hash` and `password_hash_algorithm` on create and bulk create. The request schemas are now `ApiCreateIdentityDto` and `ApiBulkCreateIdentitiesDto` in `components["schemas"]`, so a reference to `CreateIdentityDto` or `BulkCreateIdentitiesDto` takes the new name.
- 5de853f: Webhooks reach the `LocalAuthorizer` cache, so a revocation lands on the next local check instead of waiting out `ttlMs`.
  
  - `verifyWebhookSignature({ headers, rawBody, secret })` checks a delivery's `X-Canopy-Signature`: HMAC-SHA256 over `{id}.{timestamp}.{raw body}`, compared in constant time on Web Crypto, so it runs in edge workers as well as Node. It accepts either signature while a rotation's window is open, takes several secrets while you roll one out, and refuses a timestamp more than five minutes from the clock (`toleranceSeconds`). It resolves `false`, never rejects.
  - `authorizer.applyEvent(delivery)` drops what a webhook delivery or change-feed entry makes stale and answers what it dropped: the subjects an assignment, membership, identity-status, single-person deny or machine-client change names; everything for a role, permission, node, schema, organization creation or deletion, role deny or directory group mapping; nothing for a change that moves no one's access. An event this version does not know drops everything.
  - `authorizer.replayChanges({ cursor })` reads `GET /api/v1/changes` to the newest change, applies each, and answers the cursor to resume from: for catching up after a restart, or polled on every instance in place of webhooks.
  - `invalidate` now also discards a read already in flight, so a check that began before a change cannot put the access it revoked back in the cache for a whole window.

## 0.16.0

### Minor Changes

- 7d31f2f: `LocalAuthorizer` understands authorization model version 2, which Canopy answers in an Environment that holds a deny. A deny refuses a permission to an identity, a machine client or a role's holders at a node and everything beneath it, whatever the grants allow. The grants read carries the subject's deny roots beside its grant roots, already resolved by Canopy (the roles it holds, the exception roles that spare it), and the authorizer applies them from the same cache and TTL:
  
  - `evaluate` refuses with the new reason `denied` when a deny root for the permission is at the node or above it, before any grant is looked at. An `app_wide` check holds while one grant in effect stands clear of every deny, and is `denied` when none does. A check on a permission with a deny reads the tree even for a grant at the node itself.
  - `grantRoots` and `accessibleNodes` leave out a root a deny refuses and name `excludedRoots`, the deny roots beneath a root, each cutting out its subtree. `accessibleNodes` leaves those subtrees out of `nodes`, and `envWide` is false while anything is excluded. A filter by roots must exclude `excludedRoots` too.
  - `holdsAnywhereUnder` answers `{ held, roots, excludedRoots }`; a deny at the subtree's root or above it refuses the whole subtree.
  - `permissionsAt` and `permissionsAtMany` leave out a permission a deny refuses at the node.
  
  `LocalDenialReason` gains `denied`, so an exhaustive `switch` over it needs the new case. A version 1 answer, from a Canopy without denies, carries none and is read as before. The conformance bundle gains the `denies` vector, which the authorizer answers, and is published at model version 2.
  
  The spec now has 197 operations. Generated types cover the Denies routes (`/api/v1/denies`: list, get, create, preview, reach, remove), unwrapped like the other management routes, `deny_id` on an evaluation refused by a deny, and the reads and previews released beside them.

## 0.15.0

### Minor Changes

- e957aa1: `authorizer.holdsAnywhereUnder(identityId, permission, subtreeRootId)` answers whether the identity holds the permission at a node or anywhere beneath it, as `{ held, roots }`: `roots` is the subtree root alone when a grant at or above it reaches the whole subtree, otherwise the topmost granted nodes inside it. It is the question a menu inside an organization asks, which `app_wide` cannot, since that covers the whole Environment. It is a read for menus and lists, never a guard: a write still checks the node it writes to. It answers from the same cached grants and tree as a check, takes `{ principalType: "service" }` like the other reads, and raises `authorizer.hierarchy_incomplete` for a node the readable hierarchy does not contain. The conformance bundle gains the `holds-anywhere-under` vector, which the authorizer answers.
  
  Your own staff (identities holding a role at the Environment root) carry `org_scope: "all"` on their tokens, now typed on `CanopyTokenClaims`. `orgContext(claims)` gains `staff`, true when a staff session is inside a customer's organization. `canopy.organizations.listStaffActivity(id, query)` pages through every staff entry into an organization and every refusal, filtered by `kind` (`entered` or `refused`), searched by `q`, sorted by `created` or `actor`.
  
  The spec now has 176 operations. Generated types cover the staff activity, the organization policy's `staff_entry`, and an organization's own roles and integrations, which stay unwrapped like its other delegated administration routes.
  
  In `@canopy-io/nestjs`, `scope: "org"` still evaluates only at the token's `org_id`. A staff token that has not entered an organization is denied with a message saying it enters with `switch-organization`; the guard never takes the organization from the route, since entering is what the customer's organization records and may refuse.

## 0.14.0

### Minor Changes

- 174f157: Machine clients. An OAuth client registered with `client_kind: machine` holds roles of its own and obtains tokens for itself with the `client_credentials` grant: `type: "service"`, `sub` and `client_id` set to its `client_id`, `gty: "client_credentials"`, and its organization's claims when it is pinned to one. `TokenVerifier` still accepts identity tokens only by default; `verify(token, { alsoAllow: ["service"] })` admits a service token on that one call, held to the new `serviceAudience` option (the audience your API answers to, which the token's `aud` names); without it a service token answers `token.audience_unverified`. In NestJS, `@AllowServiceTokens()` on a route or controller makes `CanopyTokenGuard` admit it there, and `CanopyGuard` then evaluates the client's own grants, chosen from the verified claims.
  
  `LocalAuthorizer` reads a machine client's grants from `GET /api/v1/oauth-clients/:id/grants` when a check carries `principal_type: "service"`; `grantRoots`, `accessibleNodes`, `permissionsAt`, `permissionsAtMany` and `invalidate` take `{ principalType: "service" }`. A client and an identity are cached apart, and an assignment webhook naming a machine client carries its `client_id` (`data.metadata.client_id`) to invalidate by. The conformance bundle gains the `machine-clients` vector, replayed as service-token checks against each client's own grants.
  
  `orgContext(claims)` returns `{ orgId, orgRoles, orgRoleIds }` and now requires `org_role_ids` beside `org_id` and `org_roles`, paired with the names position for position; a token missing it, or with lists of different lengths, answers `null`. A `CanopyGuard` denial reads "Caller does not hold" in place of "Identity does not hold".
  
  The spec now has 157 operations. Generated types cover machine clients (`client_kind`, `organization_node_id`, `allowed_audiences`), their assignment and grant routes, and roles that belong to one organization.

## 0.13.0

### Minor Changes

- 51fd41e: Organization invitations name a place and a window. `organizations.createInvite()` takes an optional `role_id` (none admits a member holding nothing, only at the organization node), a `node_id` for an office or team beneath the organization, and `effective_from` / `effective_to`, copied onto the assignment the invitation grants on acceptance. `organizations.addMember()` takes the same `node_id` and dates. Someone already in the Environment, invited into an organization they don't belong to, receives a request to join (`intent: "grant"`) and accepts it with their own sign-in or password. Invitation responses gain `node_name`, `organization_node_id`, `effective_from`, `effective_to` and `invited_by_identity_id`. Types regenerated from the API spec.

## 0.12.0

### Minor Changes

- 10d3583: Organization membership is admission, not a role. Identity tokens carry `org_roles` (the names of the roles held at the organization node, sorted, possibly empty) in place of `org_role`; `orgContext(claims)` returns `{ orgId, orgRoles }`, and refuses a token carrying one claim without the other. An empty `orgRoles` is a member holding no role at the organization node, so authorize by evaluating rather than by the list. The conformance bundle gains the `organization-membership` vector: a grant inside an organization counts only while the membership is active, which the grants `LocalAuthorizer` caches already reflect.
  
  `organizations.changeMemberRole()` is gone with its route: a member's role at the organization is an assignment at the organization node, written through `assignments.create()`, `assignments.update()` and `assignments.delete()` with the organization node as `node_id`. `assignments.update()` takes `{ ifMatch }` and sends it as `If-Match`; a stale version answers `409 assignment.version_mismatch`. `organizations.removeMember()` deactivates the membership and revokes every role the member held in the organization. Member rows carry `status`, `source`, `joined_at` and `roles[]` in place of the single `role`.

## 0.11.0

### Minor Changes

- 6cbddf8: `LocalAuthorizer` answers the list question, says why a check was denied, and hears every verdict.
  
  - `grantRoots(identityId, permission)`: the nodes the permission is granted at, in effect now, minus the ones another root already covers, with `envWide` when one is the Environment's root.
  - `accessibleNodes(identityId, permission, { maxNodes })`: those roots expanded through their descendants into a `Set` for an `IN (...)` filter, from the same cached tree a check walks. Capped at `maxNodes` (10,000 by default, settable per authorizer or per call); past the cap `nodes` is null and `complete` false, and the roots filter a closure table or materialised path instead.
  - `permissionsAt(identityId, nodeId)`: every permission the identity holds at the node, by grant or inheritance; `permissionsAtMany(identityId, nodeIds)` answers several nodes from one read.
  - `evaluate` returns `{ allowed, reason }`. On a denial `reason` is `permission_not_held`, `outside_grants`, `expired`, `not_yet_effective` or `node_missing`. The grant roots are read with `include=windows`, so a grant that ends before the TTL is re-read at its boundary.
  - `onDecision` and `onDenied` options, fired after every verdict and never awaited; a hook that throws is ignored.
  - `canopy.identities.accessibleNodes(id, { permission, max_nodes })` wraps `GET /api/v1/identities/:id/accessible-nodes`, and `canopy.identities.permissions(id, { node_id })` takes the node.
  
  This version reads `GET /api/v1/identities/:id/grants?include=windows`, which Canopy serves from the same release that adds the accessible-nodes endpoint; against an older API the read is refused and every check fails, so upgrade after the API has it.
  
  `@canopy-io/nestjs` accepts `onDecision` and `onDenied` in `CanopyModuleOptions` and passes them to the authorizer; the guard's own behaviour is unchanged.

## 0.10.0

### Minor Changes

- f2ee649: `LocalAuthorizer` is held to Canopy's own authorization rules. Its suite replays the conformance vectors Canopy publishes at `/conformance/authorization.json`, the same cases Canopy's API suite replays end to end, and `npm run generate` keeps the copy in step with the published one.
  
  The grant roots (`GET /api/v1/identities/:id/grants`) and the hierarchy's parent edges (`GET /api/v1/nodes/parents`) now carry the `model_version` of the authorization model they describe. `LocalAuthorizer` refuses a version it does not know with `CanopyAuthorizerError` (`authorizer.model_version_unknown`), which `authorizationErrorStatus` and the NestJS guard answer as a `500` misconfiguration, rather than walking rows whose meaning has changed. It knows version 1. This release requires a Canopy that sends `model_version`; against one that does not, every check is refused, so upgrade after the API has it.
  
  `@canopy-io/nestjs` picks up the new authorizer; its own options and behaviour are unchanged.

## 0.9.0

### Minor Changes

- 436d639: Follows Canopy's paged hierarchy, grant, session and directory group reads. These endpoints now answer `{ items, pagination }`, at most 100 to a page, where they used to answer the whole collection.
  
  `LocalAuthorizer`, and so `CanopyGuard`, reads every page of an identity's grant roots (now one row per permission and node) and every page of the hierarchy's parent edges, 100 at a time. Revalidation still costs one request: only the hierarchy's first page is sent with its `ETag`, and a `304` keeps the held copy. When the hierarchy has changed, every page is read again, and a rebuild over several pages is confirmed against the first page's `ETag` so a change made mid-read is not kept half-applied. `snapshot()` gains `grantPages` and `treePages`, the page requests behind `grantFetches` and `treeRequests`. Earlier versions deny every check against a Canopy that answers grants as one row per node, so upgrade before that API reaches you.
  
  Caller shapes that changed:
  
  - `identities.sessions(id, query?)` returns a `Paginator` instead of a promise of `{ items }`, and takes `page` and `take`. Use `for await`, `.all()` or `.first()`.
  - `organizations.listDirectoryGroups(id, query?)` returns a `Paginator`, and takes `page`, `take`, `q` (display name or external id) and `sort_by` (`name`, the default, or `created`). The item type is exported as `OrganizationDirectoryGroupItem`.
  - `permissions.evaluateBulk` takes between 1 and 100 checks; more is refused with a `400`.
  - The generated types follow the API: `GET /api/v1/nodes` and `GET /api/v1/nodes/:id/tree` answer pages of flat nodes (`ScopedNodeResponseDto`, linked by `parent_node_id`) instead of a nested tree with its scope, `GET /api/v1/nodes/:id/children` is paged, and `IdentityGrantResponseDto` carries `node_id` instead of `nodes`. Several lists' `sort_by` is now typed to the columns each accepts.
  
  `@canopy-io/nestjs` picks up the new authorizer; its own options and behaviour are unchanged.

## 0.8.0

### Minor Changes

- 621b9a6: `TokenVerifier` accepts identity tokens only by default. Tokens Canopy signs for its own administrators (`user`), staff (`platform`) and API key flows (`api_key`) are refused with `token.type_not_allowed` unless named in the new `allowedTypes` option; `CanopyTokenGuard` takes it under `verify.allowedTypes`.
  
  When Canopy cannot be reached as cached signing keys come due for a refresh, the verifier keeps verifying with the keys it holds instead of failing every request until the issuer is back. A token signed by a key the verifier has never seen, during an outage, is reported as `token.jwks_unavailable` (503) rather than `token.key_not_found` (401).
  
  New exports `tokenErrorStatus` and `authorizationErrorStatus` turn a failed verification or authorization check into the HTTP status and message to answer with; the NestJS guards use them. The node README's verification example now names its Environment, and documents the 503 and the per-process reach of `LocalAuthorizer.invalidate()`.

## 0.7.2

### Patch Changes

- 66415c2: The NestJS README's first `CanopyModule.forRoot` example now includes the required `verify` option, and `@canopy-io/node`'s types are regenerated from the published spec, adding the `branding.view` and `branding.manage` API key scopes. No behaviour changes.

## 0.7.1

### Patch Changes

- 221e502: `LocalAuthorizer` keeps its copy of the hierarchy in about 40% less memory: one id string per node instead of two. A parsed `GET /api/v1/nodes/parents` response holds each node id twice, as the node's own `id` and again in its children's `parent_node_id`, and the cache used to keep both copies. A 50,000-node hierarchy now costs about 4.6 MB rather than 7.4 MB. Answers are unchanged.

## 0.7.0

### Minor Changes

- b336767: **Breaking:** the authorizer's cache window is capped at five minutes. `LocalAuthorizer`'s `ttlMs` (and `CanopyModule`'s `authorizationTtlMs`) above `300_000`, below `0`, or not a number now throws a `RangeError` when the authorizer is created. The window is how long a revoked user keeps access, so a longer one is refused rather than honoured. The default (60 seconds) and `0` (read fresh on every check) are unchanged. `MAX_TTL_MS` is exported.
- b336767: **Breaking:** `TokenVerifier` no longer defaults its issuer. Every Canopy Environment is its own issuer with its own signing keys (`https://auth.canopy-io.com/environments/<id>`), so the old default, the bare hosted origin, rejected every identity token. Pass `environmentId`, or `issuer` on a custom auth domain or self-hosted instance; the constructor throws with neither or both. The key set is read from the issuer's own `/.well-known/jwks.json`.

  `CanopyModule` now requires `verify` with `environmentId` (or `issuer`), since it builds the verifier at startup.

  The generated types follow the published API, which now includes OAuth client management (`/api/v1/oauth-clients`); those routes are typed but not wrapped as a resource, like API key management.

## 0.6.0

### Minor Changes

- 30b76ce: **Breaking:** `identities.deactivate()` and `identities.activate()` are removed, because the API no longer offers them to Environment-scoped keys. An identity's active flag is Account-wide, so a key for one Environment could lock a person out of every other one. To cut an identity off from this key's Environment, use `identities.delete()`, which removes it from this Environment only. Deactivating an identity everywhere is done in the Admin Workspace or through directory sync.

  `identities.update()` no longer accepts `is_active`, for the same reason.

  `identities.create()` now documents that `role_id` and `node_id` go together; the API answers 400 when only one is sent, where it used to create the identity with no assignment.

  Identity invite responses no longer declare `environment_id` and `environment_name`, which the API never returned on an Environment-scoped key. Listing invites accepts `sort_by` (`name`, `email` or `created`) with `order`, which the API now honours.

  An organization's SSO binding (`organizations.ssoConnections`) now carries `owner_organization_node_id` on its `sso_connection`, naming the organization when its administrator set the connection up from the organization portal. Unbinding such a connection from its organization answers 409 `organization.sso_connection_owned_cannot_unbind`; disable or delete it instead. The connection status enum no longer lists `failed`, which nothing ever set.

- 30b76ce: SSO connection responses no longer carry `last_login_failure_at`, `consecutive_failures` or `auto_disabled_at`. Nothing ever set them, so they only ever returned their defaults; a connection is disabled only by a person. `last_login_at` stays and now records each successful sign-in through the connection.

### Patch Changes

- 30b76ce: Types regenerated from the spec, with no shape change: the descriptions now say that a deactivated role grants nothing to its holders (`is_active`, the explain trace's `active`), and that an empty `allowed_children` list makes a node type a leaf.

  `Authorizer.invalidate()` documents deactivating or reactivating a role as a change to clear the whole cache for, since it changes access for everyone holding the role at once.

  The identity invite create and resend descriptions say a `password_reset` invite expires after 24 hours; every other invite still expires after 7 days.

## 0.5.0

### Minor Changes

- 0444343: Types regenerated from the spec, which adds five branding fields and makes one existing field nullable.

  One caller shape changed: `product_name` on the effective branding (`GET /api/v1/branding`, `effective`) is now `string | null`. When the customer sets no product name, the hosted pages show none instead of Canopy's, and the response says so with `null`. Code that read it as always a string should handle the absent case.

  Everything else is additive. The stored branding, the effective branding and the update body gain `logo_kind` (`full` or `icon`), `favicon_url`, `background_color`, `terms_url` and `privacy_url`. The API's public operation count stays at 138.

## 0.4.0

### Minor Changes

- e9a9d26: Types regenerated from the live spec, which now declares every response each endpoint gives.

  One caller shape changed: `scopes` on API key creation narrows from any string to the 13 scopes the platform offers (`hierarchy.view`, `hierarchy.manage`, `rbac.view_roles`, `rbac.manage_roles`, `rbac.view_assignments`, `rbac.manage_assignments`, `permissions.evaluate`, `identity.view`, `identity.manage`, `api_key.view`, `api_key.manage`, `webhook.view`, `webhook.manage`). The API already refuses any other value with `400`, so code that compiled against the old type and passed an unknown scope was failing at runtime; it now fails at compile time instead.

  Everything else is additive. `operations` and `paths` now type the error responses each endpoint can return (`400`, `403`, `404`, `409`, `429`) with Canopy's error envelope, where before most declared only their success. The API's public operation count stays at 138.

## 0.3.12

### Patch Changes

- 7acdc44: Read and revoke an identity's sessions from your backend. `identities.sessions(id)` lists every live session the identity holds, newest first, with when and where it was signed in, when it expires and the organization it acts in, so you can confirm a sign-out from your own side. `identities.revokeSession(id, sessionId)` ends one of them and leaves the rest signed in, and `identities.revokeSessions(id)` ends them all. `IdentitySessionItem` types one session.

  The generated types also pick up what the API added alongside: an SSO test sign-in result names the `missing_fields`, the `received_attributes`, the SAML `name_id_format` and a `hint` at the fix; a webhook subscription reports `previous_secret_expires_at` while a rotated-out secret still verifies; and the `organization.created` event carries `source: "self_signup"` when the Environment created the organization for a person who registered. No existing caller shape changed. The API's public operation count moves from 136 to 138.

## 0.3.11

### Patch Changes

- 4b08934: Organization policy types regenerated from the live spec. `updatePolicy` accepts `allowed_sign_in_methods`, a non-empty subset of the methods the Environment offers (`password`, `email_otp`, `sso`) or `null` to inherit them all; a method the Environment has off is refused with `organization.policy_loosens`. `getPolicy` returns the field on the organization's own values, on `environment` (what is offered) and on `effective` (what members may use, `["sso"]` alone while `require_sso` is on).

## 0.3.10

### Patch Changes

- b71e786: Webhook types regenerated from the live spec. Deliveries for a change directory sync made (`identity.created`, `identity.env_membership.*`, `organization.member.*`, `assignment.bulk_*`) now type `source: "scim"` and `directory_id`, and the directory's own activity is subscribable: `scim.user.provisioned` / `updated` / `deprovisioned` / `reactivated`, `scim.group.created` / `updated` / `deleted` / `member_added` / `member_removed` / `mapped` / `unmapped`. `identity.created` also types `source: "sso_jit"` with `connection_id` for an identity a first SSO sign-in created.

## 0.3.9

### Patch Changes

- dc7525d: `organizations.setDirectoryGrantableRoles` with an empty list now returns the organization to the Environment's list when one is set, under a connected directory too. It is refused only when there is no Environment list to fall back on. Types regenerated from the live spec; no signatures change.

## 0.3.8

### Patch Changes

- a96ec16: `organizations.resetMemberMfa(id, identityId)` clears a member's second factor (factors, recovery codes and remembered devices) so they enrol again at their next sign-in.

  Types regenerated from the live spec: the organization's SSO connection can be created without `default_role_id` and reports it as nullable, `GET /api/v1/organizations/:id/sso-connection/arrival-roles` lists the roles its sign-ins may arrive with (`is_default`, `administers_organization`), and the directory detail carries `grantable_roles_source` (`organization`, `environment` or `none`). The arrival-roles route is reachable through `canopy.client.request`, like the rest of that connection's routes.

## 0.3.7

### Patch Changes

- 703377c: `organization.deleted` and `organization.deleted_all` webhook deliveries now type `domains_released`, `sso_bindings_removed` and `sso_connections_removed`: deleting an organization releases its email-domain claims, its SSO binding and any connection it owned.

## 0.3.6

### Patch Changes

- 0708712: Typed webhook deliveries.

  - Canopy now publishes a schema per webhook event, and the types are regenerated from it: 37 `Webhook…Event` schemas on the shared envelope, plus `payload_schema` and `resource_types` on `GET /api/v1/webhooks/event-types`. No operation was added or removed.
  - New `WebhookDelivery`, `WebhookEventName`, `WebhookEvent<Name>` and `WebhookEventData<Name>` types, and an `isWebhookEvent(delivery, name)` guard, so a handler reads one event's `metadata` without a cast.
  - `metadata` is now always an object on every delivery.

## 0.3.5

### Patch Changes

- bd5a478: Set up an organization's directory sync (SCIM) from your backend.

  - `organizations.setDirectoryGrantableRoles` and `listDirectoryGrantableRoles` wrap the two new operations, `PUT`/`GET /api/v1/organizations/{id}/directory/grantable-roles`. Naming the roles an organization's identity provider may grant, and the one people arrive with, is what opens directory sync for it. Only your API key can set the list; an organization admin's token can read it and is refused changing it.
  - The rest of an organization's directory is wrapped too: `getDirectory`, `createDirectory`, `removeDirectory`, `listDirectoryTokens`, `mintDirectoryToken`, `rotateDirectoryToken`, `revokeDirectoryToken`, `listDirectoryActivity`, `listDirectoryGroups`, `mapDirectoryGroup` and `unmapDirectoryGroup`. They were already typed and reachable through `client.request`.
  - `base_url` on a directory and on a minted token is now the full URL, including the host, so it can be handed to a customer as it is. If you were putting your API host in front of it, stop.

  The published spec gained 2 operations (132 to 134), both additive, so this is a patch.

## 0.3.4

### Patch Changes

- faefa0a: Type the organization sign-in surface: SSO connection, domains, recovery codes
  and directory sync.

  The API has let a backend configure an organization's own sign-in since
  2026-09-18, and nothing in this package said so. A consumer checking the SDK —
  or the coding agent working for them — found no such operations and concluded
  Canopy could not do it. The published spec now carries 132 operations (was
  102), all additive: no operation was removed or renamed, and no existing
  request or response shape lost a field.

  Newly typed, under `/api/v1/organizations/{id}`:

  - **SSO connection** — create, read, update, remove, import SAML metadata,
    activate, disable, service-provider details, recent sign-ins.
  - **Domains** — list, claim (returns the TXT challenge), verify, remove.
    Routing and just-in-time provisioning read only verified domains.
  - **SSO recovery codes** — regenerate. Turning `require_sso` on through
    `updatePolicy` issues the first batch.
  - **Test sign-in** — start, and read the outcome.
  - **Directory sync** — create, read, remove; mint, rotate and revoke SCIM
    tokens; activity; groups and their role mappings; the roles a directory may
    grant.
  - **Roles** — the roles assignable in the organization.

  Plus Environment branding (read and update).

  These are typed and callable today through `canopy.client.request` with
  `RequestBody<…>` / `ResponseBody<…>`; resource methods for them are not in this
  release. No caller changes are needed to take it.

## 0.3.3

### Patch Changes

- b6b1dd0: Ship the changelog with the package, and create a GitHub Release per published
  version.

  The changelog was written on every release and reachable by nobody: `files`
  omitted it, so npm showed none, and the release workflow pushed tags without
  creating releases, so the Releases page sat empty. A consumer deciding whether
  to take a bump had nothing to read. `CHANGELOG.md` is now in the tarball, each
  README links it and notes that a pre-1.0 minor may break, and the workflow
  opens a release whose body is that version's changelog section.

## 0.3.2

### Patch Changes

- 7e71cc7: Regenerate the request/response types from Canopy's OpenAPI document.
  Additive, no existing caller shape changed:

  - MFA factor entries carry `webauthn_rp_id`: for a passkey, the relying-party
    id it was created under and the only domain it answers on (the
    Environment's own `webauthn_rp_id`, or Canopy's when the Environment names
    none). `null` for every other factor type.

## 0.3.1

### Patch Changes

- 5b06ccf: Regenerate the request/response types from Canopy's OpenAPI document.
  Additive, no existing caller shape changed:

  - Organizations carry `external_id` (your own id, unique per Environment)
    on the create, update, list, and detail shapes, and the list accepts
    `external_id` as an exact-match query.
  - Webhook event-type entries carry `scope` (`"environment"` or
    `"account"`), and `GET /api/v1/webhooks/event-types` now lists every
    event with the scope that subscribes to it, so an environment API key
    learns which events need an account-scoped subscription.

## 0.3.0

### Minor Changes

- 8ad7dd0: Organizations support. Identity tokens minted in an Environment with the
  organizations container on carry `org_id` and `org_role`; both are now
  declared on `CanopyTokenClaims`, and the new `orgContext(claims)` helper
  returns the verified pair (or `null` for a token acting in no organization,
  refusing a half-present pair). `@RequirePermission` gains `scope: "org"`: the
  guard evaluates at the token's `org_id` node through the existing
  `LocalAuthorizer` — an organization is a hierarchy node and a membership is a
  role assignment at it — reading the claim off what `CanopyTokenGuard`
  attached, overridable with the new `resolveOrg` module option. A caller
  acting in no organization is denied without a network call.
- e4ca3ef: Organizations as a container: `canopy.organizations` wraps the tenant API
  (organizations, members, invitations, the per-organization sign-in policy,
  and SSO connection binding), `CanopyTokenClaims` declares `amr`, types are
  regenerated against the current spec, and the wording no longer describes
  organizations as an access model. The published spec now carries 102 operations (was 84), all additive.

## 0.2.0

### Minor Changes

- 13ecf63: `LocalAuthorizer.invalidate(identityId?)` — with an identity id, only that
  identity's cached grants are dropped; the hierarchy and every other identity
  stay warm. This is the shape an assignment webhook wants: invalidate exactly
  the identity the event names. With no argument the behaviour is unchanged
  (drop everything). The jsdoc now also states the multi-instance guarantee
  honestly: an invalidation reaches one process, so behind a load balancer the
  fleet-wide revocation guarantee remains the TTL.

### Patch Changes

- b873daa: Fix type resolution for CommonJS consumers on `node16`/`nodenext`: the
  `exports` map now declares per-condition `types`, pointing `require` at the
  `index.d.cts` the build already emitted. Previously a `require()` that worked
  at runtime was rejected by TypeScript (TS1479), forcing dynamic-import and
  `resolution-mode` workarounds. Verified with `arethetypeswrong` across
  node10, node16-CJS, node16-ESM and bundler resolution.
- 003761a: Regenerate the request/response types from the published OpenAPI document.
  Additive: picks up the permission-usage endpoint
  (`GET /api/v1/permissions/{id}/usage`) and refreshed operation descriptions.
  No existing caller shape changed.

## 0.1.1

### Patch Changes

- 89f0a46: Answer permission checks in-process instead of calling Canopy on every request.

  **Behavior change — `CanopyGuard` no longer makes a network call per guarded request.** It asks a different question, once: rather than "may this identity act _here_", it reads _where_ the identity may act and answers everything after that locally.

  Two things are held, split by what they depend on: the identity's grant roots, and one copy of your hierarchy shared by every identity in the process. A check walks up from the node in question looking for a grant root. Grant roots are never expanded through their descendants — a grant already means "this node and everything beneath it", and expanding would restate the hierarchy once per identity, largest for the near-root grants administrators hold.

  ```ts
  CanopyModule.forRoot({
    apiKey: process.env.CANOPY_API_KEY,
    authorizationTtlMs: 60_000, // the default
    resolveIdentity: (request) => request.user?.sub,
  });
  ```

  **Both are held for at most 60 seconds, which is the delay between an access change and it taking effect.** A revoked user can still act for up to a minute. The window covers everything that can alter an answer, including a moved node — reparenting changes what an inherited grant reaches even though no grant changed, so the hierarchy is revalidated on the same cadence and not a slower one.

  Set `authorizationTtlMs: 0` to switch caching off and read fresh on every check. That reinstates a round trip per request, so reach for it knowingly. For a single high-value operation, ask the API directly through the injected client instead — `canopy.permissions.evaluate` is unchanged.

  Do not shorten the window below the gap between a user's requests: every request then finds the cache expired and refetches, which is the per-request traffic this removes.

  **`LocalAuthorizer`** (`@canopy-io/node`) is the same machinery without NestJS. **`requestConditional`** sends a validator you already hold and reports whether anything changed, so something expensive can be revalidated cheaply.

  **Requires a credential that can read both halves.** A `full_access` API key already can; a scoped one needs `identity.view` and `hierarchy.view`. Without the latter the hierarchy endpoint answers an empty tree and a `200` — so a node-scoped check raises `CanopyAuthorizerError` rather than returning `false`. Not being able to see the hierarchy is not the same as the identity lacking the permission, and answering `false` there would deny every node-scoped request while looking entirely healthy.

  `CanopyGuard` still fails closed at every step. A `404` with no error code — the API not serving the grants endpoint at all — is reported as a misconfiguration rather than a denial, because denying there would take out every guarded route at once while reading as ordinary policy.

- 89f0a46: Verify Canopy access tokens locally, and guard a route with the result.

  `TokenVerifier` checks Canopy's RS256 signatures against the published key set: one JWKS fetch, then a signature check per request with no network at all. Authorization asks the API a question; authentication does not need to.

  ```ts
  const verifier = new TokenVerifier();
  const claims = await verifier.verify(bearerToken);
  ```

  The traps are why this ships rather than being left to each caller. The algorithm is pinned, so `alg: none` and HMAC key-confusion cannot get in. Refetches triggered by an unknown `kid` are floored, so a forged header cannot amplify one inbound request into one outbound fetch — and the same floor applies when the key set is empty or stale, which is the case an issuer outage produces. The JWKS read is bounded by a deadline, because verification sits on the request path and an unbounded read there is an unbounded inbound request. A token carrying an `aud` is refused rather than ignored when no audience was configured. And a **pre-auth** token — genuine, correctly signed, issued before the user selected an Account — is refused, because treating one as a session is a privilege escalation.

  `sub` and `type` are validated rather than asserted. They are declared on `CanopyTokenClaims` but arrive as parsed JSON, and a `string` that is actually `undefined` is worse than a rejected token because it looks like an answer.

  **`CanopyTokenGuard`** (`@canopy-io/nestjs`) applies this to a route and attaches the claims, for applications with no auth layer in front:

  ```ts
  @UseGuards(CanopyTokenGuard, CanopyGuard)
  @RequirePermission("documents.read")
  findAll() {}
  ```

  Order matters — `CanopyGuard` reads what `CanopyTokenGuard` attached. Claims land on `request.canopyToken`, not `request.user`, which belongs to Passport. Skip the guard entirely if you already run your own JWT middleware; nothing else depends on it.

  A rejected token is a `401` whatever the detail. The exception is `token.jwks_unavailable`, which answers **503**: not being able to verify is not the same as failing to verify, the caller's token may be perfectly good, and telling a client its token is stale during a key-server outage only aims a refresh storm at the thing that is already down.

- 41241ca: Cancellation, per-request headers, per-call deadlines, and two correctness fixes on the authorization path.

  **Behavior change — `identities.assignments` is paginated.** It now returns a `Paginator` rather than a single response, and accepts query parameters. The endpoint is paginated at 20 per page; the previous signature returned only the first page while documenting itself as "every role this identity holds", so an identity with more than 20 assignments was silently under-reported — the dangerous direction to be wrong in on an authorization surface.

  ```ts
  // before — first page only
  const { items } = await canopy.identities.assignments(id);

  // after — every page
  const all = await canopy.identities.assignments(id).all();
  for await (const assignment of canopy.identities.assignments(id)) {
  }
  ```

  **The permission evaluations now retry a 5xx.** `evaluate`, `evaluateBulk` and `explain` are POSTs only because the question travels in a body — they compute a decision and write nothing. They were subject to the client's POST-is-not-idempotent rule, which made the hot path the least resilient call in the SDK. They are now marked idempotent; endpoints that create are unchanged and still never retried.

  **Behavior change — caller cancellation.** Aborting the `AbortSignal` passed to a request now propagates as an abort (`AbortError`, or whatever `signal.reason` holds) and is never retried. Previously a caller's abort was wrapped as `CanopyConnectionError` and, on an idempotent request, retried — re-issuing a request the caller had already cancelled. An already-aborted signal now short-circuits before `fetch` is called at all, and an abort during retry backoff stops there.

  Timeouts and transport failures are unchanged: they still throw `CanopyConnectionError` and are still retried where the method allows it.

  If you branch on `isCanopyConnectionError` to handle cancellation, match on the abort instead:

  ```ts
  catch (error) {
    if ((error as Error).name === "AbortError") {
      // the caller cancelled
    }
  }
  ```

  **Per-request headers.** `RequestOptions.headers` sets headers for a single call, so the protocol headers the API documents are now reachable: `If-Match` for optimistic concurrency, and `Idempotency-Key` for safe bulk retries. Per-request headers override the client-wide `headers`; the credential is applied last and cannot be replaced by a call site.

  The four wrapped operations whose spec declares `If-Match` take it directly:

  ```ts
  await canopy.roles.update(id, { name: "Editor" }, { ifMatch: role.version });
  await canopy.roles.delete(id, { ifMatch: role.version });
  await canopy.permissions.update(
    id,
    { name: "Read" },
    { ifMatch: permission.version },
  );
  await canopy.permissions.delete(id, { ifMatch: permission.version });
  ```

  **Backoff between retries is now bounded.** `Retry-After` was honoured verbatim, so a `Retry-After: 120` on a 429 blocked the caller for two minutes — outside `timeoutMs`, which only ever bounded a single attempt. The advised delay is now clamped to `maxBackoffMs`, a new client and per-call option defaulting to 30s. A caller's abort is also observed _during_ the wait rather than after it, so cancelling no longer means cancelling once the backoff elapses.

  **Per-call deadlines and retry caps.** `RequestOptions.timeoutMs` and `RequestOptions.maxRetries` override the client-wide values for a single call, and `permissions.evaluate`, `evaluateBulk` and `explain` now accept `CallOptions` (`signal`, `timeoutMs`, `maxRetries`, `headers`). Both were previously constructor-only, so a latency-critical call on the request path had to accept deadlines sized for administrative CRUD. They are worth setting together: a deadline alone still permits `maxRetries + 1` attempts back to back.

  **Fixed.** A 2xx response whose body is not JSON — a gateway answering in place of the API — now throws `CanopyError` carrying the status, instead of a `SyntaxError` surfacing as a misleading "connection failed".

  `CanopyError.retryAfterMs` is now a declared, typed field. It was previously attached at runtime and invisible to TypeScript.

## 0.1.0

### Minor Changes

- 8e2b399: Add the `Canopy` facade with `permissions`, `identities`, `roles` and `assignments` resources. Every request and response type is derived from the published OpenAPI document rather than hand-written.
- f1a510e: Add the client core: authentication, response-envelope unwrapping, typed errors, and a retry policy that will not repeat a non-idempotent request.
- 345dae8: Add `paginate` — one iterator that walks both offset and cursor pagination, inferring the style from the server's response.
- e21f27f: Add a spec-drift guard that fails when the API's operation surface changes, and relax `roles.list()` and `permissions.list()` to take no arguments now that the published spec no longer marks their filters required.
