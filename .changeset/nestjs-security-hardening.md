---
"@canopy-io/nestjs": minor
---

`CanopyGuard` recognises an AI agent acting for a person behind your own verifier. With no claims attached by `CanopyTokenGuard` (an app running Passport or its own JWT middleware), the guard decodes the payload of the request's `Authorization: Bearer` token: a `delegated` token is refused `403` (reason `acting_agent_not_granted`) on a route without `@AllowDelegatedTokens()`, and on a route with it the agent in `act.sub` must hold the permission as well as the person. Before, such a token was authorized as the person alone. An app whose token arrives some other way, such as a cookie, attaches the claims it verified at `request.canopyToken` (or `attachTokenAs`).

A check at a node Canopy does not have, such as an id edited in a URL, now answers `403` with reason `node_unknown` and logs no error, where it answered `500` before.
