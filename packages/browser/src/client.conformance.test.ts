import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  type CanopyBrowserClient,
  type CanopyBrowserClientOptions,
  createCanopyBrowserClient,
  type SignInResult,
} from "./client.js";
import { CanopyAuthError, CanopyConnectionError } from "./errors.js";

/**
 * Canopy's session conformance cases, replayed through the real client.
 *
 * Canopy publishes the cases at `/conformance/session.json`: what a client
 * signing a person in through the hosted login must do, written as data any
 * SDK replays. This replays every case through `CanopyBrowserClient` with
 * four stand-ins and no per-case handling: a transport that checks each
 * request against the case and answers it with the case's canned response,
 * a clock the case moves, an in-memory store for what the client keeps
 * across the redirect, and a recorder for where it sends the browser.
 * `npm run generate` refreshes the file; `generate:check` fails when Canopy
 * has published new cases.
 *
 * The format is specified in Canopy's repository
 * (`apps/canopy-api/src/oauth/conformance/types.ts`); the types here are the
 * part this replay reads.
 */

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

interface Canned {
  status?: number;
  headers?: Record<string, string>;
  body?: Json;
  /** A body that is not JSON, sent exactly as written. */
  text?: string;
  network_error?: true;
}

interface ExpectedRequest {
  method: string;
  url: string;
  query?: JsonObject;
  form?: JsonObject;
  json?: Json;
  headers?: JsonObject;
}

interface Exchange {
  request: ExpectedRequest;
  response: Canned;
}

interface Navigation {
  url: string;
  query?: JsonObject;
}

interface Expect {
  result?: Json;
  error?: JsonObject;
  navigation?: Navigation;
  session?: JsonObject;
  session_ended?: JsonObject[];
}

interface Call extends JsonObject {
  name: string;
}

interface Step {
  call?: Call;
  together?: Array<{ call: Call; expect: Expect }>;
  exchanges?: Exchange[];
  expect?: Expect;
  advance_clock_seconds?: number;
  reload?: true;
}

interface SessionCase {
  name: string;
  description: string;
  requires?: string[];
  client: {
    issuer: string;
    client_id: string;
    redirect_uri: string;
    post_logout_redirect_uri?: string;
    scopes?: string[];
  };
  discovery: Canned;
  tokens?: Record<string, { claims: JsonObject }>;
  session?: { token_response: Json };
  steps: Step[];
}

const BUNDLE = JSON.parse(
  readFileSync(
    new URL("./generated/session-conformance.json", import.meta.url),
    "utf-8",
  ),
) as { version: number; cases: SessionCase[] };

/** The format version this replay understands. */
const VERSION = 1;

/** Every capability the format names, as this replay knows them. */
const KNOWN_CAPABILITIES = new Set(["silent_resume", "page_redirect"]);

/**
 * What `CanopyBrowserClient` can do: it holds its tokens in memory only and
 * resumes Canopy's session through the hosted login with `prompt=none`, and
 * its sign-in leaves the page, so the answer arrives as a later page load
 * that may bring an address to come back to, or no answer at all.
 */
const CAPABILITIES = new Set(["silent_resume", "page_redirect"]);

/** The replay clock's start: a whole second, as the format asks. */
const START = 1_800_000_000_000;
const REFERENCE_KEYS = ["token", "bearer", "captured", "clock_seconds"];
const RULE_KEYS = ["absent", "capture", "pattern", "verifies_challenge"];

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReference(value: unknown): boolean {
  if (!isObject(value)) {
    return false;
  }

  const keys = Object.keys(value);

  return keys.length === 1 && REFERENCE_KEYS.includes(keys[0] as string);
}

function isRule(value: unknown): value is JsonObject {
  return (
    isObject(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every((key) => RULE_KEYS.includes(key))
  );
}

function base64Url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

function s256(value: string): string {
  return createHash("sha256").update(value, "ascii").digest("base64url");
}

function decodeClaims(token: string): unknown {
  return JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf-8"),
  );
}

/** An error as the cases write it: what kind, and what the client says of it. */
function errorOf(caught: unknown): JsonObject {
  if (caught instanceof CanopyConnectionError) {
    return { kind: "unreachable" };
  }

  if (caught instanceof CanopyAuthError) {
    const error: JsonObject = {
      kind: "refused",
      code: caught.code,
    };

    if (caught.status !== undefined) {
      error["status"] = caught.status;
    }

    if (caught.retryAfterSeconds !== undefined) {
      error["retry_after_seconds"] = caught.retryAfterSeconds;
    }

    return error;
  }

  throw caught;
}

