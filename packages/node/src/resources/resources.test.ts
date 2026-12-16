import { beforeEach, describe, expect, it, vi } from "vitest";

import { Canopy } from "../canopy.js";

/**
 * These assert the wiring — method to verb, path, and body — because that is
 * what a hand-written wrapper can get wrong in a way types cannot catch. A
 * typo in a URL still compiles.
 */
function harness(body: unknown = { data: { ok: true } }) {
  const calls: {
    url: string;
    method: string;
    body: unknown;
    headers: Record<string, string>;
  }[] = [];

  const fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    const href =
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url;

    calls.push({
      url: href,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      // Every body this SDK sends is a JSON string; narrowing says so rather
      // than stringifying a BodyInit that could be a stream.
      body:
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as unknown)
          : undefined,
    });

    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  const canopy = new Canopy({
    apiKey: "cnpy_test",
    baseUrl: "https://api.test",
    timeoutMs: 0,
    fetch,
  });

  return { canopy, calls };
}

/** Replays a queue of responses so a walk across pages can be observed. */
function paged(pages: unknown[]) {
  const calls: string[] = [];
  let index = 0;

  const fetch = vi.fn((url: string | URL | Request) => {
    calls.push(
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
    );

    const body = pages[Math.min(index, pages.length - 1)];

    index++;

    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  const canopy = new Canopy({
    apiKey: "cnpy_test",
    baseUrl: "https://api.test",
    timeoutMs: 0,
    fetch,
  });

  return { canopy, calls };
}

function page(items: unknown[], pageNumber: number, hasNext: boolean) {
  return {
    items,
    pagination: {
      page: pageNumber,
      take: 20,
      item_count: 2,
      page_count: 2,
      has_previous_page: pageNumber > 1,
      has_next_page: hasNext,
    },
  };
}

describe("permissions", () => {
  it("POSTs an evaluation to the evaluate path", async () => {
    const { canopy, calls } = harness({
      data: { allowed: true, permission: "documents.read" },
    });

    const result = await canopy.permissions.evaluate({
      identity_id: "id_1",
      permission: "documents.read",
      scope: "node",
      node_id: "node_1",
    });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("https://api.test/api/v1/permissions/evaluate");
    expect(calls[0]?.body).toMatchObject({ permission: "documents.read" });
    expect(result.allowed).toBe(true);
  });

  it("uses the bulk path for bulk evaluation", async () => {
    const { canopy, calls } = harness({ data: { results: [] } });

    await canopy.permissions.evaluateBulk({ checks: [] });

    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/permissions/evaluate/bulk",
    );
  });

  it("uses the explain path, separate from enforcement", async () => {
    const { canopy, calls } = harness();

    await canopy.permissions.explain({
      identity_id: "id_1",
      permission: "documents.read",
      node_id: "node_1",
    });

    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/permissions/evaluate/explain",
    );
  });
});

