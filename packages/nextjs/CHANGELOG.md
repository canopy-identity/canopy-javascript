# @canopy-io/nextjs

## 0.6.2

### Patch Changes

- Updated dependencies [494df3c]
  - @canopy-io/node@0.35.0

## 0.6.1

### Patch Changes

- 8fd8f48: An app registered as an outside app of the Environment keeps its people signed in now that `TokenVerifier` refuses an outside app's token by default: `auth()` reads only tokens the app obtained for itself, so it accepts its own. Nothing changes for any other app.
- Updated dependencies [8fd8f48]
- Updated dependencies [8fd8f48]
  - @canopy-io/node@0.34.0

## 0.6.0

### Minor Changes

- 55fc17b: Sign-in returns stay on your site, and a prefetch no longer signs anyone out.
  
  - `/auth/sign-in?returnTo=` takes only a path on this site. A path that a URL parser reads as another site, such as `/<tab>/elsewhere.example`, `/<LF>/elsewhere.example`, `/<tab>\elsewhere.example` or `/x/..//elsewhere.example`, now comes back to `/`; before, the callback sent the browser to that other site.
  - `/auth/sign-out` signs out only on a navigation. Next.js prefetches a `<Link href="/auth/sign-out">` as soon as it is on screen, which signed the person out; now a fetch or a prefetch of the route is answered `403` and ends nothing, and clicking the `<Link>` still signs out, because the router then navigates to the address in full. Both answers carry `Cache-Control: no-store`. An `<a href>` works as before. If your code calls the route with `fetch`, navigate to it instead.

### Patch Changes

- Updated dependencies [55fc17b]
- Updated dependencies [55fc17b]
- Updated dependencies [55fc17b]
  - @canopy-io/browser@0.10.0
  - @canopy-io/node@0.33.0
  - @canopy-io/react@0.4.4

## 0.5.0

### Minor Changes

- 71d3bed: The proxy no longer forwards an address a visitor can choose beside the secret key. `trustedProxyHops` has no default. On Vercel, with neither `trustedProxyHops` nor `clientAddress` set, the proxy reads `X-Forwarded-For` as `trustedProxyHops: 1`, as before, because Vercel replaces the header with the address it saw. On any other host, with neither set, it forwards no address, whatever headers arrive: the app keeps working, but Canopy counts every visitor as one caller, so they share one sign-in limit, and in production the proxy says so once through `console.warn`. An address from the header or from `clientAddress` is forwarded only when it is an IP address, IPv4 or IPv6; anything else is dropped, and in production the proxy warns once without quoting it.
  
  An app that uses the embedded forms and is not on Vercel adds one setting on upgrade: `canopyProxy({ trustedProxyHops: n })`, where `n` is the number of its own proxies that add to `X-Forwarded-For` (`1` behind one reverse proxy or load balancer), or `clientAddress: (request) => …` where the host provides the address some other way. An app that signs in only through Hosted Login sends no address to Canopy and needs nothing.

## 0.4.3

### Patch Changes

- 4612996: `switchOrganization(id)` on a Direct API client with `session: "server"` works through the proxy, where it was answered `404`. The proxy sends the session's refresh token with it and reads the answer as a sign-in's: the new session replaces the one in the sealed cookie, the step-up proof is dropped, and the page receives who is signed in and no token. A second factor the organization asks for first passes on to the page as a sign-in's step does. The call is held to the same rules as the account calls: `POST` only, this site's own pages only, and `401 login_required` with nobody signed in.
- Updated dependencies [4612996]
- Updated dependencies [4612996]
  - @canopy-io/browser@0.9.0
  - @canopy-io/node@0.32.0
  - @canopy-io/react@0.4.3

## 0.4.2

### Patch Changes

