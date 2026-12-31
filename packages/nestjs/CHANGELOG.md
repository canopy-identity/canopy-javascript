# @canopy-io/nestjs

## 0.13.1

### Patch Changes

- Updated dependencies [494df3c]
  - @canopy-io/node@0.35.0

## 0.13.0

### Minor Changes

- 8fd8f48: `TokenVerifier` refuses a token issued to an outside app (an OAuth client registered as another company's app, `app_kind: "third_party"`) with the new code `token.third_party_app_not_allowed`, which `tokenErrorStatus` answers `401`. `CanopyTokenGuard` in `@canopy-io/nestjs` answers it `401` too. Before, such a token was refused by its audience alone, so an API that listed the outside app's `client_id` in `audience` let that company call it as the person who signed in. The outside app's own code, verifying the tokens issued to it, sets `allowThirdPartyAppTokens: true`. `CanopyTokenClaims` types `app_kind`.

### Patch Changes

- Updated dependencies [8fd8f48]
- Updated dependencies [8fd8f48]
  - @canopy-io/node@0.34.0

## 0.12.0

### Minor Changes

- 55fc17b: `CanopyGuard` recognises an AI agent acting for a person behind your own verifier. With no claims attached by `CanopyTokenGuard` (an app running Passport or its own JWT middleware), the guard decodes the payload of the request's `Authorization: Bearer` token: a `delegated` token is refused `403` (reason `acting_agent_not_granted`) on a route without `@AllowDelegatedTokens()`, and on a route with it the agent in `act.sub` must hold the permission as well as the person. Before, such a token was authorized as the person alone. An app whose token arrives some other way, such as a cookie, attaches the claims it verified at `request.canopyToken` (or `attachTokenAs`).
  
  A check at a node Canopy does not have, such as an id edited in a URL, now answers `403` with reason `node_unknown` and logs no error, where it answered `500` before.

### Patch Changes

- Updated dependencies [55fc17b]
  - @canopy-io/node@0.33.0

## 0.11.2

### Patch Changes

- 4612996: The README's "What the credential needs" lists every scope a scoped key needs for `CanopyGuard`: `oauth_client.view` on the routes that admit service tokens and `rbac.view_assignments` on those that admit agent or delegated tokens, beside `identity.view` and `hierarchy.view`. A key missing one is refused with `403` by Canopy and every guarded route that needs it answers `500`; the README no longer says a key without `hierarchy.view` reads an empty tree.
- Updated dependencies [4612996]
  - @canopy-io/node@0.32.0

## 0.11.1

### Patch Changes

- Updated dependencies [4be8f49]
  - @canopy-io/node@0.31.0

## 0.11.0

### Minor Changes

- e68f435: AI agents. An agent is a principal of its own on your Account, with its own credentials, roles and suspend, and it can act for a signed-in person.
  
  - `CanopyAgent` signs an agent in with one of its credentials, a key pair (a signed client assertion) or a secret. `token()` answers the agent's own token, held until a minute before it expires; `actFor(personAccessToken)` exchanges a person's access token for one the agent acts for them with, held for that person's token and never past it. `clear()` drops both.
  - `TokenVerifier` accepts the `agent` type and the `delegated` type per call (`alsoAllow: ["agent", "delegated"]`). Both are held to the Environment that issued them: `aud` must be the token's own `environment_id`, and the verifier's `environmentId` when it has one. A delegated token must name an AI agent in `act`. `delegation(claims)` answers `{ identityId, agentId, credentialId }`, and `principalOf(claims)` answers the subject of a check for any token: the person, the machine client, the agent, or the person with the agent acting for them.
  - `LocalAuthorizer` decides an agent from its own grants (`principal_type: "agent"`, read from `GET /api/v1/agents/:id/grants`, which needs the `rbac.view_assignments` scope), and a person with an agent acting for them from both (`acting_agent_id`, refused with `acting_agent_not_granted`). An agent's grants are held for at most a minute (`AGENT_TTL_MS`). `applyEvent` drops an agent's grants on `agent.suspended` and `agent.resumed` and on an assignment naming `agent_id`.
  - `canopy.agents` manages agents: the record, suspend and resume in the Account, an Environment or an organization, Environment membership, credentials, and role assignments. Every list walks its pages.
  - NestJS: `@AllowAgentTokens()` admits an agent's own token on a route, and `@AllowDelegatedTokens()` admits an agent acting for a person; `CanopyGuard` authorizes each from the grants above.
  - The generated types and the conformance vectors follow the published API. Internal `@canopy-io/*` dependencies are pinned to exact versions.

### Patch Changes

- Updated dependencies [e68f435]
- Updated dependencies [517a1a3]
- Updated dependencies [9799644]
  - @canopy-io/node@0.30.0

## 0.10.1

### Patch Changes

- 6a3947f: The package's author and the licence's copyright holder are named Canopy IO. Nothing a caller writes changes.
- Updated dependencies [6a3947f]
- Updated dependencies [428beca]
  - @canopy-io/node@0.29.1

## 0.10.0

### Minor Changes

- 87156a8: `onDecision` and `onDenied` now hear every refusal `CanopyGuard` gives, not only the ones the authorizer decides. The guard reports its own, once each and with the same event shape: no identity on the request (`identity_missing`, with an empty `identity_id`), a `node` check with no node or no `resolveNode` (`node_missing`), an `org` check acting in no organization, staff included (`org_missing`), and a subject Canopy does not know (`identity_unknown`). The event carries what was known: the permission and the scope, and the identity and the node once resolved. A hook that throws still changes nothing, and none is awaited. A check that could not be decided (Canopy unreachable or rate-limiting, a misconfiguration, a caller hanging up) reaches neither hook. A refusal by a deny carries the deny's id in `decision.deny_id`.
  
  Expect `onDenied` to fire on refusals it did not hear before, and handle the new reasons in an exhaustive `switch` over `decision.reason`.
- 9a6ac67: `CanopyGuard` answers `403` inside an organization that refuses staff when only a role at the Environment root would allow the check, as the API does, for every identity, members included. `onDecision` and `onDenied` hear it with `decision.reason` `staff_entry_refused` and the refusing organization in `decision.organization_id`; the refusals the guard reports itself carry `organization_id: null`. A version of this package whose `@canopy-io/node` predates authorization model 3 fails closed with a `500` (`authorizer.model_version_unknown`) for staff in an Environment where an organization refuses staff; upgrading is the fix.

### Patch Changes

- Updated dependencies [87156a8]
- Updated dependencies [9a6ac67]
  - @canopy-io/node@0.29.0

## 0.9.7

### Patch Changes

- Updated dependencies [30c915c]
  - @canopy-io/node@0.28.0

## 0.9.6

### Patch Changes

- eaee2f6: Follows Canopy's release that gives Direct API tokens an audience: a Direct API access token names the id of the Environment that issued it in `aud`, as a Hosted Login token names its OAuth client. `TokenVerifier`'s `audience` (and `verify.audience` in `CanopyModule`) now takes a list as well as one value, and accepts a token whose `aud` includes any of them, so one verifier with `[clientId, environmentId]` accepts both sign-in kinds of one Environment and refuses a token for another client. A verifier with no `audience` still refuses a token that carries `aud` (`token.audience_unverified`), and its message now names what to set for each sign-in kind; a token with no `aud` is still refused when an audience is set. Machine tokens are still held to `serviceAudience` alone.
- Updated dependencies [f1fca62]
- Updated dependencies [eaee2f6]
  - @canopy-io/node@0.27.0

## 0.9.5

### Patch Changes

- 907bfbb: `LocalAuthorizer` revalidates a subject's grants instead of re-reading them. A refresh sends the `ETag` the held grants came with as `If-None-Match`, and Canopy answers an unchanged subject with `304` after reading only its access versions, so the grants stay in memory and only their expiry moves. Changed grants are read in full, as before. The cache time and what it promises are unchanged: a change still takes effect within `ttlMs`, and a grant still starts or ends at its window's edge. `snapshot()` adds `grantNotModified`. The generated types follow Canopy's current spec, which adds the grants `304` and two branding operations (`ApiBrandingController_uploadImage`, `ApiBrandingController_previewLink`), not wrapped yet. No caller changes are needed.
- Updated dependencies [907bfbb]
  - @canopy-io/node@0.26.0

## 0.9.4

### Patch Changes

- Updated dependencies [a7d473f]
  - @canopy-io/node@0.25.0

## 0.9.3

### Patch Changes

- Updated dependencies [e515be3]
  - @canopy-io/node@0.24.0

## 0.9.2

### Patch Changes

- bd162f7: Document verifying tokens when a backend reaches Canopy at a different address than the one its tokens name: `issuer` as the token's `iss` reads, with `jwksUri` at the address the backend can reach, which must be a loopback address or a `*.localhost` name because Canopy refuses any other hostname. The agent skill also says a backend relaying the passkey sign-in calls sends no `Origin` header, since forwarding the browser's is refused with `403 auth.origin_not_allowed`.
- Updated dependencies [7b022e1]
- Updated dependencies [bd162f7]
  - @canopy-io/node@0.23.4

## 0.9.1

### Patch Changes

- Updated dependencies [739ee6b]
  - @canopy-io/node@0.23.0

## 0.9.0

### Patch Changes

- Updated dependencies [2c9163d]
  - @canopy-io/node@0.22.0

## 0.8.1

### Patch Changes

- Updated dependencies [a7fda0b]
  - @canopy-io/node@0.21.0

## 0.8.0

### Minor Changes

- 1326269: `CanopyTokenRequest<TCustom>` types a request `CanopyTokenGuard` has run on: `request.canopyToken` is `CanopyTokenClaims & TCustom`, so a handler reads the Environment's custom claims typed.

### Patch Changes

- Updated dependencies [1326269]
  - @canopy-io/node@0.20.0

## 0.7.6

### Patch Changes

- Updated dependencies [7acc0ca]
  - @canopy-io/node@0.19.0

## 0.7.5

### Patch Changes

- d09cbb1: The README registers `CanopyModule` with `isGlobal: true` and says why: guarded controllers usually live in feature modules, and without it their guards cannot resolve the token verifier and the application refuses to start. No code change; the option has always existed and still defaults to `false`.

## 0.7.4

### Patch Changes

- Updated dependencies [056f64d]
- Updated dependencies [4a092d0]
  - @canopy-io/node@0.18.0

## 0.7.3

### Patch Changes

- 5de853f: Webhooks reach the `LocalAuthorizer` cache, so a revocation lands on the next local check instead of waiting out `ttlMs`.
  
  - `verifyWebhookSignature({ headers, rawBody, secret })` checks a delivery's `X-Canopy-Signature`: HMAC-SHA256 over `{id}.{timestamp}.{raw body}`, compared in constant time on Web Crypto, so it runs in edge workers as well as Node. It accepts either signature while a rotation's window is open, takes several secrets while you roll one out, and refuses a timestamp more than five minutes from the clock (`toleranceSeconds`). It resolves `false`, never rejects.
  - `authorizer.applyEvent(delivery)` drops what a webhook delivery or change-feed entry makes stale and answers what it dropped: the subjects an assignment, membership, identity-status, single-person deny or machine-client change names; everything for a role, permission, node, schema, organization creation or deletion, role deny or directory group mapping; nothing for a change that moves no one's access. An event this version does not know drops everything.
  - `authorizer.replayChanges({ cursor })` reads `GET /api/v1/changes` to the newest change, applies each, and answers the cursor to resume from: for catching up after a restart, or polled on every instance in place of webhooks.
  - `invalidate` now also discards a read already in flight, so a check that began before a change cannot put the access it revoked back in the cache for a whole window.
- Updated dependencies [3b4bc7f]
- Updated dependencies [5de853f]
  - @canopy-io/node@0.17.0

## 0.7.2

### Patch Changes

- 7d31f2f: `LocalAuthorizer` understands authorization model version 2, which Canopy answers in an Environment that holds a deny. A deny refuses a permission to an identity, a machine client or a role's holders at a node and everything beneath it, whatever the grants allow. The grants read carries the subject's deny roots beside its grant roots, already resolved by Canopy (the roles it holds, the exception roles that spare it), and the authorizer applies them from the same cache and TTL:
  
  - `evaluate` refuses with the new reason `denied` when a deny root for the permission is at the node or above it, before any grant is looked at. An `app_wide` check holds while one grant in effect stands clear of every deny, and is `denied` when none does. A check on a permission with a deny reads the tree even for a grant at the node itself.
  - `grantRoots` and `accessibleNodes` leave out a root a deny refuses and name `excludedRoots`, the deny roots beneath a root, each cutting out its subtree. `accessibleNodes` leaves those subtrees out of `nodes`, and `envWide` is false while anything is excluded. A filter by roots must exclude `excludedRoots` too.
  - `holdsAnywhereUnder` answers `{ held, roots, excludedRoots }`; a deny at the subtree's root or above it refuses the whole subtree.
  - `permissionsAt` and `permissionsAtMany` leave out a permission a deny refuses at the node.
  
  `LocalDenialReason` gains `denied`, so an exhaustive `switch` over it needs the new case. A version 1 answer, from a Canopy without denies, carries none and is read as before. The conformance bundle gains the `denies` vector, which the authorizer answers, and is published at model version 2.
  
  The spec now has 197 operations. Generated types cover the Denies routes (`/api/v1/denies`: list, get, create, preview, reach, remove), unwrapped like the other management routes, `deny_id` on an evaluation refused by a deny, and the reads and previews released beside them.
- Updated dependencies [7d31f2f]
  - @canopy-io/node@0.16.0

## 0.7.1

### Patch Changes

- e957aa1: `authorizer.holdsAnywhereUnder(identityId, permission, subtreeRootId)` answers whether the identity holds the permission at a node or anywhere beneath it, as `{ held, roots }`: `roots` is the subtree root alone when a grant at or above it reaches the whole subtree, otherwise the topmost granted nodes inside it. It is the question a menu inside an organization asks, which `app_wide` cannot, since that covers the whole Environment. It is a read for menus and lists, never a guard: a write still checks the node it writes to. It answers from the same cached grants and tree as a check, takes `{ principalType: "service" }` like the other reads, and raises `authorizer.hierarchy_incomplete` for a node the readable hierarchy does not contain. The conformance bundle gains the `holds-anywhere-under` vector, which the authorizer answers.
  
  Your own staff (identities holding a role at the Environment root) carry `org_scope: "all"` on their tokens, now typed on `CanopyTokenClaims`. `orgContext(claims)` gains `staff`, true when a staff session is inside a customer's organization. `canopy.organizations.listStaffActivity(id, query)` pages through every staff entry into an organization and every refusal, filtered by `kind` (`entered` or `refused`), searched by `q`, sorted by `created` or `actor`.
  
  The spec now has 176 operations. Generated types cover the staff activity, the organization policy's `staff_entry`, and an organization's own roles and integrations, which stay unwrapped like its other delegated administration routes.
  
  In `@canopy-io/nestjs`, `scope: "org"` still evaluates only at the token's `org_id`. A staff token that has not entered an organization is denied with a message saying it enters with `switch-organization`; the guard never takes the organization from the route, since entering is what the customer's organization records and may refuse.
- Updated dependencies [e957aa1]
  - @canopy-io/node@0.15.0

## 0.7.0

### Minor Changes

- 174f157: Machine clients. An OAuth client registered with `client_kind: machine` holds roles of its own and obtains tokens for itself with the `client_credentials` grant: `type: "service"`, `sub` and `client_id` set to its `client_id`, `gty: "client_credentials"`, and its organization's claims when it is pinned to one. `TokenVerifier` still accepts identity tokens only by default; `verify(token, { alsoAllow: ["service"] })` admits a service token on that one call, held to the new `serviceAudience` option (the audience your API answers to, which the token's `aud` names); without it a service token answers `token.audience_unverified`. In NestJS, `@AllowServiceTokens()` on a route or controller makes `CanopyTokenGuard` admit it there, and `CanopyGuard` then evaluates the client's own grants, chosen from the verified claims.
  
  `LocalAuthorizer` reads a machine client's grants from `GET /api/v1/oauth-clients/:id/grants` when a check carries `principal_type: "service"`; `grantRoots`, `accessibleNodes`, `permissionsAt`, `permissionsAtMany` and `invalidate` take `{ principalType: "service" }`. A client and an identity are cached apart, and an assignment webhook naming a machine client carries its `client_id` (`data.metadata.client_id`) to invalidate by. The conformance bundle gains the `machine-clients` vector, replayed as service-token checks against each client's own grants.
  
  `orgContext(claims)` returns `{ orgId, orgRoles, orgRoleIds }` and now requires `org_role_ids` beside `org_id` and `org_roles`, paired with the names position for position; a token missing it, or with lists of different lengths, answers `null`. A `CanopyGuard` denial reads "Caller does not hold" in place of "Identity does not hold".
  
  The spec now has 157 operations. Generated types cover machine clients (`client_kind`, `organization_node_id`, `allowed_audiences`), their assignment and grant routes, and roles that belong to one organization.