describe("identities", () => {
  it("gets by id with the id encoded into the path", async () => {
    const { canopy, calls } = harness();

    await canopy.identities.get("id with space");

    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/identities/id%20with%20space",
    );
  });

  it("creates with a POST body", async () => {
    const { canopy, calls } = harness({ data: { id: "id_1" } });

    await canopy.identities.create({
      email: "alex@acme.com",
      first_name: "Alex",
      last_name: "Doe",
    });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body).toMatchObject({ email: "alex@acme.com" });
  });

  it("removes an identity from this Environment with delete", async () => {
    const { canopy, calls } = harness();

    await canopy.identities.delete("id_1");

    expect(calls[0]?.method).toBe("DELETE");
    expect(calls[0]?.url).toBe("https://api.test/api/v1/identities/id_1");
  });

  it("lists an identity's sessions under its own path", async () => {
    const { canopy, calls } = paged([
      page([{ id: "rt_1", active_org_node_id: null }], 1, false),
    ]);

    const first = await canopy.identities.sessions("idn 1").first();

    expect(new URL(calls[0] ?? "").pathname).toBe(
      "/api/v1/identities/idn%201/sessions",
    );
    expect(first).toEqual({ id: "rt_1", active_org_node_id: null });
  });

  it("walks every page of an identity's sessions", async () => {
    const { canopy, calls } = paged([
      page([{ id: "rt_1" }], 1, true),
      page([{ id: "rt_2" }], 2, false),
    ]);

    const all = await canopy.identities.sessions("idn_1", { take: 100 }).all();

    expect(all).toEqual([{ id: "rt_1" }, { id: "rt_2" }]);
    expect(calls).toHaveLength(2);

    const second = new URL(calls[1] ?? "");

    expect(second.pathname).toBe("/api/v1/identities/idn_1/sessions");
    expect(second.searchParams.get("page")).toBe("2");
    expect(second.searchParams.get("take")).toBe("100");
  });

  it("revokes one session with DELETE, both ids encoded", async () => {
    const { canopy, calls } = harness();

    await canopy.identities.revokeSession("idn_1", "rt/1");

    expect(calls[0]?.method).toBe("DELETE");
    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/identities/idn_1/sessions/rt%2F1",
    );
  });

  it("revokes every session with a POST to the revoke path", async () => {
    const { canopy, calls } = harness();

    await canopy.identities.revokeSessions("idn_1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/identities/idn_1/sessions/revoke",
    );
  });

  it("returns a paginator that walks the collection", async () => {
    const { canopy, calls } = harness({
      items: [{ id: "a" }],
      pagination: {
        page: 1,
        take: 20,
        item_count: 1,
        page_count: 1,
        has_previous_page: false,
        has_next_page: false,
      },
    });

    const all = await canopy.identities.list({ take: 20 }).all();

    expect(all).toHaveLength(1);
    expect(new URL(calls[0]?.url ?? "").searchParams.get("take")).toBe("20");
  });
});

describe("roles", () => {
  it("replaces permissions with PUT, not PATCH", async () => {
    const { canopy, calls } = harness();

    await canopy.roles.setPermissions("role_1", { permission_keys: [] });

    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/roles/role_1/permissions",
    );
  });

  it("deletes with DELETE", async () => {
    const { canopy, calls } = harness();

    await canopy.roles.delete("role_1");

    expect(calls[0]?.method).toBe("DELETE");
  });
});

describe("assignments", () => {
  it("grants at the app-wide collection path", async () => {
    const { canopy, calls } = harness({ data: { id: "asgn_1" } });

    await canopy.assignments.create({
      identity_id: "id_1",
      node_id: "node_1",
      role_id: "role_1",
    });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("https://api.test/api/v1/assignments");
  });

  it("reads the app-wide list, not a bare collection", async () => {
    const { canopy, calls } = harness({ items: [] });

    await canopy.assignments.list().first();

    expect(calls[0]?.url).toContain("/api/v1/assignments/app-wide");
  });

  it("returns a bulk result whole so partial failure is visible", async () => {
    const { canopy } = harness({
      summary: { total: 2, succeeded: 1, failed: 1 },
      results: [],
    });

    const result = await canopy.assignments.bulkCreate({ assignments: [] });

    expect(result.summary.failed).toBe(1);
  });
});

/**
 * This endpoint is paginated (20 per page by default) and reads like one that
 * is not. Returning a single page would under-report what an identity can do —
 * the dangerous direction to be wrong in on an authorization surface.
 */
describe("identity assignments", () => {
  it("walks every page rather than answering the first", async () => {
    const { canopy, calls } = paged([
      page([{ id: "asg_1" }], 1, true),
      page([{ id: "asg_2" }], 2, false),
    ]);

    const all = await canopy.identities.assignments("idn_1").all();

    expect(all).toEqual([{ id: "asg_1" }, { id: "asg_2" }]);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[1] ?? "").searchParams.get("page")).toBe("2");
  });

  it("passes query parameters through to the first page", async () => {
    const { canopy, calls } = paged([page([{ id: "asg_1" }], 1, false)]);

    await canopy.identities.assignments("idn_1", { take: 50 }).all();

    const url = new URL(calls[0] ?? "");

    expect(url.pathname).toBe("/api/v1/identities/idn_1/assignments");
    expect(url.searchParams.get("take")).toBe("50");
  });
});

