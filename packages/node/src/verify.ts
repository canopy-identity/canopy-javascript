import type { LocalAuthorizationQuery } from "./authorizer.js";
import { CanopyTokenError } from "./errors.js";
import { hostedOrigin } from "./origin.js";
import { isRedirect, NO_REDIRECTS, redirectMessage } from "./redirect.js";
import { withoutTrailingSlashes } from "./strings.js";

/**
 * Local verification of a Canopy access token.
 *
 * Canopy signs access tokens with RS256 and publishes the matching public keys
 * at `/.well-known/jwks.json`, so a token can be checked entirely in-process:
 * fetch the keys once, then every verification after that is a signature check
 * with no network call. This is why authentication does not cost a round trip
 * the way an authorization check does.
 *
 * Verification is the part of an integration that is easiest to get subtly
 * wrong — accepting `alg: none`, trusting `kid` without bounding refetches,
 * skipping `aud` when the token carries one, treating a pre-auth token as a
 * session. Each of those is handled here so a caller does not have to know
 * they exist.
 *
 * ```ts
 * const verifier = new TokenVerifier({
 *   environmentId: process.env.CANOPY_ENVIRONMENT_ID,
 * });
 * const claims = await verifier.verify(token);
 * ```
 *
 * Deliberately standalone rather than a member of {@link Canopy}: that client
 * requires an API key or an access token, and a backend that only checks
 * logins holds neither.
 */

/** How long a fetched key set is reused before being refreshed. */
const DEFAULT_JWKS_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Floor between JWKS fetches triggered by an unknown `kid`.
 *
 * Key rotation means an unrecognised `kid` is sometimes legitimate, so a miss
 * has to be able to refetch. Left unbounded, that is also a free amplifier: a
 * forged token carrying a random `kid` would make this process call the issuer
 * once per request. The floor keeps rotation working while capping the damage
 * at one fetch per interval.
 */
const DEFAULT_JWKS_MIN_REFETCH_INTERVAL_MS = 30 * 1000;

/**
 * Deadline for one JWKS read.
 *
 * Verification happens on the request path, so an unbounded read here is an
 * unbounded inbound request: an issuer that accepts the connection and then
 * goes quiet would hold every caller that needs a key, indefinitely.
 */
const DEFAULT_JWKS_TIMEOUT_MS = 5_000;

/** The principal kinds a Canopy token may claim to be. */
const PRINCIPAL_TYPES = new Set([
  "user",
  "identity",
  "service",
  "agent",
  "delegated",
  "api_key",
  "platform",
]);

/**
 * Leeway applied to time-based claims, for ordinary clock drift between the
 * issuer and this machine. Seconds, not minutes: a generous window here
 * extends the life of a token that should have expired.
 */
const DEFAULT_CLOCK_TOLERANCE_SEC = 60;

/**
 * The issuer a verifier accepts: the hosted Environment's, or the one named.
 * There is no default, because every Environment is its own issuer and a
 * guess would reject every real token.
 */
function resolveIssuer(options: TokenVerifierOptions): string {
  const { environmentId, issuer } = options;

  if (environmentId && issuer) {
    throw new TypeError(
      "TokenVerifier takes environmentId or issuer, not both.",
    );
  }

  if (issuer) {
    return withoutTrailingSlashes(issuer);
  }

  if (environmentId) {
    return `${hostedOrigin()}/environments/${environmentId}`;
  }

  throw new TypeError(
    "TokenVerifier needs environmentId (the Environment your tokens come from) " +
      "or, on a custom auth domain or self-hosted instance, issuer.",
  );
}

export interface TokenVerifierOptions {
  /**
   * The Environment whose tokens are accepted. Every Environment is its own
   * issuer with its own signing keys, at
   * `https://auth.canopy-io.com/environments/<id>` (or under `CANOPY_BASE_URL`
   * when that environment variable is set), so on hosted Canopy this is all
   * verification needs. A token from any other Environment fails.
   *
   * Set exactly one of `environmentId` and `issuer`; the constructor throws
   * with neither or both.
   */
  environmentId?: string;

  /**
   * The issuer whose tokens are accepted, matched against `iss` exactly. Set it
   * instead of `environmentId` on a custom auth domain (`https://auth.acme.com`)
   * or a self-hosted instance (`<origin>/environments/<id>`).
   *
   * Pointed at the wrong issuer, verification fails closed: a token is
   * rejected, never mistakenly accepted.
   */
  issuer?: string;

  /**
   * The audience, or audiences, a person's token must name in `aud`. A token
   * is accepted when its `aud` includes any of them.
   *
   * A Hosted Login token names your OAuth client id, and a Direct API token
   * the id of the Environment that issued it. A backend that accepts both
   * lists both: `[clientId, environmentId]`. Verifying a token that carries
   * `aud` without setting this throws rather than ignoring the claim, because
   * `aud` is what stops a token minted for one client being replayed at
   * another.
   */
  audience?: string | readonly string[];

