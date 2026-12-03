import { describe, expect, it } from "vitest";

import { apiRequest } from "./api.js";
import { CanopyAuthError, CanopyConnectionError } from "./errors.js";

const ORIGIN = "https://auth.test";

function answering(response: Response) {
  return {
    apiOrigin: () => ORIGIN,
    fetch: () => Promise.resolve(response),
  };
}

describe("apiRequest", () => {
  it("returns the JSON body of a success", async () => {
    const deps = answering(
      new Response(JSON.stringify({ items: ["a"] }), { status: 200 }),
    );

    expect(await apiRequest(deps, "/v1/x", "token", { method: "GET" })).toEqual(
      { items: ["a"] },
    );
  });

  it("reads Canopy's refusal as its code, status and Retry-After", async () => {
    const deps = answering(
      new Response(
        JSON.stringify({
          error: { code: "request.rate_limited", message: "Too many" },
        }),
        { status: 429, headers: { "retry-after": "12" } },
      ),
    );
    const request = apiRequest(deps, "/v1/x", "token", { method: "GET" });

    await expect(request).rejects.toMatchObject({
      code: "request.rate_limited",
      status: 429,
      retryAfterSeconds: 12,
    });
  });

  it("calls a failed answer that is not JSON a server_error with its status", async () => {
    const deps = answering(
      new Response("<html>Bad gateway</html>", { status: 502 }),
    );
    const request = apiRequest(deps, "/v1/x", "token", { method: "GET" });

    await expect(request).rejects.toBeInstanceOf(CanopyAuthError);
    await expect(request).rejects.toMatchObject({
      code: "server_error",
      status: 502,
    });
  });

  it("calls a successful answer that is not JSON no answer", async () => {
    const deps = answering(new Response("<html>OK</html>", { status: 200 }));
    const request = apiRequest(deps, "/v1/x", "token", { method: "GET" });

    await expect(request).rejects.toBeInstanceOf(CanopyConnectionError);
  });
});
