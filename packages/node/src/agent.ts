import {
  CanopyConnectionError,
  CanopyError,
  type CanopyErrorBody,
} from "./errors.js";
import { hostedOrigin } from "./origin.js";
import { isRedirect, NO_REDIRECTS, redirectMessage } from "./redirect.js";
import { withoutTrailingSlashes } from "./strings.js";

/** The RFC 8693 grant an AI agent acts for a person with. */
export const TOKEN_EXCHANGE_GRANT =
  "urn:ietf:params:oauth:grant-type:token-exchange";

/** The only token type Canopy exchanges, and the only one it issues. */
export const ACCESS_TOKEN_TYPE =
  "urn:ietf:params:oauth:token-type:access_token";

/** The client assertion type a key credential signs in with (RFC 7523). */
export const JWT_BEARER_ASSERTION_TYPE =
  "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

const TOKEN_PATH = "/oauth/token";

/**
 * How long before its expiry a held token is replaced. A token handed out
 * this close to the end could expire on its way to your API.
 */
const RENEW_BEFORE_MS = 60_000;

/**
 * How long a client assertion is valid for. Canopy accepts at most 300
 * seconds ahead and each assertion once, so a short one is signed for every
 * request.
 */
const ASSERTION_LIFETIME_SEC = 60;

/** The most tokens for people one agent holds at once. */
const MAX_HELD_FOR_PEOPLE = 1_000;

/**
 * A credential an AI agent proves itself with. Each belongs to one
 * Environment, and the agent's tokens are that Environment's.
 *
 * - `key`: a key pair whose public half is registered on the credential.
 *   The private half signs a client assertion for every request and never
 *   leaves this process. `privateKey` is a PKCS #8 PEM or a `CryptoKey` able
 *   to sign with `algorithm`.
 * - `secret`: the secret Canopy showed once when the credential was made.
 */
export type AgentCredential =
  | {
      kind: "key";
      /** The credential's id, sent as the assertion's `kid`. */
      credentialId: string;
      algorithm: "RS256" | "ES256";
      privateKey: string | CryptoKey;
    }
  | { kind: "secret"; secret: string };

export interface CanopyAgentOptions {
  /** The agent's id: the `sub` of its own token and `act.sub` of a delegated one. */
  agentId: string;
  credential: AgentCredential;
  /**
   * The Environment the credential belongs to. Set exactly one of
   * `environmentId` and `issuer`.
   */
  environmentId?: string;
  /**
   * The Environment's issuer, instead of `environmentId`: its custom auth
   * domain (`https://auth.acme.com`) or, self-hosted,
   * `<origin>/environments/<id>`. A key credential's assertion names it as
   * `aud`, and the token endpoint is on its origin.
   */
  issuer?: string;
  /**
   * Ask for the `permissions` scope, the only one an agent's token may
   * carry: its own token then lists the agent's permission keys, and a
   * delegated one the keys the person and the agent both hold.
   */
  scope?: "permissions";
  /** Injectable for tests and for runtimes with a non-global fetch. */
  fetch?: typeof globalThis.fetch;
  /** Injectable clock, for tests. */
  now?: () => number;
}

/** A token Canopy issued to an agent, ready to send as `Authorization: Bearer`. */
export interface AgentToken {
  accessToken: string;
  tokenType: "Bearer";
  /** Seconds it was issued for. */
  expiresIn: number;
  /** When it expires, in milliseconds since the epoch. */
  expiresAt: number;
  /** The scope it carries, when one was asked for. */
  scope?: string;
}

/** What one call may carry. */
export interface AgentTokenCallOptions {
  signal?: AbortSignal;
}

interface Held {
  token: AgentToken;
  /** When it is replaced: shortly before it expires. */
  renewAt: number;
}

