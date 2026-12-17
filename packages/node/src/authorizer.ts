import type {
  CanopyClient,
  ConditionalResult,
  RequestOptions,
} from "./client.js";
import { CanopyAuthorizerError } from "./errors.js";
import {
  type AppliedChange,
  type AuthorizationChange,
  invalidationFor,
} from "./invalidation.js";
import { paginate, type PageParams } from "./pagination.js";
import { segment } from "./path.js";
import type { ResponseBody } from "./schema.js";

/**
 * Answers permission checks in-process instead of asking Canopy each time.
 *
 * The inversion this rests on: rather than asking "may this identity act
 * *here*" per request, ask "*where* may it act" once. Canopy answers with the
 * nodes each permission was granted at — the grant roots, deliberately not
 * expanded through their descendants, because a grant already means "this node
 * and everything beneath it". Expanding would restate the hierarchy once per
 * identity, and would be largest for the near-root grants administrators hold.
 *
 * So two things are cached, split by what they depend on:
 *
 *   - grant roots, per identity — small, a handful of assignments, each with
 *     the window it is in effect for — and, read with them, the deny roots
 *     (the nodes a deny refuses the identity a permission at) and the
 *     organizations that refuse staff, inside which a grant root at the
 *     Environment root grants nothing
 *   - the hierarchy, once per process — shared, since its shape does not
 *     depend on who is asking
 *
 * and a check becomes a walk up from the node in question: refused when a
 * deny root for the permission is on the way, otherwise allowed when a grant
 * root in effect is, unless the only one is the Environment root's and the
 * way passes through an organization that refuses staff. Both are held for at most `ttlMs`, which is therefore the
 * delay between an access change and it taking effect; a grant whose window
 * opens or closes sooner than that is re-read at the boundary.
 */

const DEFAULT_TTL_MS = 60_000;

/**
 * The longest an AI agent's grants are held, whatever `ttlMs` says. A suspend
 * revokes no token the agent already holds, so what stops it on your API is
 * its grants read coming back empty: a minute is the longest that may take.
 */
export const AGENT_TTL_MS = 60_000;

/**
 * The longest a held answer may be kept: five minutes. `ttlMs` is the delay
 * between an access change and it taking effect, and Canopy promises that
 * delay is short, so a longer value is refused rather than honoured.
 */
export const MAX_TTL_MS = 300_000;

/**
 * The largest node set `accessibleNodes` builds unless told otherwise. Past
 * it the answer carries the roots alone, and the caller filters against its
 * own closure table or materialised path instead of an `IN (...)` list.
 */
export const DEFAULT_MAX_NODES = 10_000;

/**
 * A tree deep enough to hit this is malformed. The server bounds depth with
 * the hierarchy schema, but a client walking a structure it was handed should
 * not loop forever if that assumption ever fails.
 */
const MAX_WALK_DEPTH = 256;

/**
 * The page size every read here asks for: the largest the API serves, so a
 * walk makes the fewest calls it can.
 */
const PAGE_SIZE = 100;

/**
 * Pages a single read may take before it stops: a million rows at
 * {@link PAGE_SIZE}. Far past any real hierarchy; it exists so a server that
 * keeps promising another page cannot hold a read open forever.
 */
const MAX_PAGES = 10_000;

/**
 * Walks of the hierarchy a refresh may make while the hierarchy keeps
 * changing under it. A walk over several pages is confirmed afterwards (see
 * `fetchTree`); a walk that cannot be confirmed this many times running is
 * kept anyway, without a validator, so the next refresh reads it in full.
 */
const MAX_TREE_WALKS = 3;

/**
 * The least time between two reads of the hierarchy caused by a node it does
 * not contain. A caller names such a node by editing an id in a URL, so
 * without a floor every made-up id would cost a read of the whole hierarchy;
 * with it, any number of them cost one read per five seconds, while a node
 * created moments ago is still found within seconds.
 */
const UNKNOWN_NODE_REREAD_MS = 5_000;

/** The change feed `replayChanges` reads. */
const CHANGES_PATH = "/api/v1/changes";

/** The change feed's largest page. */
const CHANGES_PAGE_SIZE = 200;

/**
 * Why a check was denied, as far as the grant roots and the tree can say.
 *
 * - `permission_not_held`: no assignment grants the permission anywhere, in
 *   effect or not.
 * - `outside_grants`: it is granted, but at no node on the lineage of the
 *   node asked about.
 * - `expired`: a grant that would answer has ended, and none is in effect.
 * - `not_yet_effective`: a grant that would answer has not begun, and none
 *   is in effect.
 * - `node_missing`: a `node` check named no node, which is a denial rather
 *   than an error, because a request whose subject cannot be established
 *   must not pass.
 * - `node_unknown`: a `node` check named a node the hierarchy does not
 *   contain, read again to be sure: one outside this Environment, deleted,
 *   or made up. A caller can name any id, so this is a refusal rather than
 *   an error.
 * - `denied`: a deny refuses the permission, at the node or above it, or,
 *   for `app_wide`, over every grant in effect. No grant beneath a deny
 *   undoes it. In the API's order: an identity's or an AI agent's deny
 *   refuses on a node before any grant is read; a machine client's refuses
 *   only where a grant in effect would otherwise allow, so a client granted
 *   nothing there is refused as not granted. `app_wide` reads the grants
 *   first for all three.
 * - `acting_agent_not_granted`: the identity holds the permission, but the
 *   AI agent acting for it (`acting_agent_id`) does not, or its roles are
 *   not in effect (suspended as a whole or in the Environment, or not a
 *   member of it). A delegated token reaches only what both hold.
 *   `@canopy-io/nestjs` also reports it for a delegated token on a route
 *   that does not admit one.
 * - `staff_entry_refused`: the node is inside an organization that refuses
 *   staff, and only a grant at the Environment root would have allowed the
 *   check. Inside such an organization only grants at the organization or
 *   beneath it count, for every identity, members included, and for every
 *   AI agent. Weighed after denies and before windows, and the reason only
 *   when it decided: where the grants without the root's would refuse
 *   anyway, their reason is the answer (`expired`, `outside_grants`, and so
 *   on). Never for a machine client, and never on an `app_wide` check. An
 *   agent suspended in an organization is refused there for this reason
 *   too: its grants read names the organization beside those refusing
 *   staff and carries no grant inside it, so the two cannot be told apart
 *   locally. Canopy's `evaluate` names the suspension.
 *
 * Three more are never answered by `evaluate`. They are what a guard reports
 * to the decision hooks when it refuses a request before there is a question
 * to put, so one hook sees every refusal (`@canopy-io/nestjs` reports them):
 *
 * - `identity_missing`: no identity could be read off the request.
 * - `org_missing`: an organization check, and the request acts in no
 *   organization.
 * - `identity_unknown`: Canopy does not know the subject (its grants read
 *   answered `404`), which is a denial rather than an outage.
 */
export type LocalDenialReason =
  | "permission_not_held"
  | "outside_grants"
  | "expired"
  | "not_yet_effective"
  | "node_missing"
  | "node_unknown"
  | "denied"
  | "acting_agent_not_granted"
  | "staff_entry_refused"
  | "identity_missing"
  | "org_missing"
  | "identity_unknown";

/** The answer to a check: the verdict, and why when it is no. */
export interface LocalDecision {
  allowed: boolean;
  reason: LocalDenialReason | null;
  /**
   * The deny that refuses, when `reason` is `denied`; null otherwise. The
   * same id the API's `evaluate` answers and its `403` carries in
   * `error.data.deny_id`: on a `node` check the deny at the node nearest the
   * root on the lineage, and for `app_wide` the first deny root for the
   * permission by node id. Where several denies share that node, the lowest
   * id.
   */
  deny_id: string | null;
  /**
   * The organization that refuses staff, when `reason` is
   * `staff_entry_refused`; null otherwise. The same id the API's `evaluate`
   * answers in `effective_node_id` for that reason and its `403` carries in
   * `error.data.organization_id`.
   */
  organization_id: string | null;
}

/**
 * What a decision hook receives, after the verdict is in.
 *
 * `query` holds what was known when the verdict was reached. A guard that
 * refuses before an identity resolves (`identity_missing`) reports an empty
 * `identity_id`, and one that refuses for want of a node or an organization
 * reports no `node_id`.
 */
export interface LocalDecisionEvent {
  query: LocalAuthorizationQuery;
  decision: LocalDecision;
  /** How long the check took, reads included. */
  durationMs: number;
}