/** Only the fields an expected error names are compared. */
function asExpected(
  actual: Json | undefined,
  expected: Json,
): Json | undefined {
  if (!isObject(actual) || !isObject(expected)) {
    return actual;
  }

  return Object.fromEntries(
    Object.keys(expected).map((key) => [key, actual[key] ?? null]),
  );
}

/** A result, with every `error` inside it narrowed to what the case names. */
function narrowResult(
  actual: Json | undefined,
  expected: Json,
): Json | undefined {
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return actual.map((each, index) =>
      narrowResult(each, expected[index] ?? null),
    ) as Json;
  }

  if (!isObject(actual) || !isObject(expected)) {
    return actual;
  }

  return Object.fromEntries(
    Object.entries(actual).map(([key, value]) => [
      key,
      key === "error" && expected[key] !== undefined
        ? (asExpected(value, expected[key]) as Json)
        : (narrowResult(value, expected[key] ?? null) as Json),
    ]),
  );
}

function signInResultOf(result: SignInResult): Json {
  if (result.status === "signed-in") {
    return result.returnTo === undefined
      ? { status: result.status }
      : { status: result.status, return_to: result.returnTo };
  }

  if (result.status === "error") {
    const out: JsonObject = {
      status: result.status,
      error: errorOf(result.error),
    };

    if (result.returnTo !== undefined) {
      out["return_to"] = result.returnTo;
    }

    return out;
  }

  return { status: result.status };
}

class MemoryStorage {
  readonly #items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.#items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.#items.set(key, value);
  }

  removeItem(key: string): void {
    this.#items.delete(key);
  }
}

/** One case's replay: the stand-ins, and what the case has captured. */
class Replay {
  readonly #case: SessionCase;
  readonly #store = new MemoryStorage();
  readonly #captured = new Map<string, string>();
  readonly #encoded = new Map<string, string>();

  #now = START;
  #pending: Exchange[] = [];
  #setupAnswer: Canned | undefined;

  readonly navigations: string[] = [];
  readonly ended: CanopyAuthError[] = [];
  readonly problems: string[] = [];
  client: CanopyBrowserClient;

  constructor(testCase: SessionCase) {
    this.#case = testCase;
    this.client = this.#makeClient();
  }

  /** The page loads again: a new client over the same store, transport and clock. */
  reload(): void {
    this.client = this.#makeClient();
  }

  advance(seconds: number): void {
    this.#now += seconds * 1000;
  }

  expectExchanges(exchanges: Exchange[]): void {
    this.#pending = [...exchanges];
  }

  /** Any exchange the step listed and the client never asked for. */
  unmadeExchanges(): string[] {
    const left = this.#pending.map(
      (exchange) =>
        `not requested: ${exchange.request.method} ${exchange.request.url}`,
    );

    this.#pending = [];