### Patch Changes

- Updated dependencies [174f157]
  - @canopy-io/node@0.14.0

## 0.6.1

### Patch Changes

- Updated dependencies [51fd41e]
  - @canopy-io/node@0.13.0

## 0.6.0

### Minor Changes

- 10d3583: Organization membership is admission, not a role. Identity tokens carry `org_roles` (the names of the roles held at the organization node, sorted, possibly empty) in place of `org_role`; `orgContext(claims)` returns `{ orgId, orgRoles }`, and refuses a token carrying one claim without the other. An empty `orgRoles` is a member holding no role at the organization node, so authorize by evaluating rather than by the list. The conformance bundle gains the `organization-membership` vector: a grant inside an organization counts only while the membership is active, which the grants `LocalAuthorizer` caches already reflect.
  
  `organizations.changeMemberRole()` is gone with its route: a member's role at the organization is an assignment at the organization node, written through `assignments.create()`, `assignments.update()` and `assignments.delete()` with the organization node as `node_id`. `assignments.update()` takes `{ ifMatch }` and sends it as `If-Match`; a stale version answers `409 assignment.version_mismatch`. `organizations.removeMember()` deactivates the membership and revokes every role the member held in the organization. Member rows carry `status`, `source`, `joined_at` and `roles[]` in place of the single `role`.