export interface LocalAuthorizerOptions {
  /**
   * How long grant roots and the hierarchy are reused, in milliseconds.
   * Defaults to 60s.
   *
   * This is a staleness budget, not a performance dial. Shortening it makes
   * revocation take effect sooner and costs more calls — and below the gap
   * between a user's requests it stops saving anything at all, because every
   * request finds the cache expired and refetches. Human-paced traffic has
   * multi-second gaps, so a value of a few seconds can cost full price for no
   * benefit.
   *
   * **`0` disables caching**, reading fresh on every check. That is the escape
   * for a caller who cannot accept a stale allow at all — it costs a round trip
   * per request, which is what this class exists to avoid, so reach for it
   * knowingly rather than as a default.
   *
   * **At most {@link MAX_TTL_MS} (five minutes).** A longer value, a negative
   * one or a non-number throws when the authorizer is created, rather than
   * quietly stretching how long a revoked user keeps access.
   */
  ttlMs?: number;

  /**
   * Per-attempt deadline for the reads this class makes.
   *
   * A cache hit costs nothing, but a miss happens on the request path and
   * holds an inbound request open exactly as a per-request check used to — so
   * the bound still matters, it just applies far less often.
   */
  timeoutMs?: number;

  /** Retries for those reads. */
  maxRetries?: number;

  /**
   * The largest node set {@link LocalAuthorizer.accessibleNodes} builds
   * unless a call says otherwise. Defaults to {@link DEFAULT_MAX_NODES}.
   */
  maxNodes?: number;

  /**
   * Called after every decision, allowed or not, with the question and the
   * answer. Never awaited and never allowed to fail the check: a hook that
   * throws is ignored. For audit trails and metrics.
   */
  onDecision?: (event: LocalDecisionEvent) => void;

  /** Called after every denial, the same way. For alerting on refusals. */
  onDenied?: (event: LocalDecisionEvent) => void;

  /** Injectable clock, for tests. */
  now?: () => number;
}

/**
 * Which kind of principal a subject id names. An identity is a person; a
 * `service` is a machine OAuth client acting for itself, whose id is its
 * `client_id` (the `sub` of its token); an `agent` is an AI agent signed in
 * as itself, by its id (the `sub` of its token). Every id is a UUID, so the
 * kind is stated rather than guessed: it decides where the grants are read
 * from.
 */
export type PrincipalType = "identity" | "service" | "agent";

/** Names the subject's kind on the calls that take a bare id. */
export interface SubjectOptions {
  /** Defaults to `identity`. */
  principalType?: PrincipalType;
}

export interface LocalAuthorizationQuery {
  /** The subject: an identity's id, a machine client's `client_id`, or an AI agent's id. */
  identity_id: string;
  /**
   * What `identity_id` names. Defaults to `identity`; set `service` for a
   * machine client and `agent` for an AI agent, each read from its own
   * grants endpoint. Read it off the verified token's `type` claim, never
   * off the request (`principalOf()` does).
   */
  principal_type?: PrincipalType;
  /**
   * The AI agent acting for the identity, from a verified `delegated`
   * token's `act.sub` (see `delegation()`). When set, the check allows only
   * when the identity and the agent both hold the permission there. Read it
   * off the verified token, never off the request.
   */
  acting_agent_id?: string;
  permission: string;
  /** Defaults to `node`, which is the strict question. */
  scope?: "node" | "app_wide";
  node_id?: string;
}

/** Where an identity may act with one permission, shaped for a list query. */
export interface AccessibleNodes {
  /**
   * The nodes the permission is granted at, in effect now, that no other
   * such node already covers and no deny refuses. Each reaches everything
   * beneath it, except the `excludedRoots` inside it. A grant at or beneath
   * an organization that refuses staff is a root of its own, even when the
   * Environment root is granted too.
   */
  roots: string[];
  /**
   * The nodes beneath a root that are cut out, each with everything beneath
   * it: where a deny refuses the permission, and, for a grant at the
   * Environment root, each organization that refuses staff unless a grant
   * at the organization itself reaches it. A filter by roots excludes these
   * too.
   */
  excludedRoots: string[];
  /**
   * Every node beneath the roots, the roots included and the excluded
   * subtrees left out, for an `IN (...)` filter. Null when `envWide`, or
   * when the set would exceed the cap.
   */
  nodes: Set<string> | null;
  /** False when the set exceeded the cap and `nodes` was not built. */
  complete: boolean;
  /**
   * True when a root is the Environment's own root and nothing is cut out:
   * every node qualifies, so a list needs no filter at all.
   */
  envWide: boolean;
}

export interface LocalAuthorizerStats {
  /** Reads of an identity's grant roots, one per refresh however many pages it took, including revalidations. */
  grantFetches: number;
  /**
   * Page requests those reads made: one for a revalidation the server answers
   * `304`, otherwise one per page of 100 grants.
   */
  grantPages: number;
  /** Revalidations the server answered `304`, so no grants were transferred. */
  grantNotModified: number;
  /** Reads of the hierarchy, one per refresh, including revalidations. */
  treeRequests: number;
  /**
   * Page requests those reads made: one for a revalidation the server answers
   * `304`, otherwise one per page of 100 nodes, plus the request that confirms
   * a walk of several pages was not torn by a change made during it.
   */
  treePages: number;
  /** Revalidations the server answered `304`, so no tree was transferred. */
  treeNotModified: number;
}

/** One grant root with the window it is in effect for, as epoch milliseconds. */
interface GrantWindow {
  node: string;
  from: number | null;
  to: number | null;
}

/** Permission → every root it was granted at, in effect or not. */
type GrantRoots = Map<string, GrantWindow[]>;

/**
 * Permission → the nodes a deny refuses it at, each reaching everything
 * beneath it, → the deny named there. Canopy resolves the denies for the
 * subject before sending them (the roles it holds, the exception roles that
 * spare it), so a root here binds without further reading.
 *
 * One id per node, the lowest, rather than every deny at it: a decision names
 * one deny, and where several share a node the API names the lowest id, so
 * the rest could never be named.
 */
type DenyRoots = Map<string, Map<string, string>>;

/** One permission's deny roots: node → the deny named there. */
type DeniedAt = ReadonlyMap<string, string>;

/** What one read of a subject's grants answers. */
interface Holdings {
  roots: GrantRoots;
  denies: DenyRoots;
  /**
   * The organizations that refuse staff, by node: inside each, a grant root
   * at the Environment root grants nothing, and grant roots at the
   * organization or beneath it still do. Empty for a machine client, which
   * no organization refuses.
   */
  refused: ReadonlySet<string>;
}

interface GrantEntry {
  holdings: Holdings;
  /** The validator the read came with, sent as `If-None-Match` on the next refresh. */
  etag: string | null;
  expiresAt: number;
}

interface TreeEntry {
  parents: Map<string, string | null>;
  /** Node → its children, for expanding a root through its descendants. */
  children: Map<string, string[]>;
  etag: string | null;
  expiresAt: number;
}

/**
 * One page of grant roots, read off the generated operation rather than
 * restated here: one row per permission, node and assignment window.
 *
 * Load-bearing beyond tidiness: typing this through the spec is what stops the
 * package building against a Canopy that does not serve the endpoint. A
 * hand-written shape compiles happily and then 404s on every guarded request
 * at runtime, which the guard turns into a blanket `403` — a failure no test
 * with a faked endpoint can see.
 */
type GrantPage = ResponseBody<"ApiIdentitiesController_getIdentityGrants">;
type GrantRow = GrantPage["items"][number];

/**
 * One page of the hierarchy as parent edges, read off the generated
 * operation, ordered by node id.
 *
 * Deliberately not the node list. `GET /api/v1/nodes` answers what a
 * dashboard renders — names, statuses, access flags, per-node counts — and a
 * walk upward reads none of it. Measured at 50,000 nodes that is 18.6 MB
 * against 5.0 MB, on a read every consuming process makes at startup.
 */
type ParentPage = ResponseBody<"ApiNodesController_listNodeParents">;
type ParentEdge = ParentPage["items"][number];
type ChangePage = ResponseBody<"ApiChangesController_query">;

