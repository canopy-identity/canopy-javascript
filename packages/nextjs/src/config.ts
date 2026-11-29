/** What the package reads from the environment, and the defaults beside it. */
export interface CanopyNextConfig {
  /**
   * The Environment's issuer: `https://auth.canopy-io.com/environments/<id>`,
   * or `https://<domain>` on its custom auth domain.
   */
  issuer: string;
  /**
   * The Environment's id, for an issuer on a custom auth domain, which names
   * none. Unset, it is read from the issuer.
   */
  environmentId: string | undefined;
  /** Hosted Login's OAuth client. Required once a Hosted Login route or session needs it. */
  clientId: string | undefined;
  clientSecret: string | undefined;
  /**
   * The Environment's `web` publishable key, for the embedded sign-in form.
   * Required once the direct route or a Direct API session needs it.
   */
  publishableKey: string | undefined;
  /** Seals the session cookie. At least 32 characters, never committed. */
  secret: string;
  /** The app's own origin, `https://app.example.com`: callbacks return here. */
  appUrl: string;
  /**
   * A secret API key of the same Environment: for permission checks at a
   * node, and for every call the direct route makes.
   */
  apiKey: string | undefined;
  scopes: string[];
  routes: CanopyRoutes;
  /** Where sign-out lands once Canopy has ended its own session. */
  afterSignOutPath: string;
  /** How long the session cookie lives without a visit, in seconds. */
  sessionMaxAgeSec: number;
}

/** The paths the proxy answers itself. */
export interface CanopyRoutes {
  signIn: string;
  callback: string;
  signOut: string;
  /** Where the embedded form's calls arrive, forwarded to the Direct API. */
  direct: string;
}

/** What `canopyProxy` and `auth()` may be given in code instead of the env. */
export interface CanopyNextOptions {
  issuer?: string;
  environmentId?: string;
  clientId?: string;
  clientSecret?: string;
  publishableKey?: string;
  secret?: string;
  appUrl?: string;
  apiKey?: string;
  /**
   * Defaults to `openid`, `profile` and `email`. Add `permissions` only when
   * the OAuth client's **Scopes** include it: a client created with the
   * defaults refuses any other scope with `invalid_scope`.
   */
  scopes?: string[];
  routes?: Partial<CanopyRoutes>;
  afterSignOutPath?: string;
  sessionMaxAgeSec?: number;
}

export const DEFAULT_ROUTES: CanopyRoutes = {
  signIn: "/auth/sign-in",
  callback: "/auth/callback",
  signOut: "/auth/sign-out",
  direct: "/auth/direct",
};

const DEFAULT_SCOPES = ["openid", "profile", "email"];

/** A confidential client's refresh token slides forward 180 days by default. */
const DEFAULT_SESSION_MAX_AGE_SEC = 180 * 24 * 60 * 60;

const MIN_SECRET_LENGTH = 32;

/** Thrown when the package is missing something it needs to run. */
export class CanopyConfigError extends Error {
  override readonly name = "CanopyConfigError";
}

export function resolveConfig(
  options: CanopyNextOptions = {},
): CanopyNextConfig {
  const env = process.env;
  const issuer = withoutTrailingSlash(
    required(options.issuer ?? env["CANOPY_ISSUER"], "CANOPY_ISSUER"),
  );
  const secret = required(
    options.secret ?? env["CANOPY_SECRET"],
    "CANOPY_SECRET",
  );

  if (secret.length < MIN_SECRET_LENGTH) {
    throw new CanopyConfigError(
      `CANOPY_SECRET must be at least ${MIN_SECRET_LENGTH} characters; generate one with \`openssl rand -base64 32\`.`,
    );
  }

  const configuredEnvironmentId = optional(
    options.environmentId ?? env["CANOPY_ENVIRONMENT_ID"],
  );

  if (
    configuredEnvironmentId !== undefined &&
    !ENVIRONMENT_ID.test(configuredEnvironmentId)
  ) {
    throw new CanopyConfigError(
      `CANOPY_ENVIRONMENT_ID must be the Environment's id, a UUID; ${configuredEnvironmentId} is not one.`,
    );
  }

  return {
    issuer,
    // Canopy writes the id in lowercase, and a token's audience is compared
    // exactly.
    environmentId: configuredEnvironmentId?.toLowerCase(),
    clientId: optional(options.clientId ?? env["CANOPY_CLIENT_ID"]),
    clientSecret: optional(options.clientSecret ?? env["CANOPY_CLIENT_SECRET"]),
    publishableKey: optional(
      options.publishableKey ?? env["CANOPY_PUBLISHABLE_KEY"],
    ),
    secret,
    appUrl: new URL(
      required(options.appUrl ?? env["CANOPY_APP_URL"], "CANOPY_APP_URL"),
    ).origin,
    apiKey: optional(options.apiKey ?? env["CANOPY_API_KEY"]),
    scopes: options.scopes ?? DEFAULT_SCOPES,
    routes: { ...DEFAULT_ROUTES, ...options.routes },
    afterSignOutPath: options.afterSignOutPath ?? "/",
    sessionMaxAgeSec: options.sessionMaxAgeSec ?? DEFAULT_SESSION_MAX_AGE_SEC,
  };
}