### Patch Changes

- Updated dependencies [10d3583]
  - @canopy-io/node@0.12.0

## 0.5.0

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

### Patch Changes

- Updated dependencies [6cbddf8]
  - @canopy-io/node@0.11.0

## 0.4.2

### Patch Changes

- f2ee649: `LocalAuthorizer` is held to Canopy's own authorization rules. Its suite replays the conformance vectors Canopy publishes at `/conformance/authorization.json`, the same cases Canopy's API suite replays end to end, and `npm run generate` keeps the copy in step with the published one.
  
  The grant roots (`GET /api/v1/identities/:id/grants`) and the hierarchy's parent edges (`GET /api/v1/nodes/parents`) now carry the `model_version` of the authorization model they describe. `LocalAuthorizer` refuses a version it does not know with `CanopyAuthorizerError` (`authorizer.model_version_unknown`), which `authorizationErrorStatus` and the NestJS guard answer as a `500` misconfiguration, rather than walking rows whose meaning has changed. It knows version 1. This release requires a Canopy that sends `model_version`; against one that does not, every check is refused, so upgrade after the API has it.
  
  `@canopy-io/nestjs` picks up the new authorizer; its own options and behaviour are unchanged.
- Updated dependencies [f2ee649]
  - @canopy-io/node@0.10.0