/**
 * Answers a 503 first, then the given body, so a test can see whether a call
 * is repeated after a failure.
 */
function failingOnce(body: unknown = { data: { ok: true } }) {
  const calls: { method: string; headers: Record<string, string> }[] = [];

  const fetch = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
    });

    return Promise.resolve(
      calls.length === 1
        ? new Response(
            JSON.stringify({
              error: { statusCode: 503, code: "request.unavailable" },
            }),
            { status: 503, headers: { "content-type": "application/json" } },
          )
        : new Response(JSON.stringify(body), {
            status: 201,
            headers: { "content-type": "application/json" },
          }),
    );
  });

  const canopy = new Canopy({
    apiKey: "cnpy_test",
    baseUrl: "https://api.test",
    timeoutMs: 0,
    maxBackoffMs: 0,
    fetch,
  });

  return { canopy, calls };
}

/**
 * The creates the spec marks `x-canopy-idempotent` take an `idempotencyKey`.
 * With one the call is safe to repeat, so a failure is retried with the same
 * key; without one it is sent once, because a blind retry could create twice.
 */
describe("idempotent creates", () => {
  it("sends the key and retries a failed create with it", async () => {
    const { canopy, calls } = failingOnce();

    await canopy.organizations.create(
      { name: "Globex" },
      { idempotencyKey: "org-globex" },
    );

    expect(calls.map((call) => call.headers["Idempotency-Key"])).toEqual([
      "org-globex",
      "org-globex",
    ]);
  });

  it("sends a create without a key once", async () => {
    const { canopy, calls } = failingOnce();

    const error = await canopy.organizations
      .create({ name: "Globex" })
      .catch((e: unknown) => e);

    expect((error as { statusCode: number }).statusCode).toBe(503);
    expect(calls).toHaveLength(1);
    expect("Idempotency-Key" in (calls[0]?.headers ?? {})).toBe(false);
  });

  it("sends the key on every wrapped create that honours one", async () => {
    const { canopy, calls } = harness();

    await canopy.organizations.createInvite(
      "org_1",
      { email: "lee@acme.example", role_id: "role_1", send_email: false },
      { idempotencyKey: "k1" },
    );
    await canopy.organizations.mintDirectoryToken(
      "org_1",
      {},
      { idempotencyKey: "k2" },
    );
    await canopy.organizations.rotateDirectoryToken(
      "org_1",
      "tok_1",
      {},
      { idempotencyKey: "k3" },
    );
    await canopy.agents.assignRole(
      "agt_1",
      { node_id: "n1", role_id: "r1" },
      { idempotencyKey: "k4", environmentId: "env_1" },
    );

    expect(calls.map((call) => call.headers["Idempotency-Key"])).toEqual([
      "k1",
      "k2",
      "k3",
      "k4",
    ]);
    expect(calls[3]?.headers["X-Canopy-Environment"]).toBe("env_1");
  });
});

/**
 * The spec declares `If-Match` on each of these wrapped operations. Without
 * it a read-modify-write silently clobbers a concurrent edit, so the header
 * reaching the wire is the whole point of the option.
 */