    return left;
  }

  /**
   * Reach the case's starting session by signing in: a sign-in whose code
   * exchange is answered with the case's token response, at the clock's
   * start. Its captures stand for the steps; its requests are not theirs.
   */
  async establish(tokenResponse: Json): Promise<void> {
    await this.client.signIn();

    const authorize = new URL(this.navigations.pop() as string);

    for (const name of ["state", "nonce", "code_challenge"]) {
      this.#captured.set(name, authorize.searchParams.get(name) ?? "");
    }

    this.#setupAnswer = { status: 200, body: tokenResponse };

    const redirect = new URL(this.#case.client.redirect_uri);

    redirect.searchParams.set("code", "conformance-setup-code");
    redirect.searchParams.set("state", this.#captured.get("state") ?? "");

    const result = await this.client.handleRedirect(redirect.toString());

    this.#setupAnswer = undefined;

    if (result.status !== "signed-in") {
      this.problems.push(
        `the starting session was not reached: ${result.status}`,
      );
    }
  }

  /** A value with every reference resolved. */
  resolve(value: Json | undefined, inClaims = false): Json | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (isReference(value)) {
      const [kind, name] = Object.entries(value as JsonObject)[0] as [
        string,
        Json,
      ];

      if (kind === "clock_seconds" && inClaims) {
        return Math.floor(START / 1000) + (name as number);
      }

      if (kind === "captured") {
        return this.#captured.get(name as string) ?? null;
      }

      if (kind === "token") {
        return this.#encode(name as string);
      }

      if (kind === "bearer") {
        return `Bearer ${this.#encode(name as string)}`;
      }
    }

    if (Array.isArray(value)) {
      return value.map((each) => this.resolve(each, inClaims) as Json);
    }

    if (isObject(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([key, each]) => [
          key,
          this.resolve(each, inClaims) as Json,
        ]),
      );
    }

    return value;
  }

  /** The claims a named token was served with. */
  claimsOf(name: string): unknown {
    return decodeClaims(this.#encode(name));
  }

  /** Match one sent value, capturing what the matcher asks to. */
  match(actual: unknown, matcher: Json, where: string): void {
    if (isRule(matcher)) {
      if (matcher["absent"] === true) {
        if (actual !== undefined) {
          this.problems.push(`${where}: sent, but the case says it is not`);
        }

        return;
      }

      if (typeof actual !== "string") {
        this.problems.push(`${where}: not sent`);

        return;
      }

      const pattern = matcher["pattern"];

      if (typeof pattern === "string" && !new RegExp(pattern).test(actual)) {
        this.problems.push(`${where}: ${actual} does not match ${pattern}`);
      }

      const challenge = matcher["verifies_challenge"];

      if (
        typeof challenge === "string" &&
        s256(actual) !== this.#captured.get(challenge)
      ) {
        this.problems.push(`${where}: not the verifier of ${challenge}`);
      }

      const capture = matcher["capture"];

      if (typeof capture === "string") {
        this.#captured.set(capture, actual);
      }

      return;
    }

    if (isObject(matcher) && !isReference(matcher)) {
      if (!isObject(actual)) {
        this.problems.push(`${where}: expected an object`);

        return;
      }

      for (const [key, inner] of Object.entries(matcher)) {
        this.match(actual[key], inner, `${where}.${key}`);
      }

      return;
    }

    if (Array.isArray(matcher)) {
      if (!Array.isArray(actual) || actual.length !== matcher.length) {
        this.problems.push(`${where}: expected ${matcher.length} entries`);

        return;
      }

      matcher.forEach((inner, index) =>
        this.match(actual[index], inner, `${where}[${index}]`),
      );

      return;
    }

    const expected = this.resolve(matcher);

    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      this.problems.push(
        `${where}: sent ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
      );
    }
  }

  /** Match a query, a parameter at a time: one not sent is `undefined`. */
  matchQuery(
    params: URLSearchParams,
    matcher: JsonObject,
    where: string,
  ): void {
    for (const [key, inner] of Object.entries(matcher)) {
      this.match(params.get(key) ?? undefined, inner, `${where}.${key}`);
    }
  }

  #makeClient(): CanopyBrowserClient {
    const config = this.#case.client;
    const options: CanopyBrowserClientOptions = {
      issuer: config.issuer,
      clientId: config.client_id,
      redirectUri: config.redirect_uri,
      storage: this.#store,
      navigate: (url) => {
        this.navigations.push(url);
      },
      replaceUrl: () => undefined,
      fetch: (input, init) => this.#fetch(input, init),
      now: () => this.#now,
      onSessionEnd: (error) => {
        this.ended.push(error);
      },
    };

    if (config.post_logout_redirect_uri !== undefined) {
      options.postLogoutRedirectUri = config.post_logout_redirect_uri;
    }

    if (config.scopes !== undefined) {
      options.scopes = config.scopes;
    }

    return createCanopyBrowserClient(options);
  }

  #encode(name: string): string {
    const known = this.#encoded.get(name);

    if (known !== undefined) {
      return known;
    }

    const claims = this.#case.tokens?.[name]?.claims ?? {};
    const token = [
      base64Url(
        JSON.stringify({ alg: "RS256", typ: "JWT", kid: "conformance" }),
      ),
      base64Url(JSON.stringify(this.resolve(claims, true))),
      base64Url("conformance-signature"),
    ].join(".");

    this.#encoded.set(name, token);

    return token;
  }

  #answer(canned: Canned): Promise<Response> {
    if (canned.network_error) {
      return Promise.reject(new TypeError("fetch failed"));
    }

    if (canned.text !== undefined) {
      return Promise.resolve(
        new Response(canned.text, {
          status: canned.status ?? 200,
          headers: canned.headers ?? {},
        }),
      );
    }

    const body = this.resolve(canned.body);

    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status: canned.status ?? 200,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(canned.headers ?? {}),
        },
      }),
    );
  }

  #fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const method = init?.method ?? "GET";
    const discovery = `${this.#case.client.issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;

    if (method === "GET" && url.href === discovery) {
      return this.#answer(this.#case.discovery);
    }

    if (this.#setupAnswer) {
      return this.#answer(this.#setupAnswer);
    }

    const exchange = this.#pending.shift();
    const where = `${method} ${url.origin}${url.pathname}`;

    if (!exchange) {
      this.problems.push(
        `${where}: requested, but the case lists no request here`,
      );

      return Promise.reject(new TypeError("unexpected request"));
    }

    const expected = exchange.request;

    if (
      method !== expected.method ||
      `${url.origin}${url.pathname}` !== expected.url
    ) {
      this.problems.push(
        `${where}: requested, but the case expects ${expected.method} ${expected.url}`,
      );
    }

    this.matchQuery(url.searchParams, expected.query ?? {}, `${where} query`);

    if (expected.form) {
      const form =
        init?.body instanceof URLSearchParams
          ? init.body
          : new URLSearchParams();

      this.matchQuery(form, expected.form, `${where} form`);
    }

    if (expected.json !== undefined) {
      const sent: unknown =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

      this.match(sent, expected.json, `${where} json`);
    }

    const headers = new Headers(init?.headers);

    for (const [name, inner] of Object.entries(expected.headers ?? {})) {
      this.match(
        headers.get(name) ?? undefined,
        inner,
        `${where} header ${name}`,
      );
    }

    return this.#answer(exchange.response);
  }
}

/** Make one call through the client, as the case names it. */
async function run(
  client: CanopyBrowserClient,
  call: Call,
  replay: Replay,
): Promise<Json | undefined> {
  const input = replay.resolve(call) as JsonObject;
  const nodeOf = (value: Json | undefined) =>
    typeof value === "string" ? { nodeId: value } : {};
  const withQuery = () => {
    const url = new URL(input["url"] as string);

    for (const [key, value] of Object.entries(
      (input["query"] as JsonObject | undefined) ?? {},
    )) {
      url.searchParams.set(
        key,
        typeof value === "string" ? value : JSON.stringify(value),
      );
    }

    return url.toString();
  };

  switch (call.name) {
    case "sign_in": {
      const options: Parameters<CanopyBrowserClient["signIn"]>[0] = {};

      if (input["prompt"] === "login" || input["prompt"] === "none") {
        options.prompt = input["prompt"];
      }

      if (typeof input["organization"] === "string") {
        options.organization = input["organization"];
      }

      if (typeof input["login_hint"] === "string") {
        options.loginHint = input["login_hint"];
      }

      if (typeof input["ui_locales"] === "string") {
        options.uiLocales = input["ui_locales"];
      }

      if (typeof input["return_to"] === "string") {
        options.returnTo = input["return_to"];
      }

      await client.signIn(options);

      return undefined;
    }

    case "handle_redirect":
      return signInResultOf(await client.handleRedirect(withQuery()));

    case "start":
      return signInResultOf(
        await client.start(
          typeof input["resume"] === "boolean"
            ? { url: withQuery(), resume: input["resume"] }
            : { url: withQuery() },
        ),
      );

    case "get_access_token":
      return await client.getAccessToken();

    case "refresh":
      await client.refresh();

      return undefined;

    case "check_permission":
      return await client.checkPermission(
        input["permission"] as string,
        nodeOf(input["node_id"]),
      );

    case "check_permissions":
      return await client.checkPermissions(
        (input["checks"] as JsonObject[]).map((check) => ({
          permission: check["permission"] as string,
          ...nodeOf(check["node_id"]),
        })),
      );

    case "permission_state": {
      const state = client.getPermissionState(
        input["permission"] as string,
        nodeOf(input["node_id"]),
      );

      return state.status === "error"
        ? { status: state.status, error: errorOf(state.error) }
        : state;
    }

    case "list_permissions":
      return await client.listPermissions();

    case "list_organizations":
      return (await client.listOrganizations()) as unknown as Json;

    case "organizations_state": {
      const state = client.getOrganizationsState();

      return state.status === "error"
        ? { status: state.status, error: errorOf(state.error) }
        : (state as unknown as Json);
    }

    case "sign_out":
      await client.signOut();

      return undefined;

    default:
      throw new Error(`The replay does not know the call ${call.name}.`);
  }
}

type Settled = { result: Json | undefined } | { error: JsonObject };

async function settle(promise: Promise<Json | undefined>): Promise<Settled> {
  try {
    return { result: await promise };
  } catch (caught) {
    return { error: errorOf(caught) };
  }
}

/** What a call did, against what the case says it does. */
function checkCall(
  replay: Replay,
  settled: Settled,
  expect: Expect,
  label: string,
): void {
  if (expect.error !== undefined) {
    expectEqual(
      label,
      "error" in settled ? asExpected(settled.error, expect.error) : settled,
      expect.error,
    );

    return;
  }

  const expected = replay.resolve(expect.result);
  const actual =
    "error" in settled
      ? settled
      : expected === undefined
        ? undefined
        : narrowResult(settled.result, expected);

  expectEqual(label, actual, expected);
}

function expectEqual(label: string, actual: unknown, expected: unknown): void {
  expect({ at: label, value: actual }).toEqual({ at: label, value: expected });
}

/** What a step left behind: the session, its reported ends and any navigation. */
function checkEffects(
  replay: Replay,
  effects: Expect | undefined,
  navigatedFrom: number,
  endedFrom: number,
  label: string,
): void {
  const navigations = replay.navigations.slice(navigatedFrom);

  if (effects?.navigation) {
    expectEqual(`${label} navigations`, navigations.length, 1);

    const url = new URL(navigations[0] ?? "about:blank");

    expectEqual(
      `${label} navigation`,
      `${url.origin}${url.pathname}`,
      effects.navigation.url,
    );
    replay.matchQuery(
      url.searchParams,
      effects.navigation.query ?? {},
      `${label} navigation query`,
    );
  } else {
    expectEqual(`${label} navigations`, navigations, []);
  }

  const ended = replay.ended.slice(endedFrom).map(errorOf);
  const expectedEnded = effects?.session_ended ?? [];

  expectEqual(
    `${label} session ended`,
    ended.map((error, index) => asExpected(error, expectedEnded[index] ?? {})),
    expectedEnded,
  );

  const session = effects?.session;

  if (!session) {
    return;
  }

  const snapshot = replay.client.getSnapshot();
  const actual: Record<string, unknown> = {
    signed_in: replay.client.isSignedIn(),
    status: snapshot.status,
    error:
      snapshot.error === null
        ? null
        : asExpected(errorOf(snapshot.error), session["error"] ?? {}),
    id_token: replay.client.getClaims(),
    access_token: replay.client.getAccessTokenClaims(),
  };
  const expected: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(session)) {
    expected[key] =
      key === "id_token" || key === "access_token"
        ? replay.claimsOf(value as string)
        : value;
  }

  expectEqual(
    `${label} session`,
    Object.fromEntries(Object.keys(expected).map((key) => [key, actual[key]])),
    expected,
  );
}

async function replayCase(testCase: SessionCase): Promise<void> {
  const replay = new Replay(testCase);

  if (testCase.session) {
    await replay.establish(testCase.session.token_response);
    replay.navigations.length = 0;
  }

  for (const [index, step] of testCase.steps.entries()) {
    const label = `step ${index}`;

    if (step.advance_clock_seconds !== undefined) {
      replay.advance(step.advance_clock_seconds);
      continue;
    }

    if (step.reload) {
      replay.reload();
      continue;
    }

    const navigatedFrom = replay.navigations.length;
    const endedFrom = replay.ended.length;
    const client = replay.client;

    replay.expectExchanges(step.exchanges ?? []);

    // Started in order, each before any response is delivered: the
    // transport answers only once the calls have all been made.
    const calls = step.together ?? [
      { call: step.call as Call, expect: step.expect ?? {} },
    ];
    const settled = await Promise.all(
      calls.map(({ call }) => settle(run(client, call, replay))),
    );

    calls.forEach(({ call, expect: outcome }, at) => {
      checkCall(
        replay,
        settled[at] as Settled,
        outcome,
        `${label} ${call.name}${calls.length > 1 ? ` #${at}` : ""}`,
      );
    });

    expectEqual(`${label} requests`, replay.unmadeExchanges(), []);
    checkEffects(replay, step.expect, navigatedFrom, endedFrom, label);
    expectEqual(`${label} requests and navigations`, replay.problems, []);
  }
}

describe("session conformance cases", () => {
  it("are in the format this replay reads", () => {
    expect(BUNDLE.version).toBe(VERSION);
    expect(BUNDLE.cases.length).toBeGreaterThan(0);
  });

  it("require only capabilities this replay knows", () => {
    const unknown = BUNDLE.cases.flatMap((testCase) =>
      (testCase.requires ?? [])
        .filter((name) => !KNOWN_CAPABILITIES.has(name))
        .map((name) => `${testCase.name}: ${name}`),
    );

    expect(unknown).toEqual([]);
  });

  for (const testCase of BUNDLE.cases) {
    const lacking = (testCase.requires ?? []).some(
      (name) => !CAPABILITIES.has(name),
    );

    (lacking ? it.skip : it)(testCase.name, async () => {
      await replayCase(testCase);
    });
  }
});