/** Hosted Login's confidential client, for a sign-in, refresh or sign-out through it. */
export function oidcClient(config: CanopyNextConfig): {
  clientId: string;
  clientSecret: string;
} {
  const need = "Hosted Login sign-in, its refresh and its sign-out need it.";

  return {
    clientId: required(config.clientId, "CANOPY_CLIENT_ID", need),
    clientSecret: required(config.clientSecret, "CANOPY_CLIENT_SECRET", need),
  };
}

/**
 * The keys the direct route sends to Canopy: the publishable key naming the
 * Environment, and the secret key that has the session delivered to this
 * server instead of the browser.
 */
export function directKeys(config: CanopyNextConfig): {
  publishableKey: string;
  apiKey: string;
} {
  const need =
    "The embedded sign-in form's route, and a Direct API session's refresh and sign-out, need it.";
  const publishableKey = required(
    config.publishableKey,
    "CANOPY_PUBLISHABLE_KEY",
    need,
  );

  // The form hands this key to the browser, so a secret one must never
  // pass for it.
  if (!publishableKey.startsWith(PUBLISHABLE_KEY_PREFIX)) {
    throw new CanopyConfigError(
      `CANOPY_PUBLISHABLE_KEY must be the Environment's publishable key (${PUBLISHABLE_KEY_PREFIX}…), which the browser may see.`,
    );
  }

  return {
    publishableKey,
    apiKey: required(config.apiKey, "CANOPY_API_KEY", need),
  };
}

/** Canopy's origin, where the Direct API is: the issuer's. */
export function canopyOrigin(config: CanopyNextConfig): string {
  return new URL(config.issuer).origin;
}

/**
 * The Environment's id, which a Direct API access token names as its
 * audience: `CANOPY_ENVIRONMENT_ID` when set, else read from an issuer of the
 * form `https://<host>/environments/<id>`. An issuer on a custom auth domain
 * (`https://auth.acme.com`) names no Environment, so there the setting is
 * the only source.
 */
export function environmentId(config: CanopyNextConfig): string {
  const fromIssuer = environmentIdOfIssuer(config.issuer);

  if (config.environmentId === undefined) {
    if (fromIssuer === undefined) {
      throw new CanopyConfigError(
        `A Direct API session needs the Environment's id, which its access token names as its audience; ${config.issuer} names none. Set CANOPY_ENVIRONMENT_ID to it when CANOPY_ISSUER is a custom auth domain, or set CANOPY_ISSUER to https://<host>/environments/<environment_id>.`,
      );
    }

    return fromIssuer;
  }

  if (
    fromIssuer !== undefined &&
    fromIssuer.toLowerCase() !== config.environmentId.toLowerCase()
  ) {
    throw new CanopyConfigError(
      `CANOPY_ENVIRONMENT_ID (${config.environmentId}) and CANOPY_ISSUER (${config.issuer}) name different Environments.`,
    );
  }

  return config.environmentId;
}

/** The id in an issuer of the form `https://<host>/environments/<id>`, if it is one. */
function environmentIdOfIssuer(issuer: string): string | undefined {
  const { pathname } = new URL(issuer);
  const [first, id, ...rest] = pathname.split("/").slice(1);

  if (
    first !== "environments" ||
    !id ||
    rest.length > 0 ||
    !ENVIRONMENT_ID.test(id)
  ) {
    return undefined;
  }

  return id;
}

const PUBLISHABLE_KEY_PREFIX = "pk_";

/** An Environment's id is a UUID; anything else in the path is not one. */
const ENVIRONMENT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();

  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

function required(
  value: string | undefined,
  name: string,
  need?: string,
): string {
  if (value === undefined || value.trim() === "") {
    throw new CanopyConfigError(
      need ? `${name} is not set. ${need}` : `${name} is not set.`,
    );
  }

  return value.trim();
}

/**
 * `value` with any trailing slashes removed. A loop rather than a regular
 * expression: an anchored `/+$` backtracks on a long run of slashes, and the
 * paths it trims may come from a request.
 */
export function withoutTrailingSlash(value: string): string {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
}
