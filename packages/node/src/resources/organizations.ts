import type { CanopyClient } from "../client.js";
import { paginate, type Paginator } from "../pagination.js";
import { segment } from "../path.js";
import { withConcurrency, withIdempotency } from "../schema.js";
import type {
  ConcurrencyOptions,
  IdempotencyOptions,
  QueryParams,
  RequestBody,
  ResponseBody,
} from "../schema.js";

/**
 * Tenant organizations: one per business customer, membership apart from
 * the roles held inside it, each with its own authentication policy and identity provider. Every
 * call here needs the Environment's organizations container switched on.
 */
export class Organizations {
  constructor(private readonly client: CanopyClient) {}

  list(
    query: QueryParams<"ApiOrganizationsController_listOrganizations"> = {},
  ): Paginator<OrganizationItem> {
    return paginate<OrganizationItem>(
      (params) =>
        this.client.request("GET", "/api/v1/organizations", {
          query: params,
        }),
      { ...query },
    );
  }

  async get(
    id: string,
  ): Promise<ResponseBody<"ApiOrganizationsController_getOrganization">> {
    return this.client.request(
      "GET",
      `/api/v1/organizations/${segment(id, "id")}`,
    );
  }

  /**
   * Pass an `idempotencyKey` to make a retry return the same organization
   * instead of a second one.
   */
  async create(
    input: RequestBody<"ApiOrganizationsController_createOrganization">,
    options: IdempotencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationsController_createOrganization">> {
    return this.client.request("POST", "/api/v1/organizations", {
      body: input,
      ...withIdempotency(options),
    });
  }

  /**
   * Pass `ifMatch` with the organization's current `version` to make a
   * read-modify-write safe — a concurrent edit answers 409 instead of being
   * silently overwritten.
   */
  async update(
    id: string,
    input: RequestBody<"ApiOrganizationsController_updateOrganization">,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationsController_updateOrganization">> {
    return this.client.request(
      "PATCH",
      `/api/v1/organizations/${segment(id, "id")}`,
      {
        body: input,
        ...withConcurrency(options),
      },
    );
  }