  /**
   * The audience a machine client's `service` token must name: the
   * identifier your API answers to (`https://api.example.com`), the one the
   * client asked for with `audience` or the Environment's default audience.
   *
   * A machine client's token always carries `aud`, and it names the API
   * rather than a client, so `audience` never applies to it. Admitting one
   * without this throws `token.audience_unverified`, so a token minted for
   * another of your APIs is never accepted by accident.
   *
   * An AI agent's tokens, `agent` and `delegated`, need neither option: they
   * name the Environment that issued them, and are accepted only when `aud`
   * is the Environment's id their own `environment_id` states, and the
   * `environmentId` this verifier was built with, when it was.
   */
  serviceAudience?: string;

  /** Where the signing keys live. Defaults to `${issuer}/.well-known/jwks.json`. */
  jwksUri?: string;

  /** How long a fetched key set is reused. Defaults to 10 minutes. */
  jwksCacheMaxAgeMs?: number;

  /** Floor between refetches provoked by an unknown `kid`. Defaults to 30s. */
  jwksMinRefetchIntervalMs?: number;

  /** Leeway on `exp` and `nbf`, in seconds. Defaults to 60. */
  clockToleranceSec?: number;

  /**
   * Accept pre-auth tokens. Defaults to `false`, and should stay false unless
   * you are building an account picker.
   *
   * A pre-auth token is a genuine, correctly-signed Canopy token issued
   * partway through a multi-account login: the person proved their password
   * but has not yet chosen an Account, so the token carries no Account context
   * and grants nothing. Accepting one as a session is a privilege escalation,
   * and it is the failure a hand-rolled verifier is most likely to miss —
   * every signature check passes.
   */
  allowPreAuthTokens?: boolean;

  /**
   * Accept tokens issued to an outside app: an OAuth client registered as
   * another company's app (`app_kind: "third_party"`). Defaults to `false`,
   * and an API of yours should leave it false.
   *
   * Such a token is signed with the same Environment keys as your own app's
   * and names the person who signed in, but it was issued to the other
   * company, to read that person's details at `/oauth/userinfo`. Canopy's own
   * API refuses it everywhere else. Accepting one lets that company call your
   * API as the person.
   *
   * `audience` still applies when this is `true`. It is for the outside app's
   * own code, which verifies the tokens issued to it.
   */
  allowThirdPartyAppTokens?: boolean;

  /**
   * Deadline for a single JWKS read, in milliseconds. Defaults to 5s.
   *
   * Without one, an issuer that accepts a connection and then never answers
   * holds every inbound request that needs a key — the verification sits on the
   * request path, so an unbounded read there is an unbounded request.
   */
  jwksTimeoutMs?: number;

  /**
   * The principal types accepted, matched against the `type` claim. Defaults to
   * `["identity"]`: the people who sign in to your application.
   *
   * Canopy also signs tokens for machine clients (`service`, obtained with
   * the `client_credentials` grant), AI agents (`agent`, an agent signed in
   * as itself, and `delegated`, an agent acting for a person after a token
   * exchange), its own administrators (`user`), its staff (`platform`) and,
   * for some flows, API keys (`api_key`), all with the same keys and issuer. A backend that serves your end users should accept
   * none of them, so they are refused unless you name them here, or admit
   * them for one call with {@link VerifyCallOptions.alsoAllow}.
   */
  allowedTypes?: ReadonlyArray<CanopyTokenClaims["type"]>;

  /** Injectable for tests and for runtimes with a non-global fetch. */
  fetch?: typeof globalThis.fetch;
}

/**
 * The claims Canopy puts in an access token.
 *
 * Named claims are the ones the API guarantees; the index signature keeps
 * anything added later reachable without a version bump. The Environment's
 * custom claims (a `plan` copied from the identity's metadata, say) arrive
 * through it too; name them to {@link TokenVerifier.verify} to read them
 * typed.
 */
