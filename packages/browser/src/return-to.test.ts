import { describe, expect, it } from "vitest";

import { returnPath } from "./return-to.js";

const ORIGIN = "https://app.test";

describe("returnPath", () => {
  it.each([
    ["//evil.example/x", "a protocol-relative address"],
    ["/\\evil.example", "a slash and a backslash"],
    ["\\\\evil.example/x", "two backslashes"],
    ["/\t/evil.example", "a tab between the slashes"],
    ["/\n/evil.example", "a line feed between the slashes"],
    ["/\r\\evil.example", "a carriage return and a backslash"],
    ["https://other.example/x", "another origin"],
    ["http://app.test/x", "the same host on another scheme"],
    ["https://app.test:8443/x", "the same host on another port"],
    ["javascript:alert(1)", "a script address"],
    ["data:text/html,hi", "a data address"],
  ])("answers / for %j (%s)", (value) => {
    expect(returnPath(value, ORIGIN)).toBe("/");
  });

  it("answers the path of an address on the same origin", () => {
    expect(returnPath("https://app.test/reports/42?tab=2#notes", ORIGIN)).toBe(
      "/reports/42?tab=2#notes",
    );
  });

  it("keeps an ordinary path with its query and hash", () => {
    expect(returnPath("/reports/42?tab=2&x=%2F#notes", ORIGIN)).toBe(
      "/reports/42?tab=2&x=%2F#notes",
    );
  });

  it("never answers a path that begins with two slashes", () => {
    const answer = returnPath("/x/..//evil.example/y", ORIGIN);

    expect(answer.startsWith("//")).toBe(false);
    expect(answer).toBe("/evil.example/y");
  });

  it("answers / for a value that is not a string", () => {
    expect(returnPath(undefined, ORIGIN)).toBe("/");
    expect(returnPath(42, ORIGIN)).toBe("/");
  });
});
