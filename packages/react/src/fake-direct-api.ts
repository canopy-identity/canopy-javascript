import {
  createCanopyDirectClient,
  type CanopyDirectClient,
  type DirectAuthConfig,
} from "@canopy-io/browser";

export const KEY = "pk_test_1";
export const BASE = "https://auth.acme.test";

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
 * A stand-in for the Direct API the embedded form reads: its configuration,
 * words and stylesheet, answered from memory and counted. The form's own
 * behaviour is proven in `@canopy-io/browser`; these tests prove the wrapper
 * mounts it once and sends nothing of its own.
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
    const route = url.pathname.slice("/v1/identity/auth/".length);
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
    };

    return Promise.resolve(
      route in answers
        ? new Response(JSON.stringify({ data: answers[route] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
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
}