/**
 * The versions of Canopy's authorization model this authorizer understands.
 *
 * The grants and parents responses name the model their rows describe. Canopy
 * raises the version when a change makes a walk up the tree answer
 * differently for the same rows. An authorizer that walked on regardless
 * would allow what the API has started to deny, so a version not listed here
 * is refused, and the fix is upgrading this package.
 *
 * - 1: the walk alone. Allowed when a grant root in effect is at or above the
 *   node.
 * - 2: denies. The grants answer carries the subject's deny roots, and a deny
 *   root at or above the node refuses before any grant is read. Canopy
 *   answers 2 only in an Environment that holds a deny.
 * - 3: organizations that refuse staff, with the deny step. The grants
 *   answer carries `refused_organizations`, and inside each a grant root at
 *   the Environment root grants nothing. Canopy answers 3 only for an
 *   identity holding a role at the Environment root while an organization of
 *   the Environment refuses staff; its `denies` may be empty.
 */
const KNOWN_MODEL_VERSIONS: ReadonlySet<number> = new Set([1, 2, 3]);

/** A page as served, once its model version is known to be understood. */
function understood<T extends { model_version: number }>(
  page: T,
  path: string,
): T {
  if (!KNOWN_MODEL_VERSIONS.has(page.model_version)) {
    throw new CanopyAuthorizerError(
      "authorizer.model_version_unknown",
      `${path} describes authorization model version ${page.model_version}, which this version of @canopy-io/node does not understand. ` +
        `It knows ${[...KNOWN_MODEL_VERSIONS].join(", ")}. Upgrade @canopy-io/node; until then this authorizer cannot decide, rather than guess.`,
    );
  }

  return page;
}

/** Where a subject's grant roots are read: one endpoint per principal kind, the same page shape. */
const GRANTS_PATH = (type: PrincipalType, id: string): string => {
  const collection = {
    identity: "identities",
    service: "oauth-clients",
    agent: "agents",
  }[type];

  return `/api/v1/${collection}/${segment(id)}/grants`;
};

/** The cache key: the kind and the id, so two kinds sharing an id never collide. */
const subjectKey = (type: PrincipalType, id: string): string => `${type}:${id}`;

const PARENTS_PATH = "/api/v1/nodes/parents";

/** The nearest window edge after `now` among a subject's grants, or infinity. */
function nextWindowEdge(holdings: Holdings, now: number): number {
  let edge = Number.POSITIVE_INFINITY;

  for (const windows of holdings.roots.values()) {
    for (const window of windows) {
      for (const at of [window.from, window.to]) {
        if (at !== null && at > now && at < edge) {
          edge = at;
        }
      }
    }
  }

  return edge;
}

/**
 * A check named a node the hierarchy does not contain. Internal: a check
 * answers it as the refusal `node_unknown`, and it never leaves this module.
 */
class UnknownNode extends Error {}

/** An allow, built per check, since the caller and the hooks each hold it. */
function allow(): LocalDecision {
  return { allowed: true, reason: null, deny_id: null, organization_id: null };
}

/**
 * A refusal, naming the deny only when one refuses and the organization
 * only when it refuses staff.
 */
function refusal(
  reason: LocalDenialReason,
  denyId: string | null = null,
  organizationId: string | null = null,
): LocalDecision {
  return {
    allowed: false,
    reason,
    deny_id: denyId,
    organization_id: organizationId,
  };
}

/**
 * The organization on a lineage that refuses staff, or null. Organizations
 * sit directly under the root, so a lineage passes through one at most.
 */
function refusingOn(
  refused: ReadonlySet<string>,
  lineage: Iterable<string>,
): string | null {
  if (refused.size === 0) {
    return null;
  }

  for (const node of lineage) {
    if (refused.has(node)) {
      return node;
    }
  }

  return null;
}

/** The last node of a lineage, which runs nearest first: the Environment root. */
function rootOf(lineage: Iterable<string>): string | null {
  let root: string | null = null;

  for (const node of lineage) {
    root = node;
  }

  return root;
}

/** Whether a grant window is in effect at `now`. */
function inEffect(window: GrantWindow, now: number): boolean {
  return (
    (window.from === null || window.from <= now) &&
    (window.to === null || window.to > now)
  );
}

/** The denial a set of windows that could answer, none in effect, explains. */
function reasonAmong(
  windows: GrantWindow[],
  now: number,
): "expired" | "not_yet_effective" {
  return windows.some((window) => window.to !== null && window.to <= now)
    ? "expired"
    : "not_yet_effective";
}

/** Whether a deny root is on a lineage: at the node or above it. */
function refusedOn(
  denied: DeniedAt | undefined,
  lineage: Iterable<string>,
): boolean {
  return denyOn(denied, lineage) !== null;
}

/**
 * The deny that refuses on a lineage, or null: the one at the node nearest
 * the root, as the API names it. The lineage runs nearest first, so the last
 * deny met on the way up is the one named.
 */
function denyOn(
  denied: DeniedAt | undefined,
  lineage: Iterable<string>,
): string | null {
  if (!denied) {
    return null;
  }

  let named: string | null = null;

  for (const node of lineage) {
    named = denied.get(node) ?? named;
  }

  return named;
}

/**
 * The deny an `app_wide` refusal names: the deny root with the lowest node
 * id, as the API orders a subject's deny roots (by permission, node, then
 * deny) and names the first. Ids compare as the API's UUIDs do, by their
 * lowercase text.
 */
function firstDeny(denied: DeniedAt | undefined): string | null {
  if (!denied) {
    return null;
  }

  let node: string | null = null;

  for (const candidate of denied.keys()) {
    if (node === null || candidate < node) {
      node = candidate;
    }
  }

  return node === null ? null : (denied.get(node) ?? null);
}

export interface ReplayChangesOptions {
  /**
   * Where the last replay stopped: the `cursor` it returned. Omit it the
   * first time, and the replay starts at the oldest change Canopy still
   * retains.
   */
  cursor?: string | null;
}

export interface ReplayChangesResult {
  /**
   * Where this replay stopped. Keep it, and pass it to the next replay;
   * `null` only when the feed has never held a change.
   */
  cursor: string | null;
  /** How many changes were read and applied. */
  changes: number;
  /** Whether any change dropped the whole cache. */
  invalidatedAll: boolean;
  /** How many subjects' grants were dropped one at a time. */
  subjectsInvalidated: number;
}

export class LocalAuthorizer {
  private readonly client: CanopyClient;
  private readonly ttlMs: number;
  private readonly maxNodes: number;
  private readonly now: () => number;
  private readonly readOptions: RequestOptions;
  private readonly onDecision:
    ((event: LocalDecisionEvent) => void) | undefined;
  private readonly onDenied: ((event: LocalDecisionEvent) => void) | undefined;

  private readonly grants = new Map<string, GrantEntry>();
  private tree: TreeEntry | undefined;

  /**
   * In-flight reads, so concurrent requests for the same thing share one call.
   *
   * Without this a cold start under load fans out: a hundred simultaneous
   * requests for one identity would each miss the cache and each fetch, which
   * is the per-request traffic this class exists to remove, concentrated into
   * the worst possible moment.
   */
  private readonly pendingGrants = new Map<string, Promise<Holdings>>();
  private pendingTree: Promise<TreeEntry> | undefined;

  /** When the hierarchy was last asked for, by this clock, for the re-read floor. */
  private treeReadAt = Number.NEGATIVE_INFINITY;

  /**
   * Bumped by every full invalidation. A hierarchy read that began before
   * the bump answers the caller that was waiting on it but is not kept, so
   * a read already in flight when a change lands cannot cache what the
   * change replaced. Grants use the pending map for the same purpose.
   */
  private treeGeneration = 0;

  private stats: LocalAuthorizerStats = {
    grantFetches: 0,
    grantPages: 0,
    grantNotModified: 0,
    treeRequests: 0,
    treePages: 0,
    treeNotModified: 0,
  };

  constructor(client: CanopyClient, options: LocalAuthorizerOptions = {}) {
    this.client = client;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;

    if (
      !Number.isFinite(this.ttlMs) ||
      this.ttlMs < 0 ||
      this.ttlMs > MAX_TTL_MS
    ) {
      throw new RangeError(
        `ttlMs must be between 0 and ${MAX_TTL_MS} (five minutes); got ${String(this.ttlMs)}. ` +
          "It is how long a revoked user keeps access, so it is capped.",
      );
    }

    this.maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;

    if (!Number.isInteger(this.maxNodes) || this.maxNodes < 1) {
      throw new RangeError(
        `maxNodes must be a positive integer; got ${String(this.maxNodes)}.`,
      );
    }

    this.now = options.now ?? (() => Date.now());
    this.onDecision = options.onDecision;
    this.onDenied = options.onDenied;

    this.readOptions = {
      ...(options.timeoutMs === undefined
        ? {}
        : { timeoutMs: options.timeoutMs }),
      ...(options.maxRetries === undefined
        ? {}
        : { maxRetries: options.maxRetries, maxBackoffMs: options.timeoutMs }),
    };
  }

