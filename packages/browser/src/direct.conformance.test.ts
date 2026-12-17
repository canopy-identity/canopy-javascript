import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import { describe, expect, it } from "vitest";

import {
  type CanopyDirectClient,
  createCanopyDirectClient,
  type DirectSignInResult,
  type EmailOptions,
  type EmbeddedFormName,
  type SignInStep,
} from "./direct.js";
import { CanopyAuthError, CanopyConnectionError } from "./errors.js";
import type { WebAuthnCredentials } from "./webauthn.js";

/**
 * Canopy's Direct API conformance cases, replayed through the real client.
 *
 * Canopy publishes the cases at `/conformance/direct.json`: what a client
 * signing a person in through the Direct API must send for each call and
 * what it must do with each answer, recorded from the API's own run. This
 * replays every case that applies to `CanopyDirectClient` with the format's
 * stand-ins and no per-case handling: a transport that checks each request
 * against the case and answers it with the recorded answer, a clock the case
 * moves, a cookie jar playing the browser's, a durable store for what the
 * client keeps across a single sign-on, and an authenticator standing in for
 * `navigator.credentials`, which answers each ceremony from the case.
 * `npm run generate` refreshes the file; `generate:check` fails when Canopy
 * has published new cases.
 *
 * The format is specified in Canopy's repository
 * (`apps/canopy-api/src/auth/conformance/types.ts`); the types here are the
 * part this replay reads.
 */

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

interface ExpectedRequest {
  method: string;
  path: string;
  query?: JsonObject;
  headers?: JsonObject;
  credentials?: true;
  cookies?: JsonObject;
  json?: Json;
}

type Answer =
  | {
      status: number;
      headers?: Record<string, string>;
      cookies?: Record<string, JsonObject>;
      body?: Json;
    }
  | { network_error: true };

interface Exchange {
  request: ExpectedRequest;
  response: Answer;
}

interface Ceremony {
  authenticator: {
    ceremony: "get" | "create";
    options: Json;
    result: { credential: JsonObject } | { refused: string };
  };
}

type Entry = Exchange | Ceremony;

interface Expect {
  result?: Json;
  error?: JsonObject;
  navigate?: { path: string; query: JsonObject };
  session?: JsonObject;
  session_ended?: JsonObject[];
}

interface Step {
  call?: { name: string; args?: JsonObject };
  exchanges?: Entry[];
  expect?: Expect;
  advance_clock_seconds?: number;
  reload?: true;
}

interface DirectCase {
  name: string;
  description: string;
  requires?: string[];
  client: { base_url: string; publishable_key: string };
  tokens?: Record<string, { claims: JsonObject }>;
  steps: Step[];
}

const BUNDLE = JSON.parse(
  readFileSync(
    new URL("./generated/direct-conformance.json", import.meta.url),
    "utf-8",
  ),
) as { version: number; cases: DirectCase[] };

/** The format version this replay understands. */
const VERSION = 2;

/** Every capability the format names, as this replay knows them. */
const KNOWN_CAPABILITIES = new Set([
  "cookie_session",
  "body_refresh_token",
  "passkey",
  "native_form",
  "web_form",
]);

/**
 * What `CanopyDirectClient` can do: it runs in a browser with a `web`
 * publishable key and sends its session calls with credentials, so the API's
 * httpOnly cookie carries the refresh token it never reads; and it runs
 * WebAuthn ceremonies through `navigator.credentials`. Its sign-in form is
 * drawn in a web page and styled with the stylesheet Canopy serves, so it is
 * a `web_form` client. It keeps no refresh token or remembered device of its
 * own, and its single sign-on returns to an https page the Environment
 * registered, so it sends no `code_challenge` or `code_verifier` and is not a
 * `body_refresh_token` client. It draws no native
 * form, so it is not a `native_form` client and never reads the theme a
 * phone form is drawn from.
 */
const CAPABILITIES = new Set(["cookie_session", "passkey", "web_form"]);

/** The replay clock's start: a whole second. */
const START = 1_800_000_000_000;

/**
 * The page the application is on when `start` is called without a single
 * sign-on return. The format names no page: any address with no return in
 * its query reads the same.
 */
const PAGE = "https://app.example.test/";

const REFERENCE_KEYS = [
  "jwt",
  "bearer",
  "served_seconds",
  "served_time",
  "captured",
];
const RULE_KEYS = ["absent", "capture", "pattern", "verifies_challenge"];

/** Headers a client may never add where the case does not name them. */
const GUARDED_HEADERS = ["authorization", "cookie", "x-api-key"];

/** How the browser reports each refusal the format names. */
const REFUSALS: Record<string, string> = {
  cancelled: "NotAllowedError",
  no_credential: "NotAllowedError",
  not_supported: "NotSupportedError",
};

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

/**
 * A header as the case compares it: exactly, except `Content-Type`, which is
 * compared by its media type alone, so a parameter the platform adds passes.
 */
