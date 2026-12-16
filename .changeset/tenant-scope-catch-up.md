---
"@canopy-io/node": minor
"@canopy-io/browser": patch
"@canopy-io/nextjs": patch
---

`accept_url` on the answers to creating, bulk creating and resending an invitation (`organizations.createInvite()` and the `/api/v1/identity-invites` operations) is now optional in the types: Canopy returns it to an API key and a Console user, never to a caller signed in with an identity access token, such as an organization's administrator. Code that read it as a `string` now has to handle its absence. An invitation's `intent` now includes `grant`, an invitation into an organization for someone already in the Environment. `identities.sessions()` and `identities.revokeSessions()` are described as what they are: the identity's sessions in the caller's Environment, leaving its sessions in the Account's other Environments alone.

The Direct API client's `listSessions()`, `revokeOtherSessions()`, `revokeAllSessions()` and `revokeAllTrustedDevices()` are described as covering the person's sessions and remembered devices in this Environment, as Canopy does, and `revokeAllSessions()` ends the session in the client with the message "Every session in this Environment was ended, this one with them." The client replays Canopy's current published sign-in cases, whose security page copy now names this application. The Next.js proxy's README says the same of ending every session and every trusted device. Nothing else a caller writes changes.
