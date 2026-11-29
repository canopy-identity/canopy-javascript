import { describe, expect, it } from "vitest";

import { interpolate } from "./form-text.js";

const DAYS = "Trust this device for {days, plural, =1 {# day} other {# days}}";

describe("interpolate", () => {
  it("fills a name", () => {
    expect(interpolate("Welcome to {{name}}", { name: "Acme" })).toBe(
      "Welcome to Acme",
    );
  });

  it("picks the exact plural case, then the other one", () => {
    expect(interpolate(DAYS, { days: 1 })).toBe("Trust this device for 1 day");
    expect(interpolate(DAYS, { days: 30 })).toBe(
      "Trust this device for 30 days",
    );
  });

  it("leaves a placeholder with no value as written", () => {
    expect(interpolate(DAYS, {})).toBe(DAYS);
    expect(interpolate("{{name}}", {})).toBe("{{name}}");
  });

  it("refuses an unclosed plural in linear time", () => {
    const hostile = `{days,plural,${"z".repeat(50_000)}`;
    const started = performance.now();

    expect(interpolate(hostile, { days: 2 })).toBe(hostile);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
