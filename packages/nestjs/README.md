# @canopy-io/nestjs

Authorize a NestJS app's routes with [Canopy](https://canopy-io.com): a permission check becomes a decorator on the route instead of a call in every handler.

## Which package

- **A NestJS app:** this package. It installs [`@canopy-io/node`](https://www.npmjs.com/package/@canopy-io/node) and hands you its client for everything the guard does not cover.
- **Any other server:** [`@canopy-io/node`](https://www.npmjs.com/package/@canopy-io/node).

## Install

```bash
npm install @canopy-io/nestjs
```

Requires NestJS 10 or 11 and Node 18 or later. `@canopy-io/node` comes with it.

## Features

- **One registration.** `CanopyModule.forRoot` for a static key, `forRootAsync` when it comes from something injectable. Pass your own request type and the resolvers are typed against it.
- **`@RequirePermission` on the route.** The check is a declaration on the handler rather than a call inside it. A route without it passes through untouched, so the guard can be registered globally and opted into.
- **`CanopyGuard`** answers that declaration **in your own process**, at the node the request names — inheriting a role granted on a parent without you modelling the walk.
- **No network call per request.** The guard holds the identity's grant roots and one shared copy of your hierarchy, refreshed at most once a minute, so a guarded route normally reaches no network at all.
- **Three scopes.** `node` is the default and the strict question; `app_wide` asks only whether the identity holds the permission anywhere in the Environment; `org` asks the node question at the organization the caller's token is acting in.
- **`CanopyTokenGuard`** verifies a Canopy-issued bearer token locally against the published signing keys and attaches the claims, for applications with no auth layer in front. Additive — skip it if you already run Passport or your own JWT middleware.
- **`@AllowServiceTokens()`** admits a machine client's `client_credentials` token on the routes built for machines, authorized from the client's own grants; every other route keeps refusing it.
- **`@AllowAgentTokens()`** admits an AI agent's own token on the routes built for agents, authorized from the agent's own grants; every other route keeps refusing it.
- **`@AllowDelegatedTokens()`** admits an AI agent acting for a person, authorized only where the person and the agent both hold the permission.
- **`@InjectCanopy()`** hands you the full `@canopy-io/node` client for everything the guard does not cover.
- **Fails closed, with the status telling you which failure it was.** `403` for a denial, `503` for an undecidable one, `500` for a broken integration.
- **A bounded check.** Its own evaluation timeout and retry count, separate from the client-wide ones, with the wait between attempts capped.
- **Aborts when the caller hangs up**, on both Express and Fastify, rather than finishing a decision no one will read.

## Register

```ts
import { CanopyModule } from "@canopy-io/nestjs";

@Module({
  imports: [
    CanopyModule.forRoot<AuthedRequest>({
      isGlobal: true,
      apiKey: process.env.CANOPY_API_KEY,
      verify: { environmentId: process.env.CANOPY_ENVIRONMENT_ID },
      resolveIdentity: (request) => request.user?.sub,
      resolveNode: (request) => request.params?.orgId,
    }),
  ],
})
export class AppModule {}
```

Register it once, in the root module. `isGlobal: true` makes its providers visible to the guards in your feature modules, where guarded controllers usually live; without it, a guard outside the registering module cannot resolve its token verifier and the application refuses to start. It defaults to `false`, as `@nestjs/config` does.

`verify` names the Environment whose tokens the module accepts (`environmentId`, or `issuer` on a custom auth domain or a self-hosted instance; a self-hosted instance can instead set `CANOPY_BASE_URL` for the process, which `environmentId` and the client both follow). It is required: the module builds its token verifier at startup.

When your backend reaches Canopy at a different address than the one its tokens name, such as a container using an internal hostname, the issuer derived from `CANOPY_BASE_URL` is not the one the tokens carry and every sign-in is refused. Give `verify` both halves: `issuer` exactly as the token's `iss` reads, and `jwksUri` at the address your backend can reach. Canopy serves the signing keys only on its own hosts (the address its tokens name, a loopback address or a `*.localhost` name); any other hostname, such as a Docker service name, answers `404` with `auth.domain_host_not_served`.

```ts
verify: {
  issuer: "https://auth.example.com/environments/<environment_id>",
  jwksUri:
    "http://canopy.localhost:8080/environments/<environment_id>/.well-known/jwks.json",
},
```

The two resolvers are how the guard learns _who_ is asking and _where_. Where those live is your application's business — a claim on a verified token, a route parameter, a tenant on the session — so you supply them rather than the library guessing. Pass your own request type to `forRoot` and both resolvers are typed against it.

When the key comes from something injectable, use `forRootAsync`:

```ts
CanopyModule.forRootAsync({
  isGlobal: true,
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    apiKey: config.getOrThrow("CANOPY_API_KEY"),
    verify: { environmentId: config.getOrThrow("CANOPY_ENVIRONMENT_ID") },
    resolveIdentity: (request) => request.user?.sub,
    resolveNode: (request) => request.params?.orgId,
  }),
});
```

## Guard a route

```ts
import { CanopyGuard, RequirePermission } from "@canopy-io/nestjs";

@Controller("orgs/:orgId/orders")
@UseGuards(CanopyGuard)
export class OrdersController {
  @Post(":orderId/refund")
  @RequirePermission("orders.refund")
  refund() {}
}
```

That answers whether the identity holds `orders.refund` **at** `orgId`, walking the node's lineage — so a role granted on a parent is inherited without you modelling it.

The walk happens in your process, not over the network. See [How the decision is reached](#how-the-decision-is-reached).

A route with no `@RequirePermission` passes through untouched, so the guard can be registered globally and opted into per route. A requirement on a handler wins over one on its controller.

### If you register it globally

Nest runs global guards **before** controller- and route-scoped ones. So a globally-registered `CanopyGuard` runs before a route-level `AuthGuard` has put anything on the request, and `resolveIdentity` finds nothing — every guarded route answers `403`.

Register your authentication guard globally too, ahead of this one:

```ts
providers: [
  { provide: APP_GUARD, useClass: JwtAuthGuard }, // must come first
  { provide: APP_GUARD, useClass: CanopyGuard },
];
```

Global guards run in registration order. If your authentication is route-level, apply `CanopyGuard` at the route as well — `@UseGuards(JwtAuthGuard, CanopyGuard)` — where left-to-right order holds.

### Scope

The default is `node`, which is the strict question: does this identity hold the permission _at this node_.

```ts
@RequirePermission("reports.view", { scope: "app_wide" })
```

`app_wide` asks only whether the identity holds the permission anywhere in the Environment, and returns no effective node. It is right for deciding whether to show a menu item and wrong for guarding a resource that belongs to a node — which is why it is opt-in rather than the default.

```ts
@RequirePermission("invoices.view", { scope: "org" })
```

`org` is for Environments with the **organizations** container on, where a
token carries the organization the session is acting in (`org_id`) and the
roles held at its node (`org_roles`, possibly none). The guard reads `org_id`
off the verified claims `CanopyTokenGuard` attached and evaluates at that node —
an organization _is_ a hierarchy node, and a member's roles are assignments at
it or beneath it, so no `resolveNode` and no node in the route's path are
needed. A caller acting in no organization is denied: an org-scoped route has
no meaning outside one.

That includes your own staff. A staff token (a role at the Environment root,
`org_scope: "all"`) carries no `org_id` until the session enters an
organization with `switch-organization` or the hosted `organization=`
parameter, and the guard never takes the organization from the route instead.
Entering is what the customer's organization sees in its staff activity and
can refuse, so a route that let staff in by its path would skip both. Once
inside, `org_id` is set and the check runs as for a member, against the roles
staff hold at the root; `orgContext(claims).staff` tells your interface it is
a staff session. An organization that refuses staff refuses those checks too:
inside it a role at the Environment root grants nothing, for anyone, members
included, so a check only such a role would allow answers `403` with
`staff_entry_refused`. For a menu that needs "anywhere in this organization", use
`holdsAnywhereUnder` from `@canopy-io/node`, which is a read and never a
guard.

If your own auth layer verifies tokens and parks the claims somewhere other
than `attachTokenAs`, configure `resolveOrg` — and feed it only a value read
off a _verified_ token, because it decides which organization's grants answer
the check.

## If Canopy issues your tokens

`resolveIdentity` assumes something upstream already verified the caller. If
you have no auth layer yet, `CanopyTokenGuard` is that layer: it verifies the
bearer token against Canopy's published signing keys and attaches the claims,
so `resolveIdentity` has something trustworthy to read.

```ts
CanopyModule.forRoot<AuthedRequest>({
  apiKey: process.env.CANOPY_API_KEY,
  verify: {
    environmentId: process.env.CANOPY_ENVIRONMENT_ID,
    // Hosted Login: your OAuth client id. Direct API: your Environment id.
    // Both: list them.
    audience: process.env.CANOPY_OAUTH_CLIENT_ID,
  },
  resolveIdentity: (request) => request.canopyToken?.sub,
});
```

```ts
@UseGuards(CanopyTokenGuard, CanopyGuard)
@RequirePermission("documents.read")
findAll() {}
```

**Order matters.** Nest runs guards left to right, and `CanopyGuard` reads what
`CanopyTokenGuard` attaches. Reversed, every request is denied — the identity
is resolved before anything has established one.

Verification is local: one fetch of the key set, then a signature check per
request with no network at all. If Canopy cannot be reached when the keys are
due for a refresh, the guard keeps verifying with the keys it holds.

The attached claims are `CanopyTokenClaims`, plus whatever custom claims the
Environment maps onto the token. `CanopyTokenRequest<TCustom>` types a request
the guard has run on with those named, each optional, so a handler reads
`request.canopyToken?.plan` typed. A custom claim that is not stored, or did
not fit the token (`custom_claims_overflow`), is absent: treat that as not
set, never as a pass.

```ts
@Get("quarterly")
quarterly(@Req() request: CanopyTokenRequest<{ plan?: "free" | "pro" }>) {
  if (request.canopyToken?.plan !== "pro") {
    throw new ForbiddenException();
  }
}
```

Only identity tokens are accepted, the people who sign in to your application.
A token Canopy signed for one of its own administrators or staff answers `401`
unless you add its type to `verify.allowedTypes`. So does a token issued to an
outside app (an OAuth client registered as another company's app), even when
its `client_id` is in `verify.audience`: such a token is for reading the
person's details from Canopy, not for calling your API.

A machine client's token (`type: "service"`, from the `client_credentials`
grant) answers `401` too, except on a route or controller that admits it. Its
`aud` names your API, so set `verify.serviceAudience` to the audience your API
answers to:

```ts
CanopyModule.forRoot<AuthedRequest>({
  apiKey: process.env.CANOPY_API_KEY,
  verify: {
    environmentId: process.env.CANOPY_ENVIRONMENT_ID,
    serviceAudience: "https://api.example.com",
  },
  resolveIdentity: (request) => request.canopyToken?.sub,
});
```

```ts
@UseGuards(CanopyTokenGuard, CanopyGuard)
@AllowServiceTokens()
@RequirePermission("orders.import", { scope: "org" })
@Post("import")
import() {}
```

There `CanopyGuard` authorizes the machine client from its own grants, read
from the verified claims, never from anything the caller sends. The token's
`sub` is the client's `client_id`, so `resolveIdentity: (request) =>
request.canopyToken?.sub` serves both kinds. A machine client pinned to an
organization carries its `org_id`, so `scope: "org"` works the same way.

An AI agent signs in as itself (`type: "agent"`) and obtains tokens to act
for a signed-in person (`type: "delegated"`, see `CanopyAgent` in
`@canopy-io/node`). Each answers `401` except on a route or controller that
admits it: `@AllowAgentTokens()` for the agent's own token,
`@AllowDelegatedTokens()` for the agent acting for a person. Both name the
Environment that issued them in `aud`, and are accepted only for the
Environment `verify.environmentId` names. On an agent's own token
`CanopyGuard` authorizes the agent from its own grants; on a delegated one it
evaluates the person (`resolveIdentity` still reads `sub`) and the agent in
`act.sub`, and allows only when both hold the permission:

```ts
@UseGuards(CanopyTokenGuard, CanopyGuard)
@AllowAgentTokens()
@AllowDelegatedTokens()
@RequirePermission("tickets.triage", { scope: "org" })
@Get()
list() {}
```

The agent's grants are read from `GET /api/v1/agents/:id/grants`, so the API
key needs the `rbac.view_assignments` scope, and held for at most a minute. A
suspended agent's tokens still verify; its grants come back empty, so the
guard refuses it from the next read, at once when the `agent.suspended`
webhook reaches `applyEvent`. Inside an organization that suspended the agent
a check refuses with `staff_entry_refused`.

Behind your own verifier, with no claims attached at `attachTokenAs`,
`CanopyGuard` still recognises a delegated token: it decodes, without
verifying, the payload of the request's `Authorization: Bearer` token. On a
route without `@AllowDelegatedTokens()` it refuses the request `403` with
reason `acting_agent_not_granted`; on one with it, it asks about the agent in
`act.sub` beside the person, as above. Decoding is safe because it can only
narrow the answer. Any other token, or one that does not decode, changes
nothing. A token that does not arrive as an `Authorization: Bearer` header (a
cookie, say) is not read this way: attach the claims your verifier checked at
`request.canopyToken` (or `attachTokenAs`).

A rejected token is a 401 whatever the detail, with the specific code left on
`error.cause` for your logs rather than handed to the caller — who has no use
for the difference and should not be told which check failed. The exception is
`token.jwks_unavailable`, which answers **503**: not being able to verify is not
the same as failing to verify, the caller's token may be perfectly good, and
telling a client its token is stale during a key-server outage only aims a
refresh storm at the thing that is already down.

Claims land on `request.canopyToken`, not `request.user` — that one belongs to
Passport, and quietly overwriting it would be somebody's difficult afternoon.
Use `attachTokenAs` to put them elsewhere.

Skip this guard entirely if you already run Passport or your own JWT
middleware. It is additive; nothing else in the package depends on it. Without
it, `CanopyGuard` reads the bearer token's payload on its own to find an AI
agent acting for the person, so a delegated token is refused on a route
without `@AllowDelegatedTokens()` and asks about the agent on one with it. An
application whose token does not arrive as an `Authorization: Bearer` header
(a cookie, say) attaches the claims it verified at `request.canopyToken` (or
`attachTokenAs`) so the guard sees a delegated token for what it is.

## The client

For anything the guard does not cover, inject the client:

```ts
import { InjectCanopy, type Canopy } from "@canopy-io/nestjs";

@Injectable()
export class OrdersService {
  constructor(@InjectCanopy() private readonly canopy: Canopy) {}

  async assign(identityId: string, nodeId: string, roleId: string) {
    await this.canopy.assignments.create({
      identity_id: identityId,
      node_id: nodeId,
      role_id: roleId,
    });
  }
}
```

It is the same [`@canopy-io/node`](../node) client, with its retry policy, pagination and typed errors.

## When the node is on a row

`resolveNode` reads the request, synchronously, and is set once for the module, so `@RequirePermission` cannot check at a node your database stores on the resource: a document whose `node_id` is a column on its row. For that, inject the authorizer the guard uses and check in the handler, after loading the row:

```ts
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { CANOPY_AUTHORIZER, type LocalAuthorizer } from "@canopy-io/nestjs";

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(CANOPY_AUTHORIZER) private readonly authorizer: LocalAuthorizer,
    private readonly documents: DocumentsRepository,
  ) {}

  async publish(identityId: string, documentId: string) {
    const document = await this.documents.findById(documentId);

    if (!document) {
      throw new NotFoundException();
    }

    const decision = await this.authorizer.evaluate({
      identity_id: identityId,
      permission: "documents.publish",
      node_id: document.node_id,
    });

    if (!decision.allowed) {
      throw new ForbiddenException();
    }

    return this.documents.publish(document);
  }
}
```

The check is answered in your process from the same cached grants and hierarchy as the guard's, and `decision.reason`, `decision.deny_id` and `decision.organization_id` say why when it refuses. Take `identityId` from the verified token, as `resolveIdentity` does. A check the authorizer cannot decide throws rather than refusing, and so does one for a subject Canopy does not know; `authorizationErrorStatus` from `@canopy-io/node` maps the error to the status the guard answers for it (`403`, `503` or `500`, as under [Failing closed](#failing-closed)).

## Failing closed

There is no path through `CanopyGuard` that allows a request whose decision is unknown. Each of these ends the request:

- no identity resolves, including when a resolver throws on an unauthenticated request — `403`
- a `node` check with no node, or with no `resolveNode` configured — `403`
- an `org` check on a request acting in no organization, including a staff session that has not entered one: `403`
- the identity holds the permission nowhere, or nowhere on this node's lineage, or a deny refuses it, or the node is inside an organization that refuses staff and only a role at the Environment root would allow it: `403`
- Canopy has never heard of the identity (`404`) — `403`
- a cache miss cannot be filled because Canopy is unreachable, rate-limiting, or answers `5xx` — `503`, deliberately not `403`, because "we could not decide" is not "you are not allowed"
- Canopy rejects the API key (`401`/`403`), or refuses the read (other `4xx`) — `500`, because a misconfiguration is not a temporary condition and no retry will fix it
- the hierarchy this credential can read does not contain the node — `500`, naming the cause. Undecidable, not denied: answering `403` would take out every node-scoped route while looking like ordinary policy
- Canopy describes the grants with an authorization model this version of the package does not know (`authorizer.model_version_unknown`) — `500`, rather than allow what newer rules refuse. Canopy answers model 3 for staff (a role at the Environment root) in an Environment where an organization refuses staff, so an older version fails closed for them until it is upgraded
- the caller hung up mid-check — the abort is propagated, not turned into a `503`, because nothing failed and no one is waiting for an answer

A held answer is never served past its window to paper over an outage. Once it expires, an unfillable read is a `503` — extending it silently would extend the revocation window with it, without anyone choosing to.

Everything except the caller hanging up is logged with its cause before the request is refused.

The `500` cases are worth alerting on: they mean the integration is broken rather than the service being slow. Reporting them as `503` would bury a bad API key under what looks like an outage.

### Hearing every refusal

`onDecision` hears every decision the guard reaches, allowed or not, and `onDenied` every refusal, each once, with the question, the answer and how long it took. Both are never awaited, and a hook that throws is ignored: observation cannot change a verdict.

```ts
CanopyModule.forRoot({
  // ...
  onDenied: ({ query, decision }) =>
    audit.record("denied", {
      ...query,
      reason: decision.reason,
      deny_id: decision.deny_id,
      organization_id: decision.organization_id,
    }),
});
```

Every `403` above reaches them, with the reason that says which it was:

- no identity resolves: `identity_missing`, with an empty `identity_id`
- a `node` check with no node: `node_missing`
- a `node` check at a node Canopy does not have (outside the Environment, deleted, or an id edited in the URL): `node_unknown`, logged as no error
- an `org` check with no organization: `org_missing`
- Canopy has never heard of the identity: `identity_unknown`; of the agent acting for it on a delegated token: `acting_agent_not_granted`
- a delegated token, read off the bearer header behind your own verifier, on a route without `@AllowDelegatedTokens()`: `acting_agent_not_granted`
- a refusal on the grants and the hierarchy: `permission_not_held`, `outside_grants`, `expired`, `not_yet_effective`, `acting_agent_not_granted`, `denied` with the deny that refused in `deny_id`, the same id the API names for it, or `staff_entry_refused` with the organization that refuses staff in `organization_id`, the id the API's `403` carries in `error.data.organization_id`

The query carries what was known at that point: the permission and the scope always, the identity and the node once they resolved. `deny_id` is null on every refusal but `denied`, and `organization_id` on every refusal but `staff_entry_refused`.

The `503` and `500` cases, and a caller hanging up, reach neither hook: Canopy did not decide, so there is no verdict to hear. They are logged, as above, and are what to alert on as an outage or a broken integration.

## How the decision is reached

The guard does not ask Canopy per request. It asks a different question, once, and answers every later check from the result.

Rather than "may this identity act **here**", it reads "**where** may this identity act" — the nodes each permission was granted at. Those grant roots are not expanded through their descendants, because a grant already means _this node and everything beneath it_; expanding would restate your hierarchy once per identity, and would be largest for the near-root grants your administrators hold.

So two things are held, split by what they depend on:

- **grant roots, per identity** — small, a handful of assignments
- **your hierarchy, once per process** — shared by every identity, since its shape does not depend on who is asking

and a check is a walk up from the node in question looking for a grant root. An `app_wide` check is simpler still: the permission appearing at all is the answer, and no hierarchy is needed.

**Both are held for at most 60 seconds**, which is therefore the delay between an access change and it taking effect. `authorizationTtlMs` changes it, up to five minutes (`300_000`); a longer value throws at startup. Both are revalidated rather than re-read: a conditional request for the first page that normally answers `304`, so nothing transfers. Both reads are paged and read in full, 100 rows to a page; when the grants or the hierarchy have changed, every page of them is read again (see [`LocalAuthorizer`](../node#authorizing-without-a-call-per-request) for how a rebuild over several pages is kept consistent).

```ts
CanopyModule.forRoot({
  apiKey: process.env.CANOPY_API_KEY,
  verify: { environmentId: process.env.CANOPY_ENVIRONMENT_ID },
  authorizationTtlMs: 30_000,
  resolveIdentity: (request) => request.user?.sub,
});
```

Shortening that window makes revocation take effect sooner and costs more calls. Below the gap between a user's requests it stops saving anything at all — every request finds the cache expired and refetches, which is the per-request traffic this exists to remove. Human-paced traffic has multi-second gaps, so a few seconds can cost full price for no benefit.

### What the credential needs

A `full_access` API key needs nothing further. A **scoped** key must carry the
permissions the guard reads with, because a scoped key is granted exactly the
permission keys listed on it:

- **`identity.view`** to read a person's grant roots (`GET /api/v1/identities/:id/grants`).
- **`oauth_client.view`** to read a machine client's grant roots, on the routes that admit service tokens (`GET /api/v1/oauth-clients/:id/grants`).
- **`rbac.view_assignments`** to read an AI agent's grant roots, on the routes that admit agent or delegated tokens (`GET /api/v1/agents/:id/grants`).
- **`hierarchy.view`** to read the hierarchy the walk runs against, taken as parent edges (`GET /api/v1/nodes/parents`, every page) rather than the dashboard's node list.

Miss one and Canopy refuses that read `403 authorization.denied`, so every
guarded route that needs it answers `500`: the key is misconfigured, and no
request passes until it is fixed. A node the request names that the hierarchy
does not contain is read for once more, so one created moments ago is found;
still missing (outside this Environment, deleted, or an id edited in the URL),
the guard answers `403` with reason `node_unknown` and logs no error. A node a
grant names that the hierarchy does not contain, even read again, makes the
check undecidable, so the guard answers `500` rather than denying.

`app_wide` checks never consult the hierarchy, so they need no `hierarchy.view`.

### What a revoked user can still do

For up to the window, a request that should now be denied is allowed. That is the cost of not asking every time, and it is worth stating to whoever owns your access-review process rather than leaving it to be discovered.

The window covers **every** change that can alter an answer, including a moved node — reparenting changes what an inherited grant reaches even though no grant itself changed, which is why the hierarchy is revalidated on the same cadence and not a slower one.

Two ways out, depending on how much you need.

For a **single** high-value operation, ask the API directly through the injected client — the rest of your routes keep the cache:

```ts
const { allowed } = await this.canopy.permissions.evaluate({
  identity_id: identityId,
  permission: "payments.release",
  scope: "node",
  node_id: nodeId,
});
```

For an application that cannot tolerate a stale allow **anywhere**, set the window to zero. Every guarded request then reads fresh, which reinstates a round trip per request — the cost this design exists to remove, so choose it knowingly:

```ts
CanopyModule.forRoot({
  apiKey: process.env.CANOPY_API_KEY,
  verify: { environmentId: process.env.CANOPY_ENVIRONMENT_ID },
  authorizationTtlMs: 0,
  resolveIdentity: (request) => request.user?.sub,
});
```

### Bounding a cache miss

A hit costs nothing. A miss reads from Canopy on the request path and holds an inbound request open, so it is bounded: a 5s per-attempt deadline rather than the client-wide 30s, and 1 retry rather than 2, with each wait between attempts capped at one deadline so a `Retry-After` header cannot hold the request past it. Both are settable with `evaluateTimeoutMs` and `evaluateMaxRetries`, and both apply to these reads alone — everything else through the injected client keeps the client-wide values.

**Hanging up when the caller does.** If the client disconnects while a miss is being filled, the guard ends that check rather than finishing a decision no one will read. It watches the response for a close that arrives before anything was written, on Express (where Nest returns the Node response) and on Fastify (where the real response is on `reply.raw`).

The read itself is deliberately **not** cancelled: it may be shared with other requests that are still waiting on it, and it warms the cache either way.

## Learn more

- [SDKs and Libraries](https://canopy-io.com/docs/sdks-and-libraries)
- [Authorization caching](https://canopy-io.com/docs/authorization-caching)

## License

MIT © Canopy IO