describe("optimistic concurrency", () => {
  it("sends If-Match when updating a role", async () => {
    const { canopy, calls } = harness();

    await canopy.roles.update("role_1", { name: "Editor" }, { ifMatch: "3" });

    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.headers["If-Match"]).toBe("3");
  });

  it("sends If-Match when updating an identity", async () => {
    const { canopy, calls } = harness();

    await canopy.identities.update(
      "id_1",
      { first_name: "Ada" },
      { ifMatch: "2" },
    );

    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.headers["If-Match"]).toBe("2");
  });

  it("sends If-Match when deleting a role", async () => {
    const { canopy, calls } = harness();

    await canopy.roles.delete("role_1", { ifMatch: "4" });

    expect(calls[0]?.method).toBe("DELETE");
    expect(calls[0]?.headers["If-Match"]).toBe("4");
  });

  it("sends If-Match when updating a permission", async () => {
    const { canopy, calls } = harness();

    await canopy.permissions.update(
      "perm_1",
      { name: "Read documents" },
      { ifMatch: "5" },
    );

    expect(calls[0]?.headers["If-Match"]).toBe("5");
  });

  it("sends If-Match when deleting a permission", async () => {
    const { canopy, calls } = harness();

    await canopy.permissions.delete("perm_1", { ifMatch: "6" });

    expect(calls[0]?.headers["If-Match"]).toBe("6");
  });

  it("sends If-Match when replacing a role's permissions", async () => {
    const { canopy, calls } = harness();

    await canopy.roles.setPermissions(
      "role_1",
      { permission_keys: ["documents.read"] },
      { ifMatch: "9" },
    );

    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.headers["If-Match"]).toBe("9");
  });

  it("sends If-Match when mapping and unmapping a directory group", async () => {
    const { canopy, calls } = harness();

    await canopy.organizations.mapDirectoryGroup(
      "org_1",
      "grp_1",
      { role_id: "role_1" },
      { ifMatch: "10" },
    );
    await canopy.organizations.unmapDirectoryGroup("org_1", "grp_1", {
      ifMatch: "11",
    });

    expect(calls.map((call) => call.method)).toEqual(["PUT", "DELETE"]);
    expect(calls[0]?.headers["If-Match"]).toBe("10");
    expect(calls[1]?.headers["If-Match"]).toBe("11");
  });

  /** Omitting it must send no header at all, not an empty or "undefined" one. */
  it("omits If-Match entirely when not supplied", async () => {
    const { canopy, calls } = harness();

    await canopy.roles.update("role_1", { name: "Editor" });

    expect("If-Match" in (calls[0]?.headers ?? {})).toBe(false);
  });
});

/**
 * The evaluations are POSTs only because the question travels in a body. They
 * compute an answer and write nothing, so the client's POST-is-not-idempotent
 * default would otherwise make the hot path the least resilient call in the
 * SDK — giving up on a transient 5xx that a GET would have ridden out.
 */
