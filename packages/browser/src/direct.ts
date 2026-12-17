import { type AccessTokenClaims, accessClaimsOf } from "./access-token.js";
import {
  type AccountFactor,
  type AccountProfile,
  type AccountSecurity,
  type AccountSessionsPage,
  AccountCalls,
  type EmailVerificationLinkState,
  type AcceptedInvitation,
  type FactorEnrolled,
  type InvitationInfo,
  type LinkedAccount,
  type PasswordResetLinkState,
  type RecoveryCodes,
  type SelfAnswer,
  type SelfRequest,
  type StepUpHeld,
  StepUpProof,
  type TotpEnrollmentStart,
  type TrustedDevice,
} from "./account.js";
import {
  pathSegment,
  readJson,
  refusalOf,
  tokenAnswerOf,
  withoutTrailingSlashes,
} from "./api.js";
import type { PendingStorage } from "./client.js";
import { CanopyAuthError, CanopyConnectionError } from "./errors.js";
import {
  OrganizationList,
  type Organization,
  type OrganizationsState,
} from "./organizations.js";
import {
  checkOf,
  type PermissionCheck,
  PermissionChecks,
  type PermissionState,
} from "./permissions.js";
import { randomString } from "./pkce.js";
import { returnPath } from "./return-to.js";
import { TabSignOut } from "./tab-sign-out.js";
import {
  refreshEndsSession,
  SESSION_CHANGED,
  SESSION_OVER_CODES,
} from "./session-over.js";
import {
  CROSS_SITE_COOKIE,
  crossSiteRefusal,
  isSecureAddress,
} from "./site.js";
import {
  type CreationOptionsJSON,
  createAttestation,
  getAssertion,
  type RequestOptionsJSON,
  type WebAuthnCredentials,
} from "./webauthn.js";

export interface CanopyDirectClientOptions {
  /** The Environment's `web` publishable key (`pk_…`). It is not a secret. */
  publishableKey: string;
  /**
   * Where the Direct API is: your custom auth domain's origin
   * (`https://auth.acme.com`), or the path of a same-site proxy that forwards
   * to it (`/api/canopy`). The session cookie works only when this is on
   * the page's own site.
   */
  baseUrl: string;
  /**
   * Where the browser reaches Canopy itself: the reads anyone may make (the
   * configuration, the form's words and its custom CSS) and the social and
   * SSO starts it navigates to. Defaults to `baseUrl`. Every other call goes
   * to `baseUrl`.
   */
  publicBaseUrl?: string;
  /**
   * Who keeps the session. `"browser"`, the default: this object holds the
   * access token and the API's cookie holds the refresh token. `"server"`:
   * the page's own server, behind `baseUrl`, signs in on the person's behalf
   * and keeps both tokens. A signed-in answer then carries no token, this
   * object knows only who signed in, and it never refreshes; anything that
   * would need the access token throws `CanopyAuthError` with the code
   * `server_held_session`. That server keeps the step-up proof too: this
   * object knows only when it expires.
   */
  session?: "browser" | "server";
  /**
   * Who is signed in on the page's server as the page is drawn, with
   * `session: "server"` only: the identity that server's session names, so
   * the client starts signed in as them rather than learning it only from a
   * sign-in made in the page. It is no credential, and nothing is sent for
   * it. A browser-held session is restored from the API's cookie instead.
   */
  identity?: DirectIdentity | null;
  /** Refresh the access token this many seconds before it expires. Default 60. */
  refreshLeewaySeconds?: number;
  /** Called once when the session ends on its own: its lifetime ran out, or it was revoked. */
  onSessionEnd?: (error: CanopyAuthError) => void;
  /**
   * Defaults to `sessionStorage`, read on first use. Holds only the `state`
   * of a social or SSO sign-in across its redirect, never a token.
   */
  storage?: PendingStorage;
  /** Defaults to `location.assign`. Where social and SSO sign-in send the browser. */
  navigate?: (url: string) => void;
  /** Defaults to removing the return parameters with `history.replaceState`. */
  replaceUrl?: (url: string) => void;
  /** Defaults to `navigator.credentials`, read on first use. */
  webAuthn?: WebAuthnCredentials;
  /** Defaults to the global `fetch`. */
  fetch?: typeof globalThis.fetch;
  /** Defaults to `Date.now`. */
  now?: () => number;
}

/** The signed-in person, as the API names them. */
export interface DirectIdentity {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
}

/** A second factor the API may accept for a challenge. */
export type MfaFactor = "totp" | "webauthn" | "email_otp" | "recovery_code";

/** A first factor the API may enroll during sign-in. */
export type MfaEnrollmentFactor = "totp" | "webauthn";

/**
 * What a sign-in step answered, so a form can draw the next screen from the
 * result alone.
 */
export type SignInStep =
  /** Signed in: the access token is in memory, the refresh token in the API's cookie. */
  | {
      status: "signed-in";
      identity: DirectIdentity;
      /**
       * The Environment requires a second factor the person has not enrolled
       * yet, and its grace period ends at `graceExpiresAt`. Nudge them to
       * enroll before then.
       */
      mfaEnrollmentPending: { graceExpiresAt: string } | null;
      /**
       * The one-time recovery codes, when this step enrolled a first factor.
       * Show them once for the person to save; nothing else returns them.
       */
      recoveryCodes: string[] | null;
      /** Whether the device is now remembered, when the challenge asked to remember it. */
      deviceRemembered: boolean | null;
    }
  /**
   * The credentials were right and a second factor is due: answer the
   * challenge with one of `factors` before `expiresAt`.
   */
  | {
      status: "mfa-required";
      challengeToken: string;
      factors: MfaFactor[];
      expiresAt: string;
      identity: DirectIdentity;
    }
  /**
   * A second factor is required and the person has none: enroll one of
   * `factors` to finish signing in. `totp` carries the authenticator app's
   * secret when `totp` is on offer.
   */
  | {
      status: "mfa-enrollment-required";
      enrollmentToken: string;
      factors: MfaEnrollmentFactor[];
      totp: { otpauthUri: string; manualEntryKey: string } | null;
      identity: DirectIdentity;
    }
  /**
   * Every factor has cleared, but the person has not answered a field the
   * Environment's sign-up fields require: no session yet. Ask them `fields`
   * (only the ones owed, in the Environment's order) and send the answers
   * with `completeProfile({ completionToken, … })` before `expiresAt`, which
   * answers as the sign-in would have. `recoveryCodes` are those of a first
   * factor enrolled on the way here: they come now, not with the session, so
   * show them once before asking.
   */
  | {
      status: "profile-completion-required";
      completionToken: string;
      fields: SignupField[];
      expiresAt: string;
      identity: DirectIdentity;
      recoveryCodes: string[] | null;
    }
  /**
   * The address is not verified yet: a sign-up just sent the email, or a
   * sign-in was refused until it is verified. `email` is the address, when
   * the step knew it.
   */
  | { status: "verify-email"; email: string | null };

/** What `start()` and `handleRedirect()` found. */
export type DirectSignInResult =
  /** A social or SSO return redeemed (or a session restored), and what came next. */
  | (SignInStep & { returnTo: string | undefined })
  /**
   * A social account `linkSocialAccount` started is now linked: its return's
   * `link_code` was claimed for the person signed in. `provider` is its slug.
   */
  | { status: "linked"; provider: string; returnTo: string | undefined }
  /** The provider or Canopy refused the social or SSO sign-in, or the link. */
  | {
      status: "error";
      error: CanopyAuthError;
      returnTo: string | undefined;
      /** For a refused link: the slug of the provider `linkSocialAccount` named. */
      provider?: string;
    }
  /** Nobody is signed in. */
  | { status: "signed-out" };

/**
 * The session as a page renders it, the same object until something changes.
 * Shaped like the redirect client's, with the access token's claims where
 * that one has the ID token's, and the identity the API returned.
 */
export interface DirectSessionSnapshot {
  status: "loading" | "signed-in" | "signed-out";
  /** The access token's claims while signed in, else `null`. */
  claims: AccessTokenClaims | null;
  /** The signed-in person while signed in, else `null`. */
  identity: DirectIdentity | null;
  /** Why the last attempt failed, when it did. */
  error: CanopyAuthError | null;
}

/** The Environment's sign-in configuration, from `GET config`. */
export interface DirectAuthConfig {
  environment_id: string;
  password_login_enabled: boolean;
  email_otp_login_enabled: boolean;
  passkey_login_enabled: boolean;
  /**
   * Whether a phone app holding this publishable key can run a passkey
   * ceremony in this Environment. Always `false` for the `web` key a browser
   * holds, whose passkeys `passkey_login_enabled` governs.
   */
  native_passkeys_available: boolean;
  sso_login_enabled: boolean;
  social_providers: { slug: string; kind: string; display_name: string }[];
  allow_self_signup: boolean;
  organizations_create_on_signup: boolean;
  organizations_membership_required: boolean;
  /** When true, sign-in and the emailed code take the token `<canopy-captcha>` produces. */
  require_captcha_login: boolean;
  /** When true, sign-up takes the token `<canopy-captcha flow="signup">` produces. */
  require_captcha_signup: boolean;
  auth_links_base_url: string | null;
  mfa_trusted_device_days: number;
  password_policy: {
    min_length: number;
    max_length: number;
    require_uppercase: boolean;
    require_lowercase: boolean;
    require_numbers: boolean;
    require_special_char: boolean;
    breach_check: boolean;
  };
  /**
   * The hosted pages' branding: colors, logo, layout, fonts and links, and
   * the notice and footer content (`notice_html`, `footer_html`), already
   * cleaned to the markup the hosted pages allow.
   */
  branding: Record<string, unknown>;
  product_display_name: string;
  languages: string[];
  default_language: string;
  /**
   * What a sign-up asks, in the Environment's order: the built-in `email`
   * and `password` always, `first_name` and `last_name` where the
   * Environment asks them, and the Environment's own fields the person may
   * see. A field kept to administrators is never in it.
   */
  signup_fields: SignupField[];
}

/** The built-in sign-up fields. */
export type BuiltInSignupFieldKey =
  "first_name" | "last_name" | "email" | "password";

/** What a field of the Environment's own is. */
export type SignupFieldType =
  "short_text" | "long_text" | "dropdown" | "checkbox" | "number";

/** A built-in sign-up field's place in the list. */
export interface BuiltInSignupField {
  key: BuiltInSignupFieldKey;
  type: "built_in";
  /** Always true for `email` and `password`. */
  required: boolean;
}