## 0.4.1

### Patch Changes

- 436d639: Follows Canopy's paged hierarchy, grant, session and directory group reads. These endpoints now answer `{ items, pagination }`, at most 100 to a page, where they used to answer the whole collection.
  
  `LocalAuthorizer`, and so `CanopyGuard`, reads every page of an identity's grant roots (now one row per permission and node) and every page of the hierarchy's parent edges, 100 at a time. Revalidation still costs one request: only the hierarchy's first page is sent with its `ETag`, and a `304` keeps the held copy. When the hierarchy has changed, every page is read again, and a rebuild over several pages is confirmed against the first page's `ETag` so a change made mid-read is not kept half-applied. `snapshot()` gains `grantPages` and `treePages`, the page requests behind `grantFetches` and `treeRequests`. Earlier versions deny every check against a Canopy that answers grants as one row per node, so upgrade before that API reaches you.
  
  Caller shapes that changed:
  
  - `identities.sessions(id, query?)` returns a `Paginator` instead of a promise of `{ items }`, and takes `page` and `take`. Use `for await`, `.all()` or `.first()`.
  - `organizations.listDirectoryGroups(id, query?)` returns a `Paginator`, and takes `page`, `take`, `q` (display name or external id) and `sort_by` (`name`, the default, or `created`). The item type is exported as `OrganizationDirectoryGroupItem`.
  - `permissions.evaluateBulk` takes between 1 and 100 checks; more is refused with a `400`.
  - The generated types follow the API: `GET /api/v1/nodes` and `GET /api/v1/nodes/:id/tree` answer pages of flat nodes (`ScopedNodeResponseDto`, linked by `parent_node_id`) instead of a nested tree with its scope, `GET /api/v1/nodes/:id/children` is paged, and `IdentityGrantResponseDto` carries `node_id` instead of `nodes`. Several lists' `sort_by` is now typed to the columns each accepts.
  
  `@canopy-io/nestjs` picks up the new authorizer; its own options and behaviour are unchanged.