/**
 * An AI agent's side of Canopy: its own access token, and tokens to act for
 * the people it works for.
 *
 * ```ts
 * const agent = new CanopyAgent({
 *   agentId: process.env.CANOPY_AGENT_ID!,
 *   environmentId: process.env.CANOPY_ENVIRONMENT_ID!,
 *   credential: {
 *     kind: "key",
 *     credentialId: process.env.CANOPY_AGENT_CREDENTIAL_ID!,
 *     algorithm: "ES256",
 *     privateKey: process.env.CANOPY_AGENT_PRIVATE_KEY!,
 *   },
 * });
 *
 * // As itself: what its own roles allow.
 * const own = await agent.token();
 *
 * // For a signed-in person: only what the person and the agent both hold.
 * const forPerson = await agent.actFor(personAccessToken);
 * ```
 *
 * The agent's own token is held and handed out again until a minute before
 * it expires, so a busy agent signs in about once an hour; Canopy limits
 * each agent to 60 tokens a minute. A token for a person is held the same
 * way for that person's access token, and never past it: Canopy issues it
 * for what is left of the person's token at most, and it is replaced a
 * minute before that. Neither comes with a refresh token.
 *
 * Suspending the agent revokes no token already issued: your API stops a
 * suspended agent by authorizing each request against its current grants
 * (`LocalAuthorizer`). The next token is refused.
 *
 * A refusal throws `CanopyError` with the OAuth error as its code:
 * `oauth.invalid_client` when the credential does not prove the agent or the
 * agent is suspended, `oauth.invalid_grant` when the person signed out, is no
 * longer a member, or works in an organization the agent is suspended in,
 * and `oauth.invalid_request` with status `429` and `retryAfterMs` when the
 * agent, or the Account's agents together, asked for too many tokens this
 * minute, or a Free Account's agents used the month's tokens (the message
 * says which). One address sending more than the endpoint's own limit is
 * answered `429` with `request.rate_limited` and `retryAfterMs`. Branch on
 * `isRateLimited` to catch every one of them. A request that never got an
 * answer throws `CanopyConnectionError`.
 * Keep the credential on the server; never in a browser.
 */
export class CanopyAgent {
  private readonly agentId: string;
  // The credential and every token held are ES private, not TypeScript's
  // `private`: neither `JSON.stringify` nor `util.inspect` reads them, so
  // logging an agent never prints them.
  readonly #credential: AgentCredential;
  private readonly issuer: string;
  private readonly tokenUrl: string;
  private readonly scope: "permissions" | undefined;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;

  #own: Held | undefined;
  #pendingOwn: Promise<AgentToken> | undefined;
  readonly #forPeople = new Map<string, Held>();
  readonly #pendingForPeople = new Map<string, Promise<AgentToken>>();
  #signingKey: Promise<CryptoKey> | undefined;

  constructor(options: CanopyAgentOptions) {
    if (Boolean(options.environmentId) === Boolean(options.issuer)) {
      throw new TypeError(
        "CanopyAgent takes environmentId or, on a custom auth domain or self-hosted instance, issuer: exactly one.",
      );
    }

    this.agentId = options.agentId;
    this.#credential = options.credential;
    this.issuer = options.issuer
      ? withoutTrailingSlashes(options.issuer)
      : `${hostedOrigin()}/environments/${options.environmentId ?? ""}`;
    this.tokenUrl = `${new URL(this.issuer).origin}${TOKEN_PATH}`;
    this.scope = options.scope;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
  }

  /**
   * The agent's own access token (`type: "agent"`), signed in with its
   * credential (`client_credentials`). Held until a minute before it
   * expires; calls made while one is being fetched share it.
   */
  async token(options: AgentTokenCallOptions = {}): Promise<AgentToken> {
    if (this.#own && this.#own.renewAt > this.now()) {
      return this.#own.token;
    }

    if (this.#pendingOwn) {
      return this.#pendingOwn;
    }

    const read = this.request(
      { grant_type: "client_credentials" },
      options.signal,
    )
      .then((token) => {
        this.#own = { token, renewAt: this.renewAt(token) };

        return token;
      })
      .finally(() => {
        this.#pendingOwn = undefined;
      });

    this.#pendingOwn = read;

    return read;
  }