export interface CanopyTokenClaims {
  /**
   * The principal this token acts as: an identity's id, on a `service`
   * token the machine client's `client_id`, and on an `agent` token the AI
   * agent's id. On a `delegated` token it is the person an agent acts for;
   * the agent is `act.sub`.
   */
  sub: string;
  /** Which kind of principal `sub` is, or `delegated` for an AI agent acting for a person. */
  type:
    | "user"
    | "identity"
    | "service"
    | "agent"
    | "delegated"
    | "api_key"
    | "platform";
  /**
   * How the token was obtained: `client_credentials` on a `service` or an
   * `agent` token, `token-exchange` on a `delegated` one. Absent on every
   * other type. It does not tell a machine client from an agent: `type` does.
   */
  gty?: "client_credentials" | "token-exchange";
  /**
   * `ai_agent` on an `agent` token: what kind of principal `sub` names, for
   * a reader of the standard claim. Never on a `delegated` token, whose
   * `sub` is a person; there it is `act.sub_profile`.
   */
  sub_profile?: "ai_agent";
  /** On an `agent` token, the agent's credential that obtained it. */
  credential_id?: string;
  /**
   * On a `delegated` token, the AI agent acting for `sub`: its id, the kind
   * of actor it is and the credential it proved itself with. A delegated
   * token reaches only what the person and the agent both hold, so authorize
   * it with both (`acting_agent_id` on an evaluate); read the pair through
   * {@link delegation}.
   */
  act?: { sub: string; sub_profile: "ai_agent"; credential_id: string };
  /**
   * The client the token was issued to: on a `service` token the machine
   * client, `sub`; on an `agent` or `delegated` token the agent's id.
   */
  client_id?: string;
  iss: string;
  exp: number;
  iat?: number;
  nbf?: number;
  aud?: string | string[];
  account_id?: string;
  application_id?: string;
  /** Identity tokens carry this; admin tokens deliberately omit it. */
  environment_id?: string;
  account_slug?: string;
  application_slug?: string;
  environment_slug?: string;
  /** Present only on a pre-auth token — see `allowPreAuthTokens`. */
  token_type?: "preauth";
  /** Present only on an outside app's token: see `allowThirdPartyAppTokens`. */
  app_kind?: "third_party";
  console_access?: "granted" | "none";
  /** Emitted only when the `permissions` OAuth scope was granted. */
  permissions?: string[];
  /** True when `permissions` was truncated; query the API for the full set. */
  permissions_overflow?: boolean;
  /**
   * How the session was proven: `pwd` (a password), `otp` (an emailed code,
   * or an authenticator app's code as the second factor), `sso` (an identity
   * provider), `hwk` (a passkey) or `rba` (a recovery code redeemed for the
   * second factor), plus `mfa` once a second factor was verified; a passkey
   * sign-in is `["hwk", "mfa"]`. Identity tokens carry it; check for `mfa`
   * before allowing a sensitive action.
   */
  amr?: string[];
  /**
   * The identity session this token belongs to, stable across refreshes: on
   * every identity token minted with a refresh token. It tells the caller's
   * own session apart from the others in a session list.
   */
  sid?: string;
  /**
   * The organization this session is acting in — present only on identity
   * tokens from an Environment with the organizations container on, for an
   * identity that belongs to at least one organization. Always minted
   * together with `org_roles`; read the pair through {@link orgContext}
   * rather than separately.
   */
  org_id?: string;
  /**
   * The names of the roles the identity holds at the organization's own node,
   * sorted; empty for a member who holds none there. Membership is admission,
   * not a role: a member may hold roles only beneath the organization, or
   * none at all.
   */
  org_roles?: string[];
  /**
   * The ids of the roles in `org_roles`, in the same order. A role's name is
   * unique only within its tier (the Environment's roles, or one
   * organization's own), so the id is what identifies a role across
   * organizations. Minted with `org_id` and `org_roles`.
   */
  org_role_ids?: string[];
  /**
   * The permission keys the identity holds at its active organization
   * (`org_id`): what its roles there and above grant, less what a deny there
   * or above refuses. Emitted beside `permissions`, only when that is and
   * `org_id` is set. It answers a check at the organization itself; a node
   * beneath it can carry its own grants and denies, so ask the API (or a
   * `LocalAuthorizer`) for a check there.
   */
  org_permissions?: string[];
  /** True when `org_permissions` was truncated; query the API for the full set. */
  org_permissions_overflow?: boolean;
  /**
   * `"all"` on a staff token: the identity holds a role at the Environment
   * root, so it reaches every organization and may enter any that allows
   * staff. Present whether or not the session has entered one (`org_id`),
   * absent on every member's token. Read it through {@link orgContext} once
   * the session is inside an organization.
   */
  org_scope?: "all";
  /**
   * True when the Environment's custom claims did not all fit on this token:
   * they are added in the mapping's order within a size limit, and the ones
   * past it are left out. A missing custom claim is then "unknown", not
   * "not set"; read it from the API (the identity's or organization's
   * metadata) instead of treating the token as complete.
   */
  custom_claims_overflow?: boolean;
  [claim: string]: unknown;
}

/** What one call to {@link TokenVerifier.verify} may widen. */
export interface VerifyCallOptions {
  /**
   * Principal types to accept for this call on top of `allowedTypes`, for a
   * route that admits them: `["service"]`, a machine client's token, on a
   * route built for machines, or `["agent"]` and `["delegated"]` on a route
   * built for AI agents. The verifier's own setting is
   * unchanged, so every other route keeps refusing them.
   */
  alsoAllow?: ReadonlyArray<CanopyTokenClaims["type"]>;
}

/**
 * The organization context a verified token carries: which organization the
 * session is acting in, and the roles it holds at that organization's node.
 */