- Updated dependencies [436d639]
  - @canopy-io/node@0.9.0

## 0.4.0

### Minor Changes

- 621b9a6: `TokenVerifier` accepts identity tokens only by default. Tokens Canopy signs for its own administrators (`user`), staff (`platform`) and API key flows (`api_key`) are refused with `token.type_not_allowed` unless named in the new `allowedTypes` option; `CanopyTokenGuard` takes it under `verify.allowedTypes`.
  
  When Canopy cannot be reached as cached signing keys come due for a refresh, the verifier keeps verifying with the keys it holds instead of failing every request until the issuer is back. A token signed by a key the verifier has never seen, during an outage, is reported as `token.jwks_unavailable` (503) rather than `token.key_not_found` (401).
  
  New exports `tokenErrorStatus` and `authorizationErrorStatus` turn a failed verification or authorization check into the HTTP status and message to answer with; the NestJS guards use them. The node README's verification example now names its Environment, and documents the 503 and the per-process reach of `LocalAuthorizer.invalidate()`.

### Patch Changes

- Updated dependencies [621b9a6]
  - @canopy-io/node@0.8.0

## 0.3.1

### Patch Changes

- 66415c2: The NestJS README's first `CanopyModule.forRoot` example now includes the required `verify` option, and `@canopy-io/node`'s types are regenerated from the published spec, adding the `branding.view` and `branding.manage` API key scopes. No behaviour changes.
- Updated dependencies [66415c2]
  - @canopy-io/node@0.7.2

