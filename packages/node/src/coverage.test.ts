import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The drift guard between this package and the API.
 *
 * TypeScript already catches an operation being *renamed* — `RequestBody<"X">`
 * stops resolving. What it cannot see is an operation being *added*: the SDK
 * keeps compiling, and the new endpoint is simply missing with nobody
 * noticing. That is the failure this file exists for.
 *
 * The ledger below is deliberately a single number rather than a list of every
 * unwrapped operation. A 56-line allowlist would be noise nobody reads, and the
 * signal wanted here is "the API's surface changed — decide what to do about
 * it", which one count delivers just as well.
 */

const SRC = resolve(import.meta.dirname);

/**
 * Operations in the published spec, as of the committed types. Bump this
 * deliberately when the API's surface changes, and say why in the changeset.
 */
// 354 as of outside apps: SAML apps (`/api/v1/saml-apps`), the Environment's
// SAML signing certificates (`/api/v1/saml-signing-certificates`) and sending
// an app its people (`/api/v1/app-provisioning/:id`). Management routes,
// unwrapped like OAuth clients, so the floor does not move.
// Before that, 337 as of AI agents: an agent's record, Environments, credentials, owners,
// suspensions, roles and grants (`/api/v1/agents`), wrapped as `agents`
// except its owners and summary, and an organization's view of the agents
// working in it (`/api/v1/organizations/:id/agents`, suspend and resume
// included, and a member's agents), unwrapped like the organization's
// other administration routes. Coverage rises; the floor stays.
// Before that, 305; 303 as of hosted page customization: the branding fonts, text keys,
// preview pages and preview (`/api/v1/branding/fonts`, `text-keys`,
// `preview-pages`, `preview`). Unwrapped like the rest of branding, so the
// floor does not move.
// Before that, 299 as of replacing a SCIM token (`POST /api/v1/scim-tokens/{id}/rotate`):
// unwrapped, one typed `request` like the rest of the management API.
// Before that, 298 as of the management API: Applications and Environments with their
// settings, single sign-on, the auth domain and SCIM, administrator roles,
// grants and administrators, billing reads, the Account and account
// webhooks, reached with an account key (`environmentId` names the
// Environment for the routes that act in one). Unwrapped: each is one typed
// `request`, and `withConcurrency` carries their `If-Match`, so the floor
// does not move. Before that, 201.
// Before that, 199 as of stored access previews: each preview answers an `id` and
// `expires_at` in place of a `people` page, and the people are read from
// the stored preview (`/api/v1/access-previews/:previewId/people` and
// `people.csv`). Unwrapped like the previews, so the floor does not move.
// Before that, 197 as of denies (`/api/v1/denies`: list, get, create, preview, reach,
// remove), management routes unwrapped like API keys and OAuth clients, and
// the reads and previews that shipped beside them: a node's holders, an
// identity's access at a node, the delete and move previews for a node and
// an organization, a role's permission preview, and an organization shaping
// its own tree (`/api/v1/organizations/:id/schema` and `nodes`: get, create,
// update, move, delete and their previews). None is wrapped, so the floor
// does not move.
// Before that, 176 as of an organization's staff activity, wrapped as
// `organizations.listStaffActivity`, and an organization shaping its own
// roles (`/api/v1/organizations/:id/roles` create, get, update, remove,
// permissions, usage, and the permission catalog) and its own integrations
// (`/api/v1/organizations/:id/oauth-clients`, their roles, secret rotation
// and assignments). Those two are delegated administration, unwrapped like
// the organization's `access` routes, so the floor moves by one.
// Before that, 157 as of machine clients holding roles of their own: an OAuth client's
// assignments (list, create, update, remove) and its grants
// (`/api/v1/oauth-clients/:id/grants`, which `LocalAuthorizer` reads for a
// service token). Unwrapped like the rest of the OAuth client routes, so the
// floor does not move.
// Before that, 152 as of organization membership standing apart from roles: the member
// role-change route is gone (a role at the organization is an assignment at
// its node, through `assignments.update`), and an organization's delegated
// administration joined the public API (`/api/v1/organizations/:id/access`,
// `tree`, `me`, `access/summary`, `grantable-roles`, `nodes/:nodeId/members` and the
// organization's own `assignments` create, update and remove). Unwrapped,
// so the floor does not move.
// Before that, 143 as of OAuth clients joining the public API (`/api/v1/oauth-clients`:
// list, summary, get, create, update, rotate secret, remove). Management
// routes, unwrapped like API keys, so the floor does not move.
// Before that, 136 as of an identity's activate and deactivate leaving the Environment-scoped
// API, since the flag they set is Account-wide; both were wrapped, so the
// floor drops by two with them.
// Before that, 138 as of an identity's sessions being readable and revocable one at a
// time from a backend, wrapped as `identities.sessions` and
// `identities.revokeSession` (with the existing revoke-all now wrapped as
// `identities.revokeSessions`); only `sessions` returns a body, so the floor
// moves by one.
// Before that, 136 as of an organization's administrator resetting a member's second
// factor, wrapped as `organizations.resetMemberMfa` (it returns nothing, so
// it names no operation id and the floor below does not move), and the
// organization's own SSO connection listing the roles its sign-ins may
// arrive with, unwrapped like the rest of that connection's routes.
// Before that, 134 when a developer's backend could open an organization's
// directory sync, and 143 before `GET /api/v1/identities/:id/accessible-nodes`
// answered where an identity may act with a permission, for list queries.
const EXPECTED_OPERATION_COUNT = 354;