export interface CanopyOrgContext {
  /** The organization's id — also a hierarchy node id, usable as `node_id`. */
  orgId: string;
  /** The roles' names (not ids) held at the organization node: what `org_roles` carries. Empty for a member holding none there. */
  orgRoles: string[];
  /** The same roles' ids, in the same order: what `org_role_ids` carries. Compare by id, since a name is unique only within its tier. */
  orgRoleIds: string[];
  /**
   * True for your staff inside a customer's organization (`org_scope:
   * "all"`): the roles are the ones they hold at the Environment root, and
   * the organization sees the entry in its staff activity. Worth showing in
   * your interface, so neither side mistakes a staff session for a member's.
   */
  staff: boolean;
}

/**
 * The organization context of a verified token, or `null` when it has none.
 *
 * `null` is an ordinary answer, not a failure: it is every token from an
 * Environment without the organizations container on, and every identity
 * that belongs to no organization yet. Branch on it rather than on the raw claims —
 * Canopy mints `org_id` and `org_roles` together, and this helper refuses a
 * half-present pair instead of letting one claim be read as though the other
 * were there. An empty `orgRoles` is a member of the organization holding no
 * role at its node; authorize such a session by evaluating, never by the
 * list's length.
 *
 * ```ts
 * const claims = await verifier.verify(token);
 * const org = orgContext(claims);
 *
 * if (org) {
 *   // acting inside org.orgId, holding org.orgRoles at its node
 * }
 * ```
 */
export function orgContext(claims: CanopyTokenClaims): CanopyOrgContext | null {
  const { org_id, org_roles, org_role_ids } = claims;
  const isNameList = (value: unknown): value is string[] =>
    Array.isArray(value) &&
    value.every((entry) => typeof entry === "string" && entry !== "");

  if (
    typeof org_id !== "string" ||
    org_id === "" ||
    !isNameList(org_roles) ||
    !isNameList(org_role_ids) ||
    org_role_ids.length !== org_roles.length
  ) {
    return null;
  }

  return {
    orgId: org_id,
    orgRoles: [...org_roles],
    orgRoleIds: [...org_role_ids],
    staff: claims.org_scope === "all",
  };
}

/** Who a `delegated` token names: the person, and the AI agent acting for them. */
export interface CanopyDelegation {
  /** The identity the agent acts for: the token's `sub`. */
  identityId: string;
  /** The AI agent acting for them: its id, the token's `act.sub`. */
  agentId: string;
  /** The agent's credential that obtained the token: `act.credential_id`. */
  credentialId: string;
}

/**
 * The two principals a verified `delegated` token names, or `null` for any
 * other token.
 *
 * An AI agent obtains a delegated token by exchanging a signed-in person's
 * access token. It reaches only what both hold, so authorize it with both:
 * pass `agentId` as `acting_agent_id` to {@link LocalAuthorizer.evaluate} or
 * to the API's evaluate, or build the whole subject with {@link principalOf}.
 *
 * ```ts
 * const claims = await verifier.verify(token, { alsoAllow: ["delegated"] });
 * const acting = delegation(claims); // { identityId, agentId, credentialId }
 * ```
 */
export function delegation(claims: CanopyTokenClaims): CanopyDelegation | null {
  if (claims.type !== "delegated" || !claims.act) {
    return null;
  }

  const { sub, credential_id } = claims.act;

  if (typeof sub !== "string" || sub === "") {
    return null;
  }

  return {
    identityId: claims.sub,
    agentId: sub,
    credentialId: typeof credential_id === "string" ? credential_id : "",
  };
}

/** The subject of a check, as {@link principalOf} reads it off a token. */
export type CanopyPrincipal = Pick<
  LocalAuthorizationQuery,
  "identity_id" | "principal_type" | "acting_agent_id"
>;

/**
 * Who a verified token asks about, ready to spread into
 * {@link LocalAuthorizer.evaluate}: a person, a machine client, an AI agent
 * signed in as itself, or a person with the agent acting for them, which
 * names both so the check allows only what both hold.
 *
 * ```ts
 * const claims = await verifier.verify(token, { alsoAllow: ["delegated"] });
 * const decision = await authorizer.evaluate({
 *   ...principalOf(claims),
 *   permission: "tickets.triage",
 *   node_id: ticketNodeId,
 * });
 * ```
 *
 * Read it off a verified token only, never off the request.
 */
export function principalOf(claims: CanopyTokenClaims): CanopyPrincipal {
  switch (claims.type) {
    case "service":
      return { identity_id: claims.sub, principal_type: "service" };
    case "agent":
      return { identity_id: claims.sub, principal_type: "agent" };
    case "delegated":
      // An empty agent id is refused by the authorizer rather than dropped,
      // so a delegated token is never answered for the person alone.
      return {
        identity_id: claims.sub,
        acting_agent_id: delegation(claims)?.agentId ?? "",
      };
    default:
      return { identity_id: claims.sub };
  }
}

