---
"@canopy-io/node": minor
---

The wrapped creates that Canopy replays on an `Idempotency-Key` take `{ idempotencyKey }` as their last argument: `organizations.create`, `organizations.createInvite`, `organizations.mintDirectoryToken`, `organizations.rotateDirectoryToken`, `agents.addCredential` and `agents.assignRole`. With a key, the call is retried after a `5xx` or a dropped connection and Canopy answers the repeat with the first answer; without one it is sent once, as before. `withIdempotency` and `IdempotencyOptions` are exported for calls made through `client.request`. A test holds the wrappers to the operations the published spec marks `x-canopy-idempotent`, listed in `src/generated/idempotent-operations.json` by `npm run generate`.

`roles.setPermissions`, `organizations.mapDirectoryGroup` and `organizations.unmapDirectoryGroup` take `{ ifMatch }`, as the other writes Canopy versions do: a concurrent change answers `409` instead of being overwritten.

`CanopyError` has `correlationId`, the id Canopy logged the request under, from the error body or the `X-Correlation-Id` header, to quote to Canopy's support. `CanopyAgent` sets it too, from the header on an OAuth refusal.

`CanopyAgent` reads the token endpoint's per-address rate limit, which Canopy answers in its own `{ error }` envelope: the error's `code` is `request.rate_limited` and its message Canopy's, where it was `null` and a generic message. The agent's own limits stay `oauth.invalid_request` with status `429`; `isRateLimited` catches both.

`LocalAuthorizer.applyEvent` and `invalidationFor` drop only the holders an `assignment.bulk_created` event lists in `metadata.affected`, as for the other bulk events, and everything when one is missing. They dropped everything on every bulk create.

`CanopyTokenClaims` types `org_permissions`, `org_permissions_overflow` and `sid`, and the `amr` description names `hwk` (a passkey) and `rba` (a recovery code).

Corrected descriptions, with no change to behaviour: a bearer `accessToken` on the public API is a Console user's token, and an identity's token is accepted on the organization routes only. A scoped key for `LocalAuthorizer` needs `oauth_client.view` for a machine client's grants and `rbac.view_assignments` for an AI agent's, and a key without `hierarchy.view` is refused the tree with `403`, which rejects the check, rather than reading an empty tree; the `authorizer.hierarchy_incomplete` message says what does raise it. The `Idempotency-Key` descriptions name which operations honour it: `identities/bulk-create` and `identity-invites/bulk-create` do, `assignments/bulk-create` does not.
