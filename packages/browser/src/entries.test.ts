// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { afterEach, describe, expect, it, vi } from "vitest";

import type * as Main from "@canopy-io/browser";
import type * as Account from "@canopy-io/browser/account-form";
import type * as Form from "@canopy-io/browser/sign-in-form";

type Entry = typeof Main;
type FormEntry = typeof Form;
type AccountEntry = typeof Account;

const require = createRequire(import.meta.url);

/**
 * The published entries, loaded the two ways an app loads them: `import`
 * picks the ESM build and `require` the CommonJS one. Both read the built
 * package through its own name, so the `exports` map is what is tested.
 */
const loaders: [
  string,
  () => Promise<{ main: Entry; form: FormEntry; account: AccountEntry }>,
][] = [
  [
    "ESM",
    async () => ({
      main: await import("@canopy-io/browser"),
      form: await import("@canopy-io/browser/sign-in-form"),
      account: await import("@canopy-io/browser/account-form"),
    }),
  ],
  [
    "CommonJS",
    () =>
      Promise.resolve({
        main: require("@canopy-io/browser") as Entry,
        form: require("@canopy-io/browser/sign-in-form") as FormEntry,
        account: require("@canopy-io/browser/account-form") as AccountEntry,
      }),
  ],
];

/** A stand-in client with what the form calls to draw its first screen and sign in. */
function fakeClient(signInWithPassword: () => Promise<never>) {
  const texts = new Proxy<Record<string, string>>(
    {},
    {
      get: (_target, key: string) => `T(${key})`,
      has: () => true,
    },
  );

  return {
    publishableKey: "pk_test_1",
    baseUrl: "https://auth.acme.test",
    getConfig: () =>
      Promise.resolve({
        environment_id: "env-1",
        password_login_enabled: true,
        email_otp_login_enabled: false,
        passkey_login_enabled: false,
        sso_login_enabled: false,
        social_providers: [],
        allow_self_signup: false,
        organizations_create_on_signup: false,
        organizations_membership_required: false,
        require_captcha_login: false,
        require_captcha_signup: false,
        auth_links_base_url: "http://localhost:3000",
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
        branding: { product_name: "Acme" },
        product_display_name: "Acme",
        languages: ["en"],
        default_language: "en",
      }),
    getText: () =>
      Promise.resolve({
        language: "en",
        direction: "ltr",
        texts,
        refusals: {},
      }),
    getCss: () => Promise.resolve({ root_class: "hp-root", css: null }),
    start: () => Promise.resolve({ status: "signed-out" }),
    isReturn: () => false,
    subscribe: () => () => undefined,
    getSnapshot: () => ({ status: "signed-out" }),
    getIdentity: () => null,
    resolveSso: () => Promise.resolve({ sso_available: false }),
    signInWithPassword,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

afterEach(() => {
  document.body.replaceChildren();
});

describe.each(loaders)("the %s entries", (_format, load) => {
  it("share one CanopyAuthError: the form knows an error from the main entry's class", async () => {
    const { main, form } = await load();
    const host = document.createElement("div");

    document.body.appendChild(host);

    // Refused for asking too often: the form says how long to wait only when
    // the error is `instanceof` its own `CanopyAuthError`, so this alert
    // shows only when the form's class is the main entry's.
    const client = fakeClient(() =>
      Promise.reject(
        new main.CanopyAuthError("too_many_requests", undefined, 429, 300),
      ),
    );
    const handle = form.mountSignIn(host, {
      client: client as unknown as Main.CanopyDirectClient,
    });

    await handle.ready;

    const root = host.firstElementChild as HTMLElement;
    const email = root.querySelector<HTMLInputElement>('input[name="email"]');
    const password = root.querySelector<HTMLInputElement>(
      'input[name="password"]',
    );

    expect(email).not.toBeNull();
    expect(password).not.toBeNull();

    for (const [input, value] of [
      [email, "ada@acme.test"],
      [password, "correct horse"],
    ] as const) {
      input!.value = value;
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    }

    root.querySelector<HTMLFormElement>("form")!.requestSubmit();
    await settle();

    expect(root.querySelector(".hp-alert-title")?.textContent).toBe(
      "T(authHosted.errors.tooManyAttempts.title)",
    );
    handle.unmount();
  });
});

describe.each(loaders)("the %s account form entry", (_format, load) => {
  it("shares one CanopyAuthError: the form knows a refusal from the main entry's class", async () => {
    const { main, account } = await load();
    const host = document.createElement("div");

    document.body.appendChild(host);

    // No session: the form says the session has ended only when the refusal
    // is `instanceof` its own `CanopyAuthError`, so this shows only when the
    // form's class is the main entry's.
    const client = {
      ...fakeClient(() => Promise.reject(new Error("unused"))),
      getSnapshot: () => ({
        status: "signed-out",
        claims: null,
        identity: null,
        error: null,
      }),
      subscribe: () => () => undefined,
      getSecurity: () =>
        Promise.reject(new main.CanopyAuthError("login_required")),
      getProfile: () => Promise.reject(new Error("unused")),
      listMfaFactors: () => Promise.resolve([]),
      listTrustedDevices: () => Promise.resolve([]),
      listSessions: () => Promise.resolve({ items: [], pagination: {} }),
      listLinkedAccounts: () => Promise.resolve([]),
      // The form drops any step-up proof as it unmounts.
      clearStepUp: () => undefined,
    };
    const ended = vi.fn();
    const handle = account.mountAccount(host, {
      client: client as unknown as Main.CanopyDirectClient,
      onSessionEnded: ended,
    });

    await handle.ready;

    expect(host.querySelector("h1")?.textContent).toBe(
      "T(authHosted.mfaManage.expired_title)",
    );
    expect(ended).toHaveBeenCalledWith({ reason: "ended" });
    handle.unmount();
  });
});

describe.each(["sign-in-form", "account-form"])(
  "the built %s entry",
  (entry) => {
    const cjs = require.resolve(`@canopy-io/browser/${entry}`);
    const esm = cjs.replace(/\.cjs$/, ".js");

    it.each([esm, cjs])(
      "carries no copy of the main entry's classes (%s)",
      (path) => {
        const file = readFileSync(path, "utf8");

        expect(file).not.toMatch(/class extends Error|class CanopyAuthError/);
        expect(file).not.toMatch(/CanopyDirectClient = class/);
      },
    );

    it("loads the main entry in CommonJS rather than bundling it", () => {
      expect(readFileSync(cjs, "utf8")).toContain("require('./index.cjs')");
    });
  },
);

describe("the entries' exports", () => {
  it("keeps the account form out of the main entry and the sign-in form's", async () => {
    const main = await import("@canopy-io/browser");
    const form = await import("@canopy-io/browser/sign-in-form");
    const account = await import("@canopy-io/browser/account-form");

    expect("mountAccount" in main).toBe(false);
    expect("mountAccount" in form).toBe(false);
    expect("mountSignIn" in account).toBe(false);
    expect(typeof account.mountAccount).toBe("function");
    expect(account.SESSION_ENDED_EVENT).toBe("canopy-account:session-ended");
  });
});
