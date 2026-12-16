import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Holds the resource methods to the spec's `x-canopy-idempotent` marker.
 *
 * A method whose operation honours `Idempotency-Key` takes
 * `IdempotencyOptions` and sends them through `withIdempotency`, so a caller
 * can make it safe to retry; a method whose operation does not, never does,
 * because a key the API ignores would still let the client retry a create.
 * The marker list is generated from the published spec
 * (`src/generated/idempotent-operations.json`), so an operation gaining or
 * losing it fails here.
 */

const SRC = resolve(import.meta.dirname);
const RESOURCES = join(SRC, "resources");

const idempotentOperations = JSON.parse(
  readFileSync(join(SRC, "generated/idempotent-operations.json"), "utf-8"),
) as string[];

/** A method of a resource class: its name and its source, comment excluded. */
interface Method {
  file: string;
  name: string;
  source: string;
}

function resourceMethods(): Method[] {
  const methods: Method[] = [];

  for (const file of readdirSync(RESOURCES)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
      continue;
    }

    const source = readFileSync(join(RESOURCES, file), "utf-8");
    const starts = [
      ...source.matchAll(/^ {2}(?:private |async )*([A-Za-z]+)\(/gm),
    ];

    starts.forEach((start, index) => {
      const end = starts[index + 1]?.index ?? source.length;

      methods.push({
        file,
        name: start[1] as string,
        source: source.slice(start.index, end),
      });
    });
  }

  return methods;
}

function operationsOf(method: Method): string[] {
  return [
    ...method.source.matchAll(
      /(?:RequestBody|ResponseBody|QueryParams)<"([A-Za-z0-9_]+)">/g,
    ),
  ].map((match) => match[1] as string);
}

describe("idempotency keys follow the spec", () => {
  const marked = new Set<string>(idempotentOperations);
  const methods = resourceMethods();
  const keyed = methods.filter((method) =>
    operationsOf(method).some((id) => marked.has(id)),
  );

  it("reads the marked operations and the methods that wrap them", () => {
    // Guards the parsers: empty lists would make the assertions vacuous.
    expect(marked.size).toBeGreaterThan(0);
    expect(keyed.length).toBeGreaterThan(0);
  });

  it("sends an idempotency key on every method whose operation honours one", () => {
    const missing = keyed
      .filter((method) => !method.source.includes("withIdempotency("))
      .map((method) => `${method.file}: ${method.name}`);

    expect(missing).toEqual([]);
  });

  it("sends one on no method whose operation ignores it", () => {
    const extra = methods
      .filter(
        (method) =>
          method.source.includes("withIdempotency(") &&
          !operationsOf(method).some((id) => marked.has(id)),
      )
      .map((method) => `${method.file}: ${method.name}`);

    expect(extra).toEqual([]);
  });
});
