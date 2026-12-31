---
"@canopy-io/node": minor
---

The types follow Canopy's current API. The body of `PATCH /api/v1/account` no longer has `settings`: the route changes the Account's `name` alone, and Canopy answers `400` to a body that carries `settings`. If your code sends it through `client.request`, remove it. `POST /api/v1/auth-domain/verify` types the `409` (`auth.domain_taken`) it answers when another Environment verified the domain first.
