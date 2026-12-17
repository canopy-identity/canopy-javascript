import type { CanopyClient } from "../client.js";
import { paginate, type Paginator } from "../pagination.js";
import { segment } from "../path.js";
import { withConcurrency } from "../schema.js";
import type {
  ConcurrencyOptions,
  QueryParams,
  RequestBody,
  ResponseBody,
} from "../schema.js";

/** The end users of your application. */
export class Identities {
  constructor(private readonly client: CanopyClient) {}

  list(
    query: QueryParams<"ApiIdentitiesController_listIdentities"> = {},
  ): Paginator<IdentityItem> {
    return paginate<IdentityItem>(
      (params) =>
        this.client.request("GET", "/api/v1/identities", { query: params }),
      { ...query },
    );
  }

  async get(
    id: string,
  ): Promise<ResponseBody<"ApiIdentitiesController_getIdentity">> {
    return this.client.request(
      "GET",
      `/api/v1/identities/${segment(id, "id")}`,
    );
  }

  async create(
    input: RequestBody<"ApiIdentitiesController_createIdentity">,
  ): Promise<ResponseBody<"ApiIdentitiesController_createIdentity">> {
    return this.client.request("POST", "/api/v1/identities", { body: input });
  }

  /**
   * Pass `ifMatch` with the identity's current `version` to make a
   * read-modify-write safe: a concurrent edit answers 409 instead of being
   * silently overwritten.
   */
  async update(
    id: string,
    input: RequestBody<"ApiIdentitiesController_updateIdentity">,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiIdentitiesController_updateIdentity">> {
    return this.client.request(
      "PATCH",
      `/api/v1/identities/${segment(id, "id")}`,
      { body: input, ...withConcurrency(options) },
    );
  }

  /**
   * Takes the identity out of this key's Environment: its membership here is
   * deactivated and its role assignments here are dropped. The identity and
   * its access to other Environments are untouched. Deactivating an identity
   * everywhere is an Account-level action, not available to an
   * Environment-scoped key.
   */
  async delete(id: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/identities/${segment(id, "id")}`,
    );
  }

  /**
   * Every role this identity holds, and where — across all pages.
   *
   * Paginated (20 per page by default), so this returns a `Paginator` rather
   * than one response. Reading a single page here would under-report what an
   * identity can do, which is the dangerous direction to be wrong in.
   *
   * ```ts
   * for await (const assignment of canopy.identities.assignments(id)) { … }
   * ```
   */
  assignments(
    id: string,
    query: QueryParams<"ApiIdentitiesController_getIdentityAssignments"> = {},
  ): Paginator<IdentityAssignmentItem> {
    return paginate<IdentityAssignmentItem>(
      (params) =>
        this.client.request(
          "GET",
          `/api/v1/identities/${segment(id, "id")}/assignments`,
          { query: params },
        ),
      { ...query },
    );
  }

  /**
   * The permissions this identity effectively holds, inheritance resolved.
   *
   * For enforcing a single check, use `permissions.evaluate` — it answers one
   * question at the node that matters. This is for showing a person what
   * someone can do.
   */
  async permissions(
    id: string,
    query: QueryParams<"ApiIdentitiesController_getIdentityPermissions"> = {},
  ): Promise<ResponseBody<"ApiIdentitiesController_getIdentityPermissions">> {
    return this.client.request(
      "GET",
      `/api/v1/identities/${segment(id, "id")}/permissions`,
      { query: { ...query } },
    );
  }

  /**
   * Where the identity may act with one permission, answered by Canopy for a
   * list query: the minimal grant roots, and every node beneath them up to
   * `max_nodes` (null past it, with `complete: false`), or `env_wide` when a
   * root is the Environment's own root and no filter is needed.
   *
   * `LocalAuthorizer.accessibleNodes` answers the same question from its
   * cache without a call; this is the fresh answer, and the one for a process
   * that does not run the authorizer.
   */
  async accessibleNodes(
    id: string,
    query: QueryParams<"ApiIdentitiesController_getIdentityAccessibleNodes">,
  ): Promise<
    ResponseBody<"ApiIdentitiesController_getIdentityAccessibleNodes">
  > {
    return this.client.request(
      "GET",
      `/api/v1/identities/${segment(id, "id")}/accessible-nodes`,
      { query: { ...query } },
    );
  }

  /**
   * Every session the identity holds in this Environment that is neither
   * revoked nor expired, newest first: when and where it was signed in, when it expires, and the
   * organization it is acting in. Read it back after a revoke to confirm,
   * from your own side, that a sign-out took.
   *
   * Paginated (20 per page by default, `take` up to 100), so this returns a
   * `Paginator`: iterate it for every session, or call `.first()` for the
   * newest. The list takes `page` and `take` only; its order is fixed.
   *
   * ```ts
   * for await (const session of canopy.identities.sessions(id)) { … }
   * ```
   */
  sessions(
    id: string,
    query: QueryParams<"ApiIdentitiesController_listIdentitySessions"> = {},
  ): Paginator<IdentitySessionItem> {
    return paginate<IdentitySessionItem>(
      (params) =>
        this.client.request(
          "GET",
          `/api/v1/identities/${segment(id, "id")}/sessions`,
          { query: params },
        ),
      { ...query },
    );
  }

  /**
   * Ends one session and leaves the identity's others signed in. `sessionId`
   * is the session's `id` from `sessions`: its current refresh token, which
   * changes on every refresh, so read it shortly before revoking; or, for a
   * hosted sign-in no application has exchanged a code for yet, its session id.
   */
  async revokeSession(id: string, sessionId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/identities/${segment(id, "id")}/sessions/${segment(sessionId, "sessionId")}`,
    );
  }

  /**
   * Ends every session the identity holds in this Environment, so the next
   * refresh on any device fails and the person signs in again there. Its
   * sessions in the Account's other Environments go on. Access tokens
   * already issued keep working until their short lifetime runs out. For a suspected compromise;
   * `delete` also takes the identity out of this Environment.
   */
  async revokeSessions(id: string): Promise<void> {
    return this.client.request(
      "POST",
      `/api/v1/identities/${segment(id, "id")}/sessions/revoke`,
    );
  }
}

export type IdentityItem = ItemOf<
  ResponseBody<"ApiIdentitiesController_listIdentities">
>;

/** One live session from an identity's sessions. */
export type IdentitySessionItem = ItemOf<
  ResponseBody<"ApiIdentitiesController_listIdentitySessions">
>;

/** One role grant from an identity's assignments collection. */
export type IdentityAssignmentItem = ItemOf<
  ResponseBody<"ApiIdentitiesController_getIdentityAssignments">
>;

type ItemOf<T> = T extends { items: (infer Item)[] } ? Item : never;
