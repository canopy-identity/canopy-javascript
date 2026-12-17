import { describe, expect, it, vi } from "vitest";

import { LocalAuthorizer, type LocalDecisionEvent } from "./authorizer.js";
import { CanopyConnectionError, isCanopyAuthorizerError } from "./errors.js";
import { fakeClient } from "./testing/fake-client.js";

/**
 * A node a caller names that the held hierarchy does not contain is a
 * refusal, `node_unknown`, after one re-read: any signed-in caller can name
 * one by editing an id in a URL, and that must not answer `500`. A node a
 * grant or a deny names is Canopy's own data, so one missing after the
 * re-read is still `authorizer.hierarchy_incomplete`.
 */

function meta(itemCount: number) {
  return {
    page: 1,
    take: 100,
    item_count: itemCount,
    page_count: 1,
    has_previous_page: false,
    has_next_page: false,
  };
}

function tree(edges: { id: string; parent_node_id: string | null }[]) {
  return {
    modified: true,
    data: { model_version: 1, items: edges, pagination: meta(edges.length) },
    etag: null,
  };
}

const EDGES = [
  { id: "root", parent_node_id: null },
  { id: "engineering", parent_node_id: "root" },
];

function grants(items: { permission: string; node_id: string }[]) {
  return {
    model_version: 1,
    items,
    pagination: meta(items.length),
    refused_organizations: [],
  };
}

const AT_ROOT = [{ permission: "reports.view", node_id: "root" }];

function makeAuthorizer(
  options: {
    grantRows?: { permission: string; node_id: string }[];
    onDecision?: (event: LocalDecisionEvent) => void;
    ttlMs?: number;
  } = {},
) {
  let clock = 1_000;

  const request = vi
    .fn<(...args: never[]) => Promise<unknown>>()
    .mockResolvedValue(grants(options.grantRows ?? AT_ROOT));
  const requestConditional = vi
    .fn<(...args: never[]) => Promise<unknown>>()
    .mockResolvedValue(tree(EDGES));

  const authorizer = new LocalAuthorizer(
    fakeClient({ request, requestConditional }),
    {
      now: () => clock,
      ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
      ...(options.onDecision ? { onDecision: options.onDecision } : {}),
    },
  );

  return {
    authorizer,
    requestConditional,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const check = (nodeId: string) => ({
  identity_id: "idn_1",
  permission: "reports.view",
  node_id: nodeId,
});

describe("LocalAuthorizer, a node the caller names that Canopy does not have", () => {
  it("refuses with node_unknown after one re-read, and tells the hooks", async () => {
    const onDecision = vi.fn();
    const { authorizer, requestConditional, advance } = makeAuthorizer({
      onDecision,
    });

    await authorizer.evaluate(check("engineering"));
    advance(10_000);

    const decision = await authorizer.evaluate(check("nod_made_up"));

    expect(decision).toEqual({
      allowed: false,
      reason: "node_unknown",
      deny_id: null,
      organization_id: null,
    });
    expect(requestConditional).toHaveBeenCalledTimes(2);
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ decision }),
    );
  });

  it("finds a node created after the hierarchy was read", async () => {
    const { authorizer, requestConditional, advance } = makeAuthorizer();

    expect((await authorizer.evaluate(check("engineering"))).allowed).toBe(
      true,
    );

    requestConditional.mockResolvedValue(
      tree([...EDGES, { id: "nod_new", parent_node_id: "engineering" }]),
    );
    advance(10_000);

    expect(await authorizer.evaluate(check("nod_new"))).toMatchObject({
      allowed: true,
    });
  });

  it("reads no sooner than five seconds after the last read", async () => {
    const { authorizer, requestConditional } = makeAuthorizer();

    await authorizer.evaluate(check("nod_made_up"));

    expect(requestConditional).toHaveBeenCalledTimes(1);
  });

  it("keeps the floor when ttlMs is 0", async () => {
    const { authorizer, requestConditional } = makeAuthorizer({ ttlMs: 0 });

    await authorizer.evaluate(check("nod_made_up"));

    expect(requestConditional).toHaveBeenCalledTimes(1);
  });

  it("makes at most one extra read for a burst of unknown ids", async () => {
    const { authorizer, requestConditional, advance } = makeAuthorizer();

    await authorizer.evaluate(check("engineering"));
    advance(10_000);
    requestConditional.mockClear();

    const decisions = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        authorizer.evaluate(check(`nod_random_${i}`)),
      ),
    );

    for (let i = 0; i < 50; i++) {
      advance(50);
      decisions.push(await authorizer.evaluate(check(`nod_later_${i}`)));
    }

    expect(decisions.every((d) => d.reason === "node_unknown")).toBe(true);
    expect(requestConditional).toHaveBeenCalledTimes(1);
  });

  it("rejects when the re-read fails, never refusing", async () => {
    const { authorizer, requestConditional, advance } = makeAuthorizer();

    await authorizer.evaluate(check("engineering"));
    advance(10_000);

    const down = new CanopyConnectionError("down", {
      method: "GET",
      path: "/api/v1/nodes/parents",
    });

    requestConditional.mockRejectedValue(down);

    await expect(authorizer.evaluate(check("nod_new"))).rejects.toBe(down);
  });

  it("answers the list methods as for a subtree where nothing is held", async () => {
    const { authorizer } = makeAuthorizer();

    expect(
      await authorizer.holdsAnywhereUnder("idn_1", "reports.view", "nod_x"),
    ).toEqual({ held: false, roots: [], excludedRoots: [] });
    expect(await authorizer.permissionsAt("idn_1", "nod_x")).toEqual([]);
    expect(
      await authorizer.permissionsAtMany("idn_1", ["engineering", "nod_x"]),
    ).toEqual(
      new Map([
        ["engineering", ["reports.view"]],
        ["nod_x", []],
      ]),
    );
  });

  it("still raises hierarchy_incomplete for a grant's node it cannot find", async () => {
    const { authorizer, requestConditional, advance } = makeAuthorizer({
      grantRows: [{ permission: "reports.view", node_id: "nod_gone" }],
    });

    await authorizer.evaluate(check("engineering"));
    advance(10_000);

    const error: unknown = await authorizer
      .grantRoots("idn_1", "reports.view")
      .catch((caught: unknown) => caught);

    expect(isCanopyAuthorizerError(error)).toBe(true);
    expect((error as { code: string }).code).toBe(
      "authorizer.hierarchy_incomplete",
    );
    expect(requestConditional).toHaveBeenCalledTimes(2);
  });
});
