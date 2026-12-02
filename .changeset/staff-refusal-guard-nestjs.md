---
"@canopy-io/nestjs": minor
---

`CanopyGuard` answers `403` inside an organization that refuses staff when only a role at the Environment root would allow the check, as the API does, for every identity, members included. `onDecision` and `onDenied` hear it with `decision.reason` `staff_entry_refused` and the refusing organization in `decision.organization_id`; the refusals the guard reports itself carry `organization_id: null`. A version of this package whose `@canopy-io/node` predates authorization model 3 fails closed with a `500` (`authorizer.model_version_unknown`) for staff in an Environment where an organization refuses staff; upgrading is the fix.