interface JwksKey {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

/** base64url → bytes, without assuming Buffer (this runs in workers too). */
function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function decodeJsonSegment(segment: string, what: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64Url(segment)));
  } catch (cause) {
    throw new CanopyTokenError(
      "token.malformed",
      `Token ${what} is not valid base64url-encoded JSON.`,
      { cause },
    );
  }
}

/** The configured audiences as a list; none configured is `undefined`. */
function audienceList(
  audience: string | readonly string[] | undefined,
): readonly string[] | undefined {
  if (audience === undefined) {
    return undefined;
  }

  const list = typeof audience === "string" ? [audience] : [...audience];

  return list.length > 0 ? list : undefined;
}

export class TokenVerifier {
  private readonly issuer: string;
  private readonly audiences: readonly string[] | undefined;
  private readonly serviceAudience: string | undefined;
  private readonly environmentId: string | undefined;
  private readonly jwksUri: string;
  private readonly jwksCacheMaxAgeMs: number;
  private readonly jwksMinRefetchIntervalMs: number;
  private readonly jwksTimeoutMs: number;
  private readonly clockToleranceSec: number;
  private readonly allowPreAuthTokens: boolean;
  private readonly allowThirdPartyAppTokens: boolean;
  private readonly allowedTypes: ReadonlySet<string>;
  private readonly fetchImpl: typeof globalThis.fetch;

  /** Imported keys by `kid`, so a repeat verification skips the import cost. */
  private keys = new Map<string, CryptoKey>();
  private keysFetchedAt = 0;
  private lastFetchAttemptAt = 0;
  /** Whether the latest read of the key set failed, for an unknown `kid`. */
  private lastFetchFailed = false;
  /**
   * The latest read's redirect, kept so a verification turned away while
   * backing off reports the misconfiguration rather than an outage.
   */
  private lastRedirect: CanopyTokenError | undefined;
  /** In-flight fetch, so a burst of requests triggers one call, not N. */
  private inFlight: Promise<void> | null = null;

  constructor(options: TokenVerifierOptions = {}) {
    this.issuer = resolveIssuer(options);
    this.audiences = audienceList(options.audience);
    this.serviceAudience = options.serviceAudience;
    this.environmentId = options.environmentId;
    this.jwksUri = options.jwksUri ?? `${this.issuer}/.well-known/jwks.json`;
    this.jwksCacheMaxAgeMs =
      options.jwksCacheMaxAgeMs ?? DEFAULT_JWKS_CACHE_MAX_AGE_MS;
    this.jwksMinRefetchIntervalMs =
      options.jwksMinRefetchIntervalMs ?? DEFAULT_JWKS_MIN_REFETCH_INTERVAL_MS;
    this.jwksTimeoutMs = options.jwksTimeoutMs ?? DEFAULT_JWKS_TIMEOUT_MS;
    this.clockToleranceSec =
      options.clockToleranceSec ?? DEFAULT_CLOCK_TOLERANCE_SEC;
    this.allowPreAuthTokens = options.allowPreAuthTokens ?? false;
    this.allowThirdPartyAppTokens = options.allowThirdPartyAppTokens ?? false;
    this.allowedTypes = new Set(options.allowedTypes ?? ["identity"]);

    const boundFetch = options.fetch ?? globalThis.fetch;

    if (typeof boundFetch !== "function") {
      throw new TypeError(
        "TokenVerifier requires a fetch implementation. Pass `fetch` on Node runtimes without a global one.",
      );
    }

    this.fetchImpl = boundFetch.bind(globalThis);
  }

  /**
   * Verify a token and return its claims. Throws {@link CanopyTokenError} on
   * anything short of a full pass — branch on `error.code`.
   *
   * Order matters: the signature is checked before any claim is believed, so
   * nothing downstream ever reads an unverified payload.
   *
   * `TCustom` names the Environment's custom claims, so they read typed off
   * the result: `verify<{ plan?: "free" | "pro" }>(token)`. It is a
   * declaration, not a check: a custom claim is absent when its value is not
   * stored, or when it did not fit (`custom_claims_overflow`), so keep each
   * one optional.
   */
  async verify<TCustom extends object = object>(
    token: string,
    options: VerifyCallOptions = {},
  ): Promise<CanopyTokenClaims & TCustom> {
    const parts = token.split(".");

    if (parts.length !== 3) {
      throw new CanopyTokenError(
        "token.malformed",
        "Token is not a three-part JWS.",
      );
    }

    const [encodedHeader, encodedPayload, encodedSignature] = parts as [
      string,
      string,
      string,
    ];

    const header = decodeJsonSegment(encodedHeader, "header") as JwtHeader;

    // Pinned, not merely checked: accepting whatever `alg` the token names is
    // how `none` and HMAC-key-confusion attacks get in.
    if (header.alg !== "RS256") {
      throw new CanopyTokenError(
        "token.unsupported_algorithm",
        `Token is signed with "${header.alg ?? "none"}"; Canopy issues RS256.`,
      );
    }

    const key = await this.resolveKey(header.kid);
    const signed = new TextEncoder().encode(
      `${encodedHeader}.${encodedPayload}`,
    );

    let signatureValid: boolean;

    try {
      signatureValid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        key,
        decodeBase64Url(encodedSignature),
        signed,
      );
    } catch (cause) {
      throw new CanopyTokenError(
        "token.malformed",
        "Token signature is not decodable.",
        { cause },
      );
    }

