import type { CallOptions, CanopyClient } from "../client.js";
import { paginate, type Paginator } from "../pagination.js";
import { withConcurrency, withIdempotency } from "../schema.js";
import type {
  ConcurrencyOptions,
  IdempotencyOptions,
  QueryParams,
  RequestBody,
  ResponseBody,
} from "../schema.js";

/** The Environment a role call acts in, for an account key that names several. */
export type AgentEnvironmentOptions = Pick<CallOptions, "environmentId">;

/**
 * The AI agents on your Account: their records, the Environments they work
 * in, their credentials, their roles and their suspensions.
 *
 * An agent is the Account's, so its record, Environments, credentials and
 * suspensions are managed with an account key holding `agent.view` or
 * `agent.manage`. Its roles belong to one Environment: an Environment key,
 * or an account key naming the Environment (`environmentId`), holding
 * `rbac.view_assignments` or `rbac.manage_assignments`. The agent's grants,
 * which `LocalAuthorizer` reads to authorize it, need `rbac.view_assignments`
 * too.
 *
 * Every list here is a `Paginator`: iterate it to walk every page.
 */
export class Agents {
  constructor(private readonly client: CanopyClient) {}

  /** Every agent on the Account, across all pages. */
  list(
    query: QueryParams<"ApiAgentsController_list"> = {},
  ): Paginator<AgentItem> {
    return paginate<AgentItem>(
      (params) =>
        this.client.request("GET", "/api/v1/agents", { query: params }),
      { ...query },
    );
  }

  get(id: string): Promise<ResponseBody<"ApiAgentsController_get">> {
    return this.client.request("GET", agentPath(id));
  }

  create(
    input: RequestBody<"ApiAgentsController_create">,
  ): Promise<ResponseBody<"ApiAgentsController_create">> {
    return this.client.request("POST", "/api/v1/agents", { body: input });
  }

  /**
   * Pass `ifMatch` with the agent's current `version` to make a
   * read-modify-write safe: a concurrent edit answers 409 instead of being
   * silently overwritten.
   */
  update(
    id: string,
    input: RequestBody<"ApiAgentsController_update">,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiAgentsController_update">> {
    return this.client.request("PATCH", agentPath(id), {
      body: input,
      ...withConcurrency(options),
    });
  }

  /** Deletes the agent, with its roles, credentials and memberships, everywhere. */
  delete(id: string): Promise<void> {
    return this.client.request("DELETE", agentPath(id));
  }

  /**
   * Suspends the whole agent: it gets no token anywhere and its roles count
   * nowhere, until it is resumed. Nothing is removed. Tokens it already holds
   * verify until they expire, so your API stops it by authorizing each
   * request against its grants, which come back empty from now on.
   */
  suspend(
    id: string,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiAgentsController_setStatus">> {
    return this.setStatus(id, "suspended", options);
  }

  /** Lifts a suspend of the whole agent. A suspend at another level still stands. */
  resume(
    id: string,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiAgentsController_setStatus">> {
    return this.setStatus(id, "active", options);
  }

  /** Adds the agent to an Environment, where it may then hold roles and credentials. */
  addEnvironment(
    id: string,
    environmentId: string,
  ): Promise<ResponseBody<"ApiAgentsController_addEnvironmentMembership">> {
    return this.client.request(
      "POST",
      `${agentPath(id)}/environment-memberships`,
      { body: { environment_id: environmentId } },
    );
  }