  /**
   * A token to act for a signed-in person (`type: "delegated"`), exchanged
   * for that person's own access token (RFC 8693). `sub` is the person and
   * `act.sub` the agent, and it reaches only what both hold. Held for that
   * person's token until a minute before it expires, which is never later
   * than the person's token does.
   */
  async actFor(
    personAccessToken: string,
    options: AgentTokenCallOptions = {},
  ): Promise<AgentToken> {
    const key = await fingerprint(personAccessToken);
    const now = this.now();
    const held = this.#forPeople.get(key);

    if (held && held.renewAt > now) {
      return held.token;
    }

    const pending = this.#pendingForPeople.get(key);

    if (pending) {
      return pending;
    }

    const read = this.request(
      {
        grant_type: TOKEN_EXCHANGE_GRANT,
        subject_token: personAccessToken,
        subject_token_type: ACCESS_TOKEN_TYPE,
      },
      options.signal,
    )
      .then((token) => {
        this.hold(key, { token, renewAt: this.renewAt(token) });

        return token;
      })
      .finally(() => {
        this.#pendingForPeople.delete(key);
      });

    this.#pendingForPeople.set(key, read);

    return read;
  }

  /** Forget every token held, the agent's own and those for people. */
  clear(): void {
    this.#own = undefined;
    this.#forPeople.clear();
  }

  private renewAt(token: AgentToken): number {
    return token.expiresAt - RENEW_BEFORE_MS;
  }

  /**
   * Keep a token for a person, first dropping every expired one and, past
   * the cap, the oldest held.
   */
  private hold(key: string, held: Held): void {
    const now = this.now();

    for (const [heldKey, entry] of this.#forPeople) {
      if (entry.renewAt <= now) {
        this.#forPeople.delete(heldKey);
      }
    }

    if (this.#forPeople.size >= MAX_HELD_FOR_PEOPLE) {
      const oldest = this.#forPeople.keys().next().value;

      if (oldest !== undefined) {
        this.#forPeople.delete(oldest);
      }
    }

    if (held.renewAt > now) {
      this.#forPeople.set(key, held);
    }
  }

  /** One request to the token endpoint, authenticated with the credential. */
  private async request(
    grant: Record<string, string>,
    signal: AbortSignal | undefined,
  ): Promise<AgentToken> {
    const request = { method: "POST", path: TOKEN_PATH };
    const body = new URLSearchParams({
      ...grant,
      ...(await this.authentication()),
    });

    if (this.scope !== undefined) {
      body.set("scope", this.scope);
    }

    let response: Response;

    try {
      response = await this.fetchImpl(this.tokenUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
        ...NO_REDIRECTS,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }

      throw new CanopyConnectionError(
        `Could not reach ${this.tokenUrl}.`,
        request,
        { cause: error },
      );
    }

    if (isRedirect(response)) {
      throw new CanopyConnectionError(
        redirectMessage(
          `Could not get a token from ${this.tokenUrl}`,
          this.tokenUrl,
          response,
          "issuer",
        ),
        request,
        { redirected: true },
      );
    }

    const payload = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;

    if (!response.ok) {
      const retryAfter = Number(response.headers.get("retry-after"));

      throw new CanopyError(
        refusal(response, payload),
        request,
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : undefined,
      );
    }

    if (
      typeof payload?.["access_token"] !== "string" ||
      typeof payload["expires_in"] !== "number"
    ) {
      throw new CanopyError(
        {
          statusCode: response.status,
          code: null,
          message: "The token endpoint answered without an access token.",
        },
        request,
      );
    }

    const expiresIn = payload["expires_in"];

    return {
      accessToken: payload["access_token"],
      tokenType: "Bearer",
      expiresIn,
      expiresAt: this.now() + expiresIn * 1000,
      ...(typeof payload["scope"] === "string"
        ? { scope: payload["scope"] }
        : {}),
    };
  }