    if (!signatureValid) {
      throw new CanopyTokenError(
        "token.signature_invalid",
        "Token signature does not match Canopy's signing key.",
      );
    }

    const claims = decodeJsonSegment(
      encodedPayload,
      "payload",
    ) as CanopyTokenClaims & TCustom;

    this.assertClaims(claims, options);

    return claims;
  }

  /** Everything checked after the signature is known good. */
  private assertClaims(
    claims: CanopyTokenClaims,
    options: VerifyCallOptions,
  ): void {
    // Checked, not assumed. The claims arrive as parsed JSON and are cast to
    // this interface, so anything the interface declares but nobody verifies is
    // a promise the type makes and the runtime does not keep. `sub` is the
    // whole point of a verified token — a caller reads it to decide who is
    // acting — and a `string` that is actually `undefined` is worse than a
    // rejected token, because it looks like an answer.
    if (typeof claims.sub !== "string" || claims.sub === "") {
      throw new CanopyTokenError(
        "token.malformed",
        "Token has no `sub` claim, so it identifies no one.",
      );
    }

    // Same reasoning. `type` narrows to seven values, and code branches on it;
    // an eighth would flow through a `switch` as though it were one of them.
    if (!PRINCIPAL_TYPES.has(claims.type)) {
      throw new CanopyTokenError(
        "token.malformed",
        `Token has an unrecognised \`type\` claim: ${JSON.stringify(claims.type)}.`,
      );
    }

    // A delegated token is authorized as two principals, the person and the
    // AI agent acting for them. Without the agent there is only half a
    // question to ask, and answering the person's half alone would hand the
    // agent everything the person holds.
    if (
      claims.type === "delegated" &&
      (typeof claims.act?.sub !== "string" ||
        claims.act.sub === "" ||
        claims.act.sub_profile !== "ai_agent")
    ) {
      throw new CanopyTokenError(
        "token.malformed",
        "Token is delegated but its `act` claim names no AI agent (`act.sub` with `act.sub_profile` `ai_agent`) acting for its subject.",
      );
    }

    // An agent's own token says what `sub` is twice: in `sub_profile`, and
    // in `client_id`, which is the agent itself.
    if (
      claims.type === "agent" &&
      (claims.sub_profile !== "ai_agent" || claims.client_id !== claims.sub)
    ) {
      throw new CanopyTokenError(
        "token.malformed",
        "Token is an agent's, but its `sub_profile` is not `ai_agent` or its `client_id` is not its `sub`.",
      );
    }

    const accepted = new Set([
      ...this.allowedTypes,
      ...(options.alsoAllow ?? []),
    ]);

    if (!accepted.has(claims.type)) {
      throw new CanopyTokenError(
        "token.type_not_allowed",
        `Token is for a "${claims.type}" principal; this verifier accepts ${[
          ...accepted,
        ]
          .map((type) => `"${type}"`)
          .join(", ")}. Set \`allowedTypes\` to accept another.`,
      );
    }

    if (claims.iss !== this.issuer) {
      throw new CanopyTokenError(
        "token.issuer_mismatch",
        `Token was issued by "${String(claims.iss)}", not "${this.issuer}".`,
      );
    }

    const now = Math.floor(Date.now() / 1000);

    if (typeof claims.exp !== "number") {
      throw new CanopyTokenError(
        "token.malformed",
        "Token has no `exp` claim.",
      );
    }

    if (now > claims.exp + this.clockToleranceSec) {
      throw new CanopyTokenError("token.expired", "Token has expired.");
    }

    if (
      typeof claims.nbf === "number" &&
      now < claims.nbf - this.clockToleranceSec
    ) {
      throw new CanopyTokenError(
        "token.not_yet_valid",
        "Token is not valid yet.",
      );
    }

    // Before the audience, whose messages say which option admits a token:
    // naming an outside app's client id there is the mistake this refuses.
    if (claims.app_kind === "third_party" && !this.allowThirdPartyAppTokens) {
      throw new CanopyTokenError(
        "token.third_party_app_not_allowed",
        "This token was issued to an outside app (`app_kind` is `third_party`), to read the person's details from Canopy and not to call your API. " +
          "Set `allowThirdPartyAppTokens: true` only in the outside app's own code.",
      );
    }

    this.assertAudience(claims);

    if (claims.token_type === "preauth" && !this.allowPreAuthTokens) {
      throw new CanopyTokenError(
        "token.preauth_not_allowed",
        "This is a pre-auth token: the user authenticated but has not selected an Account, so it grants no access. " +
          "Set `allowPreAuthTokens: true` only if you are building the account picker.",
      );
    }
  }

  /**
   * `aud` is checked when either side mentions it.
   *
   * The case worth stating: a token carries `aud` but the verifier was not
   * configured with one. That is not "no audience to check" — it is an OAuth
   * token being verified by something that never said which client it is, and
   * ignoring it would accept a token minted for a different client. So it
   * throws and names the option.
   *
   * A machine client's `service` token names the API it was minted for,
   * never a client, so it is held to `serviceAudience` alone, which it must
   * name.
   *
   * An AI agent's tokens (`agent` and `delegated`) name the Environment that
   * issued them: `aud` must be the `environment_id` the token states, signed
   * with that Environment's key, and the verifier's `environmentId` when it
   * was built with one.
   */
  private assertAudience(claims: CanopyTokenClaims): void {
    const audiences =
      claims.aud === undefined
        ? []
        : Array.isArray(claims.aud)
          ? claims.aud
          : [claims.aud];

    if (claims.type === "agent" || claims.type === "delegated") {
      const environmentId = claims.environment_id;

      if (
        typeof environmentId !== "string" ||
        environmentId === "" ||
        !audiences.includes(environmentId) ||
        (this.environmentId !== undefined &&
          environmentId !== this.environmentId)
      ) {
        throw new CanopyTokenError(
          "token.audience_mismatch",
          `An AI agent's ${claims.type} token must name its Environment as \`aud\`` +
            (this.environmentId === undefined
              ? "."
              : `, and that Environment must be "${this.environmentId}".`),
        );
      }

      return;
    }

    if (claims.type === "service") {
      if (this.serviceAudience === undefined) {
        throw new CanopyTokenError(
          "token.audience_unverified",
          "This is a machine client's service token, and the verifier has no `serviceAudience` configured. " +
            "Set `serviceAudience` to the audience your API answers to.",
        );
      }

      if (!audiences.includes(this.serviceAudience)) {
        throw new CanopyTokenError(
          "token.audience_mismatch",
          `Token audience does not include "${this.serviceAudience}".`,
        );
      }

      return;
    }

    if (this.audiences === undefined) {
      if (audiences.length > 0) {
        throw new CanopyTokenError(
          "token.audience_unverified",
          "Token carries an `aud` claim but the verifier has no `audience` configured. " +
            "Set `audience` to your OAuth client id for Hosted Login tokens, to your Environment id for Direct API tokens, " +
            "or to both, as a list, to accept either.",
        );
      }

      return;
    }

    const expected = this.audiences;

    if (!audiences.some((audience) => expected.includes(audience))) {
      throw new CanopyTokenError(
        "token.audience_mismatch",
        `Token audience does not include ${expected.map((audience) => `"${audience}"`).join(" or ")}.`,
      );
    }
  }

  /**
   * The signing key for a `kid`, fetching the key set when it is stale or when
   * the `kid` is unknown — the latter is how key rotation is picked up
   * mid-process, bounded by `jwksMinRefetchIntervalMs`.
   */
  private async resolveKey(kid: string | undefined): Promise<CryptoKey> {
    if (kid === undefined) {
      throw new CanopyTokenError(
        "token.malformed",
        "Token header has no `kid`, so its signing key cannot be identified.",
      );
    }

    const stale = Date.now() - this.keysFetchedAt > this.jwksCacheMaxAgeMs;

    if (this.keys.size === 0 || stale) {
      // Floored like the rotation branch below, and for the same reason. With
      // no floor here, a key set that cannot be loaded — issuer down, or the
      // very first fetch failed — leaves `keys` empty, and every inbound
      // request takes this branch and issues its own outbound fetch. That is
      // one amplified request per caller, on an unauthenticated path, aimed at
      // the issuer precisely while it is already unwell.
      //
      // `lastFetchAttemptAt` starts at 0, so a genuine cold start is never
      // delayed by this — only a retry after a recent attempt is.
      if (this.shouldRefresh()) {
        try {
          await this.refreshKeys();
        } catch (error) {
          // Stale is not invalid. Keys that verified tokens a minute ago still
          // verify them while the issuer is unreachable; failing here would
          // turn an issuer outage into a 503 for every working session, every
          // time the floor lets another attempt through. With nothing cached
          // there is nothing to fall back on, so the failure stands.
          if (this.keys.size === 0) {
            throw error;
          }
        }
      } else if (this.keys.size === 0) {
        // Backing off with nothing cached: say so, rather than falling through
        // to `key_not_found`, which would claim the key set was read and
        // lacked this `kid`.
        if (this.lastRedirect) {
          throw this.lastRedirect;
        }

        throw new CanopyTokenError(
          "token.jwks_unavailable",
          `Signing keys at ${this.jwksUri} are unavailable; backing off before retrying.`,
        );
      }
    }

    const cached = this.keys.get(kid);

    if (cached) {
      return cached;
    }

    // Unknown kid: possibly a rotation, possibly a forged header. Refetch at
    // most once per interval so the second case cannot amplify.
    if (this.shouldRefresh()) {
      await this.refreshKeys();
    }

    const rotated = this.keys.get(kid);

    if (rotated) {
      return rotated;
    }

    // The key set could not be read, so whether this `kid` exists is unknown:
    // a token signed after a rotation is as likely as a forged one. Saying the
    // key does not exist would turn an outage into a 401 for good tokens.
    if (this.lastFetchFailed) {
      throw new CanopyTokenError(
        "token.jwks_unavailable",
        `Signing keys at ${this.jwksUri} could not be read to look up kid "${kid}".`,
      );
    }

    throw new CanopyTokenError(
      "token.key_not_found",
      `No signing key matches kid "${kid}".`,
    );
  }

  /**
   * Whether to await a key-set refresh.
   *
   * Two ways to qualify, and the first matters as much as the second. A read
   * already in flight is joined regardless of the floor: it costs no extra
   * outbound request, and it is what lets a concurrent burst share one fetch
   * instead of one caller winning and the rest being turned away.
   *
   * Otherwise the floor applies — the same one for every refetch path, so they
   * cannot drift into having different amplification properties.
   */
  private shouldRefresh(): boolean {
    if (this.inFlight) {
      return true;
    }

    return (
      Date.now() - this.lastFetchAttemptAt >= this.jwksMinRefetchIntervalMs
    );
  }

  private async refreshKeys(): Promise<void> {
    // Collapse a burst: concurrent requests await one fetch rather than each
    // issuing their own.
    this.inFlight ??= this.fetchKeys().finally(() => {
      this.inFlight = null;
    });

    await this.inFlight;
  }

  private async fetchKeys(): Promise<void> {
    this.lastFetchAttemptAt = Date.now();

    try {
      await this.readKeys();
      this.lastFetchFailed = false;
      this.lastRedirect = undefined;
    } catch (error) {
      this.lastFetchFailed = true;
      this.lastRedirect =
        error instanceof CanopyTokenError &&
        error.code === "token.jwks_redirected"
          ? error
          : undefined;
      throw error;
    }
  }

  private async readKeys(): Promise<void> {
    let response: Response;

    // Bounded: an issuer that accepts the connection and then never answers
    // would otherwise hold this request, and every request waiting on the same
    // in-flight read, for as long as it stays quiet.
    const controller = new AbortController();
    const timer =
      this.jwksTimeoutMs > 0
        ? setTimeout(() => controller.abort(), this.jwksTimeoutMs)
        : undefined;

    try {
      response = await this.fetchImpl(this.jwksUri, {
        headers: { accept: "application/json" },
        signal: controller.signal,
        ...NO_REDIRECTS,
      });
    } catch (cause) {
      throw new CanopyTokenError(
        "token.jwks_unavailable",
        `Could not reach the signing keys at ${this.jwksUri}.`,
        { cause },
      );
    } finally {
      clearTimeout(timer);
    }

    if (isRedirect(response)) {
      throw new CanopyTokenError(
        "token.jwks_redirected",
        redirectMessage(
          `Signing keys at ${this.jwksUri}`,
          this.jwksUri,
          response,
          "issuer (or jwksUri)",
        ),
      );
    }

    if (!response.ok) {
      throw new CanopyTokenError(
        "token.jwks_unavailable",
        `Signing keys at ${this.jwksUri} returned HTTP ${response.status}.`,
      );
    }

    let document: { keys?: JwksKey[] };

    try {
      document = (await response.json()) as { keys?: JwksKey[] };
    } catch (cause) {
      throw new CanopyTokenError(
        "token.jwks_unavailable",
        `Signing keys at ${this.jwksUri} were not valid JSON.`,
        { cause },
      );
    }

    const imported = new Map<string, CryptoKey>();

    for (const jwk of document.keys ?? []) {
      if (
        jwk.kty !== "RSA" ||
        jwk.kid === undefined ||
        jwk.n === undefined ||
        jwk.e === undefined
      ) {
        continue;
      }

      if (jwk.alg !== undefined && jwk.alg !== "RS256") {
        continue;
      }

      try {
        imported.set(
          jwk.kid,
          await crypto.subtle.importKey(
            "jwk",
            { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["verify"],
          ),
        );
      } catch {
        // One unusable key must not blind the verifier to the others.
        continue;
      }
    }

    if (imported.size === 0) {
      throw new CanopyTokenError(
        "token.jwks_unavailable",
        `Signing keys at ${this.jwksUri} contained no usable RS256 key.`,
      );
    }

    this.keys = imported;
    this.keysFetchedAt = Date.now();
  }
}
