import {
  createCanopyDirectClient,
  type AccountProfile,
  type AccountSecurity,
  type CanopyDirectClient,
  type DirectAuthConfig,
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
};

/**
 * A stand-in for the Direct API the embedded forms read: the configuration,
 * words and stylesheet, and the signed-in person's own account, answered
 * from memory and counted. The forms' own behaviour is proven in
 * `@canopy-io/browser`; these tests prove each wrapper mounts its form once
 * and sends nothing of its own.
 */
export class FakeDirectApi {
  /** Each request, as its route and query (`config/text?language=ar`). */
  readonly requests: string[] = [];

  readonly fetch = (input: string | URL | Request): Promise<Response> => {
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

    const answers: Record<string, unknown> = {
      config: CONFIG,
      "config/text": {
        language,
        direction: language === "ar" ? "rtl" : "ltr",
        texts: {},
        refusals: {},
      },
      "config/css": { root_class: "hp-root", css: ".hp-root{}" },
      me: PROFILE,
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
