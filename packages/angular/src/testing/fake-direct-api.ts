import {
  createCanopyDirectClient,
  type AccountProfile,
  type AccountSecurity,
  type CanopyDirectClient,
  type DirectAuthConfig,
  type SignupAnswers,
  type SignupField,
} from "@canopy-io/browser";

export const KEY = "pk_test_1";
export const BASE = "https://auth.acme.test";

/** The person the account form is drawn for. */
export const IDENTITY = {
  id: "identity-1",
  email: "ada@acme.test",
  first_name: "Ada",
  last_name: "Lovelace",
};

const PROFILE: AccountProfile = {
  ...IDENTITY,
  avatar_url: null,
  email_verified: true,
  has_password: true,
  email_managed_by_sso: false,
  name_managed: false,
  profile: {},
  version: 1,
  created_at: "2026-01-01T00:00:00Z",
};

const SECURITY: AccountSecurity = {
  two_step_enabled: false,
  recovery_codes_remaining: 0,
  can_add_second_factor: true,
  second_factor_kinds: ["totp", "webauthn"],
  can_add_sign_in_passkey: true,
  can_set_password: false,
  can_change_password: true,
  can_change_email: true,
  step_up_proofs: ["password"],
  linkable_social_providers: [],
};

const PAGE = {
  page: 1,
  take: 20,
  item_count: 0,
  page_count: 1,
  has_previous_page: false,
  has_next_page: false,
};

const CONFIG: DirectAuthConfig = {
  environment_id: "env-1",
  password_login_enabled: true,
  email_otp_login_enabled: false,
  passkey_login_enabled: false,
  native_passkeys_available: false,
  sso_login_enabled: false,
  social_providers: [],
  allow_self_signup: true,
  organizations_create_on_signup: false,
  organizations_membership_required: false,
  require_captcha_login: false,
  require_captcha_signup: false,
  auth_links_base_url: null,
  mfa_trusted_device_days: 30,
  password_policy: {
    min_length: 8,
    max_length: 64,
    require_uppercase: false,
    require_lowercase: false,
    require_numbers: false,
    require_special_char: false,
    breach_check: true,
  },
  branding: {},
  product_display_name: "Acme",
  languages: ["en", "ar"],
  default_language: "en",
  signup_fields: [
    { key: "email", type: "built_in", required: true },
    { key: "password", type: "built_in", required: true },
  ],
};

/** One of the Environment's own sign-up fields: short text, required. */
export const COMPANY: SignupField = {
  key: "company",
  type: "short_text",
  required: true,
  label: "Company",
  help_text: null,
  person_can_see: true,
  person_can_edit: true,
  choices: null,
  max_length: null,
  min: null,
  max: null,
  pattern: null,
  pattern_message: null,
};

/** A request with a body, as the API received it. */
export interface SentRequest {
  route: string;
  method: string;
  body: unknown;
  ifMatch: string | null;
}

/**
 * A stand-in for the Direct API the embedded forms read: the configuration,
 * words and stylesheet, and the signed-in person's own account, answered
 * from memory and counted. The forms' own behaviour is proven in
 * `@canopy-io/browser`; these tests prove each wrapper mounts its form once
 * and sends nothing of its own, and that what the forms send reaches the API.
 */
export class FakeDirectApi {
  /** Each request, as its route and query (`config/text?language=ar`). */
  readonly requests: string[] = [];
  /** Each request that carried a body, in order. */
  readonly sent: SentRequest[] = [];

  /** The Environment's own fields its configuration lists after email and password. */
  ownFields: SignupField[] = [];
  /** The person's saved answers to them, as the profile carries them. */
  answers: SignupAnswers = {};
  /** A sign-in is held until the person answers these, when there are any. */
  owed: SignupField[] = [];
  /** The profile's version, one more after each save. */
  #version = 1;

  readonly fetch = (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const route = url.pathname.split("/v1/identity/auth/")[1] ?? "";
    const language = url.searchParams.get("language") ?? "en";

    this.requests.push(
      url.searchParams.has("language")
        ? `${route}?language=${language}`
        : route,
    );

    const method = init?.method ?? "GET";
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

    if (body !== undefined) {
      this.sent.push({
        route,
        method,
        body,
        ifMatch: new Headers(init?.headers).get("If-Match"),
      });
    }

    if (method === "PATCH" && route === "me") {
      const change = (body as { profile?: SignupAnswers }).profile ?? {};

      this.answers = { ...this.answers, ...change };
      this.#version += 1;
    }

    const signedIn = {
      requires_mfa_challenge: false,
      expires_in: 900,
      identity: IDENTITY,
    };
    const answers: Record<string, unknown> = {
      config: {
        ...CONFIG,
        signup_fields: [...CONFIG.signup_fields, ...this.ownFields],
      },
      login:
        this.owed.length > 0
          ? {
              requires_mfa_challenge: false,
              requires_profile_completion: true,
              expires_in: 600,
              identity: IDENTITY,
              recovery_codes: null,
              profile_completion: {
                completion_token: "completion-1",
                fields: this.owed,
                expires_at: "2030-01-01T00:00:00Z",
              },
            }
          : signedIn,
      "login/profile": signedIn,
      register: { message: "Check your email" },
      "config/text": {
        language,
        direction: language === "ar" ? "rtl" : "ltr",
        texts: {},
        refusals: {},
      },
      "config/css": { root_class: "hp-root", css: ".hp-root{}" },
      me: { ...PROFILE, profile: this.answers, version: this.#version },
      "me/security": SECURITY,
    };
    // The collections, answered as the API answers them: not in `data`.
    const collections: Record<string, unknown> = {
      "mfa/factors": { items: [] },
      "mfa/trusted-devices": { items: [] },
      sessions: { items: [], pagination: PAGE },
      "social-links": { items: [] },
    };

    return Promise.resolve(
      route in answers || route in collections
        ? new Response(
            JSON.stringify(
              route in answers ? { data: answers[route] } : collections[route],
            ),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          )
        : new Response(JSON.stringify({ error: { code: "not_found" } }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          }),
    );
  };

  /** A Direct API client that talks to this stand-in. */
  client(): CanopyDirectClient {
    return createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: BASE,
      fetch: this.fetch,
    });
  }

  /**
   * A client whose session the page's own server holds, with nobody signed
   * in yet: a sign-in's answer names who signed in, and carries no token.
   */
  serverClient(): CanopyDirectClient {
    return createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: `${location.origin}/auth/direct`,
      publicBaseUrl: BASE,
      session: "server",
      identity: null,
      fetch: this.fetch,
    });
  }

  /**
   * A client for the account form: the page's own server holds the session
   * behind a path on this site and names who is signed in, as the Next.js
   * package hands it over, so no refresh is needed to draw the form.
   */
  accountClient(): CanopyDirectClient {
    return createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: `${location.origin}/auth/direct`,
      publicBaseUrl: BASE,
      session: "server",
      identity: IDENTITY,
      fetch: this.fetch,
    });
  }
}