- 4be8f49: `accept_url` on the answers to creating, bulk creating and resending an invitation (`organizations.createInvite()` and the `/api/v1/identity-invites` operations) is now optional in the types: Canopy returns it to an API key and a Console user, never to a caller signed in with an identity access token, such as an organization's administrator. Code that read it as a `string` now has to handle its absence. An invitation's `intent` now includes `grant`, an invitation into an organization for someone already in the Environment. `identities.sessions()` and `identities.revokeSessions()` are described as what they are: the identity's sessions in the caller's Environment, leaving its sessions in the Account's other Environments alone.
  
  The Direct API client's `listSessions()`, `revokeOtherSessions()`, `revokeAllSessions()` and `revokeAllTrustedDevices()` are described as covering the person's sessions and remembered devices in this Environment, as Canopy does, and `revokeAllSessions()` ends the session in the client with the message "Every session in this Environment was ended, this one with them." The client replays Canopy's current published sign-in cases, whose security page copy now names this application. The Next.js proxy's README says the same of ending every session and every trusted device. Nothing else a caller writes changes.
- Updated dependencies [4be8f49]
  - @canopy-io/node@0.31.0
  - @canopy-io/browser@0.8.2
  - @canopy-io/react@0.4.2

## 0.4.1

### Patch Changes

- e68f435: AI agents. An agent is a principal of its own on your Account, with its own credentials, roles and suspend, and it can act for a signed-in person.
  
  - `CanopyAgent` signs an agent in with one of its credentials, a key pair (a signed client assertion) or a secret. `token()` answers the agent's own token, held until a minute before it expires; `actFor(personAccessToken)` exchanges a person's access token for one the agent acts for them with, held for that person's token and never past it. `clear()` drops both.
  - `TokenVerifier` accepts the `agent` type and the `delegated` type per call (`alsoAllow: ["agent", "delegated"]`). Both are held to the Environment that issued them: `aud` must be the token's own `environment_id`, and the verifier's `environmentId` when it has one. A delegated token must name an AI agent in `act`. `delegation(claims)` answers `{ identityId, agentId, credentialId }`, and `principalOf(claims)` answers the subject of a check for any token: the person, the machine client, the agent, or the person with the agent acting for them.
  - `LocalAuthorizer` decides an agent from its own grants (`principal_type: "agent"`, read from `GET /api/v1/agents/:id/grants`, which needs the `rbac.view_assignments` scope), and a person with an agent acting for them from both (`acting_agent_id`, refused with `acting_agent_not_granted`). An agent's grants are held for at most a minute (`AGENT_TTL_MS`). `applyEvent` drops an agent's grants on `agent.suspended` and `agent.resumed` and on an assignment naming `agent_id`.
  - `canopy.agents` manages agents: the record, suspend and resume in the Account, an Environment or an organization, Environment membership, credentials, and role assignments. Every list walks its pages.
  - NestJS: `@AllowAgentTokens()` admits an agent's own token on a route, and `@AllowDelegatedTokens()` admits an agent acting for a person; `CanopyGuard` authorizes each from the grants above.
  - The generated types and the conformance vectors follow the published API. Internal `@canopy-io/*` dependencies are pinned to exact versions.
- Updated dependencies [fbc8846]
- Updated dependencies [e68f435]
- Updated dependencies [9799644]
- Updated dependencies [517a1a3]
- Updated dependencies [517a1a3]
- Updated dependencies [94d2e3d]
- Updated dependencies [9799644]
  - @canopy-io/browser@0.8.1
  - @canopy-io/node@0.30.0
  - @canopy-io/react@0.4.1

## 0.4.0

### Minor Changes

- ae7b92c: Sign-up fields, with `@canopy-io/browser` 0.8: `<SignInForm>` asks the Environment's own fields at sign-up and when a new person accepts an invitation, and `<AccountForm>`'s Profile tab shows the person's answers beside the name and saves them together from one save bar. Nothing to configure: both forms read the fields from the Environment.
  
  A sign-in that must finish the person's profile now works through the proxy. It shows a **Finish your profile** screen (`onScreenChange` is called with `"finish-profile"`), after any recovery codes that came with it, and the session is sealed into the cookie, and the form goes to `returnTo` or calls `onSignedIn`, only once the answers are saved. The direct route passes the held sign-in's `completion_token` to the page (with `challenge_token` and the other ceremony handles; before, such an answer was refused with `500` `session_not_delivered`), and forwards `POST …/login/profile`, keeping the session it answers with and the device remembered at the second factor, as any sign-in's.

