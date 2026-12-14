---
"@canopy-io/node": patch
---

The generated API types describe what turning organizations off now does. `PUT` on an Environment's organizations setting with `{ enabled: false }` also turns `organizations_create_on_signup` and `organizations_membership_required` off in the same write, and the `environment.organizations_disabled` event names the ones that were on in `settings_turned_off`. Creating an Environment with `copy_from`, and importing one, answer `400 environment.import_organization_signup_without_organizations` when either setting is on while organizations are off; a `copy_from` Environment whose languages a save on the auth settings would refuse is answered `400` with the same codes an import gives. Only descriptions changed: no type, field or operation was added or removed.