/** One choice of a dropdown field. */
export interface SignupFieldChoice {
  /** What is sent and stored as the answer. */
  value: string;
  /** What the person reads. */
  label: string;
}

/**
 * A sign-up field of the Environment's own. Its `label`, `help_text`,
 * `pattern_message` and choice labels are the field's own wording; an
 * embedded form's text (`getText`) holds each in the form's language under
 * `signupFields.<key>.label`, `.helpText`, `.patternMessage` and
 * `.choices.<value>`.
 */
export interface CustomSignupField {
  key: string;
  type: SignupFieldType;
  required: boolean;
  /**
   * A checkbox's label may link words to an `https` address, written
   * `[words](https://address)`.
   */
  label: string;
  help_text: string | null;
  /** Whether the person is asked the field and sees their answer. */
  person_can_see: boolean;
  /** Whether the person may change their answer after signing up. */
  person_can_edit: boolean;
  /** A dropdown's choices, in order; `null` on every other type. */
  choices: SignupFieldChoice[] | null;
  /** The longest answer a text field takes, or `null` for the type's own limit. */
  max_length: number | null;
  /** The lowest a number field takes, or `null` for no lower bound. */
  min: number | null;
  /** The highest a number field takes, or `null` for no upper bound. */
  max: number | null;
  /** A regular expression a short text answer must match in full, or `null`. */
  pattern: string | null;
  /** What the person is told when an answer does not match `pattern`, or `null`. */
  pattern_message: string | null;
}

/** One sign-up field: built in, or the Environment's own. */
export type SignupField = BuiltInSignupField | CustomSignupField;

/**
 * One answer to a field of the Environment's own: text for short and long
 * text, a choice's `value` for a dropdown, a number, or a checkbox's tick.
 */
export type SignupAnswer = string | number | boolean;

/**
 * Answers by field key. Send only fields the person is asked; a key the
 * Environment does not ask them is refused (`not_asked`).
 */
export type SignupAnswers = Record<string, SignupAnswer>;

/** Why one field of a submission was refused. */
export type SignupFieldProblemCode =
  | "required"
  | "not_asked"
  | "not_editable"
  | "not_a_boolean"
  | "not_a_number"
  | "not_text"
  | "too_low"
  | "too_high"
  | "not_a_choice"
  | "too_long"
  | "not_one_line"
  | "pattern";

/**
 * One refused field, from the `400 auth.signup_fields_invalid` that sign-up,
 * accepting an invitation, `completeProfile` and `updateProfile` answer with.
 * `min`, `max` or `max_length` comes with the code that is about it.
 */
export interface SignupFieldProblem {
  /** `first_name`, `last_name`, or the key of a field of the Environment's own. */
  key: string;
  code: SignupFieldProblemCode;
  min?: number;
  max?: number;
  max_length?: number;
  /** Canopy's own English sentence, for a log rather than a person. */
  message?: string;
}

/** The refusal code that lists every refused field in `error.data.fields`. */
export const SIGNUP_FIELDS_INVALID = "auth.signup_fields_invalid";

/**
 * Every refused field of a `400 auth.signup_fields_invalid`, in the order
 * the API lists them; empty for any other error.
 */
export function signupFieldProblems(error: unknown): SignupFieldProblem[] {
  if (
    !(error instanceof CanopyAuthError) ||
    error.code !== SIGNUP_FIELDS_INVALID
  ) {
    return [];
  }

  const fields = error.data?.["fields"];

  if (!Array.isArray(fields)) {
    return [];
  }

  return fields.filter(
    (field): field is SignupFieldProblem =>
      typeof field === "object" &&
      field !== null &&
      typeof (field as { key?: unknown }).key === "string" &&
      typeof (field as { code?: unknown }).code === "string",
  );
}

/**
 * An embedded form, by the name the API reads its words under: `sign-in`
 * (signing in and up) or `account` (the signed-in person's own account).
 */
export type EmbeddedFormName = "sign-in" | "account";

/** An embedded form's words in one language, from `GET config/text`. */
export interface DirectAuthText {
  language: string;
  direction: "ltr" | "rtl";
  texts: Record<string, string>;
  refusals: Record<string, string>;
}

/** The Environment's custom CSS for an embedded form, from `GET config/css`. */
export interface DirectAuthCss {
  root_class: string;
  css: string | null;
}

/** For a call that sends an email. */
export interface EmailOptions {
  /**
   * The language the form asking is shown in, as a language tag (`fr`,
   * `pt-BR`). The email is written in it when the Environment offers it.
   */
  language?: string;
}

/** Whether an email's domain routes to SSO, from `POST sso/resolve`. */
export interface SsoRoute {
  sso_available: boolean;
  connection_id?: string;
  type?: "saml" | "oidc";
  allowed_methods?: string[];
}

interface LoginAnswer {
  requires_mfa_challenge: boolean;
  expires_in: number;
  identity: DirectIdentity;
  access_token?: string;
  device_remembered?: boolean;
  mfa_challenge?: {
    challenge_token: string;
    available_factors: MfaFactor[];
    expires_at: string;
  };
  mfa_enrollment_pending?: boolean;
  grace_expires_at?: string;
  requires_mfa_enrollment?: boolean;
  mfa_enrollment?: {
    enrollment_token: string;
    available_factors: MfaEnrollmentFactor[];
    totp?: { otpauth_uri: string; manual_entry_key: string };
  };
  recovery_codes?: string[] | null;
  requires_profile_completion?: boolean;
  profile_completion?: {
    completion_token: string;
    fields: SignupField[];
    expires_at: string;
  };
}

interface SessionAnswer {
  access_token: string;
  expires_in: number;
  identity: DirectIdentity;
}

interface Session {
  /** `null` when the page's server holds the session. */
  accessToken: string | null;
  accessClaims: AccessTokenClaims | null;
  /** Epoch milliseconds. */
  expiresAt: number;
  identity: DirectIdentity;
}

interface Pending {
  returnTo?: string;
  /** The organization a social or SSO sign-in starts the session in. */
  organization?: string;
  /** The redirect links a social account rather than signing in: its provider's slug. */
  link?: string;
}

interface Call {
  method?: SelfRequest["method"];
  query?: Record<string, string | undefined>;
  body?: Record<string, unknown>;
  /** The call sets or reads the refresh cookie, so it is sent with credentials. */
  cookie?: boolean;
  /** A read anyone may make, sent to the public base. */
  public?: boolean;
  token?: string;
  etag?: string;
  headers?: Record<string, string>;
}

interface Answer extends SelfAnswer {
  etag: string | null;
  notModified: boolean;
}

interface Held<T> {
  etag: string;
  value: T;
}

const AUTH_PATH = "/v1/identity/auth";
const EMAIL_NOT_VERIFIED = "auth.email_not_verified";
const RETURN_PARAMS = ["sso_token", "link_code", "error", "state"];
const STEP_UP_HEADER = "x-mfa-step-up-token";

/** The code of the refusal for a call that needs a token the page's server keeps. */
export const SERVER_HELD_SESSION = "server_held_session";

/**
 * Create a client for a sign-in form your own page draws, through Canopy's
 * Direct API with a `web` publishable key.
 *
 * The access token lives in this object's memory and nowhere else: not in
 * storage, not on `window`. The refresh token never reaches the page at all;
 * the API keeps it in an HttpOnly cookie on its own host, which is why that
 * host must be on the page's site. A reload loses the access token;
 * `start()` gets it back with one refresh.
 */
export function createCanopyDirectClient(
  options: CanopyDirectClientOptions,
): CanopyDirectClient {
  return new CanopyDirectClient(options);
}

export class CanopyDirectClient {
  readonly #publishableKey: string;
  readonly #baseUrl: string;
  readonly #publicBaseUrl: string;
  readonly #serverHeld: boolean;
  readonly #leewayMs: number;
  readonly #onSessionEnd: ((error: CanopyAuthError) => void) | undefined;
  readonly #storageOption: PendingStorage | undefined;
  readonly #webAuthnOption: WebAuthnCredentials | undefined;
  readonly #navigate: (url: string) => void;
  readonly #replaceUrl: (url: string) => void;
  readonly #fetch: typeof globalThis.fetch;
  readonly #now: () => number;

  readonly #listeners = new Set<() => void>();
  readonly #permissions: PermissionChecks;
  readonly #organizations: OrganizationList;
  readonly #account: AccountCalls;
  readonly #tabs: TabSignOut;
  /** The step-up proof: in this object's memory only, never in storage. */
  readonly #stepUp = new StepUpProof();

  /**
   * The page's server may still hold a step-up proof this object dropped:
   * set while the request clearing it has not succeeded, so a call the
   * proof would ride on clears it first.
   */
  #stepUpUncleared = false;
  #clearingStepUp: Promise<void> | undefined;
  readonly #texts = new Map<string, Held<DirectAuthText>>();

