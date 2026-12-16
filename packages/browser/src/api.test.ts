import { describe, expect, it } from "vitest";

import { apiRequest, tokenAnswerOf } from "./api.js";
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

  it("carries the correlation id from the body, else the header", async () => {
    const fromBody = apiRequest(
      answering(
        new Response(
          JSON.stringify({
            error: {
              code: "rbac.role_not_found",
              message: "Role not found",
              correlation_id: "corr-body",
            },
          }),
          { status: 404, headers: { "x-correlation-id": "corr-header" } },
        ),
      ),
      "/v1/x",
      "token",
      { method: "GET" },
    );
    const fromHeader = apiRequest(
      answering(
        new Response("<html>Bad gateway</html>", {
          status: 502,
          headers: { "x-correlation-id": "corr-header" },
        }),
      ),
      "/v1/x",
      "token",
      { method: "GET" },
    );

    await expect(fromBody).rejects.toMatchObject({
      correlationId: "corr-body",
    });
    await expect(fromHeader).rejects.toMatchObject({
      correlationId: "corr-header",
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

describe("tokenAnswerOf", () => {
  const URL = `${ORIGIN}/oauth/token`;

  it("returns a token answer that carries an access token", () => {
    const answer = { access_token: "access-1", expires_in: 900 };

    expect(tokenAnswerOf(answer, URL)).toBe(answer);
  });

  it.each([
    ["an empty body", {}],
    ["no body at all", null],
    ["an access token that is not a string", { access_token: 7 }],
    ["an empty access token", { access_token: "" }],
  ])("calls an answer with %s no answer", (_name, answer) => {
    expect(() => tokenAnswerOf(answer, URL)).toThrow(CanopyConnectionError);
  });
});