## 0.3.0

### Minor Changes

- b336767: **Breaking:** the authorizer's cache window is capped at five minutes. `LocalAuthorizer`'s `ttlMs` (and `CanopyModule`'s `authorizationTtlMs`) above `300_000`, below `0`, or not a number now throws a `RangeError` when the authorizer is created. The window is how long a revoked user keeps access, so a longer one is refused rather than honoured. The default (60 seconds) and `0` (read fresh on every check) are unchanged. `MAX_TTL_MS` is exported.
- b336767: **Breaking:** `TokenVerifier` no longer defaults its issuer. Every Canopy Environment is its own issuer with its own signing keys (`https://auth.canopy-io.com/environments/<id>`), so the old default, the bare hosted origin, rejected every identity token. Pass `environmentId`, or `issuer` on a custom auth domain or self-hosted instance; the constructor throws with neither or both. The key set is read from the issuer's own `/.well-known/jwks.json`.

  `CanopyModule` now requires `verify` with `environmentId` (or `issuer`), since it builds the verifier at startup.

  The generated types follow the published API, which now includes OAuth client management (`/api/v1/oauth-clients`); those routes are typed but not wrapped as a resource, like API key management.

### Patch Changes

- Updated dependencies [b336767]
- Updated dependencies [b336767]
  - @canopy-io/node@0.7.0

## 0.2.4

### Patch Changes

- Updated dependencies [30b76ce]
- Updated dependencies [30b76ce]
- Updated dependencies [30b76ce]
  - @canopy-io/node@0.6.0

## 0.2.3

### Patch Changes

- Updated dependencies [0444343]
  - @canopy-io/node@0.5.0

## 0.2.2

### Patch Changes

- Updated dependencies [e9a9d26]
  - @canopy-io/node@0.4.0

## 0.2.1

### Patch Changes

- b6b1dd0: Ship the changelog with the package, and create a GitHub Release per published
  version.

  The changelog was written on every release and reachable by nobody: `files`
  omitted it, so npm showed none, and the release workflow pushed tags without
  creating releases, so the Releases page sat empty. A consumer deciding whether
  to take a bump had nothing to read. `CHANGELOG.md` is now in the tarball, each
  README links it and notes that a pre-1.0 minor may break, and the workflow
  opens a release whose body is that version's changelog section.

- Updated dependencies [b6b1dd0]
  - @canopy-io/node@0.3.3

## 0.2.0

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

### Patch Changes

- e4ca3ef: Organizations as a container: `canopy.organizations` wraps the tenant API
  (organizations, members, invitations, the per-organization sign-in policy,
  and SSO connection binding), `CanopyTokenClaims` declares `amr`, types are
  regenerated against the current spec, and the wording no longer describes
  organizations as an access model. The published spec now carries 102 operations (was 84), all additive.
- Updated dependencies [8ad7dd0]
- Updated dependencies [e4ca3ef]
  - @canopy-io/node@0.3.0

## 0.1.2

### Patch Changes

- b873daa: Fix type resolution for CommonJS consumers on `node16`/`nodenext`: the
  `exports` map now declares per-condition `types`, pointing `require` at the
  `index.d.cts` the build already emitted. Previously a `require()` that worked
  at runtime was rejected by TypeScript (TS1479), forcing dynamic-import and
  `resolution-mode` workarounds. Verified with `arethetypeswrong` across
  node10, node16-CJS, node16-ESM and bundler resolution.
- Updated dependencies [b873daa]
- Updated dependencies [13ecf63]
- Updated dependencies [003761a]
  - @canopy-io/node@0.2.0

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

- bbfe8e8: Bound the permission check so a slow or unreachable Canopy cannot hold a request open.

  `CanopyGuard` evaluated with the client-wide defaults — a 30s per-attempt timeout and 2 retries — so a hung call could hold an inbound request for roughly 90s plus backoff, on the authorization path of every guarded route.

  The guard now evaluates with a 5s per-attempt deadline (`evaluateTimeoutMs`) and 1 retry (`evaluateMaxRetries`), both configurable and both scoped to the guard — everything else through the injected client keeps the client-wide values. It also caps each wait between attempts at one deadline, because that wait is otherwise set by Canopy's `Retry-After` header and sits outside the deadline entirely: a `Retry-After: 120` on a 429 would have held the inbound request for two minutes regardless of any timeout configured here.

  Worst case is now roughly `evaluateTimeoutMs × (2 × evaluateMaxRetries + 1)` — about 15s with the defaults, against unbounded before.

  ```ts
  CanopyModule.forRoot({
    apiKey: process.env.CANOPY_API_KEY,
    evaluateTimeoutMs: 2_000,
    evaluateMaxRetries: 0,
    resolveIdentity: (request) => request.user.sub,
  });
  ```

  **A failed check now reports what actually failed.** Every Canopy error became `503 Service Unavailable`, so a rejected or unscoped API key — a permanent misconfiguration — was reported as a temporary outage, inviting retries that could never succeed and hiding the bug. Now: an unreachable, rate-limited or `5xx` Canopy is `503`; a rejected API key or a refused question is `500`; an identity Canopy has never heard of is `403`. Every branch still fails closed.

  **A resolver that throws now denies instead of crashing.** `resolveIdentity: (request) => request.user.sub` — the shape the docs suggested — throws on an unauthenticated request, which surfaced as a `500` rather than the documented `403`. Both resolvers are now called defensively: a throw is treated as "could not resolve", the same denial as returning nothing. The documented examples use `request.user?.sub`.

  **Registering the guard globally is documented properly.** Nest runs global guards before controller- and route-scoped ones, so a globally-registered `CanopyGuard` runs before route-level authentication has populated the request and every guarded route denies. The README now says to register your authentication guard globally ahead of it, or to apply both at the route.

  The guard also aborts the check when the caller disconnects while it is in flight, and propagates that abort rather than reporting `503` — a caller hanging up is not Canopy being unavailable, and it is no longer logged as though it were. Disconnect is detected on the response, on a close arriving before anything was written.

  This is resolved per adapter: Express hands back the Node response directly, Fastify hands back a `Reply` whose real response is on `.raw`. A transport with neither, such as GraphQL, runs to the deadline as before. Both adapters are covered by end-to-end tests that boot a real Nest application and hang up a real client mid-check.

- Updated dependencies [89f0a46]
- Updated dependencies [89f0a46]
- Updated dependencies [41241ca]
  - @canopy-io/node@0.1.1

## 0.1.0

### Minor Changes

- 481ee14: Add `@canopy-io/nestjs`, the NestJS integration.

  `CanopyModule.forRoot` registers one configured client and the guard that uses
  it; `@RequirePermission("orders.refund")` on a route turns into a single
  evaluation against Canopy. The `node` scope is the default, so a permission is
  checked at the node the request touches and inherited from ancestors;
  `app_wide` is opt-in because it answers a coarser question and must not guard a
  node-owned resource.

  The guard fails closed. An unresolvable identity, a node check with no node, a
  denial, or an unreachable API all end the request, and an unreachable API is a
  503 rather than a 403 so "we could not decide" is never reported as "you are
  not allowed".
