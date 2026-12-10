// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SignInForm } from "./sign-in-form";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

const CANOPY = "https://canopy.test";
const PROPS = {
  publishableKey: "pk_test_1",
  canopyOrigin: CANOPY,
  directPath: "/auth/direct",
  identity: null,
};
const IDENTITY = {
  id: "identity_1",
  email: "maya@acme.io",
  first_name: "Maya",
  last_name: "Chen",
};

/** One of the Environment's own sign-up fields. */
const COMPANY = {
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

/** Each request the form sent, by its path, from the page to Canopy or to the proxy. */
let requests: string[];
/** The body of each request the form sent, by its path. */
let bodies: Map<string, unknown>;
/** The Environment's own fields its configuration lists after the built-in ones. */
let ownFields: unknown[];
/** A sign-in held until the person answers the fields it lists. */
let hold: unknown;

function answer(data: unknown): Response {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  requests = [];
  bodies = new Map();
  ownFields = [];
  hold = undefined;
  router.replace.mockClear();
  router.refresh.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
        location.href,
      );

      requests.push(`${url.origin}${url.pathname}`);

      if (typeof init?.body === "string") {
        bodies.set(url.pathname, JSON.parse(init.body) as unknown);
      }

      switch (url.pathname) {
        case "/v1/identity/auth/config":
          return Promise.resolve(
            answer({
              environment_id: "env_1",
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
              languages: ["en"],
              default_language: "en",
              signup_fields: [
                { key: "email", type: "built_in", required: true },
                { key: "password", type: "built_in", required: true },
                ...ownFields,
              ],
            }),
          );
        case "/v1/identity/auth/config/text":
          return Promise.resolve(
            answer({
              language: "en",
              direction: "ltr",
              texts: {},
              refusals: {},
            }),
          );
        case "/v1/identity/auth/config/css":
          return Promise.resolve(answer({ root_class: "hp-root", css: null }));
        case "/auth/direct/v1/identity/auth/login":
          return Promise.resolve(
            answer(
              hold ?? { requires_mfa_challenge: false, identity: IDENTITY },
            ),
          );
        case "/auth/direct/v1/identity/auth/login/profile":
          return Promise.resolve(
            answer({ requires_mfa_challenge: false, identity: IDENTITY }),
          );
        case "/auth/direct/v1/identity/auth/register":
          return Promise.resolve(answer({ message: "Check your email" }));
        default:
          return Promise.resolve(new Response(null, { status: 404 }));
      }
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

async function signIn(): Promise<void> {
  const field = (name: string) =>
    document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  const email = field("email");
  const password = field("password");
  const button = Array.from(document.querySelectorAll("button")).find(
    (each) => each.textContent?.trim() === "authHosted.login.signInButton",
  );

  if (!email || !password || !button) {
    throw new Error("The sign-in screen is not drawn.");
  }

  fireEvent.input(email, { target: { value: IDENTITY.email } });
  fireEvent.input(password, { target: { value: "correct horse" } });
  fireEvent.click(button);
  await settle();
}

describe("SignInForm", () => {
  it("mounts once, reads from Canopy and sends nothing more when it renders again", async () => {
    const { rerender } = render(
      <SignInForm {...PROPS} returnTo="/dashboard" className="panel" />,
    );

    await settle();

    expect(requests).toEqual([
      `${CANOPY}/v1/identity/auth/config`,
      `${CANOPY}/v1/identity/auth/config/text`,
      `${CANOPY}/v1/identity/auth/config/css`,
    ]);
    expect(document.querySelectorAll(".hp-root")).toHaveLength(1);
    expect(document.querySelector(".panel .hp-root")).not.toBeNull();

    for (let i = 0; i < 3; i += 1) {
      rerender(
        <SignInForm {...PROPS} returnTo="/dashboard" className="panel" />,
      );
      await settle();
    }

    expect(requests).toHaveLength(3);
    expect(document.querySelectorAll(".hp-root")).toHaveLength(1);
  });

  it("signs in through the direct route, then goes to returnTo and refreshes", async () => {
    render(<SignInForm {...PROPS} returnTo="/dashboard?tab=1" />);
    await settle();
    await signIn();

    expect(requests.at(-1)).toBe(
      `${location.origin}/auth/direct/v1/identity/auth/login`,
    );
    expect(router.replace).toHaveBeenCalledWith("/dashboard?tab=1");
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("goes to / when returnTo is not a path on this site", async () => {
    for (const returnTo of [
      "https://evil.example/x",
      "//evil.example/x",
      "/\\evil.example",
    ]) {
      cleanup();
      router.replace.mockClear();
      render(<SignInForm {...PROPS} returnTo={returnTo} />);
      await settle();
      await signIn();

      expect(router.replace).toHaveBeenCalledWith("/");
    }
  });

  it("calls onSignedIn instead of navigating when it is given", async () => {
    const onSignedIn = vi.fn();

    render(<SignInForm {...PROPS} onSignedIn={onSignedIn} />);
    await settle();
    await signIn();

    expect(onSignedIn).toHaveBeenCalledWith(
      expect.objectContaining({ status: "signed-in", identity: IDENTITY }),
    );
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("signs straight into the organization it is given, through the direct route, and reports each screen", async () => {
    const onScreenChange = vi.fn();

    render(
      <SignInForm
        {...PROPS}
        organization="org_1"
        onScreenChange={onScreenChange}
        onSignedIn={() => undefined}
      />,
    );
    await settle();

    expect(onScreenChange).toHaveBeenCalledWith("login");

    await signIn();

    expect(bodies.get("/auth/direct/v1/identity/auth/login")).toEqual(
      expect.objectContaining({
        email: IDENTITY.email,
        organization: "org_1",
      }),
    );
  });

  it("asks the Environment's own fields at sign-up, and sends the answers through the direct route", async () => {
    ownFields = [COMPANY];
    render(<SignInForm {...PROPS} initialScreen="sign-up" />);
    await settle();

    const field = (name: string) =>
      document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    const company = field("profile[company]");

    expect(company).not.toBeNull();
    expect(
      document.querySelector(`label[for="${company?.id}"]`)?.textContent,
    ).toBe("Company");

    fireEvent.input(field("email") as HTMLInputElement, {
      target: { value: IDENTITY.email },
    });
    fireEvent.input(field("password") as HTMLInputElement, {
      target: { value: "correct horse" },
    });
    fireEvent.input(company as HTMLInputElement, {
      target: { value: "Acme" },
    });
    fireEvent.submit(company?.form as HTMLFormElement);
    await settle();

    expect(bodies.get("/auth/direct/v1/identity/auth/register")).toEqual(
      expect.objectContaining({
        email: IDENTITY.email,
        profile: { company: "Acme" },
      }),
    );
  });

  it("finishes a sign-in held for answers through the direct route, then goes to returnTo", async () => {
    const onScreenChange = vi.fn();

    hold = {
      requires_mfa_challenge: false,
      requires_profile_completion: true,
      expires_in: 600,
      identity: IDENTITY,
      profile_completion: {
        completion_token: "completion_1",
        fields: [COMPANY],
        expires_at: "2030-01-01T00:00:00.000Z",
      },
    };
    render(
      <SignInForm
        {...PROPS}
        returnTo="/dashboard"
        onScreenChange={onScreenChange}
      />,
    );
    await settle();
    await signIn();

    expect(onScreenChange).toHaveBeenLastCalledWith("finish-profile");
    expect(router.replace).not.toHaveBeenCalled();

    const company = document.querySelector<HTMLInputElement>(
      'input[name="profile[company]"]',
    ) as HTMLInputElement;

    fireEvent.input(company, { target: { value: "Acme" } });
    fireEvent.submit(company.form as HTMLFormElement);
    await settle();

    expect(requests.at(-1)).toBe(
      `${location.origin}/auth/direct/v1/identity/auth/login/profile`,
    );
    expect(bodies.get("/auth/direct/v1/identity/auth/login/profile")).toEqual({
      completion_token: "completion_1",
      profile: { company: "Acme" },
    });
    expect(router.replace).toHaveBeenCalledWith("/dashboard");
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("refuses a direct path on another site", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() =>
      render(
        <SignInForm {...PROPS} directPath="https://evil.example/collect" />,
      ),
    ).toThrow(TypeError);
  });
});