  #css: Held<DirectAuthCss> | undefined;
  #config: Promise<DirectAuthConfig> | undefined;
  #crossSite: CanopyAuthError | null | undefined;
  #session: Session | undefined;
  /** Moves on whenever the session ends, so an answer that was on its way when it did is dropped. */
  #generation = 0;
  /** Moves on whenever a sign-in or an organization switch opens a new session. */
  #opened = 0;
  #refreshing: Promise<void> | undefined;
  #starting: Promise<DirectSignInResult> | undefined;
  #snapshot: DirectSessionSnapshot = Object.freeze({
    status: "loading",
    claims: null,
    identity: null,
    error: null,
  });

  constructor(options: CanopyDirectClientOptions) {
    if (!options.publishableKey || !options.baseUrl) {
      throw new TypeError(
        "createCanopyDirectClient needs a publishableKey and a baseUrl.",
      );
    }

    this.#publishableKey = options.publishableKey;
    this.#baseUrl = withoutTrailingSlashes(options.baseUrl);
    this.#publicBaseUrl = withoutTrailingSlashes(
      options.publicBaseUrl ?? options.baseUrl,
    );
    this.#serverHeld = options.session === "server";
    this.#leewayMs = (options.refreshLeewaySeconds ?? 60) * 1000;
    this.#onSessionEnd = options.onSessionEnd;
    this.#storageOption = options.storage;
    this.#webAuthnOption = options.webAuthn;
    this.#navigate = options.navigate ?? ((url) => location.assign(url));
    this.#replaceUrl =
      options.replaceUrl ??
      ((url) => history.replaceState(history.state, "", url));
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#now = options.now ?? Date.now;
    const api = {
      apiOrigin: () => this.#baseUrl,
      accessToken: () => this.getAccessToken(),
      fetch: this.#fetch,
      now: this.#now,
      changed: () => this.#emit(),
    };

    this.#permissions = new PermissionChecks({
      ...api,
      claims: () => this.#session?.accessClaims ?? null,
    });
    this.#organizations = new OrganizationList(api);
    this.#account = new AccountCalls({
      self: (route, request) => this.#self(route, request),
      open: (route, body) => this.#call(route, { body }),
      webAuthn: () => this.#webAuthn(),
      stepUp: this.#stepUp,
      serverHeld: this.#serverHeld,
      session: () => this.#sessionMark(),
      staleStepUp: () => {
        if (this.#serverHeld) {
          this.#dropServerStepUp();
        }
      },
    });

    this.#tabs = new TabSignOut(
      `canopy.direct.${this.#publishableKey}`,
      (sub) => this.#signedOutElsewhere(sub),
      () => this.#checkRestored(),
    );

    if (options.identity) {
      if (!this.#serverHeld) {
        throw new TypeError(
          'createCanopyDirectClient takes an identity only with session: "server"; a browser-held session is restored from the API\'s cookie.',
        );
      }

      const { id, email, first_name, last_name } = options.identity;

      this.#keepIdentity({ id, email, first_name, last_name });
    }
  }

  /** The Environment's publishable key this client was created with. */
  get publishableKey(): string {
    return this.#publishableKey;
  }

  /** Where this client finds the Direct API, without a trailing slash. */
  get baseUrl(): string {
    return this.#baseUrl;
  }

  /** Where the browser reaches Canopy itself, without a trailing slash. */
  get publicBaseUrl(): string {
    return this.#publicBaseUrl;
  }

  /** Who keeps the session: this object (`"browser"`) or the page's own server (`"server"`). */
  get session(): "browser" | "server" {
    return this.#serverHeld ? "server" : "browser";
  }

  /**
   * Run when the app loads. Redeems a social or SSO sign-in the browser has
   * just come back from, or restores the session and then claims a social
   * account link's code for it; otherwise restores the session with one refresh,
   * which the API answers from its cookie. Settles to signed in or signed
   * out: no cookie, or a refused one, is an ordinary signed-out. A restore
   * that could not finish (no answer, a server fault, a rate limit, a
   * timeout, an answer that is not JSON) rejects with its error and settles
   * nothing, so the next call tries again. A session
   * the page's server holds is never refreshed here: with no return to
   * redeem, this settles on what the client already knows.
   *
   * Calls share one run, so a framework that runs its effects twice
   * refreshes once.
   */
  start(options: { url?: string } = {}): Promise<DirectSignInResult> {
    // A run that could not reach the API settles nothing, so the next call
    // tries again.
    this.#starting ??= this.#start(options).catch((caught: unknown) => {
      this.#starting = undefined;

      throw caught;
    });

    return this.#starting;
  }

  async #start(options: { url?: string }): Promise<DirectSignInResult> {
    const url = options.url ?? location.href;

    if (!this.isReturn(url)) {
      return this.#restore();
    }

    const redeemed = await this.#redeem(url);

    if (!redeemed.restore) {
      return redeemed.result;
    }

    // A link's refusal signs nobody in, and neither does a return this
    // browser did not start, which anyone can put in a link: the session is
    // restored as on any page load, and the return's outcome is the answer.
    // A link's code was claimed with the session, restored before it.
    await this.#restore();

    return redeemed.result;
  }

  /** Restore the session with one refresh, or settle on what is known. */
  async #restore(): Promise<DirectSignInResult> {
    if (this.#serverHeld) {
      if (!this.#session) {
        this.#setSnapshot("signed-out", null);

        return { status: "signed-out" };
      }

      return { ...signedIn(this.#session.identity), returnTo: undefined };
    }

    if (!this.#session) {
      try {
        await this.refresh();
      } catch (caught) {
        if (
          caught instanceof CanopyAuthError &&
          caught.code === CROSS_SITE_COOKIE
        ) {
          this.#setSnapshot("signed-out", caught);

          throw caught;
        }

        // No cookie, or a refused one, is an ordinary signed-out. A restore
        // that could not finish (no answer, a server fault, a rate limit)
        // settles nothing, so a brief fault at page load is never read as
        // signed out, and the next call tries again.
        if (refreshEndsSession(caught)) {
          this.#setSnapshot("signed-out", null);

          return { status: "signed-out" };
        }

        // A sign-out or a sign-in settled the session while the restore was
        // answered: what it settled on stands, read below.
        if (
          !(caught instanceof CanopyAuthError) ||
          caught.code !== SESSION_CHANGED
        ) {
          throw caught;
        }
      }
    }

    const session = this.#session;

    if (!session) {
      return { status: "signed-out" };
    }

    return { ...signedIn(session.identity), returnTo: undefined };
  }

  /** The Environment's sign-in methods, branding and languages. Read once and held. */
  getConfig(): Promise<DirectAuthConfig> {
    this.#config ??= this.#call("config", {
      query: { publishable_key: this.#publishableKey },
      public: true,
    })
      .then((answer) => answer.data as DirectAuthConfig)
      .catch((caught: unknown) => {
        this.#config = undefined;

        throw caught;
      });

    return this.#config;
  }

  /**
   * An embedded form's words in `language` (the Environment's default
   * without one): the sign-in form's, or with `form: "account"` the account
   * form's. A copy already held is asked for with its tag, and kept when the
   * API answers that it has not changed.
   */
  async getText(
    language?: string,
    options: { form?: EmbeddedFormName } = {},
  ): Promise<DirectAuthText> {
    const key = `${options.form ?? "sign-in"}\n${language ?? ""}`;
    const held = await this.#conditional(
      "config/text",
      { publishable_key: this.#publishableKey, language, form: options.form },
      this.#texts.get(key),
    );

    this.#texts.set(key, held);

    return held.value;
  }

  /** The Environment's custom CSS for an embedded form, asked for with its tag like the words. */
  async getCss(): Promise<DirectAuthCss> {
    this.#css = await this.#conditional(
      "config/css",
      { publishable_key: this.#publishableKey },
      this.#css,
    );

    return this.#css.value;
  }

  /** Sign in with an email address and password. */
  signInWithPassword(credentials: {
    email: string;
    password: string;
    /** When the configuration requires a CAPTCHA: the token `<canopy-captcha>` produced. */
    captchaToken?: string;
    /** Sign straight into this organization (its id). */
    organization?: string;
  }): Promise<SignInStep> {
    return this.#signIn(
      "login",
      {
        email: credentials.email,
        password: credentials.password,
        captcha_token: credentials.captchaToken,
        organization: credentials.organization,
      },
      credentials.email,
    );
  }

  /**
   * Sign an organization administrator in with one of the organization's
   * SSO recovery codes, while its identity provider is unavailable.
   */
  signInWithSsoRecoveryCode(credentials: {
    email: string;
    code: string;
  }): Promise<SignInStep> {
    return this.#signIn(
      "login/sso-recovery",
      { email: credentials.email, code: credentials.code },
      credentials.email,
    );
  }

  /**
   * Register a new person. The API answers the same whether or not the
   * address already had an account, so the next step is always the email.
   * Ask what the configuration's `signup_fields` hold and nothing else: a
   * name or an answer it does not ask is refused, as is a required one left
   * out, all together in `400 auth.signup_fields_invalid`
   * (`signupFieldProblems(error)` lists them).
   */
  async signUp(details: {
    email: string;
    password: string;
    /** Sent only when given; give it only where `signup_fields` holds `first_name`. */
    firstName?: string;
    /** Sent only when given; give it only where `signup_fields` holds `last_name`. */
    lastName?: string;
    /** Answers to the Environment's own fields, by key. */
    profile?: SignupAnswers;
    /** When the configuration requires a CAPTCHA for sign-up: the token `<canopy-captcha flow="signup">` produced. */
    captchaToken?: string;
    /** The language the form is shown in: the new person keeps it, and the email is written in it. */
    language?: string;
  }): Promise<SignInStep & { status: "verify-email" }> {
    await this.#call("register", {
      body: {
        publishable_key: this.#publishableKey,
        email: details.email,
        password: details.password,
        first_name: details.firstName,
        last_name: details.lastName,
        profile: details.profile,
        captcha_token: details.captchaToken,
        language: details.language,
      },
    });

    return { status: "verify-email", email: details.email };
  }

  /** Email a sign-in code to `email`; finish with `signInWithEmailCode`. */
  async requestEmailCode(request: {
    email: string;
    /** When the configuration requires a CAPTCHA: the token `<canopy-captcha>` produced. */
    captchaToken?: string;
    /** The language the form is shown in, which the email is written in. */
    language?: string;
  }): Promise<void> {
    await this.#call("login/email-otp/start", {
      body: {
        publishable_key: this.#publishableKey,
        email: request.email,
        captcha_token: request.captchaToken,
        language: request.language,
      },
    });
  }

  /** Sign in with the six-digit code `requestEmailCode` sent. */
  signInWithEmailCode(credentials: {
    email: string;
    code: string;
    /** Sign straight into this organization (its id). */
    organization?: string;
  }): Promise<SignInStep> {
    return this.#signIn(
      "login/email-otp/verify",
      {
        email: credentials.email,
        code: credentials.code,
        organization: credentials.organization,
      },
      credentials.email,
    );
  }

  /**
   * Sign in with a passkey: the browser offers the passkeys it holds for the
   * Environment, and the one the person picks signs Canopy's challenge.
   *
   * With `autofill`, the browser offers them from the email field (its
   * `autocomplete` names `webauthn`) instead of in a prompt, and the call
   * waits until one is picked or `signal` cancels it. Nothing is offered
   * when Canopy refuses to start the request, or cannot be reached: the
   * call then answers `null`, as nothing the person did failed. A refused
   * sign-in with the passkey they picked still throws.
   */
  signInWithPasskey(options: {
    /** Sign straight into this organization (its id). */
    organization?: string;
    autofill: true;
    signal?: AbortSignal;
  }): Promise<SignInStep | null>;
  signInWithPasskey(options?: {
    /** Sign straight into this organization (its id). */
    organization?: string;
  }): Promise<SignInStep>;
  async signInWithPasskey(
    options: {
      organization?: string;
      autofill?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<SignInStep | null> {
    let started: Answer;

    try {
      started = await this.#call("login/passkey/options", {
        body: { publishable_key: this.#publishableKey },
      });
    } catch (caught) {
      if (options.autofill) {
        return null;
      }

      throw caught;
    }

    const { passkey_token, options: request } = started.data as {
      passkey_token: string;
      options: RequestOptionsJSON;
    };
    const response = await getAssertion(this.#webAuthn(), request, {
      ...(options.autofill ? { conditional: true } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });

    return this.#signIn(
      "login/passkey/verify",
      { passkey_token, response, organization: options.organization },
      null,
    );
  }

  /**
   * Answer a second-factor challenge with a code: from the authenticator app
   * (`totp`), a recovery code, or the code `sendMfaEmailCode` sent
   * (`email_otp`). `rememberDevice` skips the second factor on this device
   * for the Environment's `mfa_trusted_device_days`.
   */
  verifyMfaCode(answer: {
    challengeToken: string;
    factor: "totp" | "recovery_code" | "email_otp";
    code: string;
    rememberDevice?: boolean;
  }): Promise<SignInStep> {
    const route = {
      totp: "mfa/challenge/totp",
      recovery_code: "mfa/challenge/recovery-code",
      email_otp: "mfa/challenge/email-otp/verify",
    }[answer.factor];

    return this.#signIn(
      route,
      {
        challenge_token: answer.challengeToken,
        code: answer.code,
        remember_device: answer.rememberDevice,
      },
      null,
      false,
    );
  }

  /** Email the person a code for a challenge that offers `email_otp`. */
  async sendMfaEmailCode(
    challengeToken: string,
    options: EmailOptions = {},
  ): Promise<void> {
    await this.#call("mfa/challenge/email-otp/send", {
      body: { challenge_token: challengeToken, language: options.language },
    });
  }

  /** Answer a second-factor challenge with a security key or passkey (`webauthn`). */
  async verifyMfaWebAuthn(answer: {
    challengeToken: string;
    rememberDevice?: boolean;
  }): Promise<SignInStep> {
    const { data } = await this.#call("mfa/challenge/webauthn/options", {
      body: { challenge_token: answer.challengeToken },
    });
    const response = await getAssertion(
      this.#webAuthn(),
      data as RequestOptionsJSON,
    );

    return this.#signIn(
      "mfa/challenge/webauthn/verify",
      {
        challenge_token: answer.challengeToken,
        response,
        remember_device: answer.rememberDevice,
      },
      null,
      false,
    );
  }

  /**
   * Finish an `mfa-enrollment-required` step with the authenticator app: the
   * code it shows for the step's `totp` secret. Signed in on success, with
   * the recovery codes to show once.
   */
  enrollTotp(enrollment: {
    enrollmentToken: string;
    code: string;
    /** The factor's name in the person's list (default "Authenticator app"). */
    label?: string;
  }): Promise<SignInStep> {
    return this.#signIn(
      "login/mfa-enroll/totp/verify",
      {
        enrollment_token: enrollment.enrollmentToken,
        code: enrollment.code,
        label: enrollment.label,
      },
      null,
    );
  }

  /**
   * Finish an `mfa-enrollment-required` step with a new security key: the
   * browser creates the credential. Signed in on success, with the recovery
   * codes to show once.
   */
  async enrollWebAuthn(enrollment: {
    enrollmentToken: string;
    /** The factor's name in the person's list (default "Security key"). */
    label?: string;
  }): Promise<SignInStep> {
    const { data } = await this.#call("login/mfa-enroll/webauthn/options", {
      body: {
        publishable_key: this.#publishableKey,
        enrollment_token: enrollment.enrollmentToken,
      },
    });
    const { enrollment_token, options } = data as {
      enrollment_token: string;
      options: CreationOptionsJSON;
    };
    const response = await createAttestation(this.#webAuthn(), options);

    return this.#signIn(
      "login/mfa-enroll/webauthn/verify",
      { enrollment_token, response, label: enrollment.label },
      null,
    );
  }

  /**
   * Finish a `profile-completion-required` step with the answers to exactly
   * the fields it listed: `firstName` and `lastName` for the names it holds,
   * and `profile` for the Environment's own fields, by key. Answers as the
   * sign-in would have, with `deviceRemembered` when the challenge before it
   * asked to remember the device. A refused answer
   * (`400 auth.signup_fields_invalid`, every refused field in
   * `signupFieldProblems(error)`) or a profile changed meanwhile
   * (`409 version_mismatch`) leaves the sign-in held: send again with the
   * same token. A token that has expired, ten minutes after the sign-in, or
   * was used, is refused with `401 auth.profile_completion_invalid`: the
   * person signs in again.
   */
  completeProfile(completion: {
    completionToken: string;
    firstName?: string;
    lastName?: string;
    profile?: SignupAnswers;
  }): Promise<SignInStep> {
    return this.#signIn(
      "login/profile",
      {
        completion_token: completion.completionToken,
        first_name: completion.firstName,
        last_name: completion.lastName,
        profile: completion.profile,
      },
      null,
      false,
    );
  }

  /** Verify the address with the token from the verification email's link. */
  async verifyEmail(token: string): Promise<void> {
    await this.#call("verify-email", { body: { token } });
  }

  /** Verify the address with the six-digit code from the verification email. */
  async verifyEmailCode(verification: {
    email: string;
    code: string;
  }): Promise<void> {
    await this.#call("verify-email-code", {
      body: {
        publishable_key: this.#publishableKey,
        email: verification.email,
        code: verification.code,
      },
    });
  }

  /** Send the verification email again. */
  async resendVerificationEmail(
    email: string,
    options: EmailOptions = {},
  ): Promise<void> {
    await this.#call("resend-verification", {
      body: {
        publishable_key: this.#publishableKey,
        email,
        language: options.language,
      },
    });
  }

  /**
   * What the verification link with `token` would do if it were spent now,
   * without spending it: `valid`, `verified`, `invalid`, `expired` or
   * `replaced`. An `expired` or `replaced` link can ask for a new one with
   * `resendVerificationLink`.
   */
  checkEmailVerificationLink(
    token: string,
  ): Promise<EmailVerificationLinkState> {
    return this.#account.checkEmailVerificationLink(token);
  }

  /** Email a new verification link in place of the expired or replaced one with `token`. */
  async resendVerificationLink(
    token: string,
    options: EmailOptions = {},
  ): Promise<void> {
    await this.#call("verify-email/resend-link", {
      body: {
        publishable_key: this.#publishableKey,
        token,
        language: options.language,
      },
    });
  }

  /** Email a password reset link; finish with `resetPassword`. */
  async requestPasswordReset(
    email: string,
    options: EmailOptions = {},
  ): Promise<void> {
    await this.#call("forgot-password", {
      body: {
        publishable_key: this.#publishableKey,
        email,
        language: options.language,
      },
    });
  }

  /** Email a six-digit password reset code; finish with `resetPasswordWithCode`. */
  async requestPasswordResetCode(
    email: string,
    options: EmailOptions = {},
  ): Promise<void> {
    await this.#call("forgot-password-code", {
      body: {
        publishable_key: this.#publishableKey,
        email,
        language: options.language,
      },
    });
  }

  /**
   * What the reset link with `token` would do if it were spent now, without
   * spending it: `valid`, `invalid`, `expired`, `used` or `replaced`. Every
   * state but `valid` means asking for a new reset email.
   */
  checkPasswordResetLink(token: string): Promise<PasswordResetLinkState> {
    return this.#account.checkPasswordResetLink(token);
  }

  /** Set a new password with the token from the reset link. */
  async resetPassword(reset: {
    token: string;
    password: string;
  }): Promise<void> {
    await this.#call("reset-password", {
      body: { token: reset.token, password: reset.password },
    });
  }

  /** Set a new password with the code `requestPasswordResetCode` sent. */
  async resetPasswordWithCode(reset: {
    email: string;
    code: string;
    password: string;
  }): Promise<void> {
    await this.#call("reset-password-code", {
      body: {
        publishable_key: this.#publishableKey,
        email: reset.email,
        code: reset.code,
        password: reset.password,
      },
    });
  }

  /** Whether `email`'s domain signs in through SSO, and the methods it may use. */
  async resolveSso(email: string): Promise<SsoRoute> {
    const { data } = await this.#call("sso/resolve", {
      body: { publishable_key: this.#publishableKey, email },
    });

    return data as SsoRoute;
  }

  /**
   * Send the browser to a social provider (a `slug` from the configuration's
   * `social_providers`). It comes back to `returnUrl`, which must be one of
   * the Environment's SSO return URLs; call `handleRedirect()` (or `start()`)
   * there. `returnTo` comes back on that result as a path on the
   * `returnUrl`'s origin: an address on that origin becomes its path, and
   * one on another origin, or anything that is not an address on this one
   * (`//host`, `javascript:`), becomes `/`. `organization` (its id)
   * starts the session in that organization when the return is redeemed.
   * `language` is the language the form is shown in: a person this
   * sign-in creates keeps it.
   */
  signInWithSocial(
    provider: string,
    options: {
      returnUrl: string;
      returnTo?: string;
      organization?: string;
      language?: string;
    },
  ): void {
    this.#leave(`social/${pathSegment(provider, "provider")}/start`, options);
  }

  /**
   * Send the browser to an organization's identity provider, by the
   * connection `resolveSso` returned. Comes back like `signInWithSocial`,
   * and takes its `language` too.
   */
  signInWithSso(options: {
    connectionId: string;
    type: "saml" | "oidc";
    returnUrl: string;
    returnTo?: string;
    organization?: string;
    language?: string;
  }): void {
    this.#leave(
      `sso/${pathSegment(options.type, "type")}/${pathSegment(options.connectionId, "connectionId")}/start`,
      options,
    );
  }

  /**
   * Finish the social or SSO sign-in, or the social account link, the
   * browser just came back from: take the return out of the URL, check
   * `state` against this browser's own request, then redeem the
   * `sso_token`, or claim the link's `link_code` for the person signed in
   * (restoring the session first when none is in memory), or report the
   * `error` the URL carries. Redeeming can still ask for a second factor,
   * like any sign-in.
   */
  async handleRedirect(
    url: string = location.href,
  ): Promise<DirectSignInResult> {
    return (await this.#redeem(url)).result;
  }

  async #redeem(
    url: string,
  ): Promise<{ result: DirectSignInResult; restore: boolean }> {
    const current = new URL(url);
    const params = current.searchParams;

    if (!this.isReturn(current)) {
      if (!this.#session) {
        this.#setSnapshot("signed-out", null);
      }

      return { result: { status: "signed-out" }, restore: false };
    }

    // Out of the address bar before anything is sent, so a reload finds no
    // return to answer again.
    this.#replaceUrl(withoutReturn(current));

    const taken = this.#takePending(params.get("state") ?? "");
    const pending: Pending | undefined =
      taken?.returnTo === undefined
        ? taken
        : { ...taken, returnTo: returnPath(taken.returnTo, current.origin) };
    const linkCode = params.get("link_code");

    // A return answers only the kind of request it was started as: a
    // sign-in's `state` never accepts a `link_code`, a link's never an
    // `sso_token`. A code this browser did not start is sent nowhere.
    if (
      !pending ||
      (linkCode !== null && pending.link === undefined) ||
      (params.has("sso_token") && pending.link !== undefined)
    ) {
      return {
        result: this.#failed(
          new CanopyAuthError(
            "state_mismatch",
            "The return does not answer a sign-in or link this browser started.",
          ),
          undefined,
        ),
        restore: true,
      };
    }

    const error = params.get("error");

    if (error) {
      return {
        result: this.#failed(
          new CanopyAuthError(error),
          pending.returnTo,
          pending.link,
        ),
        restore: pending.link !== undefined,
      };
    }

    if (pending.link !== undefined) {
      return {
        result: await this.#finishLink(
          linkCode ?? "",
          pending.link,
          pending.returnTo,
        ),
        restore: false,
      };
    }

    try {
      const step = await this.#signIn(
        "sso/authenticate",
        {
          sso_token: params.get("sso_token") ?? "",
          organization: pending.organization,
        },
        null,
      );

      return {
        result: { ...step, returnTo: pending.returnTo },
        restore: false,
      };
    } catch (caught) {
      if (caught instanceof CanopyAuthError) {
        return {
          result: this.#failed(caught, pending.returnTo),
          restore: false,
        };
      }

      throw caught;
    }
  }

  /**
   * Claim a link's code for the person signed in here. The code is claimed
   * with the session, so on a page load whose session is not restored yet
   * it is restored first, with the one refresh `start()` would make; the
   * page's own server is asked instead when it holds the session, and the
   * token is attached there. With nobody signed in nothing is sent, and the
   * answer is `login_required`. An answer that arrives after the session
   * ended or became another person's is not reported as linked.
   */
  async #finishLink(
    code: string,
    provider: string,
    returnTo: string | undefined,
  ): Promise<DirectSignInResult> {
    if (!this.#serverHeld && !this.#session) {
      await this.#restore();
    }

    const mark = this.#sessionMark();

    try {
      const linked = await this.#account.completeSocialLink(code);

      if (this.#sessionMark() !== mark) {
        throw new CanopyAuthError(
          SESSION_CHANGED,
          "The session ended while the link was answered: it is not reported here.",
        );
      }

      return {
        status: "linked",
        provider: linked.slug ?? provider,
        returnTo,
      };
    } catch (caught) {
      if (caught instanceof CanopyAuthError) {
        return this.#failed(caught, returnTo, provider);
      }

      throw caught;
    }
  }

  /**
   * Listen for the session changing, a permission answer or the
   * organizations arriving. Returns the function that stops listening.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** The session now. The same object until it changes; see `subscribe`. */
  getSnapshot(): DirectSessionSnapshot {
    return this.#snapshot;
  }

  /** Whether an access token is in memory. */
  isSignedIn(): boolean {
    return this.#session !== undefined;
  }

  /**
   * A current access token for `Authorization: Bearer`, refreshed first when
   * it is within the leeway of expiring; concurrent callers share one
   * refresh. `null` when nobody is signed in or the session has ended. A
   * refresh that could not finish (no answer, a server fault, a rate limit)
   * throws its error and keeps the session, so the next call tries again.
   */
  async getAccessToken(): Promise<string | null> {
    this.#assertTokenHere();

    if (!this.#session) {
      return null;
    }

    if (this.#session.expiresAt - this.#leewayMs <= this.#now()) {
      try {
        await this.refresh();
      } catch (caught) {
        if (!this.#session) {
          return null;
        }

        // The refresh was asked for a session a new sign-in has since
        // replaced: the token wanted is the new session's.
        if (
          caught instanceof CanopyAuthError &&
          caught.code === SESSION_CHANGED
        ) {
          return this.getAccessToken();
        }

        throw caught;
      }
    }

    return this.#session?.accessToken ?? null;
  }

  /**
   * Renew the access token from the API's cookie now. Concurrent calls share
   * one request. A refresh Canopy refuses ends the session in memory and
   * calls `onSessionEnd`. One that could not finish (no answer, a server
   * fault, a rate limit, a timeout, an answer that could not be read) throws
   * and keeps the session, to be tried again. One answered after the session
   * it was asked for ended or was replaced (a sign-out, a new sign-in) keeps
   * nothing, ends nothing and is refused with the code `session_changed`.
   */
  refresh(): Promise<void> {
    if (this.#serverHeld) {
      return Promise.reject(this.#heldByServer());
    }

    this.#refreshing ??= this.#refresh().finally(() => {
      this.#refreshing = undefined;
    });

    return this.#refreshing;
  }

  /**
   * The access token's claims, or `null`: the same as
   * `getAccessTokenClaims()`, as a Direct API sign-in has no ID token.
   */
  getClaims<TCustom extends object = object>():
    (AccessTokenClaims & TCustom) | null {
    return this.getAccessTokenClaims<TCustom>();
  }

  /**
   * The current access token's claims, or `null`: its `permissions`,
   * `org_id`, `org_roles`, `org_permissions` and custom claims. For display
   * and gating only; the browser cannot check the token's signature.
   */
  getAccessTokenClaims<TCustom extends object = object>():
    (AccessTokenClaims & TCustom) | null {
    this.#assertTokenHere();

    return (
      (this.#session?.accessClaims as
        (AccessTokenClaims & TCustom) | undefined) ?? null
    );
  }

  /** The signed-in person as the API returned them, or `null`. */
  getIdentity(): DirectIdentity | null {
    return this.#session?.identity ?? null;
  }

  /**
   * Whether the signed-in person holds `permission`, at `nodeId` or anywhere
   * in the Environment, answered from the token when it carries the
   * permission claims and else by the API, exactly as the redirect client
   * answers it.
   */
  checkPermission(
    permission: string,
    options: { nodeId?: string } = {},
  ): Promise<boolean> {
    if (this.#serverHeld) {
      return Promise.reject(this.#heldByServer());
    }

    return this.#permissions.check(checkOf(permission, options.nodeId));
  }

  /** `checkPermission` for several checks at once, answered in their order. */
  checkPermissions(checks: readonly PermissionCheck[]): Promise<boolean[]> {
    if (this.#serverHeld) {
      return Promise.reject(this.#heldByServer());
    }

    return Promise.all(
      checks.map((check) =>
        this.#permissions.check(checkOf(check.permission, check.nodeId)),
      ),
    );
  }

  /** What is known about a check now, without asking for it. */
  getPermissionState(
    permission: string,
    options: { nodeId?: string } = {},
  ): PermissionState {
    this.#assertTokenHere();

    return this.#permissions.state(checkOf(permission, options.nodeId));
  }

  /** Every permission key the signed-in person holds anywhere in the Environment. */
  listPermissions(): Promise<string[]> {
    if (this.#serverHeld) {
      return Promise.reject(this.#heldByServer());
    }

    return this.#permissions.list();
  }

  /** The organizations the signed-in person belongs to, read once and held. */
  listOrganizations(): Promise<Organization[]> {
    if (this.#serverHeld) {
      return Promise.reject(this.#heldByServer());
    }

    return this.#organizations.list();
  }

  /** What is known about the person's organizations now, without asking. */
  getOrganizationsState(): OrganizationsState {
    this.#assertTokenHere();

    return this.#organizations.state();
  }

  /**
   * Move the session into another of the person's organizations (an `id`
   * from `listOrganizations()`). Answers like a sign-in step: signed in
   * there, or a second factor the organization's policy asks for first.
   * Permission answers and the organizations held for the old session are
   * dropped, and so is the step-up proof.
   */
  async switchOrganization(organizationId: string): Promise<SignInStep> {
    const identity = this.#session?.identity;

    if (!identity) {
      throw notSignedIn();
    }

    const generation = this.#generation;
    const { data } = await this.#call("switch-organization", {
      body: { org_id: organizationId },
      cookie: true,
    });

    return this.#stepOf({ ...(data as LoginAnswer), identity }, generation);
  }

  /**
   * The signed-in person's profile. Its `version` is what `updateProfile`
   * sends back. The identity the client holds follows it, so a name or an
   * address changed since sign-in shows wherever `getIdentity()` is read.
   */
  async getProfile(): Promise<AccountProfile> {
    return this.#follow(await this.#account.getProfile());
  }

  /**
   * Change the signed-in person's names and their answers to the
   * Environment's own fields, at the `version` of the profile the form was
   * filled from. Send at least one of `firstName`, `lastName` and `profile`;
   * what is left out stays as it is, and so does every answer `profile` does
   * not name. `null` (or text of nothing but spaces) takes an optional answer
   * away. Saved all or none: every refused name or answer is in
   * `signupFieldProblems(error)` of `400 auth.signup_fields_invalid`; an
   * answer to a field whose `person_can_edit` is false is refused
   * `not_editable`. Someone else saving since is refused with a `409`
   * (`version_mismatch`): read the profile again. A name sent while
   * `name_managed` is refused with `403 auth.name_managed`.
   */
  async updateProfile(update: {
    firstName?: string;
    lastName?: string;
    profile?: Record<string, SignupAnswer | null>;
    version: number;
  }): Promise<AccountProfile> {
    return this.#follow(await this.#account.updateProfile(update));
  }

  /**
   * What the person's own account screen may offer: which second factors
   * they can add, whether they can set or change a password or the email,
   * the step-up proofs they can give, and the providers they can link.
   */
  getSecurity(): Promise<AccountSecurity> {
    return this.#account.getSecurity();
  }

  /** Change the password. A person with a second factor gives a step-up first. */
  changePassword(change: {
    currentPassword: string;
    newPassword: string;
  }): Promise<void> {
    return this.#account.changePassword(change);
  }

  /** Give a person with no password one. Needs a step-up first. */
  setPassword(newPassword: string): Promise<void> {
    return this.#account.setPassword(newPassword);
  }

  /**
   * Ask to change the email: a code goes to `newEmail`, and
   * `confirmEmailChange` finishes. A person with a password sends it; one
   * with a second factor gives a step-up first.
   */
  requestEmailChange(change: {
    newEmail: string;
    currentPassword?: string;
    /** The language the form is shown in, which the email is written in. */
    language?: string;
  }): Promise<void> {
    return this.#account.requestEmailChange(change);
  }

  /** Finish an email change with the code sent to the new address. Every other session ends. */
  confirmEmailChange(code: string): Promise<void> {
    return this.#account.confirmEmailChange(code);
  }

  /** One page of the person's sessions in this Environment (`take` up to 100, default 20); `is_current` marks this one. */
  listSessions(
    options: { page?: number; take?: number } = {},
  ): Promise<AccountSessionsPage> {
    return this.#account.listSessions(options);
  }

  /** End one session, by its `id` from `listSessions`. */
  revokeSession(sessionId: string): Promise<void> {
    return this.#account.revokeSession(sessionId);
  }

  /** End every session the person holds in this Environment but this one. */
  revokeOtherSessions(): Promise<{ revoked_count: number }> {
    return this.#account.revokeOtherSessions();
  }

  /**
   * End every session the person holds in this Environment, this one with
   * them. Their sessions in the Account's other Environments go on. The call
   * is sent with credentials, so the browser applies the answer's cleared
   * refresh cookie. The session ends here too, as a refused refresh ends it:
   * memory is cleared and `onSessionEnd` is called with the code
   * `session_revoked`.
   */
  async revokeAllSessions(): Promise<void> {
    await this.#self("sessions/revoke-all", {
      method: "POST",
      body: {},
      cookie: true,
    });

    const ended = new CanopyAuthError(
      "session_revoked",
      "Every session in this Environment was ended, this one with them.",
    );

    this.#ended(ended);
    this.#onSessionEnd?.(ended);
  }

  /** The person's enrolled factors, with whether the policy still accepts each. */
  listMfaFactors(): Promise<AccountFactor[]> {
    return this.#account.listMfaFactors();
  }

  /**
   * Begin adding an authenticator app: show `otpauth_uri` as a QR code (or
   * `manual_entry_key`), then finish with `verifyTotpEnrollment`. Needs a
   * step-up first.
   */
  startTotpEnrollment(): Promise<TotpEnrollmentStart> {
    return this.#account.startTotpEnrollment();
  }

  /** Finish adding an authenticator app with the code it shows. */
  verifyTotpEnrollment(enrollment: {
    enrollmentToken: string;
    code: string;
    /** The factor's name in the person's list. */
    label: string;
    /** The language the form is shown in, which the notice email is written in. */
    language?: string;
  }): Promise<FactorEnrolled> {
    return this.#account.verifyTotpEnrollment(enrollment);
  }

  /** Add a security key or passkey as a second factor. Needs a step-up first. */
  addSecurityKey(
    options: { label: string } & EmailOptions,
  ): Promise<FactorEnrolled> {
    return this.#account.addWebAuthn("second_factor", options);
  }

  /** Add a passkey to sign in with. Needs a step-up first. */
  addSignInPasskey(
    options: { label: string } & EmailOptions,
  ): Promise<FactorEnrolled> {
    return this.#account.addWebAuthn("sign_in", options);
  }

  /** Remove an enrolled factor, by its `id`. Needs a step-up first. */
  removeMfaFactor(factorId: string, options: EmailOptions = {}): Promise<void> {
    return this.#account.removeMfaFactor(factorId, options);
  }

  /** Replace every recovery code with ten new ones, shown once. Needs a step-up first. */
  regenerateRecoveryCodes(options: EmailOptions = {}): Promise<RecoveryCodes> {
    return this.#account.regenerateRecoveryCodes(options);
  }

  /** The devices that skip the second factor. */
  listTrustedDevices(): Promise<TrustedDevice[]> {
    return this.#account.listTrustedDevices();
  }

  /** Stop trusting one device, by its `id`. */
  revokeTrustedDevice(deviceId: string): Promise<void> {
    return this.#account.revokeTrustedDevice(deviceId);
  }

  /** Stop trusting every device remembered for this Environment, this browser included. */
  revokeAllTrustedDevices(): Promise<void> {
    return this.#account.revokeAllTrustedDevices();
  }

  /**
   * Step up with the authenticator app's code. The proof is held in memory
   * until `expires_at` and sent on the calls that need it.
   */
  stepUpWithTotp(code: string): Promise<StepUpHeld> {
    return this.#account.stepUp("totp", code);
  }

  /** Step up with one of the person's recovery codes, which it spends. */
  stepUpWithRecoveryCode(code: string): Promise<StepUpHeld> {
    return this.#account.stepUp("recovery_code", code);
  }

  /** Step up with the current password, for a person with no second factor. */
  stepUpWithPassword(password: string): Promise<StepUpHeld> {
    return this.#account.stepUp("password", password);
  }

  /** Email a step-up code, for a person with neither a second factor nor a password. */
  sendStepUpEmailCode(options: EmailOptions = {}): Promise<void> {
    return this.#account.sendStepUpEmailCode(options);
  }

  /** Step up with the code `sendStepUpEmailCode` sent. */
  stepUpWithEmailCode(code: string): Promise<StepUpHeld> {
    return this.#account.stepUp("email_code", code);
  }

  /** Step up with a passkey or security key the person holds. */
  stepUpWithPasskey(): Promise<StepUpHeld> {
    return this.#account.stepUpWithPasskey();
  }

  /**
   * Whether a step-up proof is held and has not expired, by this object or,
   * when the page's server holds the session, by that server. Sends
   * nothing.
   */
  hasStepUp(): boolean {
    return this.#stepUp.holds(this.#now());
  }

  /**
   * Drop the step-up proof held, so the next call that needs one asks for
   * it again. The proof stays valid at the API until it expires, but it is
   * no longer sent. In the browser's own session this sends nothing. When
   * the page's server holds the proof, a proof that stands is dropped there
   * too, with one request, and a call that needs a proof waits for it.
   */
  clearStepUp(): void {
    const held = this.#stepUp.holds(this.#now());

    this.#stepUp.clear();

    if (this.#serverHeld && held) {
      this.#dropServerStepUp();
    }
  }

  /**
   * Ask the page's server to drop the step-up proof it may hold. Not
   * thrown here: until the request succeeds, a call the proof would ride
   * on clears it again first, and fails if it still cannot.
   */
  #dropServerStepUp(): void {
    this.#stepUpUncleared = true;
    this.#clearServerStepUp().catch(() => undefined);
  }

  /** Ask the page's server to drop the step-up proof it holds. Calls share one request. */
  #clearServerStepUp(): Promise<void> {
    this.#clearingStepUp ??= this.#call("mfa/step-up", {
      method: "DELETE",
      cookie: true,
    })
      .then(() => {
        this.#stepUpUncleared = false;
      })
      .finally(() => {
        this.#clearingStepUp = undefined;
      });

    return this.#clearingStepUp;
  }

  /** The social provider accounts the person signs in with. */
  listLinkedAccounts(): Promise<LinkedAccount[]> {
    return this.#account.listLinkedAccounts();
  }

  /**
   * Link an account at a social provider (a `slug` from `getSecurity()`'s
   * `linkable_social_providers`): the browser goes to the provider and comes
   * back to `returnUrl`, which must be one of the Environment's Redirect
   * URLs; `start()` there claims the return's `link_code` for the person
   * signed in and answers `linked`, or `error`, with `returnTo` as a path,
   * as `signInWithSocial` hands it back. A person with a
   * password sends it; one without gives a step-up first.
   */
  async linkSocialAccount(
    provider: string,
    options: { returnUrl: string; returnTo?: string; currentPassword?: string },
  ): Promise<void> {
    const state = randomString();
    const { data } = await this.#self(
      `social-links/${pathSegment(provider, "provider")}/start`,
      {
        method: "POST",
        body: {
          return_url: options.returnUrl,
          state,
          current_password: options.currentPassword,
        },
        stepUp: true,
      },
    );
    const pending: Pending = {
      link: provider,
      ...(options.returnTo === undefined
        ? {}
        : { returnTo: returnPath(options.returnTo, options.returnUrl) }),
    };

    const authorizationUrl = (data as { authorization_url: string })
      .authorization_url;

    this.#assertSafeToLeaveFor(authorizationUrl);
    this.#storage().setItem(this.#pendingKey(state), JSON.stringify(pending));
    this.#navigate(authorizationUrl);
  }

  /**
   * Unlink a social account, by its `id`. A person with a password sends it;
   * one without gives a step-up first. The last way in is never removed.
   */
  unlinkSocialAccount(
    linkId: string,
    options: { currentPassword?: string } = {},
  ): Promise<void> {
    return this.#account.unlinkSocialAccount(linkId, options);
  }

  /**
   * The invitation with `token`, from its email's link: what it grants, and
   * how it may be accepted. While someone is signed in here, their access
   * token goes with it, so `signed_in_as_invitee` says whether they are the
   * invited person.
   */
  async getInvitation(token: string): Promise<InvitationInfo> {
    const bearer =
      !this.#serverHeld && this.#session ? await this.getAccessToken() : null;
    const { data } = await this.#call("invite-info", {
      body: { token },
      // The page's server adds the session it holds, by its own cookie.
      cookie: this.#serverHeld,
      ...(bearer ? { token: bearer } : {}),
    });

    return data as InvitationInfo;
  }

  /**
   * Accept an invitation. By its `intent`: `activate` takes a new password
   * and what the invitation's `signup_fields` ask (the names it holds, and
   * the answers to the Environment's own fields in `profile`, refused
   * together in `400 auth.signup_fields_invalid` as at sign-up),
   * `password_reset` a new password, `add_to_app` and `grant` the existing
   * password, or nothing while the invited person is signed in here, whose
   * session then proves it. Answers with what accepting did, which the
   * success screen is worded from. A new password outside the policy's
   * length is refused with `auth.password_length`; an existing one is
   * checked whatever its length.
   */
  async acceptInvitation(acceptance: {
    token: string;
    firstName?: string;
    lastName?: string;
    /** For `activate`: answers to the Environment's own fields, by key. */
    profile?: SignupAnswers;
    password?: string;
    /** The language the form is shown in: a new person keeps it, and the emails are written in it. */
    language?: string;
  }): Promise<AcceptedInvitation> {
    const token =
      !this.#serverHeld && this.#session ? await this.getAccessToken() : null;
    const { data } = await this.#call("accept-invite", {
      body: {
        token: acceptance.token,
        first_name: acceptance.firstName,
        last_name: acceptance.lastName,
        profile: acceptance.profile,
        password: acceptance.password,
        language: acceptance.language,
      },
      // The page's server adds the session it holds, by its own cookie.
      cookie: this.#serverHeld,
      ...(token ? { token } : {}),
    });

    return data as AcceptedInvitation;
  }

  /**
   * Sign out: forget the session in memory, then ask the API to end it and
   * clear its cookie. Memory is cleared whatever the API answers. A
   * sign-in, an organization switch or a step-up still on its way is not
   * kept when it answers: it is refused with the code `session_changed`,
   * and a session a late sign-in opened is signed out too. A refusal
   * means there was no session left to end, so it is not thrown; a call
   * that got no answer is, as the session may still stand there. A session
   * the page's server holds is ended by that server: the same call goes to
   * it, and it ends the session at Canopy and clears its own cookies. The
   * app's other open tabs signed in as the same person forget their session
   * too, as a session that ended on its own: `onSessionEnd` is called there
   * with `login_required`, and they send nothing.
   */
  async signOut(): Promise<void> {
    const token = this.#serverHeld ? null : this.#session?.accessToken;
    const sub = this.#session?.identity.id;

    if (sub !== undefined) {
      this.#tabs.announce(sub);
    }

    this.#ended(null);

    try {
      await this.#call("logout", {
        body: {},
        cookie: true,
        ...(token ? { token } : {}),
      });
    } catch (caught) {
      if (
        caught instanceof CanopyAuthError &&
        caught.code !== CROSS_SITE_COOKIE
      ) {
        return;
      }

      throw caught;
    }
  }

  async #refresh(): Promise<void> {
    const previous = this.#session;
    const generation = this.#generation;
    const mark = this.#sessionMark();
    const stillHeld = () =>
      generation === this.#generation && mark === this.#sessionMark();

    let answer: SessionAnswer;

    try {
      const { data } = await this.#call("refresh", { body: {}, cookie: true });

      answer = tokenAnswerOf<SessionAnswer>(data, this.#url("refresh"));
    } catch (caught) {
      if (!stillHeld()) {
        throw sessionChangedDuringRefresh();
      }

      if (refreshEndsSession(caught) && previous) {
        this.#ended(caught);
        this.#onSessionEnd?.(caught);
      }

      throw caught;
    }

    // Asked for a session that has since ended or been replaced (a
    // sign-out, a new sign-in): the answer is not this session's to keep.
    if (!stillHeld()) {
      throw sessionChangedDuringRefresh();
    }

    this.#keep(answer);
  }

  /**
   * One step of a sign-in: every route that can answer with a session sets
   * or reads the cookie (the refresh token, a remembered device), so each is
   * sent with credentials. A refusal because the address is unverified is
   * the next step, not a failure.
   */
  async #signIn(
    route: string,
    body: Record<string, unknown>,
    email: string | null,
    withKey = true,
  ): Promise<SignInStep> {
    const generation = this.#generation;
    let answer: LoginAnswer;

    try {
      const { data } = await this.#call(route, {
        body: withKey
          ? { publishable_key: this.#publishableKey, ...body }
          : body,
        cookie: true,
      });

      answer = data as LoginAnswer;
    } catch (caught) {
      if (
        caught instanceof CanopyAuthError &&
        caught.code === EMAIL_NOT_VERIFIED
      ) {
        return { status: "verify-email", email };
      }

      throw caught;
    }

    return this.#stepOf(answer, generation);
  }

  /**
   * What a sign-in's answer means, asked while the session was at
   * `generation`. An answer that arrives after the session ended (a
   * sign-out, every session revoked, a refused refresh) is not kept: the
   * person is signed out, and stays so.
   */
  async #stepOf(answer: LoginAnswer, generation: number): Promise<SignInStep> {
    if (generation !== this.#generation) {
      await this.#endLate(answer);

      throw new CanopyAuthError(
        SESSION_CHANGED,
        "The session ended while this sign-in was answered: its answer was not kept, and the session it opened was signed out.",
      );
    }

    if (answer.requires_mfa_challenge && answer.mfa_challenge) {
      return {
        status: "mfa-required",
        challengeToken: answer.mfa_challenge.challenge_token,
        factors: answer.mfa_challenge.available_factors,
        expiresAt: answer.mfa_challenge.expires_at,
        identity: answer.identity,
      };
    }

    if (answer.requires_mfa_enrollment && answer.mfa_enrollment) {
      const totp = answer.mfa_enrollment.totp;

      return {
        status: "mfa-enrollment-required",
        enrollmentToken: answer.mfa_enrollment.enrollment_token,
        factors: answer.mfa_enrollment.available_factors,
        totp: totp
          ? {
              otpauthUri: totp.otpauth_uri,
              manualEntryKey: totp.manual_entry_key,
            }
          : null,
        identity: answer.identity,
      };
    }

    if (answer.requires_profile_completion && answer.profile_completion) {
      const held = answer.profile_completion;

      return {
        status: "profile-completion-required",
        completionToken: held.completion_token,
        fields: held.fields,
        expiresAt: held.expires_at,
        identity: answer.identity,
        recoveryCodes: answer.recovery_codes ?? null,
      };
    }

    // A new session: a step-up proof earned in the old one no longer stands,
    // nor does one still on its way.
    this.#opened += 1;
    this.#stepUp.clear();

    if (this.#serverHeld) {
      // The page's server keeps the tokens: one that reached the page means
      // that server is passing on what it should hold.
      if (answer.access_token !== undefined) {
        throw new CanopyAuthError(
          "server_error",
          "The sign-in answer carried an access token, which the page's server should keep.",
        );
      }

      this.#keepIdentity(answer.identity);
    } else if (!answer.access_token) {
      throw new CanopyAuthError(
        "server_error",
        "The sign-in answer carried neither a session nor a next step.",
      );
    } else {
      this.#keep({
        access_token: answer.access_token,
        expires_in: answer.expires_in,
        identity: answer.identity,
      });
    }

    return {
      ...signedIn(answer.identity),
      mfaEnrollmentPending:
        answer.mfa_enrollment_pending && answer.grace_expires_at
          ? { graceExpiresAt: answer.grace_expires_at }
          : null,
      recoveryCodes: answer.recovery_codes ?? null,
      deviceRemembered: answer.device_remembered ?? null,
    };
  }

  /**
   * End, as far as can be, the session a late sign-in answer opened. Its
   * answer set the refresh cookie (or, where the page's server holds the
   * session, that server's cookies) as it arrived, so the one `logout` sent
   * now ends that session and no other: in the browser's own session with
   * the answer's own access token as its bearer and the cookie it set, and
   * through the page's server otherwise, which ends the session it now
   * holds. A second-factor step, or a sign-in held for answers, opened no
   * session, and sends nothing.
   * Best effort: a sign-out that fails is not reported, as the late answer
   * is refused either way.
   */
  async #endLate(answer: LoginAnswer): Promise<void> {
    const opened =
      !(answer.requires_mfa_challenge && answer.mfa_challenge) &&
      !(answer.requires_mfa_enrollment && answer.mfa_enrollment) &&
      !(answer.requires_profile_completion && answer.profile_completion);

    if (!opened) {
      return;
    }

    const token = this.#serverHeld ? undefined : answer.access_token;

    await this.#call("logout", {
      body: {},
      cookie: true,
      ...(token ? { token } : {}),
    }).catch(() => undefined);
  }

  /**
   * Which session this is, for an answer to be checked against when it
   * arrives: the generation, the sign-in or switch that opened it, and the
   * person; `null` with nobody signed in. A refresh of the same person's
   * session leaves it as it is.
   */
  #sessionMark(): string | null {
    const session = this.#session;

    return session
      ? `${this.#generation}:${this.#opened}:${session.identity.id}`
      : null;
  }

  /**
   * Another tab of the app signed `sub` out of the session this tab shares
   * with it (the same cookie): forgotten at once, with no request of this
   * tab's own.
   */
  #signedOutElsewhere(sub: string): void {
    if (this.#session?.identity.id !== sub) {
      return;
    }

    const ended = new CanopyAuthError(
      "login_required",
      "The person signed out in another tab of this app.",
    );

    this.#ended(ended);
    this.#onSessionEnd?.(ended);
  }

  /**
   * The page came back from the back/forward cache, and may have missed a
   * sign-out in another tab while it was away. A refresh asks the API: one
   * refused ends the session here, one that could not finish keeps it. A
   * session the page's server holds is never refreshed here, so it is not
   * checked.
   */
  #checkRestored(): void {
    if (!this.#serverHeld && this.#session) {
      this.refresh().catch(() => undefined);
    }
  }

  #keep(answer: SessionAnswer): void {
    // A refresh that names another person (another tab signed out and in
    // again on the shared cookie) is another session: a proof earned in the
    // one before does not stand in it.
    if (this.#session?.identity.id !== answer.identity.id) {
      this.#stepUp.clear();
    }

    this.#session = {
      accessToken: answer.access_token,
      accessClaims: accessClaimsOf(answer.access_token),
      expiresAt: this.#now() + answer.expires_in * 1000,
      identity: answer.identity,
    };

    // A new token can carry other permissions and memberships: answers held
    // for the old one no longer stand.
    this.#permissions.clear();
    this.#organizations.clear();
    this.#tabs.open();
    this.#setSnapshot("signed-in", null);
  }

  /**
   * Keep the held identity in step with a profile the API just answered
   * with: the name after a rename, the address after an email change.
   * Listeners are told only when something they can read changed.
   */
  #follow(profile: AccountProfile): AccountProfile {
    const session = this.#session;

    if (!session || session.identity.id !== profile.id) {
      return profile;
    }

    const { identity } = session;

    if (
      identity.email === profile.email &&
      identity.first_name === profile.first_name &&
      identity.last_name === profile.last_name
    ) {
      return profile;
    }

    this.#session = {
      ...session,
      identity: {
        ...identity,
        email: profile.email,
        first_name: profile.first_name,
        last_name: profile.last_name,
      },
    };
    this.#setSnapshot("signed-in", null);

    return profile;
  }

  /** Signed in on the page's server: who it is, and no token. */
  #keepIdentity(identity: DirectIdentity): void {
    this.#session = {
      accessToken: null,
      accessClaims: null,
      expiresAt: 0,
      identity,
    };
    this.#tabs.open();
    this.#setSnapshot("signed-in", null);
  }

  /** Throws when the page's server holds the session, so the token is not here. */
  #assertTokenHere(): void {
    if (this.#serverHeld) {
      throw this.#heldByServer();
    }
  }

  #heldByServer(): CanopyAuthError {
    return new CanopyAuthError(
      SERVER_HELD_SESSION,
      "The page's own server holds this session and its tokens; ask it, not the browser.",
    );
  }

  /** The session is over: nobody is signed in, and nothing held stands. */
  #ended(error: CanopyAuthError | null): void {
    this.#generation += 1;
    this.#session = undefined;
    this.#tabs.close();
    this.#starting = undefined;
    this.#stepUp.clear();
    // The page's server drops its proof with the session it held.
    this.#stepUpUncleared = false;
    this.#permissions.clear();
    this.#organizations.clear();
    this.#setSnapshot("signed-out", error);
  }

  #failed(
    error: CanopyAuthError,
    returnTo: string | undefined,
    // For a refused link: the provider it named.
    provider?: string,
  ): DirectSignInResult {
    this.#setSnapshot(this.#session ? "signed-in" : "signed-out", error);

    return {
      status: "error",
      error,
      returnTo,
      ...(provider === undefined ? {} : { provider }),
    };
  }

  #setSnapshot(
    status: DirectSessionSnapshot["status"],
    error: CanopyAuthError | null,
  ): void {
    const session = status === "signed-in" ? this.#session : undefined;

    this.#snapshot = Object.freeze({
      status,
      claims: session?.accessClaims ?? null,
      identity: session?.identity ?? null,
      error,
    });
    this.#emit();
  }

  #emit(): void {
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }

  /** Send the browser to a social or SSO start, holding `state` for its return. */
  #leave(
    route: string,
    options: {
      returnUrl: string;
      returnTo?: string;
      organization?: string;
      language?: string;
    },
  ): void {
    const state = randomString();
    const pending: Pending = {
      ...(options.returnTo === undefined
        ? {}
        : { returnTo: returnPath(options.returnTo, options.returnUrl) }),
      ...(options.organization === undefined
        ? {}
        : { organization: options.organization }),
    };

    const url = this.#url(
      route,
      {
        publishable_key: this.#publishableKey,
        return_url: options.returnUrl,
        state,
        // An empty language would be refused at the start, so none is sent.
        language: options.language || undefined,
      },
      true,
    );

    this.#assertSafeToLeaveFor(url);
    this.#storage().setItem(this.#pendingKey(state), JSON.stringify(pending));
    this.#navigate(url);
  }

  /**
   * One call to the signed-in person's own routes. In the browser's own
   * session it carries the access token; in the page's server's, it goes to
   * that server with no token and its cookie, and the server adds the token.
   * The step-up proof rides on the routes the API reads it on, while it
   * stands: sent from here, or added by the page's server that holds it,
   * once a proof this object dropped is dropped there too.
   */
  async #self(route: string, request: SelfRequest): Promise<Answer> {
    const headers: Record<string, string> = {};
    const proof = request.stepUp
      ? this.#stepUp.current(this.#now())
      : undefined;

    if (proof) {
      headers[STEP_UP_HEADER] = proof;
    }

    if (request.ifMatch !== undefined) {
      headers["If-Match"] = request.ifMatch;
    }

    const call: Call = {
      method: request.method,
      headers,
      ...(request.query ? { query: request.query } : {}),
      ...(request.body ? { body: request.body } : {}),
      ...(request.cookie ? { cookie: true } : {}),
    };

    if (this.#serverHeld) {
      const session = this.#session;

      // Nobody is signed in on the page's server, as it named the person
      // when the page was drawn or a sign-in here since: nothing is sent,
      // as nothing is in the browser's own session without a token.
      if (!session) {
        throw notSignedIn();
      }

      await this.#clearingStepUp?.catch(() => undefined);

      if (
        request.stepUp &&
        this.#stepUpUncleared &&
        !this.#stepUp.holds(this.#now())
      ) {
        await this.#clearServerStepUp();
      }

      return this.#endingIfOver(session, () =>
        this.#call(route, { ...call, cookie: true }),
      );
    }

    // The token is refreshed first when it is within the leeway of
    // expiring; a refusal of the call itself is not retried.
    const token = await this.getAccessToken();
    const session = this.#session;

    if (!token || !session) {
      throw notSignedIn();
    }

    return this.#endingIfOver(session, () =>
      this.#call(route, { ...call, token }),
    );
  }

  /**
   * Make an account call for `session`. When Canopy (or the page's server)
   * refuses it because the session itself is over, the session ends here
   * too, once, as a refused refresh ends it: memory cleared, the step-up
   * proof dropped, `onSessionEnd` called, and nothing sent for it again.
   */
  async #endingIfOver(
    session: Session,
    send: () => Promise<Answer>,
  ): Promise<Answer> {
    try {
      return await send();
    } catch (caught) {
      if (
        caught instanceof CanopyAuthError &&
        SESSION_OVER_CODES.has(caught.code) &&
        this.#session === session
      ) {
        this.#ended(caught);
        this.#onSessionEnd?.(caught);
      }

      throw caught;
    }
  }

  /**
   * A read that answers `304` when the copy held is current: sent with the
   * held copy's tag, and the held copy kept when the API says it still is.
   */
  async #conditional<T>(
    route: string,
    query: Record<string, string | undefined>,
    held: Held<T> | undefined,
  ): Promise<Held<T>> {
    const answer = await this.#call(route, {
      query,
      public: true,
      ...(held ? { etag: held.etag } : {}),
    });

    if (answer.notModified) {
      if (!held) {
        throw new CanopyAuthError(
          "server_error",
          "The API answered 304 to a read that sent no tag.",
          304,
        );
      }

      return held;
    }

    return { etag: answer.etag ?? "", value: answer.data as T };
  }

  /**
   * One call to the Direct API. Only a call that sets or reads the refresh
   * cookie is sent with credentials, and only after the page and the API are
   * known not to be plainly on different sites.
   */
  async #call(route: string, call: Call = {}): Promise<Answer> {
    if (call.cookie) {
      this.#assertSameSite();
    }

    const url = this.#url(route, call.query, call.public);
    const headers: Record<string, string> = { ...call.headers };

    if (call.body) {
      headers["Content-Type"] = "application/json";
    }

    if (call.token) {
      headers["Authorization"] = `Bearer ${call.token}`;
    }

    if (call.etag) {
      headers["If-None-Match"] = call.etag;
    }

    let response: Response;

    try {
      response = await this.#fetch(url, {
        method: call.method ?? (call.body ? "POST" : "GET"),
        headers,
        ...(call.body ? { body: JSON.stringify(call.body) } : {}),
        ...(call.cookie ? { credentials: "include" as const } : {}),
      });
    } catch (caught) {
      throw new CanopyConnectionError(url, caught);
    }

    if (response.status === 304) {
      return {
        data: undefined,
        body: undefined,
        etag: call.etag ?? null,
        notModified: true,
      };
    }

    const parsed = await readJson(response, url);

    if (!response.ok) {
      throw refusalOf(response, parsed);
    }

    return {
      data: (parsed as { data?: unknown } | null)?.data,
      body: parsed,
      etag: response.headers.get("etag"),
      notModified: false,
    };
  }

  #assertSameSite(): void {
    // Server rendering has no page to compare with, and sends no cookie.
    if (typeof location === "undefined") {
      return;
    }

    this.#crossSite ??= crossSiteRefusal(location.href, this.#baseUrl);

    if (this.#crossSite) {
      throw this.#crossSite;
    }
  }

  /**
   * Throws unless `url` is safe to send the browser to: `https:`, or
   * `http:` on this machine (`localhost`, `127.0.0.1` or `[::1]`) for local
   * development. A relative address is read against the page. Nothing is
   * stored and the browser stays where it is when it is not.
   */
  #assertSafeToLeaveFor(url: string): void {
    let resolved: string;

    try {
      resolved =
        typeof location === "undefined"
          ? new URL(url).href
          : new URL(url, location.href).href;
    } catch {
      resolved = "";
    }

    if (!isSecureAddress(resolved)) {
      throw new CanopyAuthError(
        "insecure_redirect",
        `The browser is sent only to an https address, or to http on localhost, 127.0.0.1 or [::1]; it stayed on this page rather than go to ${url.slice(0, 200)}.`,
      );
    }
  }

  #url(
    route: string,
    query?: Record<string, string | undefined>,
    toPublic = false,
  ): string {
    const params = new URLSearchParams();

    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) {
        params.set(name, value);
      }
    }

    const search = params.toString();

    const base = toPublic ? this.#publicBaseUrl : this.#baseUrl;

    return `${base}${AUTH_PATH}/${route}${search ? `?${search}` : ""}`;
  }

  #webAuthn(): WebAuthnCredentials {
    return this.#webAuthnOption ?? navigator.credentials;
  }

  #storage(): PendingStorage {
    return this.#storageOption ?? sessionStorage;
  }

  #pendingKey(state: string): string {
    return `canopy.direct.${this.#publishableKey}.${state}`;
  }

  /**
   * Whether `url` is a return this client answers: a social or SSO
   * sign-in's (`sso_token`) or a social account link's (`link_code`), each
   * with a `state`, or an `error` with a `state` this browser holds a
   * request for. Another OAuth provider's refusal elsewhere in the app
   * (`?error=access_denied&state=…`) is not, and is left as it is. Reads
   * the held request without taking it.
   */
  isReturn(url: string | URL = location.href): boolean {
    const params = new URL(url).searchParams;
    const state = params.get("state");

    if (state === null) {
      return false;
    }

    if (params.has("sso_token") || params.has("link_code")) {
      return true;
    }

    return (
      params.has("error") &&
      this.#storage().getItem(this.#pendingKey(state)) !== null
    );
  }

  #takePending(state: string): Pending | undefined {
    const key = this.#pendingKey(state);
    const storage = this.#storage();
    const raw = storage.getItem(key);

    storage.removeItem(key);

    return raw ? (JSON.parse(raw) as Pending) : undefined;
  }
}

function signedIn(identity: DirectIdentity): SignInStep & {
  status: "signed-in";
} {
  return {
    status: "signed-in",
    identity,
    mfaEnrollmentPending: null,
    recoveryCodes: null,
    deviceRemembered: null,
  };
}

/** The refusal of a refresh answered after the session it was asked for. */
function sessionChangedDuringRefresh(): CanopyAuthError {
  return new CanopyAuthError(
    SESSION_CHANGED,
    "The session ended or was replaced while this refresh was answered: its answer was not kept.",
  );
}

/** The refusal for an account call made while nobody is signed in; nothing is sent. */
function notSignedIn(): CanopyAuthError {
  return new CanopyAuthError(
    "login_required",
    "Nobody is signed in: sign in before calling an account method.",
  );
}

function withoutReturn(url: URL): string {
  const clean = new URL(url.toString());

  for (const name of RETURN_PARAMS) {
    clean.searchParams.delete(name);
  }

  return clean.toString();
}