  /**
   * Whether the identity holds the permission, and why not when it does not.
   *
   * Shaped like the API's own evaluate so a caller can swap one for the other.
   * A `node` check with no node is a denial rather than an error: a request
   * whose subject cannot be established is exactly the one that must not pass.
   */
  async evaluate(
    query: LocalAuthorizationQuery,
    options: { signal?: AbortSignal } = {},
  ): Promise<LocalDecision> {
    const started = this.now();
    const decided = (decision: LocalDecision): LocalDecision => {
      this.announce({
        query,
        decision,
        durationMs: Math.max(0, this.now() - started),
      });

      return decision;
    };

    if (!options.signal) {
      return decided(await this.decide(query));
    }

    // Raced rather than passed down. A read in flight may be shared with other
    // requests — that sharing is the point of the dedup — so cancelling it
    // because *this* caller hung up would abort a fetch the others are still
    // waiting on. Racing ends this call and leaves theirs alone; the fetch runs
    // to completion and warms the cache either way.
    const signal = options.signal;

    let onAbort: (() => void) | undefined;

    const aborted = new Promise<never>((_resolve, reject) => {
      const fail = (): void => {
        // `reason` is whatever the caller passed to `abort()`, which need not
        // be an Error. Keep it when it is, so the original cause survives.
        reject(
          signal.reason instanceof Error
            ? signal.reason
            : new Error(String(signal.reason ?? "aborted")),
        );
      };

      if (signal.aborted) {
        fail();

        return;
      }

      onAbort = fail;
      signal.addEventListener("abort", fail, { once: true });
    });

    // Removed however the race ends, not only when it aborts. `once: true`
    // detaches a listener after it *fires*, which is the case that does not
    // need cleaning up; the common one — the decision winning — would otherwise
    // leave a listener attached for the life of the signal. Harmless for a
    // per-request controller, a leak for any longer-lived one a caller passes.
    return Promise.race([this.decide(query), aborted])
      .then(decided)
      .finally(() => {
        if (onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      });
  }

  /**
   * The nodes the identity holds the permission at, in effect now, reduced to
   * the ones no other such node already covers, and whether one of them is
   * the Environment's root. The roots alone are enough for an application
   * that keeps a closure table or a materialised path: it filters by "beneath
   * one of these" without an expanded set.
   *
   * A grant a deny refuses (a deny root at its node or above it) is left out,
   * and a deny root beneath a root is named in `excludedRoots`, so the filter
   * becomes "beneath one of the roots and not beneath an excluded one". A
   * grant at the Environment root does not reach inside an organization that
   * refuses staff, so each such organization is named in `excludedRoots` too,
   * unless a grant at the organization itself reaches it; a grant at or
   * beneath one is a root of its own. `envWide` holds only while nothing is
   * excluded.
   *
   * Reads the tree, since minimality and `envWide` are questions about it; a
   * granted node the hierarchy does not contain once read again raises
   * `authorizer.hierarchy_incomplete`.
   */
  async grantRoots(
    identityId: string,
    permission: string,
    subject: SubjectOptions = {},
  ): Promise<{ roots: string[]; excludedRoots: string[]; envWide: boolean }> {
    const holdings = await this.grantRootsFor(
      identityId,
      subject.principalType ?? "identity",
    );

    return this.reach(holdings, permission, this.now());
  }

  /**
   * Where one permission reaches, from a subject's holdings and the tree, by
   * the rules the API's accessible set applies: the minimal standing roots,
   * the subtrees cut out from under them, and whether every node qualifies.
   */
  private async reach(
    holdings: Holdings,
    permission: string,
    now: number,
  ): Promise<{ roots: string[]; excludedRoots: string[]; envWide: boolean }> {
    const granted = new Set(
      (holdings.roots.get(permission) ?? [])
        .filter((window) => inEffect(window, now))
        .map((w) => w.node),
    );

    if (granted.size === 0) {
      return { roots: [], excludedRoots: [], envWide: false };
    }

    const denied = holdings.denies.get(permission);
    const { parents } = await this.treeContaining([
      ...granted,
      ...(denied?.keys() ?? []),
    ]);
    const standing = new Map<string, string[]>();

    let rootGrant: string | null = null;

    for (const node of granted) {
      if (!parents.has(node)) {
        throw this.hierarchyIncomplete(node);
      }

      const path = this.lineage(parents, node);

      if (refusedOn(denied, path)) {
        continue;
      }

      if (parents.get(node) === null) {
        rootGrant = node;
      }

      standing.set(node, path);
    }

    // A grant at the Environment root does not reach inside an organization
    // that refuses staff, so it covers no grant there: one at the
    // organization or beneath it is a root of its own.
    const refused: ReadonlySet<string> =
      rootGrant === null ? new Set() : holdings.refused;
    const roots: string[] = [];

    for (const [node, path] of standing) {
      const refusedHere = refusingOn(refused, path) !== null;
      const covered = path
        .slice(1)
        .some((n) => granted.has(n) && !(n === rootGrant && refusedHere));

      if (!covered) {
        roots.push(node);
      }
    }

    // The denies, and the organizations refusing staff that no grant of the
    // subject's own at the organization reaches, cut subtrees out.
    const excludedRoots = this.excludedBeneath(parents, denied, roots);

    for (const organization of refused) {
      if (
        !roots.includes(organization) &&
        !excludedRoots.includes(organization)
      ) {
        excludedRoots.push(organization);
      }
    }

    return {
      roots,
      excludedRoots,
      envWide: rootGrant !== null && excludedRoots.length === 0,
    };
  }

  /**
   * Where the identity may act with the permission, as the set a list query
   * filters by: {@link grantRoots} expanded through their descendants, the
   * subtrees beneath `excludedRoots` left out, up to `maxNodes` (the
   * authorizer's default unless given here).
   *
   * Past the cap `nodes` is null and `complete` false: the set is too large
   * to be worth an `IN (...)` list, and the caller filters by `roots` and
   * `excludedRoots` instead. An `envWide` answer carries no set either, since
   * every node qualifies and a filter would only slow the query down.
   *
   * Computed from the same cached grant roots and tree a check uses, so a
   * list filtered by it and the check on a write cannot disagree, and it goes
   * stale on the same `ttlMs`.
   */
  async accessibleNodes(
    identityId: string,
    permission: string,
    options: { maxNodes?: number } & SubjectOptions = {},
  ): Promise<AccessibleNodes> {
    const cap = options.maxNodes ?? this.maxNodes;
    const { roots, excludedRoots, envWide } = await this.grantRoots(
      identityId,
      permission,
      {
        ...(options.principalType
          ? { principalType: options.principalType }
          : {}),
      },
    );

    if (envWide) {
      return {
        roots,
        excludedRoots,
        envWide: true,
        nodes: null,
        complete: true,
      };
    }

    if (roots.length === 0) {
      return {
        roots,
        excludedRoots,
        envWide: false,
        nodes: new Set(),
        complete: true,
      };
    }

    const { children } = await this.treeEntry();
    const excluded = new Set(excludedRoots);
    const nodes = new Set<string>();
    const pending = [...roots];

    while (pending.length > 0) {
      const node = pending.pop() as string;

      if (nodes.has(node) || excluded.has(node)) {
        continue;
      }

      nodes.add(node);

      if (nodes.size > cap) {
        return {
          roots,
          excludedRoots,
          envWide: false,
          nodes: null,
          complete: false,
        };
      }

      for (const child of children.get(node) ?? []) {
        pending.push(child);
      }
    }

    return { roots, excludedRoots, envWide: false, nodes, complete: true };
  }

  /**
   * Whether the identity holds the permission anywhere at or beneath a node,
   * and where: the question a menu inside an organization asks ("show
   * Invoices to someone who approves invoices for any team in Acme"), which
   * `app_wide` cannot answer because it covers the whole Environment.
   *
   * `roots` is `[subtreeRootId]` when a grant at the node or above it reaches
   * it; otherwise the topmost granted nodes inside it, the ones no other
   * granted node inside it already covers. A list query filters by "beneath
   * one of these and not beneath one of `excludedRoots`", the deny roots
   * inside them. A deny at the node or above it refuses the whole subtree,
   * and a grant a deny refuses counts for nothing.
   *
   * A grant at the Environment root does not reach inside an organization
   * that refuses staff. So a subtree inside one is held only through grants
   * at the organization or beneath it, and a subtree with one inside it
   * names the organization in `excludedRoots`, beside `subtreeRootId`, any
   * grant at or beneath the organization as a root of its own.
   *
   * **A read for menus and lists, never a guard.** Holding the permission
   * somewhere in the subtree says nothing about the record a write touches:
   * check the node the action writes to, with `evaluate`. No `scope` value
   * asks this question, on purpose.
   *
   * Computed from the same cached grant roots and tree a check uses. A
   * subtree root the hierarchy does not contain, read again to be sure, holds
   * nothing (`held: false`), as a check there is refused `node_unknown`; a
   * grant the readable hierarchy does not contain raises
   * `authorizer.hierarchy_incomplete`.
   */
  async holdsAnywhereUnder(
    identityId: string,
    permission: string,
    subtreeRootId: string,
    subject: SubjectOptions = {},
  ): Promise<{ held: boolean; roots: string[]; excludedRoots: string[] }> {
    const holdings = await this.grantRootsFor(
      identityId,
      subject.principalType ?? "identity",
    );
    const { parents } = await this.treeContaining([subtreeRootId]);

    if (!parents.has(subtreeRootId)) {
      return { held: false, roots: [], excludedRoots: [] };
    }

    const above = this.lineage(parents, subtreeRootId);

    if (refusedOn(holdings.denies.get(permission), above)) {
      return { held: false, roots: [], excludedRoots: [] };
    }

    const { roots, excludedRoots } = await this.reach(
      holdings,
      permission,
      this.now(),
    );
    const rootSet = new Set(roots);
    const excluded = new Set(excludedRoots);

    // Where `node` is on the way up from `inner`: 0 when they are one node,
    // above 0 when `inner` is beneath it, -1 when it is not on the way.
    const depthBeneath = (inner: string, node: string): number =>
      this.lineage(parents, inner).indexOf(node);

    // The nearest root or cut-out subtree on the way up decides whether the
    // subtree's root is reached: a root reaches it, an organization refusing
    // staff (the only cut-out that can be there, the deny roots having
    // refused above) does not.
    const nearest = above.find((n) => rootSet.has(n) || excluded.has(n));

    if (nearest !== undefined && rootSet.has(nearest)) {
      const inside = excludedRoots.filter(
        (node) => depthBeneath(node, subtreeRootId) > 0,
      );
      const cut = new Set(inside);

      // A grant inside an organization refusing staff, itself inside the
      // subtree, is a root of its own the subtree's root does not cover.
      const ownRoots = roots.filter((node) => {
        const path = this.lineage(parents, node);
        const at = path.indexOf(subtreeRootId);

        return at > 0 && path.slice(1, at).some((n) => cut.has(n));
      });

      return {
        held: true,
        roots: [subtreeRootId, ...ownRoots],
        excludedRoots: inside,
      };
    }

    const within = roots.filter(
      (node) => depthBeneath(node, subtreeRootId) > 0,
    );

    return {
      held: within.length > 0,
      roots: within,
      excludedRoots: excludedRoots.filter((node) =>
        within.some((root) => depthBeneath(node, root) > 0),
      ),
    };
  }

  /** The node and every ancestor up to the root, nearest first. */
  private lineage(
    parents: Map<string, string | null>,
    nodeId: string,
  ): string[] {
    const path: string[] = [];
    let depth = 0;

    for (
      let current: string | null | undefined = nodeId;
      current && depth < MAX_WALK_DEPTH;
      current = parents.get(current), depth += 1
    ) {
      path.push(current);
    }

    return path;
  }

  /**
   * The deny roots strictly beneath one of `roots`: the subtrees a filter by
   * those roots has to cut out. A deny root at a root or above it never
   * reaches here, because that root was refused and left out.
   */
  private excludedBeneath(
    parents: Map<string, string | null>,
    denied: DeniedAt | undefined,
    roots: readonly string[],
  ): string[] {
    if (!denied || roots.length === 0) {
      return [];
    }

    const rootSet = new Set(roots);
    const excluded: string[] = [];

    for (const node of denied.keys()) {
      if (!parents.has(node)) {
        throw this.hierarchyIncomplete(node);
      }

      if (
        this.lineage(parents, node)
          .slice(1)
          .some((n) => rootSet.has(n))
      ) {
        excluded.push(node);
      }
    }

    return excluded;
  }

  /**
   * Every permission the identity holds at the node, by grant or by
   * inheritance, less those a deny refuses there and those only a grant at
   * the Environment root would give inside an organization that refuses
   * staff: the list a screen renders
   * its controls from, answered from the same cached grant roots and tree a
   * check uses. A node the hierarchy does not contain, read again to be sure,
   * holds nothing.
   */
  async permissionsAt(
    identityId: string,
    nodeId: string,
    subject: SubjectOptions = {},
  ): Promise<string[]> {
    const answers = await this.permissionsAtMany(identityId, [nodeId], subject);

    return answers.get(nodeId) ?? [];
  }

  /**
   * {@link permissionsAt} for several nodes at once, as node → permissions:
   * the rows of a list each with their own controls, answered from one read
   * of the grant roots and one walk per node.
   */
  async permissionsAtMany(
    identityId: string,
    nodeIds: readonly string[],
    subject: SubjectOptions = {},
  ): Promise<Map<string, string[]>> {
    const now = this.now();
    const holdings = await this.grantRootsFor(
      identityId,
      subject.principalType ?? "identity",
    );
    const answers = new Map<string, string[]>();

    for (const nodeId of new Set(nodeIds)) {
      const path = await this.callerLineageOf(nodeId);

      if (path === null) {
        answers.set(nodeId, []);
        continue;
      }

      const held: string[] = [];
      // Inside an organization refusing staff, the root's grants count for nothing.
      const shut =
        refusingOn(holdings.refused, path) === null ? null : rootOf(path);

      for (const [permission, windows] of holdings.roots) {
        if (refusedOn(holdings.denies.get(permission), path)) {
          continue;
        }

        if (
          windows.some(
            (window) =>
              path.has(window.node) &&
              window.node !== shut &&
              inEffect(window, now),
          )
        ) {
          held.push(permission);
        }
      }

      answers.set(nodeId, held.sort());
    }

    return answers;
  }

  private async decide(query: LocalAuthorizationQuery): Promise<LocalDecision> {
    const decision = await this.decideFor(query);

    if (!decision.allowed || query.acting_agent_id === undefined) {
      return decision;
    }

    // Named but empty: there is no agent to ask, so nothing it holds counts.
    if (query.acting_agent_id === "") {
      return refusal("acting_agent_not_granted");
    }

    // A delegated token: the person allows, so the agent acting for them
    // must allow too, by its own rules. A deny that binds it and an
    // organization refusing its role at the root name themselves; any other
    // refusal is the agent not holding it there.
    const its = await this.decideFor({
      identity_id: query.acting_agent_id,
      principal_type: "agent",
      permission: query.permission,
      ...(query.scope ? { scope: query.scope } : {}),
      ...(query.node_id ? { node_id: query.node_id } : {}),
    });

    if (its.allowed) {
      return its;
    }

    return its.reason === "denied" || its.reason === "staff_entry_refused"
      ? its
      : refusal("acting_agent_not_granted");
  }

  /**
   * {@link decideOn}, with a node the caller named that the hierarchy does
   * not contain answered as the refusal it is.
   */
  private async decideFor(
    query: LocalAuthorizationQuery,
  ): Promise<LocalDecision> {
    try {
      return await this.decideOn(query);
    } catch (error) {
      if (error instanceof UnknownNode) {
        return refusal("node_unknown");
      }

      throw error;
    }
  }

  private async decideOn(
    query: LocalAuthorizationQuery,
  ): Promise<LocalDecision> {
    const now = this.now();
    const holdings = await this.grantRootsFor(
      query.identity_id,
      query.principal_type ?? "identity",
    );
    const held = holdings.roots.get(query.permission) ?? [];
    const denied = holdings.denies.get(query.permission);

    if ((query.scope ?? "node") === "app_wide") {
      if (held.length === 0) {
        return refusal("permission_not_held");
      }

      const standing = held.filter((window) => inEffect(window, now));

      if (standing.length === 0) {
        return refusal(reasonAmong(held, now));
      }

      // Held anywhere while one grant in effect stands clear of every deny.
      return (await this.anyClearOf(denied, standing))
        ? allow()
        : refusal("denied", firstDeny(denied));
    }

    // The API asks in two orders on a node. An identity or an AI agent is
    // refused by a deny at the node or above it before any grant is read,
    // so a deny answers even where nothing is granted. A machine client is
    // refused by a deny only once a grant in effect on the lineage would
    // allow, so a client granted nothing there is refused as not granted,
    // naming no deny. Only an identity or an agent is refused as staff,
    // after its denies and before its windows.
    const grantsFirst = query.principal_type === "service";

    if (held.length === 0 && (grantsFirst || !denied)) {
      return refusal("permission_not_held");
    }

    if (!query.node_id) {
      return refusal("node_missing");
    }

    if (!grantsFirst) {
      // No grant beneath a deny undoes it.
      const denyId = denied
        ? denyOn(denied, await this.namedLineageOf(query.node_id))
        : null;

      if (denyId !== null) {
        return refusal("denied", denyId);
      }

      if (held.length === 0) {
        return refusal("permission_not_held");
      }

      return this.admittedAt(
        held,
        holdings.refused,
        query.node_id,
        await this.grantedAt(held, query.node_id, now),
        now,
      );
    }

    const granted = await this.grantedAt(held, query.node_id, now);

    if (!granted.allowed || !denied) {
      return granted;
    }

    const denyId = denyOn(denied, await this.namedLineageOf(query.node_id));

    return denyId === null ? granted : refusal("denied", denyId);
  }

  /**
   * An identity's allow, weighed against an organization that refuses staff
   * on the node's lineage: inside one, a grant at the Environment root
   * grants nothing. The refusal is the answer only when it decided, when the
   * grants without the root's do not allow; a refusal by the grants is kept
   * with its own reason, since the root's grants made no difference to it.
   */
  private async admittedAt(
    held: GrantWindow[],
    refused: ReadonlySet<string>,
    nodeId: string,
    granted: LocalDecision,
    now: number,
  ): Promise<LocalDecision> {
    if (!granted.allowed || refused.size === 0) {
      return granted;
    }

    const path = await this.namedLineageOf(nodeId);
    const organization = refusingOn(refused, path);

    if (organization === null) {
      return granted;
    }

    const root = rootOf(path);
    const inside = await this.grantedAt(
      held.filter((window) => window.node !== root),
      nodeId,
      now,
    );

    return inside.allowed
      ? inside
      : refusal("staff_entry_refused", null, organization);
  }

  /**
   * Whether a grant in effect reaches the node, from the grants alone: the
   * answer before any deny is weighed.
   */
  private async grantedAt(
    held: GrantWindow[],
    nodeId: string,
    now: number,
  ): Promise<LocalDecision> {
    // A grant in effect at the node itself needs no tree at all, which also
    // means an unreachable hierarchy cannot deny a direct grant.
    if (
      held.some((window) => window.node === nodeId && inEffect(window, now))
    ) {
      return allow();
    }

    const path = await this.namedLineageOf(nodeId);
    const reachable = held.filter((window) => path.has(window.node));

    if (reachable.some((window) => inEffect(window, now))) {
      return allow();
    }

    if (reachable.length === 0) {
      return refusal("outside_grants");
    }

    return refusal(reasonAmong(reachable, now));
  }

  /**
   * Whether one of the grants stands clear of every deny root: none at its
   * node or above it. A grant with a deny strictly beneath it still reaches
   * the rest of its subtree. Reads the tree only when there is a deny.
   */
  private async anyClearOf(
    denied: DeniedAt | undefined,
    windows: GrantWindow[],
  ): Promise<boolean> {
    if (!denied) {
      return true;
    }

    for (const window of windows) {
      if (!refusedOn(denied, await this.lineageOf(window.node))) {
        return true;
      }
    }

    return false;
  }

  /** Counters for observability — how much traffic the cache is actually saving. */
  snapshot(): LocalAuthorizerStats {
    return { ...this.stats };
  }

  /**
   * Drop what is held so the next evaluate refetches.
   *
   * With an `identityId`, only that identity's grants are dropped — the
   * cached hierarchy and every other identity's entries stay warm. This is
   * the shape an assignment webhook wants: the event names the identity
   * whose authority moved, and nothing else needs to pay a refetch for it.
   * An event naming a machine client (`oauth_client_id`, with `identity_id`
   * null) passes that client's `client_id` with `principalType: "service"`;
   * one naming an AI agent (`agent_id`, or `agent.suspended` and
   * `agent.resumed`) passes the agent's id with `principalType: "agent"`.
   *
   * With no argument, everything goes: grants and the hierarchy tree. Not
   * needed in normal operation, where entries expire on their own; useful in
   * tests and after a change whose reach you cannot name (a role's
   * permissions edited, a role deactivated or reactivated, a node moved, a
   * deny created or deleted, since a deny on a role binds everyone holding
   * it, an organization refusing or admitting staff). A deactivated role
   * grants nothing to anyone holding it, so until the cache is cleared or
   * expires, its holders keep being allowed locally.
   *
   * Multi-instance honesty: an invalidation reaches THIS process only. A
   * webhook lands on one instance behind a load balancer; the others serve
   * their cached grants until their own TTL expires. Unless the app fans the
   * event out over its own pub/sub, the fleet-wide revocation guarantee is
   * the TTL, and webhook-driven invalidation is a latency optimization on
   * top of it — size the TTL to the revocation latency you can promise.
   */
  invalidate(identityId?: string, subject: SubjectOptions = {}): void {
    if (identityId !== undefined) {
      const key = subjectKey(subject.principalType ?? "identity", identityId);

      // A read in flight began before the change; it answers whoever is
      // waiting on it, but the next check reads again rather than joining it.
      this.grants.delete(key);
      this.pendingGrants.delete(key);

      return;
    }

    this.grants.clear();
    this.pendingGrants.clear();
    this.tree = undefined;
    this.pendingTree = undefined;
    this.treeGeneration += 1;
  }

  /**
   * Drop what one change makes stale, from a webhook delivery or a
   * change-feed entry (the two share one shape). Answers what it dropped.
   *
   * A change naming whose access moved (an assignment, an Environment or
   * organization membership, an identity's status, a deny on one person,
   * a machine client disabled or deleted, an AI agent suspended or resumed)
   * drops those subjects' grants and
   * keeps everyone else's and the hierarchy warm. A change whose reach it
   * cannot name (a role, a permission, a node, the hierarchy schema, an
   * organization created or deleted, an organization refusing or admitting
   * staff, a deny on a role or a machine client, a directory group mapped)
   * drops everything. A change that moves no
   * one's access (a profile edit, a sign-in policy, a session revoked)
   * drops nothing. An event this SDK does not know drops everything.
   *
   * Check the delivery's signature first (`verifyWebhookSignature`): this
   * trusts what it is given. Like {@link invalidate}, it reaches this
   * process only; see there for what that means across several instances.
   */
  applyEvent(change: AuthorizationChange): AppliedChange {
    const reach = invalidationFor(change);

    if (reach === "none") {
      return { event: change.event, invalidated: "none" };
    }

    if (reach === "all") {
      this.invalidate();

      return { event: change.event, invalidated: "all" };
    }

    for (const subject of reach) {
      this.invalidate(subject.id, { principalType: subject.principalType });
    }

    return { event: change.event, invalidated: "subjects", subjects: reach };
  }

  /**
   * Read `GET /api/v1/changes` from `cursor` to the newest change and apply
   * each one, as {@link applyEvent} would a webhook. Answers the cursor to
   * resume from next time.
   *
   * Two uses. After a restart, to catch up on deliveries a process missed
   * while it was down, before it serves from a cache warmed elsewhere. And
   * in place of webhooks: every instance polling on an interval shorter
   * than `ttlMs` sees every change, which a webhook (delivered to one
   * instance) does not give a fleet.
   *
   * The feed holds what the audit log retains, so a cursor older than that
   * resumes at the oldest change still held. Each page is one request; a
   * replay with no cursor walks the whole retained window once.
   */
  async replayChanges(
    options: ReplayChangesOptions = {},
  ): Promise<ReplayChangesResult> {
    let cursor = options.cursor ?? null;
    let changes = 0;
    let invalidatedAll = false;
    let subjectsInvalidated = 0;

    for (let page = 0; page < MAX_PAGES; page++) {
      const read: ChangePage = await this.client.request<ChangePage>(
        "GET",
        CHANGES_PATH,
        {
          ...this.readOptions,
          query: {
            limit: CHANGES_PAGE_SIZE,
            ...(cursor === null ? {} : { cursor }),
          },
        },
      );

      for (const change of read.items) {
        const applied = this.applyEvent(change);

        changes += 1;

        if (applied.invalidated === "all") {
          invalidatedAll = true;
        }

        if (applied.invalidated === "subjects") {
          subjectsInvalidated += applied.subjects.length;
        }
      }

      const next = read.pagination.next_cursor;

      // A short page is the newest change; the feed echoes the cursor it was
      // given once it has nothing newer, so an unchanged cursor ends it too.
      const caughtUp =
        read.items.length < CHANGES_PAGE_SIZE ||
        next === null ||
        next === cursor;

      cursor = next ?? cursor;

      if (caughtUp) {
        break;
      }
    }

    return { cursor, changes, invalidatedAll, subjectsInvalidated };
  }

  /** Fire the decision hooks, after the verdict and without waiting on them. */
  private announce(event: LocalDecisionEvent): void {
    for (const hook of [
      this.onDecision,
      event.decision.allowed ? undefined : this.onDenied,
    ]) {
      if (!hook) {
        continue;
      }

      try {
        hook(event);
      } catch {
        // A hook is observation. Its failure must not become a denial, an
        // allow, or an error the caller sees.
      }
    }
  }

  /**
   * The lineage of a node a grant or a deny names, from the tree this client
   * can read.
   *
   * The hierarchy held has to contain the node. A credential without
   * `hierarchy.view` is refused the read with a `403`, which rejects the
   * check before it reaches here. A node created since the tree was read is
   * found by reading it again. One still missing after that is Canopy's own
   * data disagreeing with itself: walking off the end of the map would answer
   * as if the node had no ancestors, a silent false-deny on every route that
   * grant should open, so it is raised rather than answered.
   */
  private async lineageOf(nodeId: string): Promise<Set<string>> {
    const { parents } = await this.treeContaining([nodeId]);

    if (!parents.has(nodeId)) {
      throw this.hierarchyIncomplete(nodeId);
    }

    return this.walk(parents, nodeId);
  }

  /**
   * The lineage of a node the caller named, or null when the hierarchy does
   * not contain it once read again.
   *
   * A caller can name any id, so a node Canopy does not have (outside this
   * Environment, deleted, or made up) is a refusal, not an error: raising
   * one would let anyone signed in fill the application's error log with
   * `500`s by editing a URL. A node created since the tree was read is found
   * by the re-read, so it is not refused for being new.
   */
  private async callerLineageOf(nodeId: string): Promise<Set<string> | null> {
    const { parents } = await this.treeContaining([nodeId]);

    return parents.has(nodeId) ? this.walk(parents, nodeId) : null;
  }

  /** {@link callerLineageOf} inside a check, which answers `node_unknown`. */
  private async namedLineageOf(nodeId: string): Promise<Set<string>> {
    const path = await this.callerLineageOf(nodeId);

    if (path === null) {
      throw new UnknownNode();
    }

    return path;
  }

  /** The node and its ancestors, nearest first, from a map that holds it. */
  private walk(
    parents: Map<string, string | null>,
    nodeId: string,
  ): Set<string> {
    const path = new Set<string>([nodeId]);
    let current = parents.get(nodeId);
    let depth = 0;

    while (current && depth < MAX_WALK_DEPTH) {
      path.add(current);
      current = parents.get(current);
      depth += 1;
    }

    return path;
  }

  private hierarchyIncomplete(nodeId: string): CanopyAuthorizerError {
    return new CanopyAuthorizerError(
      "authorizer.hierarchy_incomplete",
      `A grant or a deny names node "${nodeId}", which the hierarchy this client can read does not contain, even read again, so authorization through it cannot be decided.`,
    );
  }

  private async grantRootsFor(
    identityId: string,
    type: PrincipalType,
  ): Promise<Holdings> {
    const key = subjectKey(type, identityId);
    const cached = this.grants.get(key);

    if (cached && cached.expiresAt > this.now()) {
      return cached.holdings;
    }

    const pending = this.pendingGrants.get(key);

    if (pending) {
      return pending;
    }

    const read: Promise<Holdings> = this.fetchGrantRoots(
      identityId,
      type,
      () => this.pendingGrants.get(key) === read,
    ).finally(() => {
      if (this.pendingGrants.get(key) === read) {
        this.pendingGrants.delete(key);
      }
    });

    this.pendingGrants.set(key, read);

    return read;
  }

  /**
   * Every page of the identity's grant roots, with their windows, folded
   * into permission → roots.
   *
   * Each row is one permission at one node for one assignment, so a
   * permission granted at three nodes arrives as three rows, possibly on
   * different pages. Stopping after the first page would under-report what
   * the identity holds: a false deny, the safe direction, but a wrong answer
   * all the same.
   *
   * Rows outside their window are kept: they are what lets a denial say
   * `expired` or `not_yet_effective`, and the entry expires at the nearest
   * window boundary when that comes before the TTL, so a grant takes effect
   * or ends on time rather than up to `ttlMs` late.
   *
   * Every page carries the subject's deny roots and the organizations that
   * refuse it as staff whole, beside its rows; they are gathered from each
   * page, so a read is one snapshot of all three.
   *
   * Revalidate rather than re-read. The first page is asked for with the
   * validator the held grants came with, and a `304` means nothing that
   * decides this subject's access has changed: the grants stay in memory and
   * only their expiry moves. Canopy answers it after reading the subject's
   * access versions alone, so the common refresh costs one small read on both
   * sides. Only the first page is conditional; its validator covers every
   * page.
   *
   * A read over several pages is not confirmed the way the hierarchy's is.
   * The validator kept is the first page's, taken before any later page was
   * read, so a change made during the walk moves the subject's version past
   * it, and the next refresh reads every page again.
   */
  private async fetchGrantRoots(
    identityId: string,
    type: PrincipalType,
    stillCurrent: () => boolean = () => true,
  ): Promise<Holdings> {
    this.stats.grantFetches += 1;

    const key = subjectKey(type, identityId);
    const held = this.grants.get(key);
    const path = GRANTS_PATH(type, identityId);
    const denies: DenyRoots = new Map();
    const refused = new Set<string>();
    const query = { take: PAGE_SIZE, include: "windows" };

    const gather = (page: GrantPage): GrantPage => {
      // A version 1 answer comes from a Canopy that predates denies,
      // which sends no `denies` at all.
      const read: GrantPage["denies"] | undefined = understood(
        page,
        path,
      ).denies;

      // No organization refuses a machine client. An AI agent's read names
      // the organizations refusing staff and those it is suspended in.
      if (type !== "service") {
        for (const organization of page.refused_organizations) {
          refused.add(organization.node_id);
        }
      }

      for (const deny of read ?? []) {
        let nodes = denies.get(deny.permission);

        if (!nodes) {
          nodes = new Map();
          denies.set(deny.permission, nodes);
        }

        const named = nodes.get(deny.node_id);

        if (named === undefined || deny.deny_id < named) {
          nodes.set(deny.node_id, deny.deny_id);
        }
      }

      return page;
    };

    this.stats.grantPages += 1;

    const first = await this.client.requestConditional<GrantPage>(
      "GET",
      path,
      held?.etag ?? undefined,
      { ...this.readOptions, query: { ...query, page: 1 } },
    );

    if (!first.modified) {
      if (held) {
        this.stats.grantNotModified += 1;

        return this.keepGrants(
          type,
          key,
          held.holdings,
          held.etag,
          stillCurrent,
        );
      }

      // A `304` to a request that carried no validator has nothing to keep.
      return this.keepGrants(
        type,
        key,
        { roots: new Map(), denies, refused },
        null,
        stillCurrent,
      );
    }

    const rows: GrantRow[] = [...gather(first.data).items];

    if (spansPages(first.data)) {
      const rest = paginate<GrantRow>(
        (pageQuery: PageParams) => {
          this.stats.grantPages += 1;

          return this.client
            .request<GrantPage>("GET", path, {
              ...this.readOptions,
              query: { ...pageQuery, include: query.include },
            })
            .then(gather);
        },
        { page: first.data.pagination.page + 1, take: PAGE_SIZE },
        { maxPages: MAX_PAGES - 1 },
      );

      for await (const page of rest.pages()) {
        for (const row of page.items) {
          rows.push(row);
        }
      }
    }

    const roots: GrantRoots = new Map();

    for (const row of rows) {
      const window: GrantWindow = {
        node: row.node_id,
        from: row.effective_from ? Date.parse(row.effective_from) : null,
        to: row.effective_to ? Date.parse(row.effective_to) : null,
      };

      const windows = roots.get(row.permission);

      if (windows) {
        windows.push(window);
      } else {
        roots.set(row.permission, [window]);
      }
    }

    return this.keepGrants(
      type,
      key,
      { roots, denies, refused },
      first.etag,
      stillCurrent,
    );
  }

  /**
   * Hold a subject's grants until the TTL, or until the nearest window edge
   * still ahead when that comes sooner, so a grant takes effect or ends on
   * time. An AI agent's are held no longer than {@link AGENT_TTL_MS}.
   */
  private keepGrants(
    type: PrincipalType,
    key: string,
    holdings: Holdings,
    etag: string | null,
    stillCurrent: () => boolean,
  ): Holdings {
    const now = this.now();

    // Invalidated while it was read: the answer goes to the caller that was
    // waiting, but is not kept, since it may predate the change.
    if (stillCurrent()) {
      this.grants.set(key, {
        holdings,
        etag,
        expiresAt: Math.min(
          now +
            (type === "agent"
              ? Math.min(this.ttlMs, AGENT_TTL_MS)
              : this.ttlMs),
          nextWindowEdge(holdings, now),
        ),
      });
    }

    return holdings;
  }

  /**
   * The tree, read again once when it lacks one of `nodeIds`: the read in
   * flight is shared, and none is started within
   * {@link UNKNOWN_NODE_REREAD_MS} of the last. A failed read rejects.
   */
  private async treeContaining(nodeIds: Iterable<string>): Promise<TreeEntry> {
    const entry = await this.treeEntry();

    for (const nodeId of nodeIds) {
      if (!entry.parents.has(nodeId)) {
        return this.treeEntry(true);
      }
    }

    return entry;
  }

  private async treeEntry(again = false): Promise<TreeEntry> {
    const now = this.now();

    // Asked again for a missing node, the tree read within the floor is the
    // answer, even with a `ttlMs` so short it has already expired.
    if (
      this.tree &&
      (again
        ? now - this.treeReadAt < UNKNOWN_NODE_REREAD_MS
        : this.tree.expiresAt > now)
    ) {
      return this.tree;
    }

    if (this.pendingTree) {
      return this.pendingTree;
    }

    this.treeReadAt = now;

    const read: Promise<TreeEntry> = this.fetchTree().finally(() => {
      if (this.pendingTree === read) {
        this.pendingTree = undefined;
      }
    });

    this.pendingTree = read;

    return read;
  }

  /**
   * Revalidate rather than re-read. The hierarchy is the expensive half and
   * the one that changes least, so the common case is a `304` and no transfer
   * at all — the tree stays in memory and only its expiry moves.
   *
   * The edges come a page at a time, so only the first page is conditional:
   * its validator covers the whole hierarchy, and a `304` to it means no page
   * has changed. On a `200` the remaining pages are read plainly and the map
   * is rebuilt from every page.
   *
   * A walk over several pages is not one snapshot. A node added or removed
   * between two page reads shifts the rows under the offset, so a row can be
   * skipped, which would leave a node out of the map until the next refresh.
   * So the walk is confirmed by asking for the first page again with the
   * validator it came with: a `304` proves nothing changed while the pages
   * were read. A `200` is a fresh first page, and the walk starts again from
   * it, up to {@link MAX_TREE_WALKS} times.
   */
  private async fetchTree(): Promise<TreeEntry> {
    this.stats.treeRequests += 1;

    const held = this.tree;
    const generation = this.treeGeneration;

    let first = await this.parentsFirstPage(held?.etag ?? undefined);

    if (!first.modified) {
      if (held) {
        this.stats.treeNotModified += 1;

        const renewed = { ...held, expiresAt: this.now() + this.ttlMs };

        if (generation === this.treeGeneration) {
          this.tree = renewed;
        }

        return renewed;
      }

      // A `304` to a request that carried no validator has nothing to keep.
      return this.keepTree([], null, generation);
    }

    for (let walk = 1; ; walk++) {
      const edges = await this.parentsRemainingPages(first.data);

      // One page is one response, so it cannot have been torn; without a
      // validator there is nothing to confirm with.
      if (!spansPages(first.data) || first.etag === null) {
        return this.keepTree(edges, first.etag, generation);
      }

      const confirm = await this.parentsFirstPage(first.etag);

      if (!confirm.modified) {
        return this.keepTree(edges, first.etag, generation);
      }

      if (walk >= MAX_TREE_WALKS) {
        // Still changing. Keep the latest walk, but with no validator, so the
        // next refresh reads every page again rather than revalidating a map
        // that may be missing a node.
        return this.keepTree(edges, null, generation);
      }

      first = confirm;
    }
  }

  private parentsFirstPage(
    etag: string | undefined,
  ): Promise<ConditionalResult<ParentPage>> {
    this.stats.treePages += 1;

    return this.client
      .requestConditional<ParentPage>("GET", PARENTS_PATH, etag, {
        ...this.readOptions,
        query: { page: 1, take: PAGE_SIZE },
      })
      .then((result) => {
        // A `304` carries no body; it confirms edges already checked.
        if (result.modified) {
          understood(result.data, PARENTS_PATH);
        }

        return result;
      });
  }

  /** The first page's edges followed by every later page's. */
  private async parentsRemainingPages(
    first: ParentPage,
  ): Promise<ParentEdge[]> {
    const edges: ParentEdge[] = [...first.items];

    if (!spansPages(first)) {
      return edges;
    }

    const rest = paginate<ParentEdge>(
      (query: PageParams) => {
        this.stats.treePages += 1;

        return this.client
          .request<ParentPage>("GET", PARENTS_PATH, {
            ...this.readOptions,
            query,
          })
          .then((page) => understood(page, PARENTS_PATH));
      },
      { page: first.pagination.page + 1, take: PAGE_SIZE },
      { maxPages: MAX_PAGES - 1 },
    );

    for await (const page of rest.pages()) {
      for (const edge of page.items) {
        edges.push(edge);
      }
    }

    return edges;
  }

  private keepTree(
    edges: ParentEdge[],
    etag: string | null,
    generation: number,
  ): TreeEntry {
    // One string per node. A parsed response holds each id twice, once as
    // its own node's `id` and again, as a separate copy, in every child's
    // `parent_node_id`; storing those copies doubled the cache. So the
    // parent is stored as the node's own `id` string, found through a map
    // of every page's ids first, since a parent may arrive after its
    // children, on a later page. The lookup map is gone once this returns.
    const ids = new Map<string, string>();

    for (const edge of edges) {
      ids.set(edge.id, edge.id);
    }

    const parents = new Map<string, string | null>();
    const children = new Map<string, string[]>();

    for (const edge of edges) {
      const parent =
        edge.parent_node_id === null || edge.parent_node_id === undefined
          ? null
          : (ids.get(edge.parent_node_id) ?? edge.parent_node_id);

      parents.set(edge.id, parent);

      if (parent !== null) {
        const siblings = children.get(parent);

        if (siblings) {
          siblings.push(edge.id);
        } else {
          children.set(parent, [edge.id]);
        }
      }
    }

    const entry: TreeEntry = {
      parents,
      children,
      etag,
      expiresAt: this.now() + this.ttlMs,
    };

    // Invalidated while the walk ran: answer from it, but do not keep it.
    if (generation === this.treeGeneration) {
      this.tree = entry;
    }

    return entry;
  }
}

/**
 * Whether a first page says more follow. An empty page ends the walk however
 * the server describes it, as the paginator's own loop does.
 */
function spansPages(first: {
  items: unknown[];
  pagination: { has_next_page: boolean };
}): boolean {
  return first.pagination.has_next_page && first.items.length > 0;
}
