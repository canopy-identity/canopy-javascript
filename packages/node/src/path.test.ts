import { describe, expect, it, vi } from "vitest";

import { Canopy } from "./canopy.js";
import { CanopyClient } from "./client.js";
import { segment } from "./path.js";
import { Agents } from "./resources/agents.js";
import { Assignments } from "./resources/assignments.js";
import { Identities } from "./resources/identities.js";
import { Organizations } from "./resources/organizations.js";
import { Permissions } from "./resources/permissions.js";
import { Roles } from "./resources/roles.js";

describe("segment", () => {
  it("encodes an ordinary id", () => {
    expect(segment("org_1/2?x")).toBe("org_1%2F2%3Fx");
  });

  it.each([
    ["empty", ""],
    ["whitespace", "  \t"],
    ["a dot", "."],
    ["two dots", ".."],
    ["undefined", undefined],
    ["null", null],
    ["a number", 42],
  ])("refuses %s", (_label, value) => {
    expect(() => segment(value as unknown as string, "id")).toThrow(TypeError);
  });

  it("names the argument in its message", () => {
    expect(() => segment("..", "inviteId")).toThrow(/inviteId/);
  });

  /**
   * `URL` resolves `%2e` as a dot segment, but `encodeURIComponent` encodes
   * the `%` itself, so an id of `%2e%2e` reaches the server as text.
   */
  it("leaves no percent-encoded dot for URL to resolve", () => {
    const encoded = segment("%2e%2e", "id");

    expect(encoded).toBe("%252e%252e");

    const url = new URL(`/api/v1/organizations/${encoded}`, "https://api.test");

    expect(url.pathname).toBe("/api/v1/organizations/%252e%252e");
  });
});

const RESOURCES = {
  agents: Agents,
  assignments: Assignments,
  identities: Identities,
  organizations: Organizations,
  permissions: Permissions,
  roles: Roles,
} as const;

/** An id argument, read from the method's own source: `id` or a name ending in `Id`. */
function idPositions(method: (...args: unknown[]) => unknown): number[] {
  const source = method.toString();
  const params = source.slice(source.indexOf("(") + 1, source.indexOf(")"));

  return params
    .split(",")
    .map((param) => param.split("=")[0]?.trim() ?? "")
    .flatMap((name, index) =>
      name === "id" || name.endsWith("Id") ? [index] : [],
    );
}

function methodsOf(type: object): [string, number[]][] {
  const proto = (type as { prototype: object }).prototype;

  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== "constructor")
    .map((name) => {
      const method = (proto as Record<string, (...args: unknown[]) => unknown>)[
        name
      ];

      return [name, method ? idPositions(method) : []] as [string, number[]];
    })
    .filter(([, positions]) => positions.length > 0);
}

/** Await whatever the method returns: a promise, or a Paginator's first page. */
async function settle(result: unknown): Promise<void> {
  if (
    result !== null &&
    typeof result === "object" &&
    Symbol.asyncIterator in result
  ) {
    await (result as AsyncIterable<unknown>)[Symbol.asyncIterator]().next();

    return;
  }

  await result;
}

describe("resource methods refuse an id that changes the path", () => {
  const fetch = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify({ data: {} }))),
  );
  const canopy = new Canopy({
    apiKey: "cnpy_test",
    baseUrl: "https://api.test",
    fetch,
  });

  /** Ids sent in the body, not the path, which the API validates itself. */
  const inBody = new Set(["agents.addEnvironment:1"]);

  const cases = Object.entries(RESOURCES).flatMap(([property, type]) =>
    methodsOf(type).flatMap(([name, positions]) =>
      positions
        .filter((position) => !inBody.has(`${property}.${name}:${position}`))
        .flatMap((position) =>
          ["", ".", ".."].map((bad) => ({ property, name, position, bad })),
        ),
    ),
  );

  it("finds the id arguments", () => {
    // Guards the parser: an empty list would make the assertions vacuous.
    expect(methodsOf(Organizations)).toContainEqual(["revokeInvite", [0, 1]]);
    expect(cases.length).toBeGreaterThan(150);
  });

  it.each(cases)(
    "$property $name rejects $bad at argument $position",
    async ({ property, name, position, bad }) => {
      fetch.mockClear();

      const resource = canopy[
        property as keyof typeof RESOURCES
      ] as unknown as Record<string, (...args: unknown[]) => unknown>;
      const positions =
        methodsOf(RESOURCES[property as keyof typeof RESOURCES]).find(
          ([method]) => method === name,
        )?.[1] ?? [];
      const args = Array.from({ length: Math.max(...positions) + 2 }, (_, i) =>
        positions.includes(i) ? "ok_1" : {},
      );

      args[position] = bad;

      let result: unknown;

      expect(() => {
        result = resource[name]?.(...args);
      }).not.toThrow();

      await expect(settle(result)).rejects.toThrow(TypeError);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

describe("a raw request path stays on Canopy's address", () => {
  function client(baseUrl = "https://api.test") {
    const fetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ data: {} }))),
    );

    return {
      fetch,
      client: new CanopyClient({ apiKey: "cnpy_test", baseUrl, fetch }),
    };
  }

  it.each([
    "//evil.example/x",
    "/\\evil.example/x",
    "/\t/evil.example/x",
    "/api/v1/organizations/",
    "/api/v1//organizations",
    "/api/v1/organizations/.",
    "/api/v1/organizations/..",
    "/api/v1/organizations/%2e%2E",
    "/api/v1/organizations/.%2e/x",
    "/api/v1/%2E/x",
    "",
    "/",
  ])("refuses %j before sending", async (path) => {
    const { fetch, client: canopy } = client();

    let result: Promise<unknown> | undefined;

    expect(() => {
      result = canopy.request("DELETE", path);
    }).not.toThrow();

    await expect(result).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends an ordinary path with a query", async () => {
    const { fetch, client: canopy } = client();

    await canopy.request("GET", "api/v1/roles", { query: { take: 5 } });

    expect(fetch).toHaveBeenCalledWith(
      "https://api.test/api/v1/roles?take=5",
      expect.anything(),
    );
  });

  it("joins a base URL with a path as it always has", async () => {
    const { fetch, client: canopy } = client("https://host.test/canopy/");

    await canopy.request("GET", "/api/v1/roles");

    expect(fetch).toHaveBeenCalledWith(
      "https://host.test/api/v1/roles",
      expect.anything(),
    );
  });
});