### Patch Changes

- Updated dependencies [4d31de9]
- Updated dependencies [ae7b92c]
- Updated dependencies [ae7b92c]
- Updated dependencies [6d4bed9]
  - @canopy-io/node@0.29.3
  - @canopy-io/react@0.4.0
  - @canopy-io/browser@0.8.0

## 0.3.2

### Patch Changes

- 6a3947f: The package's author and the licence's copyright holder are named Canopy IO. Nothing a caller writes changes.
- Updated dependencies [6a3947f]
- Updated dependencies [428beca]
- Updated dependencies [6be9bd2]
- Updated dependencies [3968953]
  - @canopy-io/browser@0.7.2
  - @canopy-io/node@0.29.1
  - @canopy-io/react@0.3.1

## 0.3.1

### Patch Changes

- Updated dependencies [87156a8]
- Updated dependencies [fe83328]
- Updated dependencies [9a6ac67]
  - @canopy-io/node@0.29.0
  - @canopy-io/browser@0.7.1

## 0.3.0

### Minor Changes

- e9172c9: `<AccountForm>`, on its own import path, `@canopy-io/nextjs/account-form`, and `accountFormProps()` beside `signInFormProps()`: the embedded account form for the person the session cookie names, through the proxy's direct route, with no token in the browser.
  
  **Breaking:** `signInFormProps()` is now async (`{...await signInFormProps()}`) and its result type, `SignInFormConfig` (now the same type as `EmbeddedFormConfig` and `AccountFormConfig`), adds `identity`: who the session cookie names (`{ id, email, first_name, last_name }`, or `null`), read from the cookie with no request and never a token. `<SignInForm>` hands it to its client, so an invitation knows who is signed in and offers **Sign out**.
  
  The direct route forwards the account form's calls and the sign-in form's invitation and link checks (`invite-info`, `accept-invite`, `verify-email/check`, `verify-email/resend-link`, `reset-password/check`):
  
  - Each call by its method (`GET`, `POST`, `PATCH`, `DELETE`) and path; a path with an id is matched by pattern and the id must be one. Anything else is `404`. A social account link is finished with `POST social-links/complete`, which carries the link's single-use `link_code` and the session's token.
  - The same checks on every method: `Sec-Fetch-Site`, when sent, must be `same-origin` and `Origin` must be the app's. A `GET`, which a browser sends without `Origin` on its own site, passes without one only on `Sec-Fetch-Site: same-origin`. A body must be one JSON object of at most 64 KB; a `DELETE` may have none.
  - The session's access token goes as `Authorization: Bearer` on the person's own calls (`401` `login_required` without a session) and on `invite-info` and `accept-invite` when there is one. A call refreshes the session first when its token is within a minute of expiring, through the same shared refresh a page request uses. `If-Match` goes on with a profile save, and the sessions page's `page` and `take`.
  - The step-up proof is taken out of the step-up answers and kept in the `canopy_step_up` cookie (encrypted, HttpOnly, `SameSite=Strict`, `Secure` over HTTPS, sent only on the direct route, for the proof's remaining life and at most five minutes), sent as `x-mfa-step-up-token` on exactly the routes the API reads it on, and only for the identity that earned it. The page receives `expires_at`. `DELETE …/mfa/step-up` drops it.
  - `POST …/logout` ends the session at Canopy and clears the session and step-up cookies, with no redirect. Ending every session clears them the same way, revoking every trusted device (or an answer that clears Canopy's own remembered-device cookie) clears the remembered device, and a new sign-in or a refused refresh drops the step-up proof.
  - The account calls serve a session the embedded sign-in form opened. A Hosted Login session is refused with `403` `hosted_session` and nothing is sent to Canopy, and `accountFormProps()` throws `CanopyConfigError` for one: a key added through the form is bound to the app's domain, which the hosted pages' challenge cannot use, so that person's account belongs on Canopy's hosted security page. `signInFormProps()` still names a Hosted Login session's person (from its ID token, when it carries an address), and `invite-info` and `accept-invite` still send its token.
  - When Canopy refuses an account call because the session is over (`auth.invalid_token`, `auth.missing_token`, `auth.no_account_context`, `auth.account_deactivated`), the session and step-up cookies are cleared with that answer.
  - A refusal now carries its `data` (the invitation's end date, for one) when it holds no credential. An answer that carries a token or a step-up proof anywhere is refused with `500`.
- bf8e975: Security fixes from a review of the proxy and its cookies.
  
  **Breaking:** every cookie this package sets is renamed and resealed. Over HTTPS the names carry the `__Host-` prefix (`__Host-canopy_session.0`, `__Host-canopy_tx`, `__Host-canopy_device`, `__Host-canopy_step_up`), each `Secure`, on `/` and with no `Domain`, so a sibling subdomain can neither plant nor shadow one. Over HTTP (local development) the names stay unprefixed. Each value is now sealed for its own cookie and opens in no other. Cookies under the old names, or sealed the old way, are not read: everyone signed in through the package signs in again once after the upgrade, and a remembered device asks for its second factor once more.
  
  - **A refresh ends a session only when Canopy refuses the refresh token.** On the Direct API that is a `401` or `403` with `auth.invalid_refresh_token`, `auth.refresh_token_revoked`, `auth.refresh_token_expired`, `auth.user_not_active`, `auth.account_deactivated`, `auth.organization_membership_required` or `organization.staff_entry_refused`, or a successful refresh that delivers no new refresh token to this server; on Hosted Login, `400` `invalid_grant`. A `429`, a server error, a timeout or an answer that is not Canopy's no longer signs the person out: the cookies are kept, the request goes on with the access token while it is valid, and once it has expired a protected page and the form's account calls are answered `429` with `Retry-After`, or `502`. `CanopySessionError` gains `refusesSession`, `status` and `retryAfter`.
  - **The browser's address is counted from the right of `X-Forwarded-For`.** The new `trustedProxyHops` option (a positive whole number, default `1`) says how many of your own proxies add to the header; the address forwarded to Canopy is the entry that many places from the right end, never the first, which the caller writes. With fewer entries, or no header, no address is forwarded and Canopy counts the call by the server's own address. `clientAddress` still replaces the reading. The README lists the hop count for common hosts.
  - **Another site cannot sign a person out.** `GET /auth/sign-out` with a `Sec-Fetch-Site` other than `same-origin` or `none` (another site's link, a sibling subdomain's included) lands on the home page still signed in. A link on the app's own pages, a typed address or a bookmark signs out as before.
  - **The session's chunks are read only while they run without a gap**, at most eight of them, and ending a session clears all eight names.
  - **An unknown credential never reaches the page.** On the direct route's answers, any field whose name ends in `token` (in any case, at any depth) other than a ceremony's handle (`challenge_token`, `enrollment_token`, `passkey_token`, `transit_token`), and any value shaped like a JWT, is refused with `500`.
  - **The step-up proof's cookie is on `/`**, as the `__Host-` prefix requires, instead of only the direct route's path; it stays `SameSite=Strict`, HttpOnly and at most five minutes long.
  - **Who the session names follows the profile.** When the account form reads or saves the profile (`GET me`, `PATCH me`) and Canopy answers with the session's own identity, the name and address the cookie holds, and so `signInFormProps()` and `accountFormProps()`, follow that answer.
- a747547: `<SignInForm>` takes `organization` (an organization's id to sign straight into; the proxy's direct route passes it on with each sign-in), `returnUrl` (where a social or SSO sign-in comes back to) and `onScreenChange`, as the embedded form takes them.
- 8a1f492: **Breaking:** `<SignInForm>` moves from `@canopy-io/nextjs/client` to its own import path, `@canopy-io/nextjs/sign-in-form`. `<CanopySessionProvider>` and `useCanopySession()` stay on `@canopy-io/nextjs/client`, which now holds nothing of the form, so a client component that reads only the session no longer bundles it. `signInFormProps()` and the `SignInFormConfig` and `SignInFormProps` types stay on `@canopy-io/nextjs`.

### Patch Changes

- Updated dependencies [ef254d1]
- Updated dependencies [e9172c9]
- Updated dependencies [e9172c9]
- Updated dependencies [bf8e975]
- Updated dependencies [8d8ca31]
- Updated dependencies [a747547]
- Updated dependencies [a747547]
- Updated dependencies [8a1f492]
- Updated dependencies [8a1f492]
- Updated dependencies [8d8ca31]
  - @canopy-io/browser@0.7.0
  - @canopy-io/react@0.3.0
  - @canopy-io/node@0.28.1

## 0.2.1

### Patch Changes

- Updated dependencies [30c915c]
  - @canopy-io/node@0.28.0

## 0.2.0

### Minor Changes

- 09d63c0: Adds the embedded sign-in form to `@canopy-io/nextjs`, with the session kept on the server. `<SignInForm>` from `@canopy-io/nextjs/client` draws the form in a page of the app; a server component hands it `signInFormProps()`, which returns the publishable key, Canopy's origin and the proxy's route and never a secret. `canopyProxy` answers the form at `/auth/direct` (`routes.direct`): only the Direct API calls the form makes, only from a page whose `Origin` is `CANOPY_APP_URL` (and whose `Sec-Fetch-Site`, when sent, is `same-origin`), only as one JSON object of at most 64 KB. Each is forwarded to Canopy with the configured publishable key and the secret `CANOPY_API_KEY`, the browser's address, user agent and language, and nothing else of the browser's. The access and refresh tokens are sealed into the session cookie and taken out of the answer, so the browser receives who signed in and the next screen; an answer with an access token and no refresh token (a secret key from another Environment) is refused with `500` and sets no cookie. Canopy's cookies are never passed on, every answer is `Cache-Control: no-store`, and a failure to reach Canopy is a `502` in its `{ error }` shape. A remembered device is kept in its own encrypted cookie and sent back on the next sign-in. Refresh and sign-out of such a session go through the Direct API from the proxy; `auth()` verifies its token with the Environment's id as the audience (a Hosted Login session's with the client id, never either for both) and fills `user` from the identity kept in the cookie. `signInPage` sends a signed-out visitor from a protected path to the app's own sign-in page, and `clientAddress` reads the browser's address where `X-Forwarded-For` is not the host's. On a custom auth domain, whose issuer names no Environment, `CANOPY_ENVIRONMENT_ID` (option `environmentId`) gives the Environment's id; it must be a UUID, and the same Environment as an issuer that names one. `CANOPY_CLIENT_ID` and `CANOPY_CLIENT_SECRET` are now required only by Hosted Login, `CANOPY_PUBLISHABLE_KEY` and `CANOPY_API_KEY` only by the form, each naming what needs it when missing. The session cookie now records how the person signed in, so a session sealed by an earlier version reads as signed out.
  
  `createCanopyDirectClient` takes `session: "server"` for a page whose own server keeps the session: a sign-in carries no token, the client reports `signed-in` with the identity, never refreshes, and anything that would need the access token throws `CanopyAuthError` with the code `server_held_session` (`SERVER_HELD_SESSION`). `publicBaseUrl` (default `baseUrl`) is where the browser reaches Canopy itself: the configuration, the form's words and CSS, and the social and SSO starts; `mountSignIn` gives it to `<canopy-captcha>`. With neither option set, nothing changes.

### Patch Changes

- Updated dependencies [8abdc13]
- Updated dependencies [f1fca62]
- Updated dependencies [09d63c0]
- Updated dependencies [9893c6f]
- Updated dependencies [09d63c0]
- Updated dependencies [eaee2f6]
  - @canopy-io/browser@0.6.0
  - @canopy-io/node@0.27.0
  - @canopy-io/react@0.2.0

## 0.1.0

### Minor Changes

- 558786a: Add `@canopy-io/nextjs`: sign a Next.js app in on the server through Canopy's hosted login as a confidential client, keep the session in an encrypted HttpOnly cookie, refresh it in the proxy, and check permissions in server components, route handlers and server actions with `auth()`. Checks the access token can answer cost no request; checks at a node read the identity's grants through `@canopy-io/node`'s local authorizer.