describe("evaluations retry a 5xx", () => {
  function flaky(failures: number) {
    let seen = 0;

    const fetch = vi.fn(() => {
      seen++;

      if (seen <= failures) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: { statusCode: 503, code: null, message: "unavailable" },
            }),
            { status: 503, headers: { "content-type": "application/json" } },
          ),
        );
      }

      return Promise.resolve(
        new Response(JSON.stringify({ data: { allowed: true } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });

    const canopy = new Canopy({
      apiKey: "cnpy_test",
      baseUrl: "https://api.test",
      timeoutMs: 0,
      fetch,
    });

    return { canopy, fetch };
  }

  beforeEach(() => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn: () => void) => {
      fn();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });
  });

  it("retries evaluate", async () => {
    const { canopy, fetch } = flaky(1);

    const decision = await canopy.permissions.evaluate({
      identity_id: "idn_1",
      permission: "documents.read",
      scope: "app_wide",
    });

    expect(decision).toEqual({ allowed: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("retries evaluateBulk", async () => {
    const { canopy, fetch } = flaky(1);

    await canopy.permissions.evaluateBulk({ checks: [] });

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("retries explain", async () => {
    const { canopy, fetch } = flaky(1);

    await canopy.permissions.explain({
      identity_id: "idn_1",
      permission: "documents.read",
      node_id: "nod_1",
    });

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  /** Creating is still not repeated — the distinction has to hold. */
  it("still does not retry a create", async () => {
    const { canopy, fetch } = flaky(1);

    await expect(
      canopy.identities.create({
        email: "a@b.com",
        first_name: "Ada",
        last_name: "Lovelace",
      }),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("the escape hatch", () => {
  /**
   * The wrapped resources cover the common paths, not all 102 operations. An
   * unwrapped endpoint must still be reachable with the same envelope handling
   * and error typing, or the SDK becomes a ceiling.
   */
  it("reaches an unwrapped endpoint through the client", async () => {
    const { canopy, calls } = harness({ items: [] });

    await canopy.client.request("GET", "/api/v1/audit-events", {
      query: { limit: 10 },
    });

    expect(calls[0]?.url).toBe("https://api.test/api/v1/audit-events?limit=10");
  });
});

describe("organizations", () => {
  it("creates with a POST body", async () => {
    const { canopy, calls } = harness({ data: { id: "org_1" } });

    await canopy.organizations.create({ name: "Acme Corp" });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("https://api.test/api/v1/organizations");
    expect(calls[0]?.body).toMatchObject({ name: "Acme Corp" });
  });

  it("patches the policy with If-Match from the version", async () => {
    const { canopy, calls } = harness({ data: { version: 2 } });

    await canopy.organizations.updatePolicy(
      "org_1",
      { mfa_required: true },
      { ifMatch: '"1"' },
    );

    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/policy",
    );
    expect(calls[0]?.headers["If-Match"]).toBe('"1"');
  });

  it("resets a member's second factor with a POST under the member", async () => {
    const { canopy, calls } = harness({});

    await canopy.organizations.resetMemberMfa("org_1", "id 1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/members/id%201/mfa/reset",
    );
    expect(calls[0]?.body).toBeUndefined();
  });

  it("binds and unbinds a connection on the sso-connections path", async () => {
    const { canopy, calls } = harness({ data: {} });

    await canopy.organizations.bindSsoConnection("org_1", {
      sso_connection_id: "conn_1",
      default_role_id: "role_1",
    });
    await canopy.organizations.unbindSsoConnection("org_1", "conn 1");

    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/sso-connections",
    );
    expect(calls[1]?.method).toBe("DELETE");
    expect(calls[1]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/sso-connections/conn%201",
    );
  });

  it("opens directory sync by PUTting the roles it may grant", async () => {
    const { canopy, calls } = harness({ items: [] });

    await canopy.organizations.setDirectoryGrantableRoles("org_1", {
      role_ids: ["role_member", "role_lead"],
      default_role_id: "role_member",
    });
    await canopy.organizations.listDirectoryGrantableRoles("org_1");

    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/directory/grantable-roles",
    );
    expect(calls[0]?.body).toEqual({
      role_ids: ["role_member", "role_lead"],
      default_role_id: "role_member",
    });
    expect(calls[1]?.method).toBe("GET");
    expect(calls[1]?.url).toBe(calls[0]?.url);
  });

  it("connects, reads and removes the directory on one path", async () => {
    const { canopy, calls } = harness({ data: { id: "dir_1" } });

    await canopy.organizations.createDirectory("org_1");
    await canopy.organizations.getDirectory("org_1");
    await canopy.organizations.removeDirectory("org_1");

    expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "DELETE"]);
    expect(new Set(calls.map((c) => c.url))).toEqual(
      new Set(["https://api.test/api/v1/organizations/org_1/directory"]),
    );
  });

  it("mints, rotates and revokes tokens under the directory", async () => {
    const { canopy, calls } = harness({ data: { id: "tok_2" } });

    await canopy.organizations.mintDirectoryToken("org_1", { name: "Okta" });
    await canopy.organizations.rotateDirectoryToken("org_1", "tok 1");
    await canopy.organizations.revokeDirectoryToken("org_1", "tok_1");
    await canopy.organizations.listDirectoryTokens("org_1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/directory/tokens",
    );
    expect(calls[0]?.body).toEqual({ name: "Okta" });
    expect(calls[1]?.method).toBe("POST");
    expect(calls[1]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/directory/tokens/tok%201/rotate",
    );
    expect(calls[2]?.method).toBe("DELETE");
    expect(calls[2]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/directory/tokens/tok_1",
    );
    expect(calls[3]?.method).toBe("GET");
  });

  it("maps and unmaps a pushed group on its mapping path", async () => {
    const { canopy, calls } = harness({ data: { id: "grp_1" } });

    await canopy.organizations.mapDirectoryGroup("org_1", "grp_1", {
      role_id: "role_lead",
    });
    await canopy.organizations.unmapDirectoryGroup("org_1", "grp_1");
    await canopy.organizations.listDirectoryActivity("org_1");

    const mapping =
      "https://api.test/api/v1/organizations/org_1/directory/groups/grp_1/mapping";

    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.url).toBe(mapping);
    expect(calls[0]?.body).toEqual({ role_id: "role_lead" });
    expect(calls[1]?.method).toBe("DELETE");
    expect(calls[1]?.url).toBe(mapping);
    expect(calls[2]?.url).toBe(
      "https://api.test/api/v1/organizations/org_1/directory/activity",
    );
  });

  it("walks every page of the pushed groups, passing search and sort", async () => {
    const { canopy, calls } = paged([
      page([{ id: "grp_1" }], 1, true),
      page([{ id: "grp_2" }], 2, false),
    ]);

    const all = await canopy.organizations
      .listDirectoryGroups("org 1", { q: "eng", sort_by: "created" })
      .all();

    expect(all).toEqual([{ id: "grp_1" }, { id: "grp_2" }]);
    expect(calls).toHaveLength(2);

    const [first, second] = calls.map((url) => new URL(url));

    expect(first?.pathname).toBe(
      "/api/v1/organizations/org%201/directory/groups",
    );
    expect(first?.searchParams.get("q")).toBe("eng");
    expect(first?.searchParams.get("sort_by")).toBe("created");
    expect(second?.searchParams.get("page")).toBe("2");
    expect(second?.searchParams.get("q")).toBe("eng");
  });

  it("walks every page of the staff activity, passing the filter and sort", async () => {
    const { canopy, calls } = paged([
      page([{ id: "act_1" }], 1, true),
      page([{ id: "act_2" }], 2, false),
    ]);

    const all = await canopy.organizations
      .listStaffActivity("org 1", { kind: "refused", sort_by: "actor" })
      .all();

    expect(all).toEqual([{ id: "act_1" }, { id: "act_2" }]);

    const [first, second] = calls.map((url) => new URL(url));

    expect(first?.pathname).toBe(
      "/api/v1/organizations/org%201/staff-activity",
    );
    expect(first?.searchParams.get("kind")).toBe("refused");
    expect(first?.searchParams.get("sort_by")).toBe("actor");
    expect(second?.searchParams.get("page")).toBe("2");
  });
});

describe("agents", () => {
  it.each([
    ["list", "/api/v1/agents"],
    ["credentials", "/api/v1/agents/agt_1/credentials"],
    ["roles", "/api/v1/agents/agt_1/assignments"],
    [
      "organizationSuspensions",
      "/api/v1/agents/agt_1/organization-suspensions",
    ],
  ] as const)("walks every page of %s", async (method, path) => {
    const { canopy, calls } = paged([
      page([{ id: "a" }], 1, true),
      page([{ id: "b" }], 2, false),
    ]);
    const lister =
      method === "list" ? canopy.agents.list() : canopy.agents[method]("agt_1");

    expect(await lister.all()).toEqual([{ id: "a" }, { id: "b" }]);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0] ?? "").pathname).toBe(path);
    expect(new URL(calls[1] ?? "").searchParams.get("page")).toBe("2");
  });

  it("wires the record's reads and writes", async () => {
    const { canopy, calls } = harness();

    await canopy.agents.get("agt_1");
    await canopy.agents.create({ name: "Triage" });
    await canopy.agents.update("agt_1", { name: "Desk" }, { ifMatch: "4" });
    await canopy.agents.delete("agt_1");

    expect(
      calls.map((call) => [call.method, new URL(call.url).pathname]),
    ).toEqual([
      ["GET", "/api/v1/agents/agt_1"],
      ["POST", "/api/v1/agents"],
      ["PATCH", "/api/v1/agents/agt_1"],
      ["DELETE", "/api/v1/agents/agt_1"],
    ]);
    expect(calls[1]?.body).toEqual({ name: "Triage" });
    expect(calls[2]?.headers["If-Match"]).toBe("4");
  });

  it("suspends and resumes at each level", async () => {
    const { canopy, calls } = harness();

    await canopy.agents.suspend("agt_1", { ifMatch: "2" });
    await canopy.agents.resume("agt_1");
    await canopy.agents.suspendInEnvironment("agt_1", "env_1");
    await canopy.agents.resumeInEnvironment("agt_1", "env_1");
    await canopy.agents.suspendInOrganization("agt_1", "org_1");
    await canopy.agents.resumeInOrganization("agt_1", "org_1");

    expect(
      calls.map((call) => [call.method, new URL(call.url).pathname, call.body]),
    ).toEqual([
      ["PATCH", "/api/v1/agents/agt_1/status", { status: "suspended" }],
      ["PATCH", "/api/v1/agents/agt_1/status", { status: "active" }],
      [
        "PATCH",
        "/api/v1/agents/agt_1/environment-memberships/env_1/status",
        { status: "suspended" },
      ],
      [
        "PATCH",
        "/api/v1/agents/agt_1/environment-memberships/env_1/status",
        { status: "active" },
      ],
      ["PUT", "/api/v1/agents/agt_1/organization-suspensions/org_1", undefined],
      [
        "DELETE",
        "/api/v1/agents/agt_1/organization-suspensions/org_1",
        undefined,
      ],
    ]);
    expect(calls[0]?.headers["If-Match"]).toBe("2");
  });

  it("wires Environments and credentials", async () => {
    const { canopy, calls } = harness();

    await canopy.agents.addEnvironment("agt_1", "env_1");
    await canopy.agents.removeEnvironment("agt_1", "env_1");
    await canopy.agents.addCredential(
      "agt_1",
      { environment_id: "env_1", kind: "secret" },
      { idempotencyKey: "once" },
    );
    await canopy.agents.removeCredential("agt_1", "cred_1");

    expect(
      calls.map((call) => [call.method, new URL(call.url).pathname, call.body]),
    ).toEqual([
      [
        "POST",
        "/api/v1/agents/agt_1/environment-memberships",
        { environment_id: "env_1" },
      ],
      [
        "DELETE",
        "/api/v1/agents/agt_1/environment-memberships/env_1",
        undefined,
      ],
      [
        "POST",
        "/api/v1/agents/agt_1/credentials",
        { environment_id: "env_1", kind: "secret" },
      ],
      ["DELETE", "/api/v1/agents/agt_1/credentials/cred_1", undefined],
    ]);
    expect(calls[2]?.headers["Idempotency-Key"]).toBe("once");
  });

  it("acts on roles in the Environment it names", async () => {
    const { canopy, calls } = harness();

    await canopy.agents.assignRole(
      "agt_1",
      { node_id: "n1", role_id: "r1" },
      { environmentId: "env_1" },
    );
    await canopy.agents.updateRole(
      "agt_1",
      "asg_1",
      { role_id: "r2", effective_to: null },
      { ifMatch: "7", environmentId: "env_1" },
    );
    await canopy.agents.removeRole("agt_1", "asg_1", { ifMatch: "8" });

    expect(
      calls.map((call) => [call.method, new URL(call.url).pathname]),
    ).toEqual([
      ["POST", "/api/v1/agents/agt_1/assignments"],
      ["PATCH", "/api/v1/agents/agt_1/assignments/asg_1"],
      ["DELETE", "/api/v1/agents/agt_1/assignments/asg_1"],
    ]);
    expect(calls[0]?.headers["X-Canopy-Environment"]).toBe("env_1");
    expect(calls[1]?.headers["X-Canopy-Environment"]).toBe("env_1");
    expect(calls[1]?.headers["If-Match"]).toBe("7");
    expect(calls[2]?.headers["If-Match"]).toBe("8");
  });
});