  /**
   * The body fields that prove the agent: a client assertion signed for
   * this request, or the agent's id and secret.
   */
  private async authentication(): Promise<Record<string, string>> {
    if (this.#credential.kind === "secret") {
      return {
        client_id: this.agentId,
        client_secret: this.#credential.secret,
      };
    }

    return {
      client_assertion_type: JWT_BEARER_ASSERTION_TYPE,
      client_assertion: await this.assertion(this.#credential),
    };
  }

  /**
   * A client assertion (RFC 7523): the agent as `iss` and `sub`, the
   * Environment's issuer as `aud`, a fresh `jti` Canopy accepts once, and a
   * minute to live, signed with the credential's private key.
   */
  private async assertion(
    credential: Extract<AgentCredential, { kind: "key" }>,
  ): Promise<string> {
    const issuedAt = Math.floor(this.now() / 1000);
    const header = {
      alg: credential.algorithm,
      typ: "JWT",
      kid: credential.credentialId,
    };
    const claims = {
      iss: this.agentId,
      sub: this.agentId,
      aud: this.issuer,
      iat: issuedAt,
      exp: issuedAt + ASSERTION_LIFETIME_SEC,
      jti: crypto.randomUUID(),
    };
    const signingInput = `${encodeJson(header)}.${encodeJson(claims)}`;
    const signature = await crypto.subtle.sign(
      credential.algorithm === "ES256"
        ? { name: "ECDSA", hash: "SHA-256" }
        : { name: "RSASSA-PKCS1-v1_5" },
      await this.keyFor(credential),
      new TextEncoder().encode(signingInput),
    );

    return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;
  }

  /** The private key, imported once. */
  private keyFor(
    credential: Extract<AgentCredential, { kind: "key" }>,
  ): Promise<CryptoKey> {
    if (typeof credential.privateKey !== "string") {
      return Promise.resolve(credential.privateKey);
    }

    this.#signingKey ??= crypto.subtle
      .importKey(
        "pkcs8",
        decodePem(credential.privateKey),
        credential.algorithm === "ES256"
          ? { name: "ECDSA", namedCurve: "P-256" }
          : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"],
      )
      .catch((error: unknown) => {
        this.#signingKey = undefined;

        throw new TypeError(
          `The agent's private key is not a PKCS #8 ${credential.algorithm} key.`,
          { cause: error },
        );
      });

    return this.#signingKey;
  }
}

/**
 * A refusal from the token endpoint, in either of the two shapes it answers
 * in: the OAuth error (`{ error, error_description }`) for everything the
 * endpoint decides, the agent's own limits included, and Canopy's envelope
 * (`{ error: { code, message, correlation_id } }`) when one address sent more
 * than the route's own limit. Only the header carries the correlation id of
 * an OAuth error.
 */
function refusal(
  response: Response,
  payload: Record<string, unknown> | null,
): CanopyErrorBody {
  const correlationId = response.headers.get("x-correlation-id");
  const error = payload?.["error"];

  if (typeof error === "string") {
    return {
      statusCode: response.status,
      code: `oauth.${error}`,
      message:
        typeof payload?.["error_description"] === "string"
          ? payload["error_description"]
          : `The token endpoint answered ${response.status}.`,
      correlation_id: correlationId,
    };
  }

  if (error !== null && typeof error === "object") {
    const envelope = error as Partial<CanopyErrorBody>;

    return {
      statusCode: response.status,
      code: typeof envelope.code === "string" ? envelope.code : null,
      message:
        typeof envelope.message === "string"
          ? envelope.message
          : `The token endpoint answered ${response.status}.`,
      correlation_id:
        typeof envelope.correlation_id === "string"
          ? envelope.correlation_id
          : correlationId,
    };
  }

  return {
    statusCode: response.status,
    code: null,
    message: `The token endpoint answered ${response.status}.`,
    correlation_id: correlationId,
  };
}

/**
 * The key a person's token is held under: its SHA-256, so the token itself
 * is never kept as a key.
 */
async function fingerprint(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );

  return encodeBase64Url(new Uint8Array(digest));
}

/** A PKCS #8 PEM's body as bytes, without assuming Buffer. */
function decodePem(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function encodeJson(value: unknown): string {
  return encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

/** bytes → base64url, without assuming Buffer (this runs in workers too). */
function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
