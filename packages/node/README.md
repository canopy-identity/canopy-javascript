# @canopy-io/node

Call [Canopy](https://canopy-io.com)'s API from your server, verify the access tokens Canopy issues, and answer permission checks in your own process.

## Which package

- **A server in Node.js, or anywhere `fetch` runs:** this package.
- **A NestJS app:** [`@canopy-io/nestjs`](https://www.npmjs.com/package/@canopy-io/nestjs), which installs this one and turns a permission check into a decorator on the route.
- **A Next.js app:** [`@canopy-io/nextjs`](https://www.npmjs.com/package/@canopy-io/nextjs), which installs this one and signs people in on your server.
- **A single-page app with no backend:** [`@canopy-io/browser`](https://www.npmjs.com/package/@canopy-io/browser), or its React and Angular packages.

## Install

```bash
npm install @canopy-io/node
```

Requires Node 18 or later. Ships ESM and CommonJS, and has **zero runtime dependencies**.

Despite the name, it is not Node-only: the client is `fetch` and nothing else, so the same build runs in browsers, on Cloudflare Workers and on Deno.

## Features

- **Typed resource wrappers** for `permissions`, `identities`, `roles`, `assignments` and `organizations` — the ones every integration touches.
- **AI agents.** `CanopyAgent` signs an agent in with its own credential and obtains tokens for it to act for a signed-in person; `canopy.agents` manages agents, their credentials, roles and suspensions, and every list walks its pages.
- **The whole API, typed.** Any operation without a wrapper is reachable through `canopy.client.request` with the same envelope handling, error typing and retry policy.
- **Both credential types.** An API key (`cnpy_…`, sent as `X-API-Key`) for server-to-server calls, or a Console user's token sent as a bearer token. Any other token is answered `403 auth.wrong_principal_type`, except on the organization routes (`/api/v1/organizations/*` and `/api/v1/access-previews/*`), which also admit an organization administrator's identity token.
- **Envelope unwrapping.** All five response shapes are handled, so a call returns the payload rather than a wrapper.
- **Pagination as an async iterator.** One `for await` loop covers both the offset and cursor styles, and `paginate` exposes the same machinery for anything hand-rolled.
- **A retry policy that knows what is safe to replay** — idempotent methods and 429s only, with `Retry-After` honoured and capped.
- **Concurrency and idempotency headers.** `withConcurrency` carries a resource's `version` as `If-Match`; `idempotencyKey` sends `Idempotency-Key` on the wrapped creates the spec marks `x-canopy-idempotent`, and the call is then retried safely.
- **Typed errors.** `CanopyError` carries a stable `code` and the `correlationId` Canopy logged the request under (from the error body, else the `X-Correlation-Id` header; quote it to Canopy's support), `CanopyConnectionError` marks a transport failure, `CanopyTokenError` a rejected token, `CanopyAuthorizerError` a check that could not be decided, each with a type guard.
- **Local access-token verification.** `TokenVerifier` checks Canopy's RS256 signatures against the published key set: one JWKS fetch, then no network on any verification after it.
- **Local authorization.** `LocalAuthorizer` answers permission checks in-process from an identity's grant roots and a shared copy of your hierarchy, so a check costs a walk up the tree rather than a round trip.
- **Webhooks wired to the cache.** `verifyWebhookSignature` checks a delivery in constant time, `authorizer.applyEvent` drops exactly what the change made stale, and `authorizer.replayChanges` catches up from the change feed.
- **Conditional reads.** `requestConditional` sends the validator you already hold and tells you whether anything changed, so something expensive can be held and revalidated cheaply.
- **Deadlines and cancellation.** A per-attempt timeout and a caller's own `AbortSignal`, settable client-wide or per call.
- **Types generated from the published spec**, with CI failing on drift.

## Usage

```ts
import { Canopy, isCanopyError } from "@canopy-io/node";

const canopy = new Canopy({ apiKey: process.env.CANOPY_API_KEY });

// A fresh decision from the API. On the request path, prefer LocalAuthorizer
// (below), which answers in-process.
const { allowed } = await canopy.permissions.evaluate({
  identity_id: identityId,
  permission: "documents.read",
  scope: "node",
  node_id: nodeId,
});

// Pagination is handled for you, whichever style the endpoint uses. Every
// list method returns a Paginator: `for await`, `.all()` or `.first()`.
for await (const identity of canopy.identities.list({ take: 50 })) {
  console.log(identity.email);
}

const newest = await canopy.identities.sessions(identityId).first();

// Errors carry a stable code, not just a message.
try {
  await canopy.assignments.create({
    identity_id: identityId,
    node_id: nodeId,
    role_id: roleId,
  });
} catch (error) {
  if (isCanopyError(error) && error.code === "rbac.assignment_conflict") {
    // Already assigned — not a failure worth surfacing.
  } else {
    throw error;
  }
}
```

Lists answer 20 items a page by default and at most 100 (`take`).
`permissions.evaluateBulk` takes 1 to 100 checks in one request; more is
refused with a `400` and nothing is evaluated, so send a larger set in batches.

Anything without a typed wrapper is reachable the same way, with the same envelope handling and retry policy:

```ts
const page = await canopy.client.request("GET", "/api/v1/audit-events", {
  query: { limit: 50 },
});
```

A request never leaves the route it names. A resource method refuses an id
that is missing, empty, whitespace, `.` or `..` with a `TypeError`, through
the promise it returns (or the first page of a list), and sends nothing, so
`organizations.delete("")` cannot reach `DELETE /api/v1/organizations/`.
`client.request` refuses, the same way, a path that would leave Canopy's
address (`//elsewhere.example/x`) or that has an empty segment, a `.` or `..`
segment (raw or percent-encoded), a backslash or a control character.

No request follows a redirect, so the API key and the body are never sent to
the address one names. A redirect from Canopy's address rejects with
`CanopyConnectionError` with `redirected: true`, and is not retried: set
`baseUrl` (or an agent's `issuer`) to the final address. Logging a client
(`console.log(canopy)`, `JSON.stringify`) never prints its credential or the
`headers` you passed; neither does logging a `CanopyAgent`, its credential or
the tokens it holds.

### Verifying an access token

Authorization asks the API a question. Authentication does not: Canopy signs
access tokens RS256 and publishes the keys, so a token is checked locally —
one JWKS fetch, then no network on any verification after it.

```ts
import { TokenVerifier, tokenErrorStatus } from "@canopy-io/node";

const verifier = new TokenVerifier({
  environmentId: process.env.CANOPY_ENVIRONMENT_ID,
});

try {
  const claims = await verifier.verify(bearerToken);

  claims.sub; // the identity's id
  claims.type; // "identity", the only type accepted by default
  claims.environment_id; // present on identity tokens
} catch (error) {
  // 401 when the token is at fault, 503 when the signing keys could not be
  // read and the token may be good, 500 when the keys' address answered with
  // a redirect (token.jwks_redirected). `error.code` is for your logs:
  // token.expired, token.signature_invalid, token.jwks_unavailable, ...
  const { status, message } = tokenErrorStatus(error);

  return response.status(status).json({ message });
}
```

A verifier accepts only identity tokens, the people who sign in to your
application. Canopy signs tokens for its own administrators (`user`), its
staff (`platform`) and some API key flows (`api_key`) with the same keys and
issuer, so they are refused with `token.type_not_allowed` unless you name them:
`new TokenVerifier({ ..., allowedTypes: ["identity", "user"] })`.

A token issued to an **outside app** (an OAuth client registered as another
company's app, `app_kind: "third_party"`) names the person too, and is signed
with the same Environment keys as your own app's. It is for reading that
person's details from Canopy, not for calling your API, so it is refused with
`token.third_party_app_not_allowed`, even when the app's `client_id` is in
`audience`. If you are writing the outside app itself and verify the tokens
issued to it, set `allowThirdPartyAppTokens: true`.

A **machine client** (an OAuth client registered with `client_kind: machine`)
obtains tokens for itself with the `client_credentials` grant. Its token's
`type` is `service`, its `sub` and `client_id` are the client's `client_id`,
and `gty` is `client_credentials`. Its `aud` names the API it was minted for
(the `audience` the client asked for, or the Environment's default audience),
so name yours as `serviceAudience`; `audience` stays the OAuth client a
person's token is for. Admit service tokens on the one call that serves
machines rather than on the whole verifier, so routes built for people keep
refusing them:

```ts
const verifier = new TokenVerifier({
  environmentId: process.env.CANOPY_ENVIRONMENT_ID,
  serviceAudience: "https://api.example.com",
});

const claims = await verifier.verify(bearerToken, { alsoAllow: ["service"] });

if (claims.type === "service") {
  claims.sub; // the machine client's client_id
}
```

A machine client pinned to an organization carries that organization's claims,
read through `orgContext` like a person's.

An **AI agent** is a principal of its own on your Account, with its own
roles, credentials and suspend. It signs in as itself, and its token's `type`
is `agent`, `sub` and `client_id` the agent's id, `sub_profile` `ai_agent`
and `gty` `client_credentials`. It can also act for a signed-in person: it
exchanges the person's access token for a `delegated` one, whose `sub` is the
person and whose `act` names the agent (`act.sub` its id, `act.sub_profile`
`ai_agent`), and which reaches only what both hold. Both name the Environment
that issued them in `aud`, so neither `audience` nor `serviceAudience` applies:
the verifier accepts one only when `aud` is the Environment its own
`environment_id` states, and the `environmentId` you built the verifier with.
Admit each on the calls built for it, and read the subject of the check with
`principalOf`, or the two principals of a delegated token with `delegation`:

```ts
const claims = await verifier.verify(bearerToken, {
  alsoAllow: ["agent", "delegated"],
});

delegation(claims); // { identityId, agentId, credentialId } on a delegated token, else null

const decision = await authorizer.evaluate({
  ...principalOf(claims), // the person and acting_agent_id, or the agent itself
  permission: "tickets.triage",
  node_id: ticketNodeId,
});
```

Suspending an agent revokes no token it already holds: its tokens verify until
they expire, an hour at most. What stops it is authorization: the agent's
grants come back empty once it is suspended, so a check through
`LocalAuthorizer` refuses it (below). Canopy's own API refuses both types.

The agent's side is `CanopyAgent`. It signs in with one of the agent's
credentials, a key pair (a client assertion signed for every request, RFC 7523) or a secret, and holds each token until a minute before it expires:

```ts
const agent = new CanopyAgent({
  agentId: process.env.CANOPY_AGENT_ID!,
  environmentId: process.env.CANOPY_ENVIRONMENT_ID!,
  credential: {
    kind: "key",
    credentialId: process.env.CANOPY_AGENT_CREDENTIAL_ID!,
    algorithm: "ES256",
    privateKey: process.env.CANOPY_AGENT_PRIVATE_KEY!, // PKCS #8 PEM
  },
});

const own = await agent.token(); // as itself
const forAna = await agent.actFor(anaAccessToken); // for a signed-in person

await fetch("https://api.example.com/tickets", {
  headers: { Authorization: `Bearer ${forAna.accessToken}` },
});
```

A token for a person is held for that person's token and never past it:
Canopy issues it for what is left of the person's token, an hour at most.
Neither token has a refresh token. A refusal throws `CanopyError` with the
OAuth error as its code (`oauth.invalid_client` for a credential that does not
prove the agent or a suspended agent, `oauth.invalid_grant` once the person has
signed out or works in an organization the agent is suspended in, and
`oauth.invalid_request` with status `429` and `retryAfterMs` past the agent's
60 tokens a minute, the Account's agents' tokens a minute together, or a Free
Account's month of tokens). One address sending more than the token
endpoint's own limit is answered `429` with `request.rate_limited`; check
`isRateLimited` to handle every limit alike. Pass `scope: "permissions"` for tokens that list the permission keys
held. On a custom auth domain, pass `issuer` instead of `environmentId`.

If Canopy cannot be reached when the cached keys are due for a refresh, the
verifier keeps verifying with the keys it holds; only a verifier that has never
loaded a key set, or a token signed by a key it has never seen, answers
`token.jwks_unavailable`. The key set is never read through a redirect: one
answers `token.jwks_redirected`, which means `issuer` (or `jwksUri`) is not the
final address.

Every person's token carries an audience: a Hosted Login token your
`client_id`, a Direct API token the id of the Environment that issued it. Name
the one your sign-in issues, or both, as a list, when one backend accepts
both; a token is accepted when its `aud` includes any of them. A token that
has an `aud` is refused rather than ignored when you have not said which
audience you are, so a token minted for another client is never accepted by
accident:

```ts
// Hosted Login
new TokenVerifier({ audience: process.env.CANOPY_OAUTH_CLIENT_ID });

// Direct API
new TokenVerifier({ audience: process.env.CANOPY_ENVIRONMENT_ID });

// Both
new TokenVerifier({
  audience: [
    process.env.CANOPY_OAUTH_CLIENT_ID ?? "",
    process.env.CANOPY_ENVIRONMENT_ID ?? "",
  ],
});
```

Every Environment is its own issuer, so name yours:

```ts
new TokenVerifier({ environmentId: process.env.CANOPY_ENVIRONMENT_ID });
```

On a custom auth domain or a self-hosted instance, set `issuer` instead
(`https://auth.acme.com`, or `<origin>/environments/<id>`). The constructor
throws with neither. Getting it wrong fails closed: tokens are rejected, never
mistakenly accepted.

A self-hosted instance can instead set `CANOPY_BASE_URL` once for the process:
the client calls it and `environmentId` resolves to an issuer under it, so the
code stays what it is on hosted Canopy. An explicit `baseUrl` or `issuer` still
wins.

That holds only while your backend reaches Canopy at the address its tokens
name. A backend that calls it by another name, such as a container using an
internal hostname, gets an issuer the tokens do not carry, and every token is
refused (`Token was issued by "…", not "…"`). Name the two separately: `issuer`
exactly as the token's `iss` reads, and `jwksUri` at the address your backend
can reach.

Canopy serves the signing keys only on its own hosts: the address its tokens
name, a loopback address, or a `*.localhost` name. Any other hostname, such as
a Docker service name, answers `404` with `auth.domain_host_not_served`, so
reach it by a `*.localhost` name (or a loopback address) instead.

```ts
new TokenVerifier({
  // What the token says: the address people sign in at.
  issuer: "https://auth.example.com/environments/<environment_id>",
  // Where this process fetches the signing keys from.
  jwksUri:
    "http://canopy.localhost:8080/environments/<environment_id>/.well-known/jwks.json",
});
```

`CANOPY_BASE_URL` (or `baseUrl`) stays the address the client calls.

With an Environment's **organizations** container on, an identity token also
names the organization the session is acting in and the roles held at that
organization's node, by name and by id. Read them through `orgContext` rather
than off the raw claims: Canopy mints `org_id`, `org_roles` and `org_role_ids`
together, and the helper refuses a partial set or names and ids that do not
pair up:

```ts
import { orgContext } from "@canopy-io/node";

const org = orgContext(claims);

if (org) {
  org.orgId; // the organization — also a hierarchy node id
  org.orgRoles; // the roles held at its node, by name; [] for a member holding none there
  org.orgRoleIds; // the same roles' ids, in the same order
  org.staff; // true for your staff inside a customer's organization
}
```

Your own staff are identities holding a role at the Environment root. Their
tokens carry `org_scope: "all"`, and once one enters a customer's
organization `orgContext` answers with `staff: true` and the root roles as
`orgRoles`. The organization sees every entry in its staff activity
(`canopy.organizations.listStaffActivity(id)`) and can refuse staff
altogether, so say in your interface when a session is staff.

An organization that refuses staff also refuses them its nodes. Inside it, a
role at the Environment root grants nothing, whoever holds it, members
included: only roles at the organization or beneath it count there. So a
`node` check inside it that only a root role would allow is refused with
`staff_entry_refused`, and the decision names the organization in
`organization_id`. The same role still allows at the root, in every
organization that admits staff, and on `app_wide` checks. Machine clients are
never refused. `LocalAuthorizer` reads the refusing organizations with the
grants, so it answers as the API does within its cache TTL, and at once when
the `organization.staff_entry.changed` webhook is passed to
`authorizer.applyEvent`.

`null` is an ordinary answer: every token from an Environment without the
container on, and every identity that belongs to no organization yet. An empty
`orgRoles` is not: membership is admission, and a member may hold roles only
beneath the organization. Authorize by evaluating, never by the list.

A grant inside an organization counts only while the membership is active.
The grants `LocalAuthorizer` caches already apply that: a deactivated
membership drops every grant inside the organization from the next read, so
the authorizer sees it within the cache TTL, and at once when the
`organization.member.removed` webhook is passed to `authorizer.applyEvent`.

Tokens also carry `amr`, how the session was proven (`pwd`, `otp` or `sso`,
plus `mfa` once a second factor was verified), so a backend can insist on
`claims.amr?.includes("mfa")` before a sensitive action.

An Environment can map custom claims onto the token (a `plan` copied from the
identity's or organization's metadata). Name them to `verify` to read them
typed, each optional: `verifier.verify<{ plan?: "free" | "pro" }>(token)`. A
value that is not stored is left off the token, and so is one that did not fit
the token's size limit, which `claims.custom_claims_overflow` reports; treat an
absent claim as not set, and read the value from the API when the token says
it overflowed.

The organizations themselves are wrapped on the client: provision a tenant,
manage its members and invitations, tighten its sign-in policy, bind its
identity provider, and set up its directory sync.

Some of this depends on the Account's plan: creating an organization, and
requiring a second factor or single sign-on in its policy. Where the plan
does not include one, the call is refused with `plan_feature_unavailable`,
and the error's `data.required_plan` names the plan that does. Everything
inside an organization that already exists works on every plan.

```ts
const acme = await canopy.organizations.create({ name: "Acme Corp" });

await canopy.organizations.addMember(acme.id, {
  identity_id: identityId,
  role_id: ownerRoleId,
});

// Invite by email straight to an office, for a fixed window. Someone already
// in the Environment receives a request to join, and accepting is their consent.
await canopy.organizations.createInvite(acme.id, {
  email: "lee@acme.example",
  role_id: agentRoleId,
  node_id: euOfficeId,
  effective_to: "2026-12-31T23:59:59.999Z",
  send_email: true,
});

// An organization only tightens the Environment: a second factor where the
// Environment leaves it optional, and only some of the Environment's ways in.
await canopy.organizations.updatePolicy(acme.id, {
  mfa_required: true,
  allowed_sign_in_methods: ["password", "sso"],
});
```

`create`, `createInvite`, `mintDirectoryToken` and `rotateDirectoryToken` take
`{ idempotencyKey }` as their last argument, as do `agents.addCredential` and
`agents.assignRole`. Generate the key once for the write you mean and send it
on every attempt: Canopy answers a repeat with the first answer, so the SDK
retries the call after a `5xx` or a dropped connection. Without a key the call
is sent once.

```ts
// Stored with the pending write, so a job that runs again sends the same key.
const idempotencyKey = pendingSignup.organizationRequestId;

const globex = await canopy.organizations.create(
  { name: "Globex" },
  { idempotencyKey },
);
```

Directory sync (SCIM) opens when you name the roles an organization's identity
provider may grant; the organization's own admin can read that list but not
change it. The token is returned once, with the full base URL its connector
needs.

```ts
await canopy.organizations.setDirectoryGrantableRoles(acme.id, {
  role_ids: [memberRoleId, leadRoleId],
  default_role_id: memberRoleId,
});

await canopy.organizations.createDirectory(acme.id);

const { token, base_url } = await canopy.organizations.mintDirectoryToken(
  acme.id,
  { name: "Okta" },
);
```

### Handling webhooks

Check every delivery's signature before acting on it, over the body exactly
as it arrived, then hand it to the authorizer and to your own handlers.
Every webhook event has a published schema, and the SDK types deliveries from
it: narrow by event name and read that event's `metadata` without a cast.

```ts
import express from "express";
import {
  isWebhookEvent,
  verifyWebhookSignature,
  type WebhookDelivery,
} from "@canopy-io/node";

app.post(
  "/webhooks/canopy",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const valid = await verifyWebhookSignature({
      headers: req.headers,
      rawBody: req.body,
      secret: process.env.CANOPY_WEBHOOK_SECRET,
    });

    if (!valid) {
      return res.sendStatus(401);
    }

    const delivery = JSON.parse(req.body.toString()) as WebhookDelivery;

    authorizer.applyEvent(delivery);

    if (isWebhookEvent(delivery, "organization.member.added")) {
      const { identity_id, role_id } = delivery.data.metadata;
      // ...
    }

    res.sendStatus(204);
  },
);
```

`verifyWebhookSignature` resolves `false` for a missing header, a signature
that matches no secret, or an `X-Canopy-Timestamp` more than five minutes
from this machine's clock (`toleranceSeconds` changes it). For a while after
you rotate the secret the header carries two signatures, the new secret's
first, so a receiver still holding the old secret keeps verifying. To roll
the new secret out without a gap, pass both: `secret: [newSecret, oldSecret]`.
Only the first five signatures in the header are checked. A `toleranceSeconds`
that is not a finite number of 0 or more (`NaN` from an unset environment
variable read through `Number()`, or `Infinity`) rejects with a `TypeError`
rather than accepting a delivery of any age. It runs on Web Crypto, so it
works in edge workers as well as Node.

Canopy retries a delivery, so the same one can arrive more than once:
`X-Canopy-Webhook-Id` is the same across retries, and a handler treats a
delivery whose id it has seen before as already handled. `applyEvent` is safe
to repeat.

`WebhookEvent<"assignment.updated">` is the delivery of one event, and
`WebhookEventName` is every event a subscription can receive. The API's
`GET /api/v1/webhooks/event-types` names each event's schema in
`payload_schema`. A field the API adds arrives with the next
`npm run generate`.

### Authorizing without a call per request

Asking "may this identity act _here_" on every request puts Canopy in your
request path forever. `LocalAuthorizer` asks the other question — "**where** may
it act" — once, and answers everything after that in-process.

```ts
import { Canopy, LocalAuthorizer } from "@canopy-io/node";

const canopy = new Canopy({ apiKey: process.env.CANOPY_API_KEY });
const authorizer = new LocalAuthorizer(canopy.client);

const { allowed } = await authorizer.evaluate({
  identity_id: identityId,
  permission: "reports.view",
  node_id: nodeId,
});
```

It holds two things: the identity's grant roots, and one copy of your hierarchy
— read as parent edges from `GET /api/v1/nodes/parents` rather than the full
node list, which is 3.7x smaller — shared across every identity in the process. A check walks up from the node in
question looking for a grant root — a grant already means _this node and
everything beneath it_, so the roots are never expanded into their descendants.

Both reads are paged, and the authorizer reads every page, 100 rows at a time:
`GET /api/v1/identities/:id/grants` answers one row per permission and node
it was granted at, and the hierarchy arrives 100 parent edges to a page. Both
are revalidated rather than re-read: the first page is asked for with the
`ETag` the held copy came with, and its `ETag` covers every page, so a `304`
keeps the copy held without reading any other page. Canopy answers an unchanged
identity's grants with a `304` after reading only its access versions, so the
usual refresh is one small request on both sides. When the hierarchy has
changed, every page is read again and the copy rebuilt; a rebuild over several
pages is then confirmed against the first page's `ETag`, and read again if the
hierarchy changed while its pages were being read. At 50,000 nodes a rebuild is
501 requests, and a revalidation is one. Changed grants are read in full, and
`snapshot()` counts the revalidations answered `304` as `grantNotModified` and
`treeNotModified`.

Both are held for at most 60 seconds, which is the delay between an access
change and it taking effect, including a moved node, unless a webhook or the
change feed drops them sooner (see "Revoking before the window lapses"). Set `ttlMs` to change it,
up to five minutes (`300_000`); a longer value throws when the authorizer is
created. Shortening it below the gap between a user's requests saves nothing:
every request then finds the cache expired and refetches.

Each answer is `{ allowed, reason, deny_id, organization_id }`, and carries a
reason when it is no, from what the grant roots and the tree can say:
`permission_not_held`, `outside_grants`, `expired`, `not_yet_effective`,
`denied`, `staff_entry_refused`, `acting_agent_not_granted`,
`node_missing` for a `node` check with no node, or `node_unknown` for a node
the hierarchy does not contain (see below). `deny_id` names the deny that
refused when the reason is `denied`, and is null otherwise. `organization_id`
names the organization that refused staff when the reason is
`staff_entry_refused`, the id the API's `403` carries in
`error.data.organization_id`, and is null otherwise. The grant roots are read
with their windows, so a grant that ends sooner than the TTL is dropped at its
boundary, not at the next expiry. `onDecision` and `onDenied` hooks hear every
verdict after it is reached, with the question and the whole answer,
`deny_id` and `organization_id` included, never awaited and never able to
change it, for audit trails and alerting without a fork of the guard.

Three more reasons are never answered by `evaluate`; a guard reports them to
the same hooks when it refuses a request before there is a question to put,
so one hook sees every refusal (`@canopy-io/nestjs` does): `identity_missing`
(no identity on the request, reported with an empty `identity_id`),
`org_missing` (an organization check on a request acting in none), and
`identity_unknown` (Canopy answered `404` for the subject's grants). An
exhaustive `switch` over `LocalDenialReason` needs all twelve.

A deny refuses a permission at a node and everything beneath it, whatever the
grants allow. The grants read carries the identity's deny roots beside its
grant roots, already resolved by Canopy (the roles it holds, the exception
roles that spare it), so a check refuses with `denied` when a deny root for
the permission is at the node or above it, before any grant is looked at. A
machine client's check follows the API's order for clients instead: the grants
first, so a client granted nothing on the lineage is refused as not granted
(`permission_not_held`, `outside_grants`, `expired`, `not_yet_effective`) and
names no deny, and a deny refuses it only where a grant would otherwise allow.
An AI agent is decided as a person is, denies first. An
`app_wide` check holds while one grant in effect stands clear of every deny,
and reads the grants first for both kinds.
The refusal names the same deny the API's `evaluate` answers in `deny_id`
and its `403` carries in `error.data.deny_id`: on a `node` check, the deny at
the node nearest the root on the lineage; on an `app_wide` check, the deny
root with the lowest node id; and where several denies share that node, the
lowest deny id. So a refusal logged in-process and one the API answers name
the same deny.
Denies ride the same cache and TTL as grants: a deny created or deleted
reaches this authorizer within `ttlMs`, and at once through `applyEvent`,
which drops the one person a deny names and everything for a deny on a role,
since a deny on a role binds everyone holding it.

An organization that refuses staff is weighed after the denies and before the
windows, and only on a `node` check for a person. Inside it the grants at the
Environment root are set aside, and the check is refused with
`staff_entry_refused` only when that decided it: when the grants left would
refuse and the root's would have allowed. Where the grants left refuse anyway,
their own reason answers (`expired` for a root role that has ended,
`permission_not_held` for a permission held nowhere), and a deny on the
lineage still answers `denied` first. The grants read names the refusing
organizations for an identity holding a role at the Environment root, and
Canopy describes that read as authorization model 3. A version of this
package older than the one that understands it fails closed for those
identities with `authorizer.model_version_unknown`, rather than allow inside
an organization what the API refuses.

A machine client's grants are its own, read from
`GET /api/v1/oauth-clients/:id/grants`. Pass `principal_type: "service"` with
the client's `client_id` as `identity_id`; the list reads and `invalidate` take
`{ principalType: "service" }`. The two kinds are cached apart, so a client
never answers from a person's grants. An assignment webhook naming a machine
client carries its `client_id` in `data.metadata.client_id`, the id it is
cached under; `applyEvent` reads it from there. By hand:

```ts
await authorizer.evaluate({
  identity_id: claims.sub,
  principal_type: claims.type === "service" ? "service" : "identity",
  permission: "orders.import",
  node_id: nodeId,
});

authorizer.invalidate(clientId, { principalType: "service" });
```

An AI agent's grants are its own too, read from
`GET /api/v1/agents/:id/grants`, which your API key reads with the
`rbac.view_assignments` scope. Pass `principal_type: "agent"` with the agent's
id as `identity_id`, or spread `principalOf(claims)`; `invalidate` takes
`{ principalType: "agent" }`. An agent's grants are held for at most a minute
(`AGENT_TTL_MS`), whatever `ttlMs` says, so a suspend reaches a process that
hears no webhook within that minute. A suspended agent's grants come back
empty, so every check refuses it. An organization that suspended the agent is
named among the refusing organizations, and a check inside it reads as
`staff_entry_refused`.

For a `delegated` token, ask about the person and pass the acting agent: the
check allows only when both hold the permission there, and refuses with
`acting_agent_not_granted` when the agent does not, or `denied` when a deny
refuses the agent. `principalOf` builds the pair; by hand:

```ts
const acting = delegation(claims);

await authorizer.evaluate({
  identity_id: claims.sub,
  permission: "tickets.triage",
  node_id: nodeId,
  ...(acting ? { acting_agent_id: acting.agentId } : {}),
});
```

A check for an agent acting for a person reads the person's grants and the
agent's, and the hierarchy once: three requests the first time, none for every
check after while both are held, and three revalidations answered `304` once
the minute is up.

```ts
const authorizer = new LocalAuthorizer(canopy.client, {
  onDenied: ({ query, decision }) =>
    audit.record("denied", {
      ...query,
      reason: decision.reason,
      deny_id: decision.deny_id,
      organization_id: decision.organization_id,
    }),
});
```

A list needs the other direction: which nodes may this identity see. The same
cache answers it, in the shape your query wants. `grantRoots` names the nodes
the permission is granted at, in effect now, minus the ones another root
already covers or a deny refuses, and says whether one is the Environment's
root (`envWide`: every node qualifies, so no filter). `excludedRoots` names
the deny roots beneath those roots, and, under a grant at the Environment
root, each organization that refuses staff unless a grant at the organization
itself reaches it; each cuts out its subtree, and `envWide` is false while
there are any. A grant at or beneath such an organization is a root of its
own. `accessibleNodes` expands the roots through
their descendants, leaving the excluded subtrees out, into a `Set` for an
`IN (...)` filter, capped at `maxNodes` (10,000 by default, per authorizer or
per call); past the cap it hands back the roots with `nodes: null` and
`complete: false`, so an application with a closure table or a materialised
path filters by "beneath a root and not beneath an excluded root" instead. `permissionsAt` lists what the identity holds at one node, for
rendering a screen's controls, and `permissionsAtMany` answers several nodes
from one read, for the rows of a list.

```ts
const access = await authorizer.accessibleNodes(identityId, "reports.view");

if (access.envWide) {
  return db.reports.findMany();
}

if (!access.complete) {
  // Too large for an IN (...) list: filter beneath access.roots, and not
  // beneath access.excludedRoots, instead.
}

return db.reports.findMany({ where: { nodeId: { in: [...access.nodes] } } });
```

A menu inside an organization asks something narrower: does this person
hold the permission anywhere in it? `app_wide` cannot say, since it covers the
whole Environment, so a grant in another organization would show the menu
here too. `holdsAnywhereUnder` answers for one subtree, with `roots` as the
subtree root alone when a grant at or above it reaches all of it, and
otherwise the topmost granted nodes inside it, with `excludedRoots` as the
deny roots inside those. A deny at the subtree's root or above it refuses the
whole subtree. A grant at the Environment root does not reach inside an
organization that refuses staff, so a subtree inside one is held only through
grants at the organization or beneath it, and a subtree holding one names it
in `excludedRoots`:

```ts
const { held, roots } = await authorizer.holdsAnywhereUnder(
  identityId,
  "invoice.approve",
  org.orgId,
);

// held: show the Invoices menu. roots: the teams whose invoices to list.
```

It is a read for menus and lists, never a guard: holding the permission
somewhere in Acme approves no particular invoice, so the write checks the
invoice's own node.

A list filtered this way is what to show; the write that follows still checks
its node. Canopy answers the same question fresh, for a process without the
authorizer, as `canopy.identities.accessibleNodes(id, { permission })`.

`canopy.permissions.evaluate` remains for a decision with no staleness at all.

#### Revoking before the window lapses

`authorizer.applyEvent(delivery)` takes a webhook delivery and drops what
it makes stale, and answers what it dropped:

- A change naming whose access moved (an assignment, an Environment or
  organization membership, an identity's status, a deny on one person, a
  machine client disabled or deleted, an AI agent suspended or resumed at
  any level) drops those subjects' grants and keeps everyone else's, and the
  hierarchy, warm.
- A change whose reach it cannot name (a role, a permission, a node, the
  hierarchy schema, an organization created or deleted, a deny on a role, a
  directory group mapped) drops everything.
- A change that moves no one's access (a profile edit, a sign-in policy, a
  session revoked) drops nothing. An event this version does not know drops
  everything, since guessing it harmless is the unsafe direction.

A check already reading from Canopy when the change lands answers from what
it read, but what it read is not kept, so the next check sees the change.

`authorizer.replayChanges({ cursor })` reads `GET /api/v1/changes` from
`cursor` to the newest change, applies each one the same way, and answers the
cursor to keep for next time. Run it at startup to catch up on what a process
missed while it was down, or on an interval in place of webhooks:

```ts
let cursor: string | null = await loadCursor();

setInterval(async () => {
  ({ cursor } = await authorizer.replayChanges({ cursor }));
  await saveCursor(cursor);
}, 15_000);
```

With no cursor it starts at the oldest change Canopy still retains, so the
first replay walks that window once.

A webhook reaches one process. With several instances behind a load
balancer, `applyEvent` drops the cache of the one that received it, and the
others keep theirs until their own TTL runs out. Either fan the delivery out
to every instance over your own pub/sub, or have every instance run
`replayChanges` on an interval shorter than `ttlMs`. Otherwise the TTL stays
the fleet-wide revocation guarantee.

`authorizer.invalidate(identityId)` remains for a change your own backend
makes and knows about: it drops one identity's cached grants, and with no
argument everything.

A failed check (Canopy unreachable, a credential that cannot read the
hierarchy, an identity not in the Environment, or a Canopy serving an
authorization model this version does not know) throws rather than answering
`false`. The grant roots and the hierarchy each carry the `model_version` of
the rules they describe; an unknown one is refused with `CanopyAuthorizerError`
(`authorizer.model_version_unknown`) instead of being walked as if the rules
had not changed, and upgrading the package is the fix. `authorizationErrorStatus` turns the error into the response to send:
`503` when Canopy did not answer, `500` for a misconfiguration no retry fixes
(Canopy's address answering with a redirect among them),
`403` for an identity Canopy does not know. The NestJS guard uses the same
mapping.

```ts
import { authorizationErrorStatus } from "@canopy-io/node";

try {
  const { allowed } = await authorizer.evaluate(query);

  if (!allowed) {
    return response.status(403).json({ message: "Forbidden" });
  }
} catch (error) {
  const { status, message } = authorizationErrorStatus(error);

  return response.status(status).json({ message });
}
```

The credential needs to be able to read both halves. A `full_access` API key
already can; a **scoped** one must list the scope that reads each subject's
grant roots and `hierarchy.view` (the tree):

- `identity.view` for a person (`GET /api/v1/identities/:id/grants`).
- `oauth_client.view` for a machine client's service token
  (`GET /api/v1/oauth-clients/:id/grants`).
- `rbac.view_assignments` for an AI agent, its own token and a token it acts
  for a person with (`GET /api/v1/agents/:id/grants`).
- `hierarchy.view` for every node-scoped check (`GET /api/v1/nodes/parents`).
  `app_wide` checks never read the tree.

A read the key lacks the scope for is refused `403 authorization.denied`
before anything is read, and the check rejects with that `CanopyError`;
`authorizationErrorStatus` turns it into a `500`, because no request can pass
until the key is fixed.

A node the caller names that the tree does not contain (in a check, or as
the node of `holdsAnywhereUnder`, `permissionsAt` or `permissionsAtMany`) is
read for again once, so a node created since the tree was read is found. One
still missing is outside this Environment, deleted or made up: the check is
refused with `node_unknown`, which reaches `onDecision` and `onDenied` like
any refusal, and the list methods answer as for a subtree where nothing is
held. Anyone signed in can name such an id by editing a URL, so it is a
refusal, not an error. A burst of unknown ids costs at most one read of the
tree every five seconds, and a read that fails rejects the check as any
failed read does. A node a grant or a deny names that is still missing after
the read is Canopy's own data disagreeing with itself, and raises
`CanopyAuthorizerError` with `authorizer.hierarchy_incomplete` rather than
returning `false`.

## What the hand-written layer is for

Writing a `fetch` call against a documented REST API is easy, and an LLM will do it for you. What neither gets reliably right is the part this package owns:

- **Which operations are safe to retry.** GET, HEAD, PUT and DELETE are idempotent by HTTP definition and are retried on a 5xx; POST is not, and a blind retry there can create a second role assignment. A 429 is retried regardless, because the request was refused before anything happened. A caller's own cancellation is never retried — aborting a `signal` rejects with that abort, while timeouts and transport failures throw `CanopyConnectionError`.
- **The protocol headers that make a write safe.** `If-Match` carries a resource's current `version`, so a concurrent edit answers 409 instead of being silently overwritten; `Idempotency-Key` makes a replayed create return the original result rather than creating twice, on the operations the spec marks `x-canopy-idempotent` (`identities/bulk-create` and `identity-invites/bulk-create` among them; `assignments/bulk-create` is not).
- **Two pagination styles behind one shape.** The audit log is cursor-paginated; everything else is offset. The top-level response is identical either way, so a hand-rolled loop silently reads only the first page of one of them — or never terminates.
- **The five-shape response envelope.** `{ data }`, `{ items }`, `{ items, pagination }`, `{ summary, results }` for partial success, `{ error }`, and bare 204.
- **Typed error codes.** `catch (e) { if (e.code === "rbac.assignment_conflict") }` branches on a contract rather than on a message that may be reworded.
- **The traps in verifying a token.** Pinning the algorithm so `alg: none` and HMAC key-confusion cannot get in, bounding `kid`-triggered refetches so a forged header cannot hammer the issuer, refusing to ignore an `aud` the token carries, and refusing a **pre-auth** token — genuine, correctly signed, and issued before the user picked an Account, so treating it as a session is a privilege escalation.
- **The traps in caching an authorization answer.** Holding grant roots rather than expanded node lists, so the cache does not grow with your tree and is not largest for the administrators who have the most access. Revalidating the hierarchy on the same cadence as the grants, because a moved node changes what an inherited grant reaches while the grant itself stays untouched. Sharing one in-flight read across concurrent requests, so a cold start under load does not fan out into the per-request traffic the cache exists to remove. And never serving a held answer past its window to ride out an outage, which would extend the revocation window without anyone choosing to.

## Design

**Types are generated from the published spec, never hand-written.**
`src/generated/types.ts` comes from <https://canopy-io.com/openapi/api.json>, the same document that renders Canopy's API reference. `npm run generate:check` fails if the committed types no longer match the live spec, so the SDK cannot silently describe an API that has moved on.

**Zero runtime dependencies.**
The client is `fetch` and nothing else, so it runs unchanged on Node, in browsers, on Cloudflare Workers, and on Deno — and it adds no supply-chain surface to anything that installs it. CI fails if a runtime dependency appears.

## Learn more

- [SDKs and Libraries](https://canopy-io.com/docs/sdks-and-libraries)
- [Authorization caching](https://canopy-io.com/docs/authorization-caching)
- [API reference](https://canopy-io.com/docs/api-reference)

## License

MIT © Canopy IO
