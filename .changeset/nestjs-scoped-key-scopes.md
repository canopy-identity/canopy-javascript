---
"@canopy-io/nestjs": patch
---

The README's "What the credential needs" lists every scope a scoped key needs for `CanopyGuard`: `oauth_client.view` on the routes that admit service tokens and `rbac.view_assignments` on those that admit agent or delegated tokens, beside `identity.view` and `hierarchy.view`. A key missing one is refused with `403` by Canopy and every guarded route that needs it answers `500`; the README no longer says a key without `hierarchy.view` reads an empty tree.
