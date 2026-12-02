---
"@canopy-io/nestjs": minor
---

`onDecision` and `onDenied` now hear every refusal `CanopyGuard` gives, not only the ones the authorizer decides. The guard reports its own, once each and with the same event shape: no identity on the request (`identity_missing`, with an empty `identity_id`), a `node` check with no node or no `resolveNode` (`node_missing`), an `org` check acting in no organization, staff included (`org_missing`), and a subject Canopy does not know (`identity_unknown`, or `acting_client_not_granted` when it is the client acting on a delegated token). The event carries what was known: the permission and the scope, and the identity and the node once resolved. A hook that throws still changes nothing, and none is awaited. A check that could not be decided (Canopy unreachable or rate-limiting, a misconfiguration, a caller hanging up) reaches neither hook. A refusal by a deny carries the deny's id in `decision.deny_id`.

Expect `onDenied` to fire on refusals it did not hear before, and handle the new reasons in an exhaustive `switch` over `decision.reason`.