  /**
   * Removes the organization with its memberships, pending invitations,
   * policy, connection bindings, and the tree beneath it. Member identities
   * survive.
   */
  async delete(id: string, options: ConcurrencyOptions = {}): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/organizations/${segment(id, "id")}`,
      withConcurrency(options),
    );
  }

  /** Empties the container: every organization goes, the step before switching it off. */
  async deleteAll(): Promise<void> {
    return this.client.request("DELETE", "/api/v1/organizations");
  }

  // ── Members: admission to the organization, apart from the roles held in it ──

  listMembers(
    id: string,
    query: QueryParams<"ApiOrganizationsController_listMembers"> = {},
  ): Paginator<OrganizationMemberItem> {
    return paginate<OrganizationMemberItem>(
      (params) =>
        this.client.request(
          "GET",
          `/api/v1/organizations/${segment(id, "id")}/members`,
          {
            query: params,
          },
        ),
      { ...query },
    );
  }

  async addMember(
    id: string,
    input: RequestBody<"ApiOrganizationsController_addMember">,
  ): Promise<ResponseBody<"ApiOrganizationsController_addMember">> {
    return this.client.request(
      "POST",
      `/api/v1/organizations/${segment(id, "id")}/members`,
      { body: input },
    );
  }

  /**
   * Deactivates the membership and revokes every role the member holds at
   * the organization's nodes; the identity and its other memberships are
   * untouched. A role in the organization is changed through the
   * organization's assignment routes, not here.
   */
  async removeMember(id: string, identityId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/organizations/${segment(id, "id")}/members/${segment(identityId, "identityId")}`,
    );
  }

  /**
   * Clears a member's second factor, for one who lost their authenticator:
   * their factors, recovery codes and remembered devices go, and they enrol
   * again at their next sign-in. Sessions already open are left alone. The
   * identity must be a member of the organization.
   */
  async resetMemberMfa(id: string, identityId: string): Promise<void> {
    return this.client.request(
      "POST",
      `/api/v1/organizations/${segment(id, "id")}/members/${segment(identityId, "identityId")}/mfa/reset`,
    );
  }

  // ── Invitations: pending membership, carrying the role the recipient will hold ──

  listInvites(
    id: string,
    query: QueryParams<"ApiOrganizationsController_listInvites"> = {},
  ): Paginator<OrganizationInviteItem> {
    return paginate<OrganizationInviteItem>(
      (params) =>
        this.client.request(
          "GET",
          `/api/v1/organizations/${segment(id, "id")}/invites`,
          {
            query: params,
          },
        ),
      { ...query },
    );
  }

  /**
   * Pass an `idempotencyKey` to make a retry return the same invitation
   * instead of sending a second one.
   */
  async createInvite(
    id: string,
    input: RequestBody<"ApiOrganizationsController_createInvite">,
    options: IdempotencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationsController_createInvite">> {
    return this.client.request(
      "POST",
      `/api/v1/organizations/${segment(id, "id")}/invites`,
      { body: input, ...withIdempotency(options) },
    );
  }

  async revokeInvite(id: string, inviteId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/organizations/${segment(id, "id")}/invites/${segment(inviteId, "inviteId")}`,
    );
  }

  // ── Policy: the organization's tightening of the Environment's sign-in rules ──

  /**
   * The organization's own values (null inherits), the Environment baseline
   * they tighten from, and the effective policy its members sign in under.
   */
  async getPolicy(
    id: string,
  ): Promise<ResponseBody<"ApiOrganizationsController_getPolicy">> {
    return this.client.request(
      "GET",
      `/api/v1/organizations/${segment(id, "id")}/policy`,
    );
  }

  /**
   * Can only tighten the Environment: a value that would loosen it answers
   * 400 `organization.policy_loosens`. Pass `ifMatch` with the policy's
   * `version` (0 until the organization sets one) for a safe
   * read-modify-write.
   */
  async updatePolicy(
    id: string,
    input: RequestBody<"ApiOrganizationsController_updatePolicy">,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationsController_updatePolicy">> {
    return this.client.request(
      "PATCH",
      `/api/v1/organizations/${segment(id, "id")}/policy`,
      { body: input, ...withConcurrency(options) },
    );
  }

  // ── SSO: the organization's own identity provider ──

  async listSsoConnections(
    id: string,
  ): Promise<ResponseBody<"ApiOrganizationsController_listSsoConnections">> {
    return this.client.request(
      "GET",
      `/api/v1/organizations/${segment(id, "id")}/sso-connections`,
    );
  }

  /**
   * Sign-ins through the connection then land in this organization, joining
   * as a member with `default_role_id`. The connection must already be bound
   * to the organization's Environment, and a connection binds to one
   * organization per Environment.
   */
  async bindSsoConnection(
    id: string,
    input: RequestBody<"ApiOrganizationsController_bindSsoConnection">,
  ): Promise<ResponseBody<"ApiOrganizationsController_bindSsoConnection">> {
    return this.client.request(
      "POST",
      `/api/v1/organizations/${segment(id, "id")}/sso-connections`,
      { body: input },
    );
  }

  async unbindSsoConnection(id: string, connectionId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/organizations/${segment(id, "id")}/sso-connections/${segment(connectionId, "connectionId")}`,
    );
  }

  // ── Directory sync: the organization's own SCIM connection ──

  /**
   * The roles this organization's identity provider may grant, and the one
   * people arrive with. An empty list means directory sync is not open for
   * the organization.
   */
  async listDirectoryGrantableRoles(
    id: string,
  ): Promise<
    ResponseBody<"ApiOrganizationDirectoryController_listGrantableRoles">
  > {
    return this.client.request(
      "GET",
      `/api/v1/organizations/${segment(id, "id")}/directory/grantable-roles`,
    );
  }

  /**
   * Replace the list in one act, which is how directory sync is opened for
   * an organization. Exactly one role is `default_role_id`, the one people
   * arrive with. Withdrawing a role unmaps the groups naming it and keeps
   * their members in the organization. An empty list removes the
   * organization's own list: it then holds the Environment's list when one
   * is set, and otherwise directory sync closes for it, which is refused
   * while a directory is connected. Your API key only: an organization
   * admin's token can read the list but is refused changing it.
   */
  async setDirectoryGrantableRoles(
    id: string,
    input: RequestBody<"ApiOrganizationDirectoryController_setGrantableRoles">,
  ): Promise<
    ResponseBody<"ApiOrganizationDirectoryController_setGrantableRoles">
  > {
    return this.client.request(
      "PUT",
      `/api/v1/organizations/${segment(id, "id")}/directory/grantable-roles`,
      { body: input },
    );
  }

  /**
   * The organization's directory, its full SCIM base URL, and the roles it
   * may grant. `id` is null until a directory is connected.
   */
  async getDirectory(
    id: string,
  ): Promise<ResponseBody<"ApiOrganizationDirectoryController_get">> {
    return this.client.request(
      "GET",
      `/api/v1/organizations/${segment(id, "id")}/directory`,
    );
  }

  /** Connect a directory. Refused until the organization's roles are set. */
  async createDirectory(
    id: string,
  ): Promise<ResponseBody<"ApiOrganizationDirectoryController_create">> {
    return this.client.request(
      "POST",
      `/api/v1/organizations/${segment(id, "id")}/directory`,
    );
  }

  /**
   * End the connection. The people it provisioned keep their accounts and
   * their membership; what ends is the provider's ability to push.
   */
  async removeDirectory(id: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/organizations/${segment(id, "id")}/directory`,
    );
  }

  async listDirectoryTokens(
    id: string,
  ): Promise<ResponseBody<"ApiOrganizationDirectoryController_listTokens">> {
    return this.client.request(
      "GET",
      `/api/v1/organizations/${segment(id, "id")}/directory/tokens`,
    );
  }

  /**
   * The raw token is in this answer and nowhere else, alongside the full
   * base URL the identity provider's connector needs with it. Pass an
   * `idempotencyKey` to make a retry return the same token instead of
   * minting a second one.
   */
  async mintDirectoryToken(
    id: string,
    input: RequestBody<"ApiOrganizationDirectoryController_mintToken"> = {},
    options: IdempotencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationDirectoryController_mintToken">> {
    return this.client.request(
      "POST",
      `/api/v1/organizations/${segment(id, "id")}/directory/tokens`,
      { body: input, ...withIdempotency(options) },
    );
  }

  /**
   * A replacement token, shown once. The old one keeps working for a short
   * overlap, so the provider can be moved across without an outage. Pass
   * an `idempotencyKey` to make a retry return the same replacement instead
   * of rotating twice.
   */
  async rotateDirectoryToken(
    id: string,
    tokenId: string,
    input: RequestBody<"ApiOrganizationDirectoryController_rotateToken"> = {},
    options: IdempotencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationDirectoryController_rotateToken">> {
    return this.client.request(
      "POST",
      `/api/v1/organizations/${segment(id, "id")}/directory/tokens/${segment(tokenId, "tokenId")}/rotate`,
      { body: input, ...withIdempotency(options) },
    );
  }

  async revokeDirectoryToken(id: string, tokenId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/organizations/${segment(id, "id")}/directory/tokens/${segment(tokenId, "tokenId")}`,
    );
  }

  /** The organization's own provisioning events, newest first. */
  async listDirectoryActivity(
    id: string,
  ): Promise<ResponseBody<"ApiOrganizationDirectoryController_activity">> {
    return this.client.request(
      "GET",
      `/api/v1/organizations/${segment(id, "id")}/directory/activity`,
    );
  }

  /**
   * Every time your staff entered the organization or were refused, newest
   * first: who, with which roles held at the Environment root, and why a
   * refusal happened (`staff_entry_refused` while the organization's policy
   * says `staff_entry: "refused"`).
   *
   * Paginated (20 per page by default, `take` up to 100), so this returns a
   * `Paginator`. `kind` narrows to `entered` or `refused`; `q` searches who
   * and the role names; `sort_by` is `created` (the default) or `actor`.
   *
   * ```ts
   * for await (const entry of canopy.organizations.listStaffActivity(id)) { … }
   * ```
   */
  listStaffActivity(
    id: string,
    query: QueryParams<"ApiOrganizationsController_listStaffActivity"> = {},
  ): Paginator<OrganizationStaffActivityItem> {
    return paginate<OrganizationStaffActivityItem>(
      (params) =>
        this.client.request(
          "GET",
          `/api/v1/organizations/${segment(id, "id")}/staff-activity`,
          { query: params },
        ),
      { ...query },
    );
  }

  /**
   * The groups the provider has pushed, each with its role mapping.
   *
   * Paginated (20 per page by default, `take` up to 100), so this returns a
   * `Paginator`. Sorted by display name unless `sort_by: "created"`; `q`
   * searches display names and external ids.
   *
   * ```ts
   * for await (const group of canopy.organizations.listDirectoryGroups(id)) { … }
   * ```
   */
  listDirectoryGroups(
    id: string,
    query: QueryParams<"ApiOrganizationDirectoryGroupsController_list"> = {},
  ): Paginator<OrganizationDirectoryGroupItem> {
    return paginate<OrganizationDirectoryGroupItem>(
      (params) =>
        this.client.request(
          "GET",
          `/api/v1/organizations/${segment(id, "id")}/directory/groups`,
          { query: params },
        ),
      { ...query },
    );
  }

  /**
   * Grant a listed role to every member of a pushed group, at the
   * organization. A role not on the organization's list is refused with
   * `scim.role_not_grantable`. Pass `ifMatch` with the group's `version`: a
   * concurrent change then answers 409 instead of being overwritten.
   */
  async mapDirectoryGroup(
    id: string,
    groupId: string,
    input: RequestBody<"ApiOrganizationDirectoryGroupsController_map">,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationDirectoryGroupsController_map">> {
    return this.client.request(
      "PUT",
      `/api/v1/organizations/${segment(id, "id")}/directory/groups/${segment(groupId, "groupId")}/mapping`,
      { body: input, ...withConcurrency(options) },
    );
  }

  /**
   * Members fall back to the arrival role and stay in the organization. Pass
   * `ifMatch` with the group's `version`, as for `mapDirectoryGroup`.
   */
  async unmapDirectoryGroup(
    id: string,
    groupId: string,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiOrganizationDirectoryGroupsController_unmap">> {
    return this.client.request(
      "DELETE",
      `/api/v1/organizations/${segment(id, "id")}/directory/groups/${segment(groupId, "groupId")}/mapping`,
      withConcurrency(options),
    );
  }
}

export type OrganizationItem = ItemOf<
  ResponseBody<"ApiOrganizationsController_listOrganizations">
>;
export type OrganizationMemberItem = ItemOf<
  ResponseBody<"ApiOrganizationsController_listMembers">
>;
export type OrganizationInviteItem = ItemOf<
  ResponseBody<"ApiOrganizationsController_listInvites">
>;
/** One pushed group from an organization's directory. */
export type OrganizationDirectoryGroupItem = ItemOf<
  ResponseBody<"ApiOrganizationDirectoryGroupsController_list">
>;

/** One staff entry into an organization, or one refusal. */
export type OrganizationStaffActivityItem = ItemOf<
  ResponseBody<"ApiOrganizationsController_listStaffActivity">
>;

type ItemOf<T> = T extends { items: (infer Item)[] } ? Item : never;
