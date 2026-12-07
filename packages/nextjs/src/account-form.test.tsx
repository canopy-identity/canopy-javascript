// @vitest-environment jsdom
import { SESSION_ENDED_EVENT } from "@canopy-io/browser/account-form";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountForm } from "./account-form";

const CANOPY = "https://canopy.test";
const IDENTITY = {
  id: "identity_1",
  email: "maya@acme.io",
  first_name: "Maya",
  last_name: "Chen",
};
const PROPS = {
  publishableKey: "pk_test_1",
  canopyOrigin: CANOPY,
  directPath: "/auth/direct",
  identity: IDENTITY,
};

/** The six reads the security settings are drawn from, through the proxy. */
const OVERVIEW = [
  "me/security",
  "me",
  "mfa/factors",
  "mfa/trusted-devices",
  "sessions",
  "social-links",
].map((route) => `/auth/direct/v1/identity/auth/${route}`);

/** One of the Environment's own sign-up fields, which the person may change. */
const COMPANY = {
  key: "company",
  type: "short_text",
  required: false,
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

/** Each request the form sent, by its origin and path. */
let requests: string[];
/** Each request's options, by its path. */
let sent: Map<string, RequestInit | undefined>;

function answer(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  requests = [];
  sent = new Map();
  history.replaceState(null, "", "/account");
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
      sent.set(url.pathname, init);

      const route = url.pathname.split("/v1/identity/auth/")[1] ?? "";
      const saving = route === "me" && init?.method === "PATCH";
      const saved = saving
        ? (JSON.parse(init.body as string) as { profile: object }).profile
        : { company: "Initech" };
      const data: Record<string, unknown> = {
        config: {
          environment_id: "env_1",
          password_login_enabled: true,
          social_providers: [],
          password_policy: { min_length: 8, max_length: 64 },
          branding: {},
          product_display_name: "Acme",
          languages: ["en"],
          default_language: "en",
          signup_fields: [
            { key: "email", type: "built_in", required: true },
            { key: "password", type: "built_in", required: true },
            COMPANY,
          ],
        },
        "config/text": {
          language: "en",
          direction: "ltr",
          texts: {},
          refusals: {},
        },
        "config/css": { root_class: "hp-root", css: null },
        me: {
          ...IDENTITY,
          avatar_url: null,
          email_verified: true,
          has_password: true,
          email_managed_by_sso: false,
          name_managed: false,
          profile: saved,
          version: saving ? 2 : 1,
          created_at: "2026-01-01T00:00:00Z",
        },
        "me/security": {
          two_step_enabled: false,
          recovery_codes_remaining: 0,
          can_add_second_factor: true,
          second_factor_kinds: ["totp"],
          can_add_sign_in_passkey: false,
          can_set_password: false,
          can_change_password: true,
          can_change_email: true,
          step_up_proofs: ["password"],
          linkable_social_providers: [],
        },
      };
      const items: Record<string, unknown> = {
        "mfa/factors": { items: [] },
        "mfa/trusted-devices": { items: [] },
        sessions: { items: [], pagination: { page: 1 } },
        "social-links": { items: [] },
      };

      if (route in data) {
        return Promise.resolve(answer({ data: data[route] }));
      }

      if (route in items) {
        return Promise.resolve(answer(items[route]));
      }

      return Promise.resolve(new Response(null, { status: 404 }));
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

describe("AccountForm", () => {
  it("opens for the person the server named, reads through the proxy with its cookie and no token, and sends nothing more when it renders again", async () => {
    const { rerender } = render(<AccountForm {...PROPS} className="panel" />);

    await settle();

    expect(requests.slice(0, 3)).toEqual([
      `${CANOPY}/v1/identity/auth/config`,
      `${CANOPY}/v1/identity/auth/config/text`,
      `${CANOPY}/v1/identity/auth/config/css`,
    ]);
    expect([...requests.slice(3)].sort()).toEqual(
      OVERVIEW.map((path) => `${location.origin}${path}`).sort(),
    );
    expect(
      OVERVIEW.every((path) => {
        const init = sent.get(path);

        return (
          init?.credentials === "include" &&
          new Headers(init.headers).get("authorization") === null
        );
      }),
    ).toBe(true);
    expect(document.querySelectorAll(".panel .hp-root")).toHaveLength(1);

    for (let i = 0; i < 3; i += 1) {
      // A new identity object for the same person, as a server render gives.
      rerender(
        <AccountForm {...PROPS} identity={{ ...IDENTITY }} className="panel" />,
      );
      await settle();
    }

    expect(requests).toHaveLength(9);
    expect(document.querySelectorAll(".hp-root")).toHaveLength(1);
  });

  it("passes each option to the form", async () => {
    const onScreenChange = vi.fn();

    render(
      <AccountForm
        {...PROPS}
        language="en"
        initialScreen="profile"
        appearance={{ "--hp-button-radius": "999px" }}
        returnUrl="https://app.example.com/account"
        onScreenChange={onScreenChange}
      />,
    );
    await settle();

    const root = document.querySelector<HTMLElement>(".hp-root");

    expect(onScreenChange).toHaveBeenCalledWith("profile");
    expect(root?.style.getPropertyValue("--hp-button-radius")).toBe("999px");
    expect(root?.lang).toBe("en");
    // The profile alone is read for the profile screen.
    expect(requests.filter((path) => path.includes("/auth/direct/"))).toEqual([
      `${location.origin}/auth/direct/v1/identity/auth/me`,
    ]);
  });

  it("saves an answer to the Environment's own field from the profile, through the proxy at the version it read", async () => {
    render(<AccountForm {...PROPS} initialScreen="profile" />);
    await settle();

    const company = document.querySelector<HTMLInputElement>(
      'input[name="profile[company]"]',
    ) as HTMLInputElement;

    expect(company.value).toBe("Initech");

    company.value = "Acme";
    company.dispatchEvent(new Event("input", { bubbles: true }));
    company.form?.requestSubmit();
    await settle();

    const save = sent.get("/auth/direct/v1/identity/auth/me");

    expect(save?.method).toBe("PATCH");
    expect(new Headers(save?.headers).get("if-match")).toBe("1");
    expect(JSON.parse(save?.body as string)).toEqual({
      first_name: "Maya",
      last_name: "Chen",
      profile: { company: "Acme" },
    });
    expect(
      document
        .querySelector(".hp-save-bar")
        ?.classList.contains("hp-save-bar--saved"),
    ).toBe(true);
  });

  it("keeps the form for the same person renamed, and mounts it again for another person", async () => {
    const { rerender } = render(<AccountForm {...PROPS} />);

    await settle();

    const form = document.querySelector(".hp-root");

    rerender(
      <AccountForm {...PROPS} identity={{ ...IDENTITY, first_name: "May" }} />,
    );
    await settle();

    expect(requests).toHaveLength(9);
    expect(document.querySelector(".hp-root")).toBe(form);

    rerender(
      <AccountForm {...PROPS} identity={{ ...IDENTITY, id: "identity_2" }} />,
    );
    await settle();

    expect(document.querySelector(".hp-root")).not.toBe(form);
    expect(document.querySelectorAll(".hp-root")).toHaveLength(1);
  });

  it("says the session has ended when nobody is signed in, sending nothing to the proxy", async () => {
    const onSessionEnded = vi.fn();
    const events: unknown[] = [];

    document.addEventListener(SESSION_ENDED_EVENT, (event) => {
      events.push((event as CustomEvent).detail);
    });
    render(
      <AccountForm
        {...PROPS}
        identity={null}
        onSessionEnded={onSessionEnded}
      />,
    );
    await settle();

    expect(onSessionEnded).toHaveBeenCalledWith({ reason: "ended" });
    expect(events).toEqual([{ reason: "ended" }]);
    expect(requests.filter((path) => path.includes("/auth/direct/"))).toEqual(
      [],
    );
  });

  it("ends the session when the proxy says it is over, as the client does", async () => {
    const onSessionEnded = vi.fn();
    const reads = vi.mocked(fetch).getMockImplementation() as typeof fetch;

    // Canopy's public reads answer; every account read is refused.
    vi.mocked(fetch).mockImplementation((input, init) =>
      (typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url
      ).includes("/auth/direct/")
        ? Promise.resolve(
            new Response(
              JSON.stringify({
                error: { code: "auth.account_deactivated", message: "Gone." },
              }),
              { status: 401, headers: { "Content-Type": "application/json" } },
            ),
          )
        : reads(input, init),
    );
    render(<AccountForm {...PROPS} onSessionEnded={onSessionEnded} />);
    await settle();

    expect(requests.slice(0, 3)).toEqual([
      `${CANOPY}/v1/identity/auth/config`,
      `${CANOPY}/v1/identity/auth/config/text`,
      `${CANOPY}/v1/identity/auth/config/css`,
    ]);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(onSessionEnded).toHaveBeenCalledWith({ reason: "ended" });
  });

  it("refuses a direct path on another site", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() =>
      render(
        <AccountForm {...PROPS} directPath="https://evil.example/collect" />,
      ),
    ).toThrow(TypeError);
  });
});