function sentHeader(headers: Headers, name: string): string | undefined {
  const value = headers.get(name) ?? undefined;

  if (value === undefined || name.toLowerCase() !== "content-type") {
    return value;
  }

  return value.split(";")[0]?.trim();
}

function isCeremony(entry: Entry): entry is Ceremony {
  return "authenticator" in entry;
}

function base64Url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

function bytesOf(value: Json | undefined): ArrayBuffer {
  const bytes = Buffer.from(value as string, "base64url");

  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  );
}

function decodeClaims(token: string): unknown {
  return JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf-8"),
  );
}

/**
 * The options the client handed the browser, written back as the JSON the
 * case names: every binary value as base64url text without padding.
 */
function optionsJson(value: unknown): unknown {
  if (value instanceof ArrayBuffer) {
    return Buffer.from(value).toString("base64url");
  }

  if (ArrayBuffer.isView(value)) {
    return Buffer.from(
      value.buffer,
      value.byteOffset,
      value.byteLength,
    ).toString("base64url");
  }

  if (Array.isArray(value)) {
    return value.map(optionsJson);
  }

  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [key, optionsJson(each)]),
    );
  }

  return value;
}

/** An error as the cases write it: what kind, and what the client says of it. */
function errorOf(caught: unknown): JsonObject {
  if (caught instanceof CanopyConnectionError) {
    return { kind: "unreachable" };
  }

  if (caught instanceof CanopyAuthError) {
    if (
      caught.code === "state_mismatch" ||
      caught.code === "passkey_cancelled" ||
      caught.code === "passkey_failed"
    ) {
      return { kind: caught.code };
    }

    if (caught.code === "session_revoked") {
      return { kind: "revoked" };
    }

    const error: JsonObject = { kind: "refused", code: caught.code };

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

/** An expected error is matched as a subset: only the fields it names. */
function asExpected(actual: JsonObject, expected: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.keys(expected).map((key) => [key, actual[key] ?? null]),
  );
}

/** Where a sign-in stands, as the format names it. */
function stateOf(result: SignInStep | DirectSignInResult): Json {
  const state = ((): JsonObject => {
    switch (result.status) {
      case "signed-in":
        return {
          status: "signed_in",
          identity: { ...result.identity },
          mfa_enrollment_pending: result.mfaEnrollmentPending
            ? { grace_expires_at: result.mfaEnrollmentPending.graceExpiresAt }
            : null,
          recovery_codes: result.recoveryCodes,
          device_remembered: result.deviceRemembered,
        };

      case "mfa-required":
        return {
          status: "mfa_required",
          challenge_token: result.challengeToken,
          factors: result.factors,
          expires_at: result.expiresAt,
          identity: { ...result.identity },
        };

      case "mfa-enrollment-required":
        return {
          status: "mfa_enrollment_required",
          enrollment_token: result.enrollmentToken,
          factors: result.factors,
          totp: result.totp
            ? {
                otpauth_uri: result.totp.otpauthUri,
                manual_entry_key: result.totp.manualEntryKey,
              }
            : null,
          identity: { ...result.identity },
        };

      case "profile-completion-required":
        return {
          status: "profile_completion_required",
          completion_token: result.completionToken,
          fields: result.fields as unknown as Json[],
          expires_at: result.expiresAt,
          identity: { ...result.identity },
          recovery_codes: result.recoveryCodes,
        };

      case "verify-email":
        return { status: "verify_email", email: result.email };

      case "signed-out":
        return { status: "signed_out" };

      case "error":
        return { status: "error", error: errorOf(result.error) };

      default:
        // A status the format has no name for (a social link's `linked`)
        // is reported as it is, and matches no case.
        return { status: (result as { status: string }).status };
    }
  })();

  // No case hands the client a page to come back to, so a result that
  // carries one is not what the case expects.
  if ("returnTo" in result && result.returnTo !== undefined) {
    state["return_to"] = result.returnTo;
  }

  return state;
}

/** A call's input, its optional parts left out rather than given as `undefined`. */
function given<T>(value: { [K in keyof T]?: T[K] | undefined }): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, each]) => each !== undefined),
  ) as T;
}

type Input<M extends keyof CanopyDirectClient> = NonNullable<
  Parameters<
    CanopyDirectClient[M] extends (...args: never[]) => unknown
      ? CanopyDirectClient[M]
      : never
  >[0]
>;

interface CallDefinition {
  /** The arguments the format names for the call. */
  args: string[];
  run: (client: CanopyDirectClient, args: JsonObject) => Promise<unknown>;
}

const text = (args: JsonObject, key: string): string | undefined =>
  args[key] as string | undefined;

