import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CanopyAgent } from "./agent.js";
import { CanopyClient } from "./client.js";
import {
  CanopyConnectionError,
  CanopyTokenError,
  isCanopyConnectionError,
} from "./errors.js";
import { authorizationErrorStatus, tokenErrorStatus } from "./status.js";
import { TokenVerifier } from "./verify.js";

/**
 * `fetch` follows a redirect and carries the credential and the body with
 * it. Canopy's address answering with one is a misconfiguration, so the
 * request stops there: the second server must never be asked anything.
 */

interface Listening {
  server: Server;
  origin: string;
  hits: string[];
}

function listen(
  answer: (hits: string[]) => {
    status: number;
    headers?: Record<string, string>;
  },
): Promise<Listening> {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);

    const { status, headers } = answer(hits);

    response.writeHead(status, headers);
    response.end();
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;

      resolve({ server, origin: `http://127.0.0.1:${port}`, hits });
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

let canopy: Listening;
let elsewhere: Listening;

beforeEach(async () => {
  elsewhere = await listen(() => ({ status: 200 }));
  canopy = await listen(() => ({
    status: 307,
    headers: { location: `${elsewhere.origin}/caught?secret=1` },
  }));
});

afterEach(async () => {
  await Promise.all([close(canopy.server), close(elsewhere.server)]);
});

describe("a redirect from Canopy's address", () => {
  it("stops the client's request, without a retry", async () => {
    const client = new CanopyClient({
      apiKey: "cnpy_test_fake",
      baseUrl: canopy.origin,
    });

    const error: unknown = await client
      .request("GET", "/api/v1/roles")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CanopyConnectionError);
    expect((error as CanopyConnectionError).redirected).toBe(true);
    expect((error as Error).message).toContain(elsewhere.origin);
    expect((error as Error).message).toContain("baseUrl");
    expect((error as Error).message).not.toContain("secret");
    expect(canopy.hits).toHaveLength(1);
    expect(elsewhere.hits).toEqual([]);
  });

  it("stops the agent's token request", async () => {
    const agent = new CanopyAgent({
      agentId: "agt_1",
      credential: { kind: "secret", secret: "agt_secret_fake" },
      issuer: `${canopy.origin}/environments/env_1`,
    });

    const error: unknown = await agent
      .token()
      .catch((caught: unknown) => caught);

    expect(isCanopyConnectionError(error)).toBe(true);
    expect((error as CanopyConnectionError).redirected).toBe(true);
    expect((error as Error).message).toContain("issuer");
    expect((error as Error).message).not.toContain("secret=");
    expect(elsewhere.hits).toEqual([]);
  });

  it("stops the signing key read", async () => {
    const verifier = new TokenVerifier({
      issuer: `${canopy.origin}/environments/env_1`,
    });
    const encode = (value: unknown): string =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const token = `${encode({ alg: "RS256", typ: "JWT", kid: "k1" })}.${encode({ sub: "idn_1" })}.c2ln`;

    const error: unknown = await verifier
      .verify(token)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CanopyTokenError);
    expect((error as CanopyTokenError).code).toBe("token.jwks_redirected");
    expect((error as Error).message).toContain(elsewhere.origin);
    expect(elsewhere.hits).toEqual([]);
    expect(tokenErrorStatus(error).status).toBe(500);
  });

  it("is a misconfiguration, not an outage", () => {
    const error = new CanopyConnectionError(
      "redirected",
      { method: "GET", path: "/api/v1/roles" },
      { redirected: true },
    );

    expect(authorizationErrorStatus(error).status).toBe(500);
    expect(
      authorizationErrorStatus(
        new CanopyConnectionError("down", { method: "GET", path: "/x" }),
      ).status,
    ).toBe(503);
  });
});
