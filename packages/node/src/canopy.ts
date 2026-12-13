import { CanopyClient, type CanopyClientOptions } from "./client.js";
import { Agents } from "./resources/agents.js";
import { Assignments } from "./resources/assignments.js";
import { Identities } from "./resources/identities.js";
import { Organizations } from "./resources/organizations.js";
import { Permissions } from "./resources/permissions.js";
import { Roles } from "./resources/roles.js";

/**
 * The entry point most callers want.
 *
 * ```ts
 * const canopy = new Canopy({ apiKey: process.env.CANOPY_API_KEY });
 *
 * const { allowed } = await canopy.permissions.evaluate({
 *   identity_id: identityId,
 *   permission: "documents.read",
 *   scope: "node",
 *   node_id: nodeId,
 * });
 * ```
 *
 * `client` is public because the wrapped resources cover the paths integrators
 * hit most, not all 102 operations. Anything not wrapped is still reachable —
 * `canopy.client.request("GET", "/api/v1/audit-events")` — with the same
 * envelope handling, typed errors and retry policy, so no endpoint is a dead
 * end while the ergonomic surface catches up.
 */
export class Canopy {
  readonly client: CanopyClient;
  readonly permissions: Permissions;
  readonly identities: Identities;
  readonly roles: Roles;
  readonly assignments: Assignments;
  readonly organizations: Organizations;
  readonly agents: Agents;

  constructor(options: CanopyClientOptions) {
    this.client = new CanopyClient(options);
    this.permissions = new Permissions(this.client);
    this.identities = new Identities(this.client);
    this.roles = new Roles(this.client);
    this.assignments = new Assignments(this.client);
    this.organizations = new Organizations(this.client);
    this.agents = new Agents(this.client);
  }
}
