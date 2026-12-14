---
"@canopy-io/node": minor
"@canopy-io/nestjs": minor
"@canopy-io/nextjs": patch
---

AI agents. An agent is a principal of its own on your Account, with its own credentials, roles and suspend, and it can act for a signed-in person.

- `CanopyAgent` signs an agent in with one of its credentials, a key pair (a signed client assertion) or a secret. `token()` answers the agent's own token, held until a minute before it expires; `actFor(personAccessToken)` exchanges a person's access token for one the agent acts for them with, held for that person's token and never past it. `clear()` drops both.
- `TokenVerifier` accepts the `agent` type and the `delegated` type per call (`alsoAllow: ["agent", "delegated"]`). Both are held to the Environment that issued them: `aud` must be the token's own `environment_id`, and the verifier's `environmentId` when it has one. A delegated token must name an AI agent in `act`. `delegation(claims)` answers `{ identityId, agentId, credentialId }`, and `principalOf(claims)` answers the subject of a check for any token: the person, the machine client, the agent, or the person with the agent acting for them.
- `LocalAuthorizer` decides an agent from its own grants (`principal_type: "agent"`, read from `GET /api/v1/agents/:id/grants`, which needs the `rbac.view_assignments` scope), and a person with an agent acting for them from both (`acting_agent_id`, refused with `acting_agent_not_granted`). An agent's grants are held for at most a minute (`AGENT_TTL_MS`). `applyEvent` drops an agent's grants on `agent.suspended` and `agent.resumed` and on an assignment naming `agent_id`.
- `canopy.agents` manages agents: the record, suspend and resume in the Account, an Environment or an organization, Environment membership, credentials, and role assignments. Every list walks its pages.
- NestJS: `@AllowAgentTokens()` admits an agent's own token on a route, and `@AllowDelegatedTokens()` admits an agent acting for a person; `CanopyGuard` authorizes each from the grants above.
- The generated types and the conformance vectors follow the published API. Internal `@canopy-io/*` dependencies are pinned to exact versions.