  /** Takes the agent out of an Environment, with its roles and credentials there. */
  removeEnvironment(id: string, environmentId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `${agentPath(id)}/environment-memberships/${encodeURIComponent(environmentId)}`,
    );
  }

  /** Suspends the agent in one Environment, leaving it working in the others. */
  suspendInEnvironment(
    id: string,
    environmentId: string,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiAgentsController_setEnvironmentStatus">> {
    return this.setEnvironmentStatus(id, environmentId, "suspended", options);
  }

  /** Lifts the agent's suspend in one Environment. */
  resumeInEnvironment(
    id: string,
    environmentId: string,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiAgentsController_setEnvironmentStatus">> {
    return this.setEnvironmentStatus(id, environmentId, "active", options);
  }

  /**
   * Suspends the agent in one organization: it is refused there and
   * everywhere beneath it, and may still act elsewhere. Your side's suspend;
   * the organization's own administrator lifts only theirs.
   */
  suspendInOrganization(
    id: string,
    organizationId: string,
  ): Promise<ResponseBody<"ApiAgentsController_suspendInOrganization">> {
    return this.client.request(
      "PUT",
      organizationSuspensionPath(id, organizationId),
    );
  }

  /** Lifts your side's suspend of the agent in one organization. */
  resumeInOrganization(id: string, organizationId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      organizationSuspensionPath(id, organizationId),
    );
  }

  /** Every organization the agent is suspended in, by either side, across all pages. */
  organizationSuspensions(
    id: string,
    query: QueryParams<"ApiAgentsController_listOrganizationSuspensions"> = {},
  ): Paginator<AgentOrganizationSuspensionItem> {
    return paginate<AgentOrganizationSuspensionItem>(
      (params) =>
        this.client.request(
          "GET",
          `${agentPath(id)}/organization-suspensions`,
          { query: params },
        ),
      { ...query },
    );
  }

  /** Every credential the agent holds, across all pages. Secrets are shown masked. */
  credentials(
    id: string,
    query: QueryParams<"ApiAgentsController_listCredentials"> = {},
  ): Paginator<AgentCredentialItem> {
    return paginate<AgentCredentialItem>(
      (params) =>
        this.client.request("GET", `${agentPath(id)}/credentials`, {
          query: params,
        }),
      { ...query },
    );
  }

  /**
   * Gives the agent a credential in one Environment: `key` registers the
   * public half of a key pair you hold (`public_key`, a PEM), and `secret`
   * has Canopy make one, returned in this answer and never again. Pass an
   * `idempotencyKey` to make a retry return the same credential instead of a
   * second one.
   */
  addCredential(
    id: string,
    input: RequestBody<"ApiAgentsController_addCredential">,
    options: IdempotencyOptions = {},
  ): Promise<ResponseBody<"ApiAgentsController_addCredential">> {
    return this.client.request("POST", `${agentPath(id)}/credentials`, {
      body: input,
      ...withIdempotency(options),
    });
  }

  /** Removes a credential: the agent can no longer sign in with it. */
  removeCredential(id: string, credentialId: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `${agentPath(id)}/credentials/${encodeURIComponent(credentialId)}`,
    );
  }

  /** Every role the agent holds in the Environment, and where, across all pages. */
  roles(
    id: string,
    query: QueryParams<"ApiAgentRolesController_listAssignments"> = {},
    options: AgentEnvironmentOptions = {},
  ): Paginator<AgentAssignmentItem> {
    return paginate<AgentAssignmentItem>(
      (params) =>
        this.client.request("GET", `${agentPath(id)}/assignments`, {
          query: params,
          ...options,
        }),
      { ...query },
    );
  }

  /**
   * Gives the agent a role at a node, optionally for a window. Pass an
   * `idempotencyKey` to make a retry return the same assignment instead of
   * a second one.
   */
  assignRole(
    id: string,
    input: RequestBody<"ApiAgentRolesController_assignRole">,
    options: IdempotencyOptions & AgentEnvironmentOptions = {},
  ): Promise<ResponseBody<"ApiAgentRolesController_assignRole">> {
    const { idempotencyKey, ...call } = options;

    return this.client.request("POST", `${agentPath(id)}/assignments`, {
      body: input,
      ...call,
      ...withIdempotency(
        idempotencyKey === undefined ? {} : { idempotencyKey },
      ),
    });
  }

  /** Changes a role assignment's role or window. Pass `ifMatch` with its `version`. */
  updateRole(
    id: string,
    assignmentId: string,
    input: RequestBody<"ApiAgentRolesController_updateAssignment">,
    options: ConcurrencyOptions & AgentEnvironmentOptions = {},
  ): Promise<ResponseBody<"ApiAgentRolesController_updateAssignment">> {
    const { ifMatch, ...call } = options;

    return this.client.request(
      "PATCH",
      `${agentPath(id)}/assignments/${encodeURIComponent(assignmentId)}`,
      {
        body: input,
        ...call,
        ...withConcurrency(ifMatch === undefined ? {} : { ifMatch }),
      },
    );
  }

  /** Removes a role assignment from the agent. */
  removeRole(
    id: string,
    assignmentId: string,
    options: ConcurrencyOptions & AgentEnvironmentOptions = {},
  ): Promise<void> {
    const { ifMatch, ...call } = options;

    return this.client.request(
      "DELETE",
      `${agentPath(id)}/assignments/${encodeURIComponent(assignmentId)}`,
      {
        ...call,
        ...withConcurrency(ifMatch === undefined ? {} : { ifMatch }),
      },
    );
  }

  private setStatus(
    id: string,
    status: "active" | "suspended",
    options: ConcurrencyOptions,
  ): Promise<ResponseBody<"ApiAgentsController_setStatus">> {
    return this.client.request("PATCH", `${agentPath(id)}/status`, {
      body: { status },
      ...withConcurrency(options),
    });
  }

  private setEnvironmentStatus(
    id: string,
    environmentId: string,
    status: "active" | "suspended",
    options: ConcurrencyOptions,
  ): Promise<ResponseBody<"ApiAgentsController_setEnvironmentStatus">> {
    return this.client.request(
      "PATCH",
      `${agentPath(id)}/environment-memberships/${encodeURIComponent(environmentId)}/status`,
      { body: { status }, ...withConcurrency(options) },
    );
  }
}

function agentPath(id: string): string {
  return `/api/v1/agents/${encodeURIComponent(id)}`;
}

function organizationSuspensionPath(
  id: string,
  organizationId: string,
): string {
  return `${agentPath(id)}/organization-suspensions/${encodeURIComponent(organizationId)}`;
}

export type AgentItem = ItemOf<ResponseBody<"ApiAgentsController_list">>;

/** One credential from an agent's credentials. */
export type AgentCredentialItem = ItemOf<
  ResponseBody<"ApiAgentsController_listCredentials">
>;

/** One role assignment from an agent's roles. */
export type AgentAssignmentItem = ItemOf<
  ResponseBody<"ApiAgentRolesController_listAssignments">
>;

/** One organization an agent is suspended in. */
export type AgentOrganizationSuspensionItem = ItemOf<
  ResponseBody<"ApiAgentsController_listOrganizationSuspensions">
>;

type ItemOf<T> = T extends { items: (infer Item)[] } ? Item : never;