/** Each call the format names, made through the client's public method. */
const CALLS: Record<string, CallDefinition> = {
  sign_in_with_password: {
    args: ["email", "password", "captcha_token", "organization"],
    run: async (client, args) =>
      stateOf(
        await client.signInWithPassword(
          given<Input<"signInWithPassword">>({
            email: text(args, "email"),
            password: text(args, "password"),
            captchaToken: text(args, "captcha_token"),
            organization: text(args, "organization"),
          }),
        ),
      ),
  },
  refresh: {
    args: [],
    run: (client) => client.refresh(),
  },
  get_access_token: {
    args: [],
    run: (client) => client.getAccessToken(),
  },
  start: {
    args: ["url", "return_params"],
    run: async (client, args) => {
      if (args["url"] === undefined) {
        return stateOf(await client.start({ url: PAGE }));
      }

      const url = new URL(args["url"] as string);

      for (const [key, value] of Object.entries(
        (args["return_params"] as JsonObject | undefined) ?? {},
      )) {
        url.searchParams.append(
          key,
          typeof value === "string" ? value : JSON.stringify(value),
        );
      }

      return stateOf(await client.start({ url: url.toString() }));
    },
  },
  sign_out: {
    args: [],
    run: (client) => client.signOut(),
  },
  request_email_code: {
    args: ["email", "captcha_token", "language"],
    run: (client, args) =>
      client.requestEmailCode(
        given<Input<"requestEmailCode">>({
          email: text(args, "email"),
          captchaToken: text(args, "captcha_token"),
          language: text(args, "language"),
        }),
      ),
  },
  sign_in_with_email_code: {
    args: ["email", "code", "organization"],
    run: async (client, args) =>
      stateOf(
        await client.signInWithEmailCode(
          given<Input<"signInWithEmailCode">>({
            email: text(args, "email"),
            code: text(args, "code"),
            organization: text(args, "organization"),
          }),
        ),
      ),
  },
  sign_up: {
    args: [
      "email",
      "password",
      "first_name",
      "last_name",
      "profile",
      "captcha_token",
      "language",
    ],
    run: async (client, args) =>
      stateOf(
        await client.signUp(
          given<Input<"signUp">>({
            email: text(args, "email"),
            password: text(args, "password"),
            firstName: text(args, "first_name"),
            lastName: text(args, "last_name"),
            profile: args["profile"] as Input<"signUp">["profile"],
            captchaToken: text(args, "captcha_token"),
            language: text(args, "language"),
          }),
        ),
      ),
  },
  verify_email: {
    args: ["token"],
    run: (client, args) => client.verifyEmail(args["token"] as string),
  },
  verify_email_code: {
    args: ["email", "code"],
    run: (client, args) =>
      client.verifyEmailCode(
        given<Input<"verifyEmailCode">>({
          email: text(args, "email"),
          code: text(args, "code"),
        }),
      ),
  },
  resend_verification_email: {
    args: ["email", "language"],
    run: (client, args) =>
      client.resendVerificationEmail(
        args["email"] as string,
        given<EmailOptions>({ language: text(args, "language") }),
      ),
  },
  resend_verification_link: {
    args: ["token", "language"],
    run: (client, args) =>
      client.resendVerificationLink(
        args["token"] as string,
        given<EmailOptions>({ language: text(args, "language") }),
      ),
  },
  verify_mfa_code: {
    args: ["challenge_token", "factor", "code", "remember_device"],
    run: async (client, args) =>
      stateOf(
        await client.verifyMfaCode(
          given<Input<"verifyMfaCode">>({
            challengeToken: text(args, "challenge_token"),
            factor: args["factor"] as Input<"verifyMfaCode">["factor"],
            code: text(args, "code"),
            rememberDevice: args["remember_device"] as boolean | undefined,
          }),
        ),
      ),
  },
  send_mfa_email_code: {
    args: ["challenge_token", "language"],
    run: (client, args) =>
      client.sendMfaEmailCode(
        args["challenge_token"] as string,
        given<EmailOptions>({ language: text(args, "language") }),
      ),
  },
  verify_mfa_webauthn: {
    args: ["challenge_token", "remember_device"],
    run: async (client, args) =>
      stateOf(
        await client.verifyMfaWebAuthn(
          given<Input<"verifyMfaWebAuthn">>({
            challengeToken: text(args, "challenge_token"),
            rememberDevice: args["remember_device"] as boolean | undefined,
          }),
        ),
      ),
  },
  enroll_totp: {
    args: ["enrollment_token", "code", "label"],
    run: async (client, args) =>
      stateOf(
        await client.enrollTotp(
          given<Input<"enrollTotp">>({
            enrollmentToken: text(args, "enrollment_token"),
            code: text(args, "code"),
            label: text(args, "label"),
          }),
        ),
      ),
  },
  enroll_webauthn: {
    args: ["enrollment_token", "label"],
    run: async (client, args) =>
      stateOf(
        await client.enrollWebAuthn(
          given<Input<"enrollWebAuthn">>({
            enrollmentToken: text(args, "enrollment_token"),
            label: text(args, "label"),
          }),
        ),
      ),
  },
  complete_profile: {
    args: ["completion_token", "first_name", "last_name", "profile"],
    run: async (client, args) =>
      stateOf(
        await client.completeProfile(
          given<Input<"completeProfile">>({
            completionToken: text(args, "completion_token"),
            firstName: text(args, "first_name"),
            lastName: text(args, "last_name"),
            profile: args["profile"] as Input<"completeProfile">["profile"],
          }),
        ),
      ),
  },
  request_password_reset: {
    args: ["email", "language"],
    run: (client, args) =>
      client.requestPasswordReset(
        args["email"] as string,
        given<EmailOptions>({ language: text(args, "language") }),
      ),
  },
  request_password_reset_code: {
    args: ["email", "language"],
    run: (client, args) =>
      client.requestPasswordResetCode(
        args["email"] as string,
        given<EmailOptions>({ language: text(args, "language") }),
      ),
  },
  reset_password: {
    args: ["token", "password"],
    run: (client, args) =>
      client.resetPassword(
        given<Input<"resetPassword">>({
          token: text(args, "token"),
          password: text(args, "password"),
        }),
      ),
  },
  reset_password_with_code: {
    args: ["email", "code", "password"],
    run: (client, args) =>
      client.resetPasswordWithCode(
        given<Input<"resetPasswordWithCode">>({
          email: text(args, "email"),
          code: text(args, "code"),
          password: text(args, "password"),
        }),
      ),
  },
  switch_organization: {
    args: ["organization_id"],
    run: async (client, args) =>
      stateOf(
        await client.switchOrganization(args["organization_id"] as string),
      ),
  },
  revoke_all_sessions: {
    args: [],
    run: (client) => client.revokeAllSessions(),
  },
  revoke_all_trusted_devices: {
    args: [],
    run: (client) => client.revokeAllTrustedDevices(),
  },
  get_invitation: {
    args: ["token"],
    run: (client, args) => client.getInvitation(args["token"] as string),
  },
  accept_invitation: {
    args: [
      "token",
      "first_name",
      "last_name",
      "profile",
      "password",
      "language",
    ],
    run: (client, args) =>
      client.acceptInvitation(
        given<Input<"acceptInvitation">>({
          token: text(args, "token"),
          firstName: text(args, "first_name"),
          lastName: text(args, "last_name"),
          profile: args["profile"] as Input<"acceptInvitation">["profile"],
          password: text(args, "password"),
          language: text(args, "language"),
        }),
      ),
  },
  get_config: {
    args: [],
    run: (client) => client.getConfig(),
  },
  get_text: {
    args: ["language", "form"],
    run: (client, args) =>
      client.getText(
        text(args, "language"),
        given<{ form: EmbeddedFormName }>({
          form: args["form"] as EmbeddedFormName | undefined,
        }),
      ),
  },
  get_css: {
    args: [],
    run: (client) => client.getCss(),
  },
  resolve_sso: {
    args: ["email"],
    run: (client, args) => client.resolveSso(args["email"] as string),
  },
  sign_in_with_sso: {
    args: ["connection_id", "type", "return_url", "organization", "language"],
    run: (client, args) => {
      client.signInWithSso(
        given<Input<"signInWithSso">>({
          connectionId: text(args, "connection_id"),
          type: args["type"] as "saml" | "oidc",
          returnUrl: text(args, "return_url"),
          organization: text(args, "organization"),
          language: text(args, "language"),
        }),
      );

      return Promise.resolve(undefined);
    },
  },
  sign_in_with_sso_recovery_code: {
    args: ["email", "code"],
    run: async (client, args) =>
      stateOf(
        await client.signInWithSsoRecoveryCode(
          given<Input<"signInWithSsoRecoveryCode">>({
            email: text(args, "email"),
            code: text(args, "code"),
          }),
        ),
      ),
  },
  sign_in_with_passkey: {
    args: ["organization"],
    run: async (client, args) =>
      stateOf(
        await client.signInWithPasskey(
          given<{ organization: string }>({
            organization: text(args, "organization"),
          }),
        ),
      ),
  },
};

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
  readonly #case: DirectCase;
  readonly #store = new MemoryStorage();
  readonly #jar = new Map<string, { value: string; path: string }>();
  readonly #captured = new Map<string, string>();
  readonly #encoded = new Map<string, string>();
  readonly #authenticator: WebAuthnCredentials = {
    get: (options) => this.#ceremony("get", options),
    create: (options) => this.#ceremony("create", options),
  };

  #now = START;
  #pending: Entry[] = [];

  readonly navigations: string[] = [];
  readonly ended: CanopyAuthError[] = [];
  readonly problems: string[] = [];
  client: CanopyDirectClient;

  constructor(testCase: DirectCase) {
    this.#case = testCase;
    this.client = this.#makeClient();
  }

  /**
   * The application starts again: a new client over the same transport,
   * clock, jar and durable store.
   */
  reload(): void {
    this.client = this.#makeClient();
  }

  advance(seconds: number): void {
    this.#now += seconds * 1000;
  }

  expectEntries(entries: Entry[]): void {
    this.#pending = [...entries];
  }

  /** Any request or ceremony the step listed and the client never made. */
  unmade(): string[] {
    const left = this.#pending.map((entry) =>
      isCeremony(entry)
        ? `not run: the authenticator's ${entry.authenticator.ceremony} ceremony`
        : `not requested: ${entry.request.method} ${entry.request.path}`,
    );

    this.#pending = [];

    return left;
  }

  /** A value with every reference resolved. */
  resolve(value: Json | undefined): Json | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (isReference(value)) {
      const [kind, name] = Object.entries(value as JsonObject)[0] as [
        string,
        Json,
      ];

      switch (kind) {
        case "jwt":
          return this.#encode(name as string);

        case "bearer":
          return `Bearer ${this.#encode(name as string)}`;

        case "served_seconds":
          return Math.floor(this.#now / 1000) + (name as number);

        case "served_time":
          return new Date(this.#now + (name as number) * 1000).toISOString();

        default: {
          const captured = this.#captured.get(name as string);

          if (captured === undefined) {
            this.problems.push(
              `nothing was captured as ${JSON.stringify(name)}`,
            );
          }

          return captured ?? null;
        }
      }
    }

    if (Array.isArray(value)) {
      return value.map((each) => this.resolve(each) as Json);
    }

    if (isObject(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([key, each]) => [
          key,
          this.resolve(each) as Json,
        ]),
      );
    }

    return value;
  }

  /** The claims of the token a `{ "jwt": name }` reference names. */
  claimsOf(reference: Json): unknown {
    return decodeClaims(this.resolve(reference) as string);
  }

  /**
   * Match one sent value as a whole, capturing what the matcher asks to:
   * an object may hold no key the matcher does not name. A rule stands only
   * where a sent request or navigation is matched; elsewhere (the options a
   * client hands the authenticator) an object is a literal, whatever its
   * keys.
   */
  match(actual: unknown, matcher: Json, where: string, rules = true): void {
    if (rules && isRule(matcher)) {
      if (matcher["absent"] === true) {
        if (actual !== undefined) {
          this.problems.push(
            `${where}: sent ${JSON.stringify(actual)}, but the case says it is not sent`,
          );
        }

        return;
      }

      // A rule stands in place of a string, number or boolean, and reads
      // the value as its text.
      const text =
        typeof actual === "number" || typeof actual === "boolean"
          ? String(actual)
          : actual;

      if (typeof text !== "string" || text === "") {
        this.problems.push(`${where}: not sent`);

        return;
      }

      const pattern = matcher["pattern"];

      if (typeof pattern === "string" && !new RegExp(pattern).test(text)) {
        this.problems.push(`${where}: ${text} does not match ${pattern}`);
      }

      const challenge = matcher["verifies_challenge"];

      if (typeof challenge === "string") {
        const expected = this.#captured.get(challenge);

        if (expected === undefined) {
          this.problems.push(
            `${where}: nothing was captured as ${JSON.stringify(challenge)}`,
          );
        } else if (
          createHash("sha256").update(text, "ascii").digest("base64url") !==
          expected
        ) {
          this.problems.push(
            `${where}: ${text} is not the verifier for the challenge captured as ${JSON.stringify(challenge)}`,
          );
        }
      }

      const capture = matcher["capture"];

      if (typeof capture === "string") {
        this.#captured.set(capture, text);
      }

      return;
    }

    if (isObject(matcher) && !isReference(matcher)) {
      if (!isObject(actual)) {
        this.problems.push(
          `${where}: sent ${JSON.stringify(actual)}, expected an object`,
        );

        return;
      }

      for (const key of Object.keys(actual)) {
        if (!(key in matcher)) {
          this.problems.push(
            `${where}.${key}: sent ${JSON.stringify(actual[key])}, which the case does not name`,
          );
        }
      }

      for (const [key, inner] of Object.entries(matcher)) {
        this.match(actual[key], inner, `${where}.${key}`, rules);
      }

      return;
    }

    if (Array.isArray(matcher)) {
      if (!Array.isArray(actual) || actual.length !== matcher.length) {
        this.problems.push(
          `${where}: sent ${JSON.stringify(actual)}, expected ${matcher.length} entries`,
        );

        return;
      }

      matcher.forEach((inner, index) =>
        this.match(actual[index], inner, `${where}[${index}]`, rules),
      );

      return;
    }

    const expected = this.resolve(matcher);

    if (!isDeepStrictEqual(actual, expected)) {
      this.problems.push(
        `${where}: sent ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
      );
    }
  }

  /** Match a query as a whole, its parameters in any order. */
  matchQuery(
    params: URLSearchParams,
    matcher: JsonObject,
    where: string,
  ): void {
    const sent: Record<string, string> = {};

    for (const [key, value] of params) {
      if (key in sent) {
        this.problems.push(`${where}.${key}: sent more than once`);
      }

      sent[key] = value;
    }

    this.match(sent, matcher, where);
  }

  #makeClient(): CanopyDirectClient {
    return createCanopyDirectClient({
      publishableKey: this.#case.client.publishable_key,
      baseUrl: this.#case.client.base_url,
      storage: this.#store,
      navigate: (url) => {
        this.navigations.push(url);
      },
      replaceUrl: () => undefined,
      webAuthn: this.#authenticator,
      fetch: (input, init) => this.#fetch(input, init),
      now: () => this.#now,
      onSessionEnd: (error) => {
        this.ended.push(error);
      },
    });
  }

  /**
   * A token is encoded once, the first time the case refers to it, so its
   * times are the clock's at that step.
   */
  #encode(name: string): string {
    const known = this.#encoded.get(name);

    if (known !== undefined) {
      return known;
    }

    const spec = this.#case.tokens?.[name];

    if (!spec) {
      throw new Error(`The case names no token ${name}.`);
    }

    const token = [
      base64Url(
        JSON.stringify({ alg: "RS256", typ: "JWT", kid: "conformance" }),
      ),
      base64Url(JSON.stringify(this.resolve(spec.claims))),
      base64Url("conformance-signature"),
    ].join(".");

    this.#encoded.set(name, token);

    return token;
  }

  /** The next entry the step lists, which must be what the client did. */
  #next(what: string): Entry | undefined {
    const entry = this.#pending.shift();

    if (!entry) {
      this.problems.push(`${what}: made, but the case lists nothing more here`);
    }

    return entry;
  }

  /**
   * The platform's authenticator: it checks the options the client handed
   * it against the case's, then answers the case's credential, or refuses
   * as the browser does.
   */
  #ceremony(
    kind: "get" | "create",
    options: CredentialRequestOptions | CredentialCreationOptions | undefined,
  ): Promise<Credential | null> {
    const where = `the authenticator's ${kind} ceremony`;
    const entry = this.#next(where);

    if (!entry || !isCeremony(entry)) {
      if (entry) {
        this.problems.push(
          `${where}: run, but the case expects ${entry.request.method} ${entry.request.path} here`,
        );
      }

      return Promise.reject(
        new DOMException("unexpected", "NotSupportedError"),
      );
    }

    const expected = entry.authenticator;

    if (expected.ceremony !== kind) {
      this.problems.push(
        `${where}: run, but the case expects a ${expected.ceremony} ceremony here`,
      );
    }

    const { publicKey, ...rest } = (options ?? {}) as {
      publicKey?: unknown;
    };

    this.match(rest, {}, `${where} call`, false);
    this.match(
      optionsJson(publicKey),
      expected.options,
      `${where} options`,
      false,
    );

    const result = expected.result;

    if ("refused" in result) {
      const name = REFUSALS[result.refused];

      if (!name) {
        throw new Error(`The format names no refusal ${result.refused}.`);
      }

      return Promise.reject(new DOMException(result.refused, name));
    }

    return Promise.resolve(
      credentialOf(kind, this.resolve(result.credential) as JsonObject),
    );
  }

  #answer(answer: Answer, withCredentials: boolean): Promise<Response> {
    if ("network_error" in answer) {
      return Promise.reject(new TypeError("fetch failed"));
    }

    // The browser keeps what the answer sets, and the client never sees it.
    // It applies an answer's cookies only to a request sent with
    // credentials: one sent without them changes nothing in the jar.
    const cookies = withCredentials ? (answer.cookies ?? {}) : {};

    for (const [name, cookie] of Object.entries(cookies)) {
      if (cookie["cleared"] === true) {
        this.#jar.delete(name);
      } else {
        this.#jar.set(name, {
          value: cookie["value"] as string,
          path: cookie["path"] as string,
        });
      }
    }

    const body = this.resolve(answer.body);
    const empty = body === undefined || [204, 304].includes(answer.status);

    return Promise.resolve(
      new Response(empty ? null : JSON.stringify(body), {
        status: answer.status,
        headers: {
          ...(empty ? {} : { "content-type": "application/json" }),
          ...(answer.headers ?? {}),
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
    const where = `${method} ${url.pathname}`;
    const entry = this.#next(where);

    if (!entry || isCeremony(entry)) {
      if (entry) {
        this.problems.push(
          `${where}: requested, but the case expects the authenticator's ${entry.authenticator.ceremony} ceremony here`,
        );
      }

      return Promise.reject(new TypeError("unexpected request"));
    }

    const expected = entry.request;
    const base = this.#case.client.base_url;

    if (
      method !== expected.method ||
      `${url.origin}${url.pathname}` !== `${base}${expected.path}`
    ) {
      this.problems.push(
        `${where}: requested at ${url.origin}${url.pathname}, but the case expects ${expected.method} ${base}${expected.path}`,
      );
    }

    this.matchQuery(url.searchParams, expected.query ?? {}, `${where} query`);

    const headers = new Headers(init?.headers);

    for (const name of GUARDED_HEADERS) {
      const named = Object.keys(expected.headers ?? {}).some(
        (each) => each.toLowerCase() === name,
      );

      if (!named && headers.has(name)) {
        this.problems.push(
          `${where}: sent the header ${name}, which the case does not name`,
        );
      }
    }

    for (const [name, inner] of Object.entries(expected.headers ?? {})) {
      this.match(sentHeader(headers, name), inner, `${where} header ${name}`);
    }

    const withCredentials = init?.credentials === "include";

    if (withCredentials !== (expected.credentials === true)) {
      this.problems.push(
        expected.credentials
          ? `${where}: sent without credentials, but the case sends it with them`
          : `${where}: sent with credentials, but the case sends it without them`,
      );
    }

    // The jar's cookies go only with a request sent with credentials, and
    // only those whose path the request's starts with.
    const attached: Record<string, string> = {};

    if (withCredentials) {
      for (const [name, cookie] of this.#jar) {
        if (url.pathname.startsWith(cookie.path)) {
          attached[name] = cookie.value;
        }
      }
    }

    this.match(attached, expected.cookies ?? {}, `${where} cookies`);

    const sent = init?.body;

    if (expected.json === undefined) {
      if (sent !== undefined && sent !== null) {
        this.problems.push(`${where}: sent a body, but the case sends none`);
      }
    } else if (typeof sent !== "string") {
      this.problems.push(`${where}: sent no JSON body`);
    } else {
      this.match(JSON.parse(sent), expected.json, `${where} json`);
    }

    return this.#answer(entry.response, withCredentials);
  }
}

/**
 * The credential the browser hands back: a `PublicKeyCredential` whose
 * binary values are the case's base64url text decoded, so the client's own
 * encoding is what reaches the next request. An accessor the credential
 * carries no value for is left off, as an older browser leaves it.
 */
function credentialOf(kind: "get" | "create", json: JsonObject): Credential {
  const response = json["response"] as JsonObject;

  return {
    id: json["id"] as string,
    type: json["type"] as string,
    rawId: bytesOf(json["rawId"]),
    authenticatorAttachment:
      (json["authenticatorAttachment"] as string | undefined) ?? null,
    getClientExtensionResults: () => json["clientExtensionResults"] ?? {},
    response:
      kind === "get"
        ? {
            clientDataJSON: bytesOf(response["clientDataJSON"]),
            authenticatorData: bytesOf(response["authenticatorData"]),
            signature: bytesOf(response["signature"]),
            userHandle:
              response["userHandle"] === undefined
                ? null
                : bytesOf(response["userHandle"]),
          }
        : {
            clientDataJSON: bytesOf(response["clientDataJSON"]),
            attestationObject: bytesOf(response["attestationObject"]),
            ...(response["transports"] === undefined
              ? {}
              : { getTransports: () => response["transports"] }),
            ...(response["publicKeyAlgorithm"] === undefined
              ? {}
              : {
                  getPublicKeyAlgorithm: () => response["publicKeyAlgorithm"],
                }),
            ...(response["publicKey"] === undefined
              ? {}
              : { getPublicKey: () => bytesOf(response["publicKey"]) }),
            ...(response["authenticatorData"] === undefined
              ? {}
              : {
                  getAuthenticatorData: () =>
                    bytesOf(response["authenticatorData"]),
                }),
          },
  } as unknown as Credential;
}

type Settled = { result: unknown } | { error: JsonObject };

async function settle(promise: Promise<unknown>): Promise<Settled> {
  try {
    return { result: await promise };
  } catch (caught) {
    return { error: errorOf(caught) };
  }
}

function expectEqual(label: string, actual: unknown, expected: unknown): void {
  expect({ at: label, value: actual }).toEqual({ at: label, value: expected });
}

/** What the call did, against what the case says it does. */
function checkCall(
  replay: Replay,
  settled: Settled,
  outcome: Expect,
  label: string,
): void {
  if (outcome.error !== undefined) {
    expectEqual(
      `${label} error`,
      "error" in settled ? asExpected(settled.error, outcome.error) : settled,
      outcome.error,
    );

    return;
  }

  if ("error" in settled) {
    expectEqual(`${label} error`, settled.error, undefined);

    return;
  }

  if (!("result" in outcome)) {
    return;
  }

  const expected = replay.resolve(outcome.result);
  const actual = settled.result;

  // A state's `error` is matched as a subset, as every expected error is.
  const narrowed =
    isObject(actual) && isObject(actual["error"]) && isObject(expected)
      ? {
          ...actual,
          error: asExpected(
            actual["error"],
            (expected["error"] as JsonObject | undefined) ?? {},
          ),
        }
      : actual;

  expectEqual(`${label} result`, narrowed, expected);
}

/** What the step left behind: any navigation, reported ends and the session. */
function checkEffects(
  replay: Replay,
  outcome: Expect,
  navigatedFrom: number,
  endedFrom: number,
  label: string,
  base: string,
): void {
  const navigations = replay.navigations.slice(navigatedFrom);

  if (outcome.navigate) {
    expectEqual(`${label} navigations`, navigations.length, 1);

    const url = new URL(navigations[0] ?? "about:blank");

    expectEqual(
      `${label} navigation`,
      `${url.origin}${url.pathname}`,
      `${base}${outcome.navigate.path}`,
    );
    replay.matchQuery(
      url.searchParams,
      outcome.navigate.query,
      `${label} navigation query`,
    );
  } else {
    expectEqual(`${label} navigations`, navigations, []);
  }

  const ended = replay.ended.slice(endedFrom).map(errorOf);
  const expectedEnded = outcome.session_ended ?? [];

  expectEqual(
    `${label} session ended`,
    ended.map((error, index) => asExpected(error, expectedEnded[index] ?? {})),
    expectedEnded,
  );

  const session = outcome.session;

  if (!session) {
    return;
  }

  const client = replay.client;
  const claims = client.getAccessTokenClaims();
  const actual: Record<string, unknown> = {
    // The client says `loading` until a restore settles; nobody is signed
    // in then, which is what the format's `signed_out` names.
    status: client.isSignedIn() ? "signed_in" : "signed_out",
    identity: client.getIdentity(),
    // The access token is compared by the claims the client read from it:
    // a token encodes its claims, so two tokens differ exactly when they do.
    access_token: claims,
    // The refresh token is in the jar, never in the client, and so is the
    // remembered device's cookie.
    refresh_token: null,
    trusted_device_token: null,
  };
  const expected: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(session)) {
    expected[key] =
      key === "access_token" && value !== null ? replay.claimsOf(value) : value;
  }

  expectEqual(
    `${label} session`,
    Object.fromEntries(Object.keys(expected).map((key) => [key, actual[key]])),
    expected,
  );
}

async function replayCase(testCase: DirectCase): Promise<void> {
  const replay = new Replay(testCase);

  for (const [index, step] of testCase.steps.entries()) {
    if (step.advance_clock_seconds !== undefined) {
      replay.advance(step.advance_clock_seconds);
      continue;
    }

    if (step.reload) {
      replay.reload();
      continue;
    }

    if (!step.call) {
      throw new Error(`step ${index} is not a step this replay knows`);
    }

    const label = `step ${index} ${step.call.name}`;
    const definition = CALLS[step.call.name];

    if (!definition) {
      throw new Error(`${label}: the replay does not know the call`);
    }

    const args = (replay.resolve(step.call.args ?? {}) ?? {}) as JsonObject;
    const unknownArgs = Object.keys(args).filter(
      (key) => !definition.args.includes(key),
    );

    expectEqual(`${label} arguments the replay does not know`, unknownArgs, []);

    const navigatedFrom = replay.navigations.length;
    const endedFrom = replay.ended.length;
    const outcome = step.expect ?? {};

    replay.expectEntries(step.exchanges ?? []);

    const settled = await settle(definition.run(replay.client, args));

    replay.problems.push(...replay.unmade());
    expectEqual(`${label} requests and ceremonies`, replay.problems, []);
    checkCall(replay, settled, outcome, label);
    checkEffects(
      replay,
      outcome,
      navigatedFrom,
      endedFrom,
      label,
      testCase.client.base_url,
    );
    expectEqual(`${label} navigation query`, replay.problems, []);
  }
}

function lackingOf(testCase: DirectCase): string[] {
  return (testCase.requires ?? []).filter((name) => !CAPABILITIES.has(name));
}

describe("Direct API conformance cases", () => {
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

  // A skipped case may make a call only a client with the capability it
  // requires has, such as `get_theme` for a `native_form` client, so only
  // the cases this replay runs are held to the calls it maps.
  it("make only calls this replay knows, in the cases it replays", () => {
    const replayable = BUNDLE.cases.filter(
      (testCase) => lackingOf(testCase).length === 0,
    );
    const unknown = replayable.flatMap((testCase) =>
      testCase.steps
        .filter((step) => step.call && !(step.call.name in CALLS))
        .map((step) => `${testCase.name}: ${step.call?.name ?? ""}`),
    );

    expect(unknown).toEqual([]);
  });

  it("are reported: replayed, and skipped by capability", () => {
    const skipped = new Map<string, number>();
    let replayed = 0;

    for (const testCase of BUNDLE.cases) {
      const lacking = lackingOf(testCase);

      if (lacking.length === 0) {
        replayed += 1;
      }

      for (const name of lacking) {
        skipped.set(name, (skipped.get(name) ?? 0) + 1);
      }
    }

    const calls = new Set(
      BUNDLE.cases.flatMap((testCase) =>
        testCase.steps.flatMap((step) => (step.call ? [step.call.name] : [])),
      ),
    );

    console.log(
      `Direct API conformance: ${replayed} of ${BUNDLE.cases.length} cases replayed; ` +
        `skipped for a capability the client lacks: ${
          [...skipped].map(([name, count]) => `${name} ${count}`).join(", ") ||
          "none"
        }; ${calls.size} calls in the bundle, ${Object.keys(CALLS).length} mapped.`,
    );

    expect(replayed).toBeGreaterThan(0);
  });

  for (const testCase of BUNDLE.cases) {
    const lacking = lackingOf(testCase);

    if (lacking.length > 0) {
      it.skip(`${testCase.name} (needs ${lacking.join(", ")})`, () =>
        undefined);
      continue;
    }

    it(testCase.name, async () => {
      await replayCase(testCase);
    });
  }
});
