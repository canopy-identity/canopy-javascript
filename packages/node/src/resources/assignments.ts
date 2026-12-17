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

/**
 * Role grants: which identity holds which role, at which node.
 *
 * A grant at a node applies to every descendant, which is what makes one
 * assignment cover a whole branch.
 */
export class Assignments {
  constructor(private readonly client: CanopyClient) {}

  /** Every assignment in the Application, across all nodes. */
  list(
    query: QueryParams<"ApiAssignmentsController_listAppWideAssignments"> = {},
  ): Paginator<AssignmentItem> {
    return paginate<AssignmentItem>(
      (params) =>
        this.client.request("GET", "/api/v1/assignments/app-wide", {
          query: params,
        }),
      { ...query },
    );
  }

  /**
   * Grant a role at a node.
   *
   * Not retried automatically on a 5xx: a repeat could create a second grant,
   * and the server cannot tell the two apart. If the call fails without an
   * answer, read the current assignments before retrying.
   */
  async create(
    input: RequestBody<"ApiAssignmentsController_assignRole">,
  ): Promise<ResponseBody<"ApiAssignmentsController_assignRole">> {
    return this.client.request("POST", "/api/v1/assignments", { body: input });
  }

  /**
   * Change the role or the window of a grant. Pass the `version` the
   * assignment was read with as `ifMatch`; a stale one answers 409
   * `assignment.version_mismatch` rather than overwriting a newer change.
   */
  async update(
    id: string,
    input: RequestBody<"ApiAssignmentsController_updateAssignment">,
    options: ConcurrencyOptions = {},
  ): Promise<ResponseBody<"ApiAssignmentsController_updateAssignment">> {
    return this.client.request(
      "PATCH",
      `/api/v1/assignments/${segment(id, "id")}`,
      { body: input, ...withConcurrency(options) },
    );
  }

  async delete(id: string): Promise<void> {
    return this.client.request(
      "DELETE",
      `/api/v1/assignments/${segment(id, "id")}`,
    );
  }

  /**
   * Grant many at once. Answers 207 with a per-item result rather than failing
   * the batch, so inspect `results` — a 2xx here does not mean every grant
   * succeeded.
   */
  async bulkCreate(
    input: RequestBody<"ApiAssignmentsController_bulkCreate">,
  ): Promise<ResponseBody<"ApiAssignmentsController_bulkCreate">> {
    return this.client.request("POST", "/api/v1/assignments/bulk-create", {
      body: input,
    });
  }

  /** Same partial-success contract as `bulkCreate`. */
  async bulkRemove(
    input: RequestBody<"ApiAssignmentsController_bulkRemove">,
  ): Promise<ResponseBody<"ApiAssignmentsController_bulkRemove">> {
    return this.client.request("POST", "/api/v1/assignments/bulk-remove", {
      body: input,
    });
  }

  /** Same partial-success contract as `bulkCreate`. */
  async bulkChangeRole(
    input: RequestBody<"ApiAssignmentsController_bulkChangeRole">,
  ): Promise<ResponseBody<"ApiAssignmentsController_bulkChangeRole">> {
    return this.client.request("POST", "/api/v1/assignments/bulk-change-role", {
      body: input,
    });
  }
}

export type AssignmentItem = ItemOf<
  ResponseBody<"ApiAssignmentsController_listAppWideAssignments">
>;

type ItemOf<T> = T extends { items: (infer Item)[] } ? Item : never;