/**
 * Operations reachable through a typed resource method. Only ever goes up;
 * a drop means a wrapper was removed, which should be a conscious decision.
 */
const COVERAGE_FLOOR = 50;

function generatedOperationIds(): string[] {
  const source = readFileSync(join(SRC, "generated/types.ts"), "utf-8");
  const body = source.slice(source.indexOf("export interface operations {"));
  const ids = [...body.matchAll(/^\s{4}([A-Za-z0-9_]+):\s*\{/gm)].map(
    (match) => match[1] as string,
  );

  return [...new Set(ids)];
}

/**
 * Operation ids the hand-written resources name, read out of the source rather
 * than a registry — every method types itself through `RequestBody<"…">` or
 * `ResponseBody<"…">`, so the source is the registry.
 */
function referencedOperationIds(): string[] {
  const dir = join(SRC, "resources");
  const ids = new Set<string>();

  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
      continue;
    }

    const source = readFileSync(join(dir, file), "utf-8");

    for (const match of source.matchAll(
      /(?:RequestBody|ResponseBody|QueryParams)<"([A-Za-z0-9_]+)">/g,
    )) {
      ids.add(match[1] as string);
    }
  }

  return [...ids];
}

describe("spec coverage", () => {
  const all = generatedOperationIds();
  const referenced = referencedOperationIds();

  it("reads the generated operations", () => {
    // Guards the parser: an empty list would make the assertions below vacuous.
    expect(all.length).toBeGreaterThan(60);
  });

  /**
   * Fails when the API gains or loses an operation. That is the whole point —
   * a new endpoint should be a decision (wrap it, or note that it is not
   * wrapped yet), not something that lands silently.
   */
  it("matches the operation count the SDK was built against", () => {
    expect(all.length).toBe(EXPECTED_OPERATION_COUNT);
  });

  /**
   * A resource naming an operation that no longer exists would be caught by
   * `tsc` too, but the message here says which one and why it matters.
   */
  it("references only operations that exist in the spec", () => {
    const unknown = referenced.filter((id) => !all.includes(id));

    expect(unknown).toEqual([]);
  });

  it("has not lost wrapper coverage", () => {
    expect(referenced.length).toBeGreaterThanOrEqual(COVERAGE_FLOOR);
  });

  /**
   * Not an assertion so much as a printed fact: the wrapped surface is
   * deliberately partial, and `canopy.client.request` reaches the rest. Worth
   * seeing in test output so "how much is wrapped?" never needs guessing.
   */
  it("reports how much of the API has a typed wrapper", () => {
    const percent = Math.round((referenced.length / all.length) * 100);

    console.log(
      `  spec coverage: ${referenced.length}/${all.length} operations wrapped (${percent}%) — the rest are reachable via client.request`,
    );

    expect(percent).toBeGreaterThan(0);
  });
});
