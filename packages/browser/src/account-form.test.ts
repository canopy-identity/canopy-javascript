// @vitest-environment jsdom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import type {
  AccountFactor,
  AccountProfile,
  AccountSecurity,
  AccountSession,
  FactorEnrolled,
  LinkedAccount,
  TrustedDevice,
} from "./account.js";
import {
  type AccountFormHandle,
  mountAccount,
  type MountAccountOptions,
  SESSION_ENDED_EVENT,
} from "./account-form.js";
import type {
  CanopyDirectClient,
  CustomSignupField,
  DirectAuthConfig,
  DirectAuthText,
  DirectSessionSnapshot,
  SignupField,
} from "./direct.js";
import { CanopyAuthError } from "./errors.js";

const CSS = ".hp-root{--_hp-button:#0066cc}";

/** Real wording for the keys a test reads closely; every other key reads as `T(key)`. */
const WORDING: Record<string, string> = {
  "authHosted.mfaManage.notices.method_added": "{{name}} is set up.",
  "authHosted.mfaManage.notices.method_removed": "{{name}} is removed.",
  "authHosted.mfaManage.notices.passkey_added": "{{name}} is added.",
  "authHosted.mfaManage.notices.account_linked": "{{name}} is linked.",
  "authHosted.mfaManage.notices.account_unlinked": "{{name}} is unlinked.",
  "authHosted.mfaManage.removeFactor.callout": "{{label}} will be removed.",
  "authHosted.mfaManage.sessions.footer_count": "Sessions: {{count}}",
  "authHosted.mfaManage.twoStep.footer_methods": "Methods: {{count}}",
  "authHosted.mfaManage.device_name": "{{browser}} on {{os}}",
  "authHosted.mfaManage.emailCode.sent": "We sent a 6-digit code to {{email}}.",
  "authHosted.formEmailChange.codeBody":
    "We've sent a 6-digit code to {{email}}.",
  "authHosted.mfaManage.linkedAccounts.link_title": "Link {{name}}",
  "authHosted.mfaManage.linkedAccounts.unlink_title": "Unlink {{name}}",
  "authHosted.mfaManage.linkedAccounts.unlink_submit": "Unlink {{name}}",
  "authHosted.mfaManage.linkedAccounts.link_submit": "Continue to {{name}}",
  "authHosted.mfaManage.linkedAccounts.refusals.linkTaken":
    "That {{name}} account is already linked to someone else here.",
  "authHosted.mfaManage.linkedAccounts.refusals.alreadyLinked":
    "You already have a {{name}} account linked. Unlink it before linking another.",
  "authHosted.mfaManage.linkedAccounts.refusals.ssoManaged":
    "Your organization's single sign-on manages this account, so it can't link other accounts.",
  "authHosted.mfaManage.linkedAccounts.refusals.providerOff":
    "{{name}} isn't available to link right now.",
  "authHosted.mfaManage.linkedAccounts.refusals.notFound":
    "That linked account no longer exists.",
  "authHosted.mfaManage.linkedAccounts.refusals.failed":
    "We couldn't link {{name}}. Try again.",
  "authHosted.mfaManage.linkedAccounts.refusals.providerUnreachable":
    "We couldn't reach {{name}}. Try again.",
  "authHosted.common.genericError": "Something went wrong. Please try again.",
  "authHosted.errors.tooManyAttempts.title": "Too many attempts",
  "authHosted.mfaManage.linkedAccounts.refusals.lastSignInMethod":
    "This is your only way to sign in. Set a password or link another account first.",
  "authHosted.mfaManage.removeFactor.passkey_subtitle":
    'Verify your identity to remove "{{label}}".',
  "authHosted.mfaManage.account.length": "Use {{min}} to {{max}} characters.",
  "authHosted.mfaManage.profile.details_detail":
    "The details {{app}} keeps about you.",
  "authHosted.mfaManage.profile.locked":
    "{{app}} manages this, so it can't be changed here.",
  "authHosted.mfaManage.profile.footer_unsaved":
    "{count, plural, =1 {# unsaved change} other {# unsaved changes}}",
  "authHosted.mfaManage.profile.footer_refused":
    "{count, plural, =1 {Fix # field to save} other {Fix # fields to save}}",
  "authHosted.fields.limit": "Up to {{max}} characters",
};

function text(language = "en"): DirectAuthText {
  return {
    language,
    direction: "ltr",
    texts: new Proxy(WORDING, {
      // A field's own wording is served only where the Environment wrote it.
      get: (target, key: string) =>
        target[key] ??
        (key.startsWith("signupFields.") ? undefined : `T(${key})`),
      has: () => true,
    }),
    refusals: {},
  };
}

function config(): DirectAuthConfig {
  return {
    environment_id: "env-1",
    password_login_enabled: true,
    email_otp_login_enabled: false,
    passkey_login_enabled: false,
    native_passkeys_available: false,
    sso_login_enabled: false,
    social_providers: [],
    allow_self_signup: false,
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
    branding: { product_name: "Acme" },
    product_display_name: "Acme",
    languages: ["en", "fr"],
    default_language: "en",
    signup_fields: [
      { key: "first_name", type: "built_in", required: true },
      { key: "last_name", type: "built_in", required: false },
      { key: "email", type: "built_in", required: true },
      { key: "password", type: "built_in", required: true },
    ],
  };
}

function security(overrides: Partial<AccountSecurity> = {}): AccountSecurity {
  return {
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
    ...overrides,
  };
}

function profile(overrides: Partial<AccountProfile> = {}): AccountProfile {
  return {
    id: "identity-1",
    email: "ada@acme.test",
    first_name: "Ada",
    last_name: "Lovelace",
    avatar_url: null,
    email_verified: true,
    has_password: true,
    email_managed_by_sso: false,
    name_managed: false,
    profile: {},
    version: 3,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const TOTP: AccountFactor = {
  id: "f-1",
  type: "totp",
  label: "iPhone",
  enrolled_at: "2026-02-01T00:00:00Z",
  last_used_at: null,
  webauthn_rp_id: null,
  second_factor: true,
  allowed: true,
  counts_as_second_factor: true,
};

const PASSKEY: AccountFactor = {
  id: "f-2",
  type: "webauthn",
  label: "MacBook",
  enrolled_at: "2026-02-01T00:00:00Z",
  last_used_at: "2026-03-01T00:00:00Z",
  webauthn_rp_id: "acme.test",
  second_factor: false,
  allowed: true,
  counts_as_second_factor: false,
};

const CHROME_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

function session(overrides: Partial<AccountSession> = {}): AccountSession {
  return {
    id: "s-1",
    ip_address: "203.0.113.5",
    user_agent: CHROME_MAC,
    is_current: true,
    created_at: "2026-04-01T00:00:00Z",
    expires_at: "2026-05-01T00:00:00Z",
    ...overrides,
  };
}

const DEVICE: TrustedDevice = {
  id: "d-1",
  environment_id: "env-1",
  label: CHROME_MAC,
  ip_address: null,
  created_at: "2026-04-01T00:00:00Z",
  last_seen_at: "2026-04-02T00:00:00Z",
  expires_at: "2026-05-01T00:00:00Z",
};

const LINK: LinkedAccount = {
  id: "l-1",
  label: "GitHub",
  slug: "github",
  kind: "github",
  email: "ada@github.test",
  linked_at: "2026-04-01T00:00:00Z",
  last_used_at: null,
};

interface Setup {
  security?: Partial<AccountSecurity>;
  profile?: Partial<AccountProfile>;
  factors?: AccountFactor[];
  devices?: TrustedDevice[];
  sessions?: AccountSession[];
  links?: LinkedAccount[];
  status?: DirectSessionSnapshot["status"];
}

/** A stand-in client: every call is a mock a test can answer. */
function fakeClient(setup: Setup = {}) {
  const answer = <T>(value: () => T) => vi.fn(() => Promise.resolve(value()));
  const done = () => answer((): void => undefined);
  const held = () => answer(() => ({ expires_at: "2026-12-01T00:05:00Z" }));
  const listeners = new Set<() => void>();
  let snapshot: DirectSessionSnapshot = {
    status: setup.status ?? "signed-in",
    claims: null,
    identity: null,
    error: null,
  };
  const sessions = setup.sessions ?? [session()];
  const setStatus = (status: DirectSessionSnapshot["status"]) => {
    snapshot = { ...snapshot, status };

    for (const listener of listeners) {
      listener();
    }
  };
  const client = {
    publishableKey: "pk_test_1",
    baseUrl: "https://auth.acme.test",
    getConfig: answer(config),
    getText: vi.fn((language?: string, _options?: { form?: string }) =>
      Promise.resolve(text(language)),
    ),
    getCss: answer(() => ({ root_class: "hp-root", css: CSS })),
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    start: vi.fn(() => {
      setStatus("signed-in");

      return Promise.resolve({ status: "signed-in" } as unknown);
    }),
    isReturn: vi.fn((url: URL) => {
      const params = url.searchParams;

      return (
        params.has("state") &&
        ["sso_token", "link_code", "error"].some((name) => params.has(name))
      );
    }),
    hasStepUp: vi.fn(() => false),
    clearStepUp: vi.fn(),
    getSecurity: answer(() => security(setup.security)),
    getProfile: answer(() => profile(setup.profile)),
    updateProfile: vi.fn(
      (update: { firstName?: string; lastName?: string; version: number }) =>
        Promise.resolve(
          profile({
            ...setup.profile,
            first_name: update.firstName ?? "Ada",
            last_name: update.lastName ?? "Lovelace",
            version: update.version + 1,
          }),
        ),
    ),
    listMfaFactors: answer(() => setup.factors ?? []),
    listTrustedDevices: answer(() => setup.devices ?? []),
    listSessions: answer(() => ({
      items: sessions,
      pagination: {
        page: 1,
        take: 20,
        item_count: sessions.length,
        page_count: 1,
        has_previous_page: false,
        has_next_page: false,
      },
    })),
    listLinkedAccounts: answer(() => setup.links ?? []),
    changePassword: done(),
    setPassword: done(),
    requestEmailChange: done(),
    confirmEmailChange: done(),
    revokeSession: done(),
    revokeOtherSessions: answer(() => ({ revoked_count: 1 })),
    revokeAllSessions: vi.fn(() => {
      setStatus("signed-out");

      return Promise.resolve();
    }),
    startTotpEnrollment: answer(() => ({
      enrollment_token: "enroll-1",
      otpauth_uri: "otpauth://totp/Acme:ada?secret=JBSWY3DPEHPK3PXP",
      manual_entry_key: "JBSW Y3DP EHPK 3PXP",
    })),
    verifyTotpEnrollment: vi.fn((enrollment: { label: string }) =>
      Promise.resolve<FactorEnrolled>({
        factor: { ...TOTP, label: enrollment.label },
        recovery_codes: ["aaaa-bbbb", "cccc-dddd"],
        recovery_codes_generation: 1,
      }),
    ),
    addSecurityKey: vi.fn((options: { label: string }) =>
      Promise.resolve({
        factor: { ...PASSKEY, label: options.label, second_factor: true },
        recovery_codes: null,
        recovery_codes_generation: null,
      }),
    ),
    addSignInPasskey: vi.fn((options: { label: string }) =>
      Promise.resolve({
        factor: { ...PASSKEY, label: options.label },
        recovery_codes: null,
        recovery_codes_generation: null,
      }),
    ),
    removeMfaFactor: done(),
    regenerateRecoveryCodes: answer(() => ({
      recovery_codes: ["eeee-ffff", "gggg-hhhh"],
      recovery_codes_generation: 2,
    })),
    revokeTrustedDevice: done(),
    revokeAllTrustedDevices: done(),
    stepUpWithTotp: held(),
    stepUpWithRecoveryCode: held(),
    stepUpWithPassword: held(),
    stepUpWithEmailCode: held(),
    stepUpWithPasskey: held(),
    sendStepUpEmailCode: done(),
    linkSocialAccount: done(),
    unlinkSocialAccount: done(),
    /** The session ends on its own, as a refused refresh ends it. */
    end: () => setStatus("signed-out"),
  };

  return client;
}

type FakeClient = ReturnType<typeof fakeClient>;

/**
 * The classes a `<button>` in the form may carry: those the hosted markup
 * puts on a `<button>`, each of which the kit stylesheet
 * (`apps/canopy-api/src/oauth/views/kit/kit-styles.ts`) styles over the
 * browser's own button look. A class drawn on an `<a>` by the hosted page
 * (`hp-tab`, `hp-back`, `hp-row__link`, `hp-row__button`, `hp-choice`) is
 * not here: on a button it would show the browser's own look.
 */
const BUTTON_CLASSES = new Set([
  // `button()` in kit/components.ts; `.hp-button` sets the font, border and
  // background, and each variant its colours.
  "hp-button",
  "hp-button--primary",
  "hp-button--secondary",
  // The confirm pages' submit (security-page.ts, `variant: "danger"`).
  "hp-button--danger",
  // The save bar's Discard and Save (`saveBar()`, `small: true`).
  "hp-button--small",
  // A copy button once it has copied (the kit script adds it).
  "hp-button--done",
  // The show-password toggle (`field()`'s `reveal`); `.hp-show` resets it.
  "hp-show",
  // The method rows (`methodRows()`); `.hp-method` resets it.
  "hp-method",
  // A row menu item that posts (`rowMenu()`); `.hp-menu__item` resets it.
  "hp-menu__item",
  "hp-menu__item--danger",
  // A text link drawn as a button (form-verify-page.ts); `.hp-link` resets it.
  "hp-link",
]);

/**
 * The classes the kit draws only on a `<button>` (`field()`'s reveal,
 * `methodRows()`, `socialButtons()`, `copyButton()` once it has
 * copied): an `<a>` carrying one is a control drawn as a link where the
 * hosted page draws a button. `hp-link`, `hp-button` and `hp-menu__item` are
 * drawn on both, so a class cannot say which a control should be.
 */
const BUTTON_ONLY_CLASSES = new Set([
  "hp-show",
  "hp-method",
  "hp-button--social",
  "hp-button--done",
]);

let host: HTMLElement;
let handles: AccountFormHandle[] = [];
let observer: MutationObserver;
let strayButtons: string[] = [];

/** Every button any screen draws, checked against `BUTTON_CLASSES` as it is drawn. */
function checkButtons(node: Node): void {
  if (!(node instanceof Element)) {
    return;
  }

  const buttons = [
    ...(node.matches("button") ? [node] : []),
    ...Array.from(node.querySelectorAll("button")),
  ];

  for (const button of buttons) {
    for (const name of Array.from(button.classList)) {
      if (!BUTTON_CLASSES.has(name)) {
        strayButtons.push(`${name} on "${button.textContent?.trim() ?? ""}"`);
      }
    }
  }

  const anchors = [
    ...(node.matches("a") ? [node] : []),
    ...Array.from(node.querySelectorAll("a")),
  ];

  for (const link of anchors) {
    for (const name of Array.from(link.classList)) {
      if (BUTTON_ONLY_CLASSES.has(name)) {
        strayButtons.push(
          `${name} on the link "${link.textContent?.trim() ?? ""}"`,
        );
      }
    }
  }
}

beforeEach(() => {
  history.replaceState(null, "", "/account");
  host = document.createElement("div");
  document.body.appendChild(host);
  strayButtons = [];
  observer = new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach(checkButtons);
    }
  });
  observer.observe(host, { childList: true, subtree: true });
});

afterEach(() => {
  observer.takeRecords().forEach((record) => {
    record.addedNodes.forEach(checkButtons);
  });
  observer.disconnect();

  // No screen any test drew put a class on a button the stylesheet styles
  // only on a link.
  expect(strayButtons).toEqual([]);

  for (const handle of handles) {
    handle.unmount();
  }

  handles = [];
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(
  client: FakeClient,
  options: Omit<MountAccountOptions, "client"> = {},
): Promise<AccountFormHandle> {
  const handle = mountAccount(host, {
    client: client as unknown as CanopyDirectClient,
    ...options,
  });

  handles.push(handle);
  await handle.ready;

  return handle;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function root(): HTMLElement {
  return host.firstElementChild as HTMLElement;
}

function heading(): string {
  return root().querySelector("h1")?.textContent ?? "";
}

function alertText(): string {
  return root().querySelector(".hp-slot .hp-alert")?.textContent ?? "";
}

function fill(name: string, value: string): void {
  const input = root().querySelector<HTMLInputElement>(
    `input[name="${name}"]:not([type="hidden"])`,
  );

  if (!input) {
    throw new Error(`No input named ${name}`);
  }

  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function controls(): HTMLElement[] {
  return Array.from(
    root().querySelectorAll<HTMLElement>("button, a[href], summary"),
  );
}

/** A button, or a link the hosted page draws as an `<a>`, by its text. */
function find(label: string): HTMLElement | undefined {
  return Array.from(root().querySelectorAll<HTMLElement>("button, a")).find(
    (each) => each.textContent?.trim() === label && !each.closest("[hidden]"),
  );
}

async function press(label: string): Promise<void> {
  const control = find(label);

  if (!control) {
    throw new Error(
      `No button "${label}" in ${controls()
        .map((each) => each.textContent?.trim())
        .join(" | ")}`,
    );
  }

  control.click();
  await settle();
}

const M = (key: string) => `T(authHosted.mfaManage.${key})`;

/** Set up a method: "Verify it's you" with the password, then the picker. */
async function openPicker(): Promise<void> {
  await press(M("twoStep.set_up_first"));
  fill("password", "correct horse");
  await press(M("addFactor.step_up_submit"));
}

/**
 * Stand-ins for the browser's file addresses, which jsdom lacks, and a stop
 * to jsdom's navigation, which it does not implement: what a press would
 * download is what the link points at when the press ends.
 */
function stubFiles() {
  const files: Blob[] = [];
  const revoked: string[] = [];
  const original = {
    createObjectURL: Object.getOwnPropertyDescriptor(URL, "createObjectURL"),
    revokeObjectURL: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL"),
  };
  const downloads: { href: string; download: string }[] = [];
  const follow = (event: MouseEvent) => {
    const link = (event.target as Element).closest("a[download]");

    if (link instanceof HTMLAnchorElement) {
      downloads.push({ href: link.href, download: link.download });
      event.preventDefault();
    }
  };

  URL.createObjectURL = (file: Blob) => {
    files.push(file);

    return `blob:https://app.acme.test/${files.length}`;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
  window.addEventListener("click", follow);
  onTestFinished(() => {
    window.removeEventListener("click", follow);

    for (const [name, descriptor] of Object.entries(original)) {
      if (descriptor) {
        Object.defineProperty(URL, name, descriptor);
      } else {
        Reflect.deleteProperty(URL, name);
      }
    }
  });

  return { files, revoked, downloads };
}

/** Every attribute value in the form. */
function attributeValues(): string[] {
  return Array.from(root().querySelectorAll("*")).flatMap((each) =>
    Array.from(each.attributes).map((attribute) => attribute.value),
  );
}

describe("drawing", () => {
  it("reads the account form's words and the security settings, and draws the hosted page", async () => {
    const client = fakeClient();

    await mount(client);

    expect(client.getText).toHaveBeenCalledWith("en", { form: "account" });
    expect(root().className).toBe("hp-root");
    expect(root().dataset["page"]).toBe("security");
    expect(root().querySelector(".hp-col")?.className).toBe(
      "hp-col hp-col--wide",
    );
    expect(heading()).toBe(M("title"));
    expect(root().querySelector(".hp-sub")?.textContent).toBe(M("subtitle"));
    expect(document.head.querySelector("style")?.textContent).toBe(CSS);

    for (const read of [
      client.getSecurity,
      client.getProfile,
      client.listMfaFactors,
      client.listTrustedDevices,
      client.listSessions,
      client.listLinkedAccounts,
    ]) {
      expect(read).toHaveBeenCalledTimes(1);
    }
  });

  it("draws each control as the hosted page's element: links as links, buttons as buttons", async () => {
    await mount(
      fakeClient({
        factors: [TOTP],
        security: { two_step_enabled: true },
        sessions: [session(), session({ id: "s-2", is_current: false })],
      }),
    );

    const tagOf = (selector: string) =>
      Array.from(root().querySelectorAll(selector)).map(
        (each) => `${each.tagName}${each.getAttribute("href") ?? ""}`,
      );

    expect(tagOf(".hp-tab")).toEqual(["A#", "A#"]);
    expect(tagOf(".hp-row__button")).toEqual(["A#", "A#", "A#"]);
    expect(tagOf(".hp-row__link")).toEqual(["A#"]);
    expect(tagOf(".hp-rows__actions .hp-button")).toEqual(["A#", "A#"]);
    expect(tagOf(".hp-menu__toggle")).toEqual(["SUMMARY", "SUMMARY"]);
    // Remove opens a screen (a link); Sign out posts (a form's button).
    expect(tagOf(".hp-menu__item")).toEqual(["A#", "BUTTON"]);

    await press(M("signedIn.sign_out_everywhere_else"));

    expect(tagOf(".hp-back")).toEqual(["A#"]);
    expect(tagOf(".hp-actions > *")).toEqual(["A#", "BUTTON"]);
  });

  it("opens a link from the keyboard, without leaving the page", async () => {
    await mount(fakeClient());

    const tab = root().querySelectorAll<HTMLAnchorElement>(".hp-tab")[1];
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });

    tab?.focus();

    expect(document.activeElement).toBe(tab);

    tab?.dispatchEvent(event);
    await settle();

    expect(event.defaultPrevented).toBe(true);
    expect(location.pathname).toBe("/account");
    expect(heading()).toBe(M("title"));
    expect(
      root().querySelector('.hp-tab[aria-current="page"]')?.textContent,
    ).toBe(M("tabs.profile"));
  });

  it("draws the tabs between the head and the alert, the current one marked", async () => {
    await mount(fakeClient());

    const tabs = root().querySelector("nav.hp-tabs");

    expect(tabs?.getAttribute("aria-label")).toBe(M("tabs.label"));
    expect(tabs?.previousElementSibling?.className).toBe("hp-head");
    expect(
      Array.from(tabs?.querySelectorAll(".hp-tab") ?? []).map((tab) => [
        tab.textContent,
        tab.getAttribute("aria-current"),
      ]),
    ).toEqual([
      [M("tabs.security"), "page"],
      [M("tabs.profile"), null],
    ]);
  });

  it("draws how you sign in, two-step verification, sessions and trusted devices as the hosted sections", async () => {
    await mount(
      fakeClient({
        factors: [TOTP, PASSKEY],
        security: { two_step_enabled: true, recovery_codes_remaining: 7 },
        devices: [DEVICE],
        sessions: [session(), session({ id: "s-2", is_current: false })],
        links: [LINK],
        status: "signed-in",
      }),
    );

    const sections = Array.from(root().querySelectorAll("section.hp-section"));

    expect(
      sections.map((each) => each.querySelector("h2")?.textContent),
    ).toEqual([
      M("signIn.section_title"),
      `${M("twoStep.section_title")}${M("twoStep.state_on")}`,
      M("signedIn.section_title"),
      M("signedIn.trusted_title"),
    ]);

    const titles = (index: number) =>
      Array.from(sections[index]?.querySelectorAll(".hp-row__title") ?? []).map(
        (each) => each.textContent,
      );

    expect(titles(0)).toEqual([
      M("signIn.email_label"),
      M("signIn.password_label"),
      "MacBook",
      M("signIn.passkey_label"),
      "GitHub",
    ]);
    expect(titles(1)).toEqual(["iPhone", M("twoStep.codes_title")]);
    expect(titles(2)).toEqual([
      `Chrome on macOS${M("sessions.this_device")}`,
      "Chrome on macOS",
    ]);
    expect(sections[2]?.querySelector(".hp-rows__note")?.innerHTML).toBe(
      "Sessions: <b>2</b>",
    );
    // The current session has no menu; another one does.
    expect(sections[2]?.querySelectorAll(".hp-menu")).toHaveLength(1);
    expect(
      sections[2]
        ?.querySelector(".hp-menu__toggle")
        ?.getAttribute("aria-label"),
    ).toBe(M("twoStep.actions"));
  });

  it("follows the browser's language, and asks for it", async () => {
    vi.stubGlobal("navigator", { ...navigator, languages: ["fr-CA"] });

    const client = fakeClient();

    await mount(client);

    expect(client.getText).toHaveBeenCalledWith("fr", { form: "account" });
    expect(root().lang).toBe("fr");
  });
});

describe("what the person may do", () => {
  it("leaves out the email change when the address is managed", async () => {
    await mount(fakeClient({ security: { can_change_email: false } }));

    const row = root().querySelector(".hp-row") as HTMLElement;

    expect(row.querySelector(".hp-row__detail")?.textContent).toBe(
      `ada@acme.test · ${M("signIn.email_managed")}`,
    );
    expect(row.querySelector("button")).toBeNull();
  });

  it("leaves out the password row when there is none to change or set", async () => {
    await mount(
      fakeClient({
        security: { can_change_password: false, can_set_password: false },
      }),
    );

    expect(find(M("signIn.change"))).toBeDefined();
    expect(root().textContent).not.toContain(M("signIn.password_label"));
  });

  it("offers to set a password to a person who may have one", async () => {
    await mount(
      fakeClient({
        security: { can_change_password: false, can_set_password: true },
      }),
    );

    expect(find(M("password.set_link"))).toBeDefined();
  });

  it("offers no add buttons to a person with nothing to add", async () => {
    await mount(
      fakeClient({
        security: {
          can_add_second_factor: false,
          second_factor_kinds: [],
          can_add_sign_in_passkey: false,
        },
      }),
    );

    expect(root().textContent).not.toContain(M("twoStep.section_title"));
    expect(find(M("signIn.passkey_add_link"))).toBeUndefined();
    expect(find(M("twoStep.add_method"))).toBeUndefined();
    expect(find(M("twoStep.set_up_first"))).toBeUndefined();
  });

  it("lists a held method without the Add method button when no more can be added", async () => {
    await mount(
      fakeClient({
        factors: [TOTP],
        security: {
          two_step_enabled: true,
          can_add_second_factor: false,
          second_factor_kinds: [],
        },
      }),
    );

    expect(root().textContent).toContain("iPhone");
    expect(find(M("twoStep.add_method"))).toBeUndefined();
  });

  it("offers each provider the person may link, and leaves out trusted devices when there are none", async () => {
    await mount(
      fakeClient({
        security: {
          linkable_social_providers: [
            { slug: "google", kind: "google", label: "Google" },
          ],
        },
      }),
    );

    expect(root().textContent).toContain("Google");
    expect(find(M("linkedAccounts.link_link"))).toBeDefined();
    expect(root().textContent).not.toContain(M("signedIn.trusted_title"));
  });
});

/** The Environment's own fields, one of each kind, and one the person may see and not change. */
const OWN_FIELDS: SignupField[] = [
  { key: "first_name", type: "built_in", required: true },
  { key: "last_name", type: "built_in", required: false },
  { key: "email", type: "built_in", required: true },
  { key: "password", type: "built_in", required: true },
  ownField({
    key: "team",
    type: "dropdown",
    label: "Team",
    choices: [
      { value: "ops", label: "Operations" },
      { value: "eng", label: "Engineering" },
    ],
  }),
  ownField({
    key: "bio",
    type: "long_text",
    label: "About you",
    max_length: 200,
  }),
  ownField({ key: "seats", type: "number", label: "Seats", min: 1, max: 50 }),
  ownField({
    key: "news",
    type: "checkbox",
    label: "Send me news",
    required: false,
  }),
  ownField({
    key: "plan",
    type: "short_text",
    label: "Plan",
    person_can_edit: false,
  }),
  ownField({
    key: "notes",
    type: "short_text",
    label: "Notes",
    person_can_see: false,
  }),
];

function ownField(
  overrides: Partial<CustomSignupField> &
    Pick<CustomSignupField, "key" | "type" | "label">,
): CustomSignupField {
  return {
    required: false,
    help_text: null,
    max_length: null,
    min: null,
    max: null,
    pattern: null,
    pattern_message: null,
    choices: null,
    person_can_see: true,
    person_can_edit: true,
    ...overrides,
  };
}

function withOwnFields(client: FakeClient): FakeClient {
  client.getConfig.mockResolvedValue({
    ...config(),
    signup_fields: OWN_FIELDS,
  });

  return client;
}

/** A button by its text, hidden or not. */
function control(label: string): HTMLButtonElement | undefined {
  return Array.from(root().querySelectorAll("button")).find(
    (each) => each.textContent?.trim() === label,
  );
}

function saveBarNote(): string {
  return root().querySelector(".hp-save-bar__note")?.textContent ?? "";
}

describe("the profile", () => {
  it("reads the profile and draws the names to edit in one form ending in the save bar", async () => {
    const client = fakeClient();

    await mount(client);
    await press(M("tabs.profile"));

    expect(client.getProfile).toHaveBeenCalledTimes(2);
    expect(root().dataset["page"]).toBe("security");
    expect(heading()).toBe(M("title"));

    const first = root().querySelector<HTMLInputElement>(
      'input[name="first_name"]',
    );

    expect(first?.value).toBe("Ada");
    expect(first?.readOnly).toBe(false);
    expect(first?.maxLength).toBe(100);
    expect(first?.getAttribute("data-hp-saved")).toBe("Ada");
    // The names share a row, and no per-field pencil is drawn.
    expect(
      root().querySelector(".hp-pair input[name=last_name]"),
    ).not.toBeNull();
    expect(root().querySelector(".hp-edit")).toBeNull();
    expect(root().querySelector("form")?.hasAttribute("data-hp-fields")).toBe(
      true,
    );
    expect(root().querySelector(".hp-save-bar")?.className).toBe(
      "hp-save-bar hp-save-bar--clean",
    );
    expect(saveBarNote()).toBe(M("profile.footer_plain"));
    expect(control(M("profile.save"))?.hidden).toBe(true);
    expect(control(M("profile.discard"))?.hidden).toBe(true);
    // With only the names on the list, there is no details section.
    expect(root().textContent).not.toContain(M("profile.details_title"));
  });

  it("counts unsaved changes, and says so once they are undone", async () => {
    await mount(fakeClient(), { initialScreen: "profile" });

    fill("first_name", "Augusta");

    expect(saveBarNote()).toBe("1 unsaved change");
    expect(root().querySelector(".hp-save-bar")?.className).toBe(
      "hp-save-bar hp-save-bar--unsaved",
    );
    expect(control(M("profile.save"))?.hidden).toBe(false);

    fill("last_name", "King");

    expect(saveBarNote()).toBe("2 unsaved changes");

    fill("first_name", "Ada");
    fill("last_name", "Lovelace");

    expect(saveBarNote()).toBe(M("profile.footer_clean"));
    expect(control(M("profile.save"))?.hidden).toBe(true);
  });

  it("discards the changes made, back to what is saved", async () => {
    const client = fakeClient();

    await mount(client, { initialScreen: "profile" });
    fill("first_name", "Augusta");
    await press(M("profile.discard"));

    expect(
      root().querySelector<HTMLInputElement>('input[name="first_name"]')?.value,
    ).toBe("Ada");
    expect(saveBarNote()).toBe(M("profile.footer_plain"));
    expect(client.updateProfile).not.toHaveBeenCalled();
  });

  it("saves the names at the version it was read at, and says it saved", async () => {
    const client = fakeClient();

    await mount(client, { initialScreen: "profile" });
    fill("first_name", " Augusta ");
    await press(M("profile.save"));

    expect(client.updateProfile).toHaveBeenCalledWith({
      firstName: "Augusta",
      lastName: "Lovelace",
      profile: {},
      version: 3,
    });
    expect(root().querySelector(".hp-save-bar")?.className).toBe(
      "hp-save-bar hp-save-bar--saved",
    );
    expect(saveBarNote()).toBe(M("profile.footer_saved"));
    expect(
      root()
        .querySelector<HTMLInputElement>('input[name="first_name"]')
        ?.getAttribute("data-hp-saved"),
    ).toBe("Augusta");
  });

  it("says Saving on the button while the save is out", async () => {
    const client = fakeClient();
    let finish: (value: AccountProfile) => void = () => undefined;

    client.updateProfile.mockReturnValueOnce(
      new Promise<AccountProfile>((resolve) => {
        finish = resolve;
      }),
    );
    await mount(client, { initialScreen: "profile" });
    fill("first_name", "Augusta");
    control(M("profile.save"))?.click();

    expect(control(M("profile.saving"))).toBeDefined();

    finish(profile({ first_name: "Augusta", version: 4 }));
    await settle();
  });

  it("says when the profile changed somewhere else, and shows it as it now stands", async () => {
    const client = fakeClient();

    client.updateProfile.mockRejectedValueOnce(
      new CanopyAuthError("version_mismatch", undefined, 409),
    );
    await mount(client, { initialScreen: "profile" });
    fill("first_name", "Augusta");
    await press(M("profile.save"));

    expect(client.getProfile).toHaveBeenCalledTimes(2);
    expect(alertText()).toBe(M("profile.conflict"));
    expect(root().querySelector(".hp-alert")?.getAttribute("role")).toBe(
      "alert",
    );
  });

  it("shows each refused field's reason beside it, keeping what was typed", async () => {
    const client = fakeClient();

    client.updateProfile.mockRejectedValueOnce(
      new CanopyAuthError(
        "auth.signup_fields_invalid",
        undefined,
        400,
        undefined,
        {
          fields: [{ key: "first_name", code: "required" }],
        },
      ),
    );
    await mount(client, { initialScreen: "profile" });
    fill("first_name", " ");
    await press(M("profile.save"));

    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      "T(authHosted.fields.firstNameRequired)",
    );
    expect(
      root().querySelector<HTMLInputElement>('input[name="first_name"]')?.value,
    ).toBe(" ");
    expect(root().querySelector(".hp-save-bar")?.className).toBe(
      "hp-save-bar hp-save-bar--refused",
    );
    expect(saveBarNote()).toBe("Fix 1 field to save");
    expect(control(M("profile.save"))?.hidden).toBe(false);
    expect(document.activeElement?.getAttribute("name")).toBe("first_name");
  });

  it("says the fields changed when a refusal names one the page does not draw", async () => {
    const client = fakeClient();

    client.updateProfile.mockRejectedValueOnce(
      new CanopyAuthError(
        "auth.signup_fields_invalid",
        undefined,
        400,
        undefined,
        {
          fields: [{ key: "gone", code: "not_asked" }],
        },
      ),
    );
    await mount(client, { initialScreen: "profile" });
    fill("first_name", "Augusta");
    await press(M("profile.save"));

    expect(alertText()).toBe(M("profile.fields_changed"));
    // What was typed stays, counted as unsaved, with Save offered again.
    expect(
      root().querySelector<HTMLInputElement>('input[name="first_name"]')?.value,
    ).toBe("Augusta");
    expect(saveBarNote()).toBe("1 unsaved change");
    expect(control(M("profile.save"))?.hidden).toBe(false);
    expect(control(M("profile.discard"))?.hidden).toBe(false);
  });

  it("draws the Environment's own fields the person may see, each by its type", async () => {
    const client = withOwnFields(
      fakeClient({
        profile: { profile: { team: "eng", bio: "Hi", seats: 4, plan: "Pro" } },
      }),
    );

    await mount(client, { initialScreen: "profile" });

    expect(root().textContent).toContain(M("profile.details_title"));
    expect(root().textContent).toContain("The details Acme keeps about you.");

    const team = root().querySelector<HTMLSelectElement>(
      'select[name="profile[team]"]',
    );

    expect(team?.value).toBe("eng");
    expect(team?.getAttribute("data-hp-saved")).toBe("eng");
    expect(
      root().querySelector<HTMLTextAreaElement>('textarea[name="profile[bio]"]')
        ?.value,
    ).toBe("Hi");
    expect(
      root().querySelector<HTMLInputElement>('input[name="profile[seats]"]')
        ?.value,
    ).toBe("4");
    expect(
      root()
        .querySelector<HTMLInputElement>('input[name="profile[news]"]')
        ?.getAttribute("data-hp-saved"),
    ).toBe("false");

    // A field the person may see and not change: read-only, sent under no
    // name, with the line saying who may.
    const plan = root().querySelector<HTMLInputElement>(
      `#${root().querySelector("label[for$='field_plan']")?.getAttribute("for") ?? "none"}`,
    );

    expect(plan?.value).toBe("Pro");
    expect(plan?.readOnly).toBe(true);
    expect(plan?.hasAttribute("name")).toBe(false);
    expect(root().querySelector(".hp-locked")?.textContent).toContain(
      "Acme manages this, so it can't be changed here.",
    );
    // A field the person may not see is not on the page.
    expect(root().querySelector('[name="profile[notes]"]')).toBeNull();
  });

  it("sends every field the person may change, by its type", async () => {
    const client = withOwnFields(
      fakeClient({ profile: { profile: { bio: "Hi", plan: "Pro" } } }),
    );

    await mount(client, { initialScreen: "profile" });

    const team = root().querySelector<HTMLSelectElement>(
      'select[name="profile[team]"]',
    ) as HTMLSelectElement;

    team.value = "ops";
    team.dispatchEvent(new Event("change", { bubbles: true }));
    fill("profile[seats]", " 12 ");

    const bio = root().querySelector<HTMLTextAreaElement>(
      'textarea[name="profile[bio]"]',
    ) as HTMLTextAreaElement;

    bio.value = "";
    bio.dispatchEvent(new Event("input", { bubbles: true }));
    await press(M("profile.save"));

    expect(client.updateProfile).toHaveBeenCalledWith({
      firstName: "Ada",
      lastName: "Lovelace",
      // An optional box never answered and left alone is not an answer; an
      // emptied text takes the answer away; the locked field is not sent.
      profile: { team: "ops", bio: null, seats: 12 },
      version: 3,
    });
  });

  it("sends a box once answered, ticked or not", async () => {
    const client = withOwnFields(
      fakeClient({ profile: { profile: { news: true } } }),
    );

    await mount(client, { initialScreen: "profile" });

    const news = root().querySelector<HTMLInputElement>(
      'input[name="profile[news]"]',
    ) as HTMLInputElement;

    expect(news.checked).toBe(true);
    news.click();

    expect(saveBarNote()).toBe("1 unsaved change");

    await press(M("profile.save"));

    expect(client.updateProfile.mock.calls[0]?.[0]).toMatchObject({
      profile: { news: false },
    });
  });

  it("shows a managed name read-only, and still saves the other fields without it", async () => {
    const client = withOwnFields(
      fakeClient({ profile: { name_managed: true } }),
    );

    await mount(client, { initialScreen: "profile" });

    expect(root().querySelector('input[name="first_name"]')).toBeNull();
    expect(
      root().querySelector(".hp-body > .hp-section__detail")?.textContent,
    ).toBe(M("profile.managed"));

    fill("profile[seats]", "3");
    await press(M("profile.save"));

    expect(client.updateProfile).toHaveBeenCalledWith({
      profile: { seats: 3 },
      version: 3,
    });
  });

  it("draws no form when there is nothing the person may change", async () => {
    await mount(fakeClient({ profile: { name_managed: true } }), {
      initialScreen: "profile",
    });

    expect(root().querySelector("form")).toBeNull();
    expect(root().querySelector(".hp-save-bar")).toBeNull();
    expect(
      root().querySelector(".hp-body > .hp-section__detail")?.textContent,
    ).toBe(M("profile.managed"));
  });
});

describe("the password", () => {
  it("changes it with the current password alone when there is no second factor", async () => {
    const client = fakeClient();

    await mount(client);
    // The email row's Change comes first; the password's is the second.
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();

    expect(root().dataset["page"]).toBe("security-account");
    expect(heading()).toBe(M("password.page_title"));
    expect(root().querySelector(".hp-back")?.textContent).toBe(
      M("done.back_to_security"),
    );
    expect(root().querySelector("fieldset")).toBeNull();

    fill("current_password", "old horse");
    fill("new_password", "correct horse");
    fill("confirm_password", "correct horse");
    await press(M("password.submit"));

    expect(client.changePassword).toHaveBeenCalledWith({
      currentPassword: "old horse",
      newPassword: "correct horse",
    });
    expect(client.stepUpWithPassword).not.toHaveBeenCalled();
    expect(heading()).toBe(M("title"));
    expect(alertText()).toBe(M("notices.password_changed"));
    expect(client.getSecurity).toHaveBeenCalledTimes(2);
  });

  it("says the two passwords differ without asking the API", async () => {
    const client = fakeClient();

    await mount(client);
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();
    fill("current_password", "old horse");
    fill("new_password", "correct horse");
    fill("confirm_password", "battery staple");
    await press(M("password.submit"));

    expect(client.changePassword).not.toHaveBeenCalled();
    expect(alertText()).toBe(M("password.mismatch"));
    expect(document.activeElement?.getAttribute("name")).toBe(
      "confirm_password",
    );
  });

  it("carries Verify it's you for a person with a second factor, and steps up before the change", async () => {
    const client = fakeClient({
      factors: [TOTP],
      security: {
        two_step_enabled: true,
        step_up_proofs: ["totp", "recovery_code"],
      },
    });

    await mount(client);
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();

    const fieldset = root().querySelector("fieldset.hp-fieldset");

    expect(fieldset?.querySelector("legend")?.textContent).toBe(
      M("stepUp.heading"),
    );
    expect(
      Array.from(fieldset?.querySelectorAll(".hp-choices input") ?? []).map(
        (each) => (each as HTMLInputElement).value,
      ),
    ).toEqual(["totp", "recovery_code"]);

    fill("current_password", "old horse");
    fill("new_password", "correct horse");
    fill("confirm_password", "correct horse");
    fill("code", "123456");
    await press(M("password.submit"));

    expect(client.stepUpWithTotp).toHaveBeenCalledWith("123456");
    expect(client.changePassword).toHaveBeenCalled();
    expect(client.stepUpWithTotp.mock.invocationCallOrder[0] ?? 0).toBeLessThan(
      client.changePassword.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("says a wrong code under the code field and in the alert", async () => {
    const client = fakeClient({
      security: { step_up_proofs: ["totp"] },
    });

    client.stepUpWithTotp.mockRejectedValueOnce(
      new CanopyAuthError("mfa.step_up_invalid", undefined, 401),
    );
    await mount(client);
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();
    fill("current_password", "old horse");
    fill("new_password", "correct horse");
    fill("confirm_password", "correct horse");
    fill("code", "000000");
    await press(M("password.submit"));

    expect(client.changePassword).not.toHaveBeenCalled();
    expect(alertText()).toBe(M("stepUp.invalid"));
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      M("stepUp.check_code"),
    );
  });

  it("asks for its proof again even while one from an earlier action is held, and drops it after", async () => {
    const client = fakeClient({
      security: { step_up_proofs: ["totp"] },
    });

    client.hasStepUp.mockReturnValue(true);
    await mount(client);
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();

    expect(root().querySelector("fieldset")).not.toBeNull();

    fill("current_password", "old horse");
    fill("new_password", "correct horse");
    fill("confirm_password", "correct horse");
    fill("code", "123456");
    await press(M("password.submit"));

    expect(client.stepUpWithTotp).toHaveBeenCalledWith("123456");
    expect(client.changePassword).toHaveBeenCalled();
    expect(client.clearStepUp).toHaveBeenCalled();
  });

  it("drops the proof when the change is refused, so the next try asks again", async () => {
    const client = fakeClient({
      security: { step_up_proofs: ["totp"] },
    });

    client.changePassword.mockRejectedValueOnce(
      new CanopyAuthError("auth.current_password_incorrect", undefined, 400),
    );
    await mount(client);
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();
    fill("current_password", "wrong");
    fill("new_password", "correct horse");
    fill("confirm_password", "correct horse");
    fill("code", "123456");
    await press(M("password.submit"));

    expect(client.clearStepUp).toHaveBeenCalledTimes(1);
    expect(root().querySelector("fieldset")).not.toBeNull();
    expect(alertText()).toBe(M("account.current_incorrect"));
  });

  it("says a password outside the length rule in the hosted words", async () => {
    const client = fakeClient();

    client.changePassword.mockRejectedValueOnce(
      new CanopyAuthError("auth.password_length", undefined, 400),
    );
    await mount(client);
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();
    fill("current_password", "old horse");
    fill("new_password", "short");
    fill("confirm_password", "short");
    await press(M("password.submit"));

    expect(alertText()).toBe("Use 8 to 64 characters.");
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      M("account.choose_different"),
    );
  });

  it("sets a first one with an emailed code, written in the form's language", async () => {
    const client = fakeClient({
      security: {
        can_change_password: false,
        can_set_password: true,
        step_up_proofs: ["email_code"],
      },
    });

    await mount(client);
    await press(M("password.set_link"));

    expect(heading()).toBe(M("password.set_page_title"));
    expect(root().querySelector(".hp-p")?.textContent).toBe(
      M("emailCode.intro"),
    );

    await press(M("emailCode.send"));

    expect(client.sendStepUpEmailCode).toHaveBeenCalledWith({
      language: "en",
    });
    expect(alertText()).toBe("We sent a 6-digit code to ada@acme.test.");
    expect(find(M("emailCode.resend"))).toBeDefined();

    fill("new_password", "correct horse");
    fill("confirm_password", "correct horse");
    fill("code", "654321");
    await press(M("password.set_submit"));

    expect(client.stepUpWithEmailCode).toHaveBeenCalledWith("654321");
    expect(client.setPassword).toHaveBeenCalledWith("correct horse");
    expect(alertText()).toBe(M("notices.password_set"));
  });
});

describe("the email", () => {
  async function openEmail(client: FakeClient): Promise<void> {
    await mount(client);
    (root().querySelectorAll(".hp-row__button")[0] as HTMLElement).click();
    await settle();
  }

  it("asks for a change in the form's language, then takes the emailed code", async () => {
    const client = fakeClient();

    await openEmail(client);

    expect(heading()).toBe(M("email.page_title"));

    fill("new_email", "Ada@New.test");
    fill("current_password", "correct horse");
    await press(M("email.submit"));

    expect(client.requestEmailChange).toHaveBeenCalledWith({
      newEmail: "Ada@New.test",
      currentPassword: "correct horse",
      language: "en",
    });
    expect(heading()).toBe("T(authHosted.formEmailChange.heading)");
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "We've sent a 6-digit code to ada@new.test.",
    );
    expect(root().dataset["page"]).toBe("security-account");

    fill("code", "112233");
    await press("T(authHosted.formEmailChange.confirm)");

    expect(client.confirmEmailChange).toHaveBeenCalledWith("112233");
    expect(alertText()).toBe(M("notices.email_changed"));
  });

  it("says a wrong code in the form's own words", async () => {
    const client = fakeClient();

    client.confirmEmailChange.mockRejectedValueOnce(
      new CanopyAuthError("auth.email_change_code_invalid", undefined, 400),
    );
    await openEmail(client);
    fill("new_email", "ada@new.test");
    fill("current_password", "correct horse");
    await press(M("email.submit"));
    fill("code", "000000");
    await press("T(authHosted.formEmailChange.confirm)");

    expect(alertText()).toBe("T(authHosted.formEmailChange.codeInvalid)");
  });

  it("says an address single sign-on manages cannot change here", async () => {
    const client = fakeClient();

    client.requestEmailChange.mockRejectedValueOnce(
      new CanopyAuthError("auth.email_change_sso_managed", undefined, 400),
    );
    await openEmail(client);
    fill("new_email", "ada@new.test");
    fill("current_password", "correct horse");
    await press(M("email.submit"));

    expect(alertText()).toBe(M("account.sso_managed"));
    expect(root().querySelector("form")).toBeNull();
  });

  it("puts a wrong current password under its field", async () => {
    const client = fakeClient();

    client.requestEmailChange.mockRejectedValueOnce(
      new CanopyAuthError("auth.current_password_incorrect", undefined, 400),
    );
    await openEmail(client);
    fill("new_email", "ada@new.test");
    fill("current_password", "wrong");
    await press(M("email.submit"));

    expect(alertText()).toBe(M("account.current_incorrect"));
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      M("account.check_current"),
    );
    expect(
      root().querySelector<HTMLInputElement>('input[name="new_email"]')?.value,
    ).toBe("ada@new.test");
  });
});

describe("adding a method", () => {
  it("asks Verify it's you first, offering the listed proofs in their order, then the picker", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});

    const client = fakeClient({
      factors: [TOTP],
      security: {
        two_step_enabled: true,
        step_up_proofs: ["webauthn", "totp", "recovery_code"],
      },
    });

    await mount(client);
    await press(M("twoStep.add_method"));

    expect(root().dataset["page"]).toBe("security-add-factor");
    expect(heading()).toBe(M("addFactor.step_up_title"));
    expect(root().querySelector(".hp-alert--warning")?.textContent).toBe(
      M("addFactor.step_up_callout"),
    );
    expect(
      Array.from(root().querySelectorAll(".hp-method")).map((each) =>
        each.getAttribute("data-factor"),
      ),
    ).toEqual(["webauthn", "totp", "recovery_code"]);
    // A code is shown first, as the hosted page shows it.
    expect(
      root()
        .querySelector('.hp-method[aria-selected="true"]')
        ?.getAttribute("data-factor"),
    ).toBe("totp");
    expect(
      Array.from(root().querySelectorAll("section[data-hp-panel]"))
        .filter((each) => !(each as HTMLElement).hidden)
        .map((each) => each.getAttribute("data-hp-panel")),
    ).toEqual(["totp"]);

    fill("code", "123456");
    await press(M("addFactor.step_up_submit"));

    expect(client.stepUpWithTotp).toHaveBeenCalledWith("123456");
    expect(heading()).toBe(M("addFactor.page_title"));
    expect(
      Array.from(root().querySelectorAll(".hp-choice__title")).map(
        (each) => each.textContent,
      ),
    ).toEqual([
      M("addFactor.totp_card_title"),
      M("addFactor.webauthn_card_title"),
    ]);
  });

  it("holds the proof from Verify it's you until that add succeeds, and asks again for the next", async () => {
    const client = fakeClient({
      factors: [TOTP],
      security: { two_step_enabled: true, step_up_proofs: ["totp"] },
    });

    await mount(client);
    await press(M("twoStep.add_method"));
    client.clearStepUp.mockClear();
    fill("code", "123456");
    await press(M("addFactor.step_up_submit"));
    (root().querySelector(".hp-choice") as HTMLElement).click();
    await settle();

    // The proof rides on starting the app's setup, and is still held.
    expect(client.startTotpEnrollment).toHaveBeenCalledTimes(1);
    expect(client.clearStepUp).not.toHaveBeenCalled();

    client.verifyTotpEnrollment.mockResolvedValueOnce({
      factor: { ...TOTP, label: "Pixel" },
      recovery_codes: null,
      recovery_codes_generation: null,
    });
    fill("label", "Pixel");
    fill("code", "654321");
    await press(M("addFactor.totp.submit"));

    expect(client.clearStepUp).toHaveBeenCalled();
    expect(alertText()).toBe("Pixel is set up.");

    await press(M("twoStep.add_method"));

    expect(heading()).toBe(M("addFactor.step_up_title"));
  });

  it("drops the proof when the person leaves the add", async () => {
    const client = fakeClient();

    await mount(client);
    await openPicker();
    client.clearStepUp.mockClear();
    (root().querySelector(".hp-back") as HTMLElement).click();
    await settle();

    expect(client.clearStepUp).toHaveBeenCalledTimes(1);
    expect(heading()).toBe(M("title"));
  });

  it("asks a person with no factor for their password before a first one", async () => {
    const client = fakeClient();

    await mount(client);
    await press(M("twoStep.set_up_first"));

    expect(root().dataset["page"]).toBe("security-account");
    expect(heading()).toBe(M("addFactor.step_up_title"));
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      M("addFactor.first_step_up_subtitle"),
    );

    fill("password", "correct horse");
    await press(M("addFactor.step_up_submit"));

    expect(client.stepUpWithPassword).toHaveBeenCalledWith("correct horse");
    expect(heading()).toBe(M("addFactor.page_title"));
  });

  it("says a wrong password under its field", async () => {
    const client = fakeClient();

    client.stepUpWithPassword.mockRejectedValueOnce(
      new CanopyAuthError("mfa.step_up_invalid", undefined, 401),
    );
    await mount(client);
    await press(M("twoStep.set_up_first"));
    fill("password", "wrong");
    await press(M("addFactor.step_up_submit"));

    expect(alertText()).toBe(M("account.current_incorrect"));
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      M("account.check_current"),
    );
  });

  it("sets up an authenticator app, then shows the recovery codes once", async () => {
    const client = fakeClient();

    await mount(client);
    await openPicker();
    (root().querySelector(".hp-choice") as HTMLElement).click();
    await settle();

    expect(client.startTotpEnrollment).toHaveBeenCalledTimes(1);
    expect(heading()).toBe(M("addFactor.totp.page_title"));
    expect(
      root().querySelector<HTMLInputElement>('input[name="label"]')?.value,
    ).toBe("T(authHosted.mfaEnroll.totpDefaultName)");
    expect(root().querySelector(".hp-qr svg")).not.toBeNull();
    expect(root().querySelector(".hp-copy code")?.textContent).toBe(
      "JBSW Y3DP EHPK 3PXP",
    );

    fill("label", "Pixel");
    fill("code", "123456");
    await press(M("addFactor.totp.submit"));

    expect(client.verifyTotpEnrollment).toHaveBeenCalledWith({
      enrollmentToken: "enroll-1",
      code: "123456",
      label: "Pixel",
      language: "en",
    });
    expect(heading()).toBe("T(authHosted.recoveryCodes.title)");
    expect(
      Array.from(root().querySelectorAll(".hp-codes li")).map(
        (each) => each.textContent,
      ),
    ).toEqual(["aaaa-bbbb", "cccc-dddd"]);
    expect(root().querySelector(".hp-back")).toBeNull();
  });

  it("keeps the recovery codes until the box is ticked", async () => {
    const client = fakeClient();

    await mount(client);
    await openPicker();
    (root().querySelector(".hp-choice") as HTMLElement).click();
    await settle();
    fill("label", "Pixel");
    fill("code", "123456");
    await press(M("addFactor.totp.submit"));

    const reads = client.getSecurity.mock.calls.length;

    await press("T(authHosted.recoveryCodes.continue)");

    expect(heading()).toBe("T(authHosted.recoveryCodes.title)");
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      "T(authHosted.recoveryCodes.acknowledgeRequired)",
    );
    expect(client.getSecurity.mock.calls.length).toBe(reads);

    (
      root().querySelector('input[name="acknowledged"]') as HTMLInputElement
    ).checked = true;
    await press("T(authHosted.recoveryCodes.continue)");

    expect(heading()).toBe(M("title"));
    expect(alertText()).toBe("Pixel is set up.");
  });

  it("says a wrong authenticator code in the hosted page's words", async () => {
    const client = fakeClient();

    client.verifyTotpEnrollment.mockRejectedValueOnce(
      new CanopyAuthError("mfa.totp_code_invalid", undefined, 400),
    );
    await mount(client);
    await openPicker();
    (root().querySelector(".hp-choice") as HTMLElement).click();
    await settle();
    fill("label", "Pixel");
    fill("code", "000000");
    await press(M("addFactor.totp.submit"));

    expect(alertText()).toBe(M("addFactor.totp.invalid_code"));
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      M("addFactor.totp.enter_current"),
    );
    expect(
      root().querySelector<HTMLInputElement>('input[name="label"]')?.value,
    ).toBe("Pixel");
  });

  it("adds a security key with its name, and says when the browser's prompt fails", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});

    const client = fakeClient();

    client.addSecurityKey.mockRejectedValueOnce(
      new CanopyAuthError("passkey_cancelled"),
    );
    await mount(client);
    await openPicker();
    (root().querySelectorAll(".hp-choice")[1] as HTMLElement).click();
    await settle();

    expect(heading()).toBe(M("addFactor.webauthn.page_title"));
    expect(
      root().querySelector<HTMLInputElement>('input[name="label"]')?.value,
    ).toBe("T(authHosted.mfaEnroll.webauthnDefaultName)");

    fill("label", "YubiKey");
    await press(M("addFactor.webauthn.cta"));

    expect(client.addSecurityKey).toHaveBeenCalledWith({
      label: "YubiKey",
      language: "en",
    });
    expect(
      root().querySelector("[data-hp-webauthn] .hp-alert")?.textContent,
    ).toBe(M("addFactor.webauthn.ceremony_failed"));
    expect(
      root().querySelector<HTMLInputElement>('input[name="label"]')?.value,
    ).toBe("YubiKey");

    await press(M("addFactor.webauthn.cta"));

    expect(alertText()).toBe("YubiKey is set up.");
  });

  it("says a browser without WebAuthn cannot add a key, and offers the app instead", async () => {
    const client = fakeClient();

    await mount(client);
    await openPicker();
    (root().querySelectorAll(".hp-choice")[1] as HTMLElement).click();
    await settle();

    expect(root().querySelector(".hp-alert--warning")?.textContent).toBe(
      M("addFactor.webauthn.browser_unsupported"),
    );
    expect(find(M("addFactor.webauthn.cta"))).toBeUndefined();
    expect(find(M("addFactor.webauthn.use_authenticator"))).toBeDefined();
  });
});

describe("adding a passkey to sign in with", () => {
  it("asks for the password, then adds it under its name", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});

    const client = fakeClient();

    await mount(client);
    await press(M("signIn.passkey_add_link"));

    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      M("addFactor.passkey_step_up_subtitle"),
    );

    fill("password", "correct horse");
    await press(M("addFactor.step_up_submit"));

    expect(heading()).toBe(M("addFactor.webauthn.passkey_page_title"));
    expect(
      root().querySelector<HTMLInputElement>('input[name="label"]')?.value,
    ).toBe("");

    fill("label", "Phone");
    await press(M("addFactor.webauthn.passkey_cta"));

    expect(client.addSignInPasskey).toHaveBeenCalledWith({
      label: "Phone",
      language: "en",
    });
    expect(alertText()).toBe("Phone is added.");
  });
});

describe("removing a method", () => {
  async function openRemove(client: FakeClient): Promise<void> {
    await mount(client);
    (root().querySelector(".hp-menu__item") as HTMLElement).click();
    await settle();
  }

  it("is confirmed by Verify it's you, then drops the proof", async () => {
    const client = fakeClient({
      factors: [TOTP],
      security: {
        two_step_enabled: true,
        step_up_proofs: ["totp", "recovery_code"],
      },
    });

    await openRemove(client);

    expect(root().dataset["page"]).toBe("security-remove-factor");
    expect(heading()).toBe(M("removeFactor.page_title"));
    expect(root().querySelector(".hp-alert--warning")?.textContent).toBe(
      "iPhone will be removed.",
    );

    (
      root().querySelector('[data-factor="recovery_code"]') as HTMLElement
    ).click();
    await settle();
    fill("code", "abcd-efgh");
    await press(M("removeFactor.submit"));

    expect(client.stepUpWithRecoveryCode).toHaveBeenCalledWith("abcd-efgh");
    expect(client.removeMfaFactor).toHaveBeenCalledWith("f-1", {
      language: "en",
    });
    expect(client.clearStepUp).toHaveBeenCalled();
    expect(alertText()).toBe("iPhone is removed.");
  });

  it("names a passkey to sign in with as a passkey, as the hosted page does", async () => {
    const client = fakeClient({ factors: [PASSKEY] });

    await openRemove(client);

    expect(root().dataset["page"]).toBe("security-account");
    expect(heading()).toBe(M("removeFactor.passkey_page_title"));
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      'Verify your identity to remove "MacBook".',
    );

    fill("password", "correct horse");
    await press(M("removeFactor.submit"));

    expect(client.stepUpWithPassword).toHaveBeenCalledWith("correct horse");
    expect(client.removeMfaFactor).toHaveBeenCalledWith("f-2", {
      language: "en",
    });
  });

  it("says a person with no proof to give cannot remove a passkey yet", async () => {
    await openRemove(
      fakeClient({ factors: [PASSKEY], security: { step_up_proofs: [] } }),
    );

    expect(heading()).toBe(M("removeFactor.passkey_page_title"));
    expect(alertText()).toBe(M("removeFactor.passkey_no_step_up_proof"));
    expect(root().querySelector("form")).toBeNull();
  });

  it("lists a passkey that counts as a second factor under two-step verification", async () => {
    await mount(
      fakeClient({
        factors: [{ ...PASSKEY, counts_as_second_factor: true }],
        security: { two_step_enabled: true, step_up_proofs: ["webauthn"] },
      }),
    );

    const sections = root().querySelectorAll("section.hp-section");

    expect(sections[0]?.textContent).not.toContain("MacBook");
    expect(sections[1]?.textContent).toContain("MacBook");
  });

  it("steps up, regenerates in the form's language and shows the codes", async () => {
    const client = fakeClient({
      factors: [TOTP],
      security: { two_step_enabled: true, step_up_proofs: ["totp"] },
    });

    await mount(client);
    await press(M("twoStep.new_codes"));

    expect(root().dataset["page"]).toBe("security-codes-regen");
    expect(heading()).toBe(M("regenerateCodes.page_title"));
    expect(root().querySelector(".hp-methods")).toBeNull();

    fill("code", "123456");
    await press(M("regenerateCodes.submit"));

    expect(client.regenerateRecoveryCodes).toHaveBeenCalledWith({
      language: "en",
    });
    expect(
      Array.from(root().querySelectorAll(".hp-codes li")).map(
        (each) => each.textContent,
      ),
    ).toEqual(["eeee-ffff", "gggg-hhhh"]);

    (
      root().querySelector('input[name="acknowledged"]') as HTMLInputElement
    ).checked = true;
    await press("T(authHosted.recoveryCodes.continue)");

    expect(alertText()).toBe(M("notices.codes_regenerated"));
  });
});

describe("the recovery codes' file", () => {
  async function onCodesScreen() {
    const client = fakeClient({
      factors: [TOTP],
      security: { two_step_enabled: true, step_up_proofs: ["totp"] },
    });
    const handle = await mount(client);

    await press(M("twoStep.new_codes"));
    fill("code", "123456");
    await press(M("regenerateCodes.submit"));

    expect(root().querySelector(".hp-codes")).not.toBeNull();

    return handle;
  }

  const download = () =>
    root().querySelector("a[download]") as HTMLAnchorElement;

  it("is made on the first press, saved under the hosted name, kept for a second press, and revoked once when the screen is left", async () => {
    const stub = stubFiles();
    const handle = await onCodesScreen();

    expect(
      attributeValues().some(
        (value) => value.includes("eeee") || value.includes("gggg"),
      ),
    ).toBe(false);
    expect(download().getAttribute("href")).toBe("#");
    expect(stub.files).toHaveLength(0);

    download().click();
    // Continue without the box ticked draws the same screen again.
    await press("T(authHosted.recoveryCodes.continue)");
    download().click();

    expect(stub.files).toHaveLength(1);
    expect(await stub.files[0]?.text()).toBe("eeee-ffff\ngggg-hhhh\n");
    expect(stub.downloads).toEqual([
      { href: "blob:https://app.acme.test/1", download: "recovery-codes.txt" },
      { href: "blob:https://app.acme.test/1", download: "recovery-codes.txt" },
    ]);
    expect(stub.revoked).toEqual([]);

    (
      root().querySelector('input[name="acknowledged"]') as HTMLInputElement
    ).checked = true;
    await press("T(authHosted.recoveryCodes.continue)");

    expect(root().querySelector(".hp-codes")).toBeNull();
    expect(stub.revoked).toEqual(["blob:https://app.acme.test/1"]);

    handle.unmount();

    expect(stub.revoked).toHaveLength(1);
  });

  it("is revoked once when the form unmounts on the codes screen", async () => {
    const stub = stubFiles();
    const handle = await onCodesScreen();

    download().click();
    handle.unmount();
    handle.unmount();

    expect(stub.revoked).toEqual(["blob:https://app.acme.test/1"]);
  });
});

describe("when the second factors are no longer accepted", () => {
  it("asks for the password before a change, as step_up_proofs says", async () => {
    const client = fakeClient({
      factors: [{ ...TOTP, allowed: false }],
      security: { two_step_enabled: true, step_up_proofs: ["password"] },
    });

    await mount(client);
    (root().querySelector(".hp-menu__item") as HTMLElement).click();
    await settle();

    expect(root().dataset["page"]).toBe("security-account");
    expect(root().querySelector('input[name="password"]')).not.toBeNull();
    expect(root().textContent).not.toContain(M("stepUp.no_factor"));
  });

  it("offers an unused recovery code for new codes, as the hosted page's pool does", async () => {
    const client = fakeClient({
      factors: [{ ...TOTP, allowed: false }],
      security: {
        two_step_enabled: true,
        recovery_codes_remaining: 4,
        step_up_proofs: ["password"],
      },
    });

    await mount(client);
    await press(M("twoStep.new_codes"));

    expect(
      Array.from(root().querySelectorAll("section[data-hp-panel]")).map(
        (each) => each.getAttribute("data-hp-panel"),
      ),
    ).toEqual(["recovery_code"]);
  });
});

describe("sessions and trusted devices", () => {
  it("signs one other session out", async () => {
    const client = fakeClient({
      sessions: [session(), session({ id: "s-2", is_current: false })],
    });

    await mount(client);
    await press(M("sessions.sign_out_link"));

    expect(client.revokeSession).toHaveBeenCalledWith("s-2");
    expect(alertText()).toBe(M("notices.session_signed_out"));
  });

  it("never offers to end the session this device is signed in with, as the hosted page does not", async () => {
    const client = fakeClient({
      sessions: [session(), session({ id: "s-2", is_current: false })],
    });

    await mount(client);

    const rows = Array.from(root().querySelectorAll<HTMLElement>(".hp-row"));
    const current = rows.find((row) =>
      row
        .querySelector(".hp-badge")
        ?.textContent?.includes(M("sessions.this_device")),
    );
    const signOuts = Array.from(
      root().querySelectorAll<HTMLElement>("button"),
    ).filter(
      (each) => each.textContent?.trim() === M("sessions.sign_out_link"),
    );

    expect(current).toBeDefined();
    expect(current?.querySelector(".hp-menu")).toBeNull();
    expect(current?.querySelector("button, a, summary")).toBeNull();
    // The one row menu that signs a session out is the other session's.
    expect(signOuts).toHaveLength(1);

    await press(M("sessions.sign_out_link"));

    expect(client.revokeSession).toHaveBeenCalledTimes(1);
    expect(client.revokeSession).toHaveBeenCalledWith("s-2");
  });

  it("stops trusting one device", async () => {
    const client = fakeClient({ devices: [DEVICE] });

    await mount(client);
    await press(M("signedIn.stop_trusting"));

    expect(client.revokeTrustedDevice).toHaveBeenCalledWith("d-1");
    expect(alertText()).toBe(M("notices.device_revoked"));
  });

  it("confirms signing out everywhere else, keeping this device", async () => {
    const client = fakeClient();

    await mount(client);
    await press(M("signedIn.sign_out_everywhere_else"));

    expect(heading()).toBe(M("confirm.sign_out_everywhere.title"));
    expect(root().querySelector(".hp-button--danger")?.textContent).toBe(
      M("confirm.sign_out_everywhere.submit"),
    );

    await press(M("confirm.sign_out_everywhere.submit"));

    expect(client.revokeOtherSessions).toHaveBeenCalled();
    expect(client.revokeAllSessions).not.toHaveBeenCalled();
    expect(alertText()).toBe(M("notices.other_sessions_signed_out"));
  });

  it("signs out everywhere, this device too, and says so once", async () => {
    const client = fakeClient();
    const ended = vi.fn();
    const events: unknown[] = [];

    host.addEventListener(SESSION_ENDED_EVENT, (event) => {
      events.push((event as CustomEvent).detail);
    });
    await mount(client, { onSessionEnded: ended });
    await press(M("signedIn.sign_out_everywhere_else"));
    (
      root().querySelector(
        'input[name="include_this_device"]',
      ) as HTMLInputElement
    ).checked = true;
    await press(M("confirm.sign_out_everywhere.submit"));

    expect(client.revokeAllSessions).toHaveBeenCalled();
    expect(heading()).toBe(M("sessions.signed_out_title"));
    expect(root().querySelector(".hp-col")?.className).toBe("hp-col");
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledWith({ reason: "signed-out-everywhere" });
    expect(events).toEqual([{ reason: "signed-out-everywhere" }]);
  });

  it("stops trusting every device after confirming", async () => {
    const client = fakeClient({ devices: [DEVICE] });

    await mount(client);
    await press(M("signedIn.stop_trusting_all"));

    expect(heading()).toBe(M("confirm.revoke_all_devices.title"));
    expect(root().querySelector('input[type="checkbox"]')).toBeNull();

    await press(M("confirm.revoke_all_devices.submit"));

    expect(client.revokeAllTrustedDevices).toHaveBeenCalled();
    expect(alertText()).toBe(M("notices.devices_revoked"));
  });

  it("Cancel saves nothing and goes back", async () => {
    const client = fakeClient();

    await mount(client);
    await press(M("signedIn.sign_out_everywhere_else"));
    await press(M("confirm.cancel"));

    expect(heading()).toBe(M("title"));
    expect(client.revokeOtherSessions).not.toHaveBeenCalled();
  });
});

describe("linked accounts", () => {
  it("links a provider after the password, leaving for it and coming back here", async () => {
    const client = fakeClient({
      security: {
        linkable_social_providers: [
          { slug: "google", kind: "google", label: "Google" },
        ],
      },
    });

    await mount(client);
    await press(M("linkedAccounts.link_link"));

    expect(heading()).toBe("Link Google");

    fill("current_password", "correct horse");
    await press("Continue to Google");

    expect(client.linkSocialAccount).toHaveBeenCalledWith("google", {
      returnUrl: `${location.origin}/account`,
      currentPassword: "correct horse",
    });
  });

  it("unlinks one, and says a refusal in the security page's words", async () => {
    const client = fakeClient({ links: [LINK] });

    client.unlinkSocialAccount.mockRejectedValueOnce(
      new CanopyAuthError("social.link_taken", undefined, 409),
    );
    await mount(client);
    await press(M("linkedAccounts.unlink_link"));

    expect(heading()).toBe("Unlink GitHub");

    fill("current_password", "correct horse");
    await press("Unlink GitHub");

    expect(alertText()).toBe(
      "That GitHub account is already linked to someone else here.",
    );

    fill("current_password", "correct horse");
    await press("Unlink GitHub");

    expect(client.unlinkSocialAccount).toHaveBeenLastCalledWith("l-1", {
      currentPassword: "correct horse",
    });
    expect(alertText()).toBe("GitHub is unlinked.");
  });

  it("says the last way in cannot be unlinked, in the security page's words", async () => {
    const client = fakeClient({ links: [LINK] });

    client.unlinkSocialAccount.mockRejectedValueOnce(
      new CanopyAuthError("social.last_sign_in_method", undefined, 409),
    );
    await mount(client);
    await press(M("linkedAccounts.unlink_link"));
    fill("current_password", "correct horse");
    await press("Unlink GitHub");

    expect(alertText()).toBe(
      "This is your only way to sign in. Set a password or link another account first.",
    );
  });

  it("shows a link that came back linked, through the client's start()", async () => {
    history.replaceState(null, "", "/account?state=s1&link_code=c1");

    const client = fakeClient({ links: [LINK] });

    client.start.mockResolvedValueOnce({
      status: "linked",
      provider: "github",
      returnTo: undefined,
    });
    await mount(client);

    expect(client.start).toHaveBeenCalledTimes(1);
    expect(alertText()).toBe("GitHub is linked.");
  });

  it("opens as usual on another provider's refusal the client does not take as its return", async () => {
    history.replaceState(
      null,
      "",
      "/account?state=slack-1&error=access_denied",
    );

    const client = fakeClient();

    client.isReturn.mockReturnValue(false);
    await mount(client);

    expect(client.isReturn).toHaveBeenCalled();
    expect(root().querySelector(".hp-slot .hp-alert--error")).toBeNull();
  });

  it("shows a link that came back refused", async () => {
    history.replaceState(null, "", "/account?state=s1&error=social.link_taken");

    const client = fakeClient({
      security: {
        linkable_social_providers: [
          { slug: "google", kind: "google", label: "Google" },
        ],
      },
    });

    client.start.mockResolvedValueOnce({
      status: "error",
      error: new CanopyAuthError("social.link_taken"),
      returnTo: undefined,
      provider: "google",
    });
    await mount(client);

    expect(root().querySelector(".hp-slot .hp-alert--error")).not.toBeNull();
    expect(alertText()).toBe(
      "That Google account is already linked to someone else here.",
    );
  });

  it.each([
    [
      "social.link_taken",
      "That Google account is already linked to someone else here.",
    ],
    [
      "social.provider_already_linked",
      "You already have a Google account linked. Unlink it before linking another.",
    ],
    [
      "social.identity_sso_managed",
      "Your organization's single sign-on manages this account, so it can't link other accounts.",
    ],
    [
      "social.provider_not_enabled",
      "Google isn't available to link right now.",
    ],
    ["social.link_not_found", "That linked account no longer exists."],
    ["social.link_code_invalid", "We couldn't link Google. Try again."],
    ["social.link_code_not_yours", "We couldn't link Google. Try again."],
    ["login_required", "We couldn't link Google. Try again."],
  ])(
    "shows a link_code claim refused with %s in the security page's words",
    async (code, words) => {
      history.replaceState(null, "", "/account?state=s1&link_code=c1");

      const client = fakeClient({
        security: {
          linkable_social_providers: [
            { slug: "google", kind: "google", label: "Google" },
          ],
        },
      });

      client.start.mockResolvedValueOnce({
        status: "error",
        error: new CanopyAuthError(code),
        returnTo: undefined,
        provider: "google",
      });
      await mount(client);

      expect(client.start).toHaveBeenCalledTimes(1);
      expect(alertText()).toBe(words);
    },
  );

  it("says only that something went wrong for a return this browser did not start, which names no provider", async () => {
    history.replaceState(null, "", "/account?state=forged&link_code=c1");

    const client = fakeClient();

    client.start.mockResolvedValueOnce({
      status: "error",
      error: new CanopyAuthError("state_mismatch"),
      returnTo: undefined,
    });
    await mount(client);

    expect(alertText()).toBe("Something went wrong. Please try again.");
    expect(alertText()).not.toContain("couldn't link");
  });

  it.each([
    ["social.link_taken"],
    ["social.provider_already_linked"],
    ["social.provider_not_enabled"],
    ["social.provider_unavailable"],
    ["social.link_code_invalid"],
  ])(
    "draws %s's sentence, which names the provider, only with a name",
    async (code) => {
      history.replaceState(null, "", "/account?state=s1&link_code=c1");

      const client = fakeClient();

      client.start.mockResolvedValueOnce({
        status: "error",
        error: new CanopyAuthError(code),
        returnTo: undefined,
        provider: " ",
      });
      await mount(client);

      expect(alertText()).toBe("Something went wrong. Please try again.");
    },
  );

  it.each([
    [
      "social.identity_sso_managed",
      "Your organization's single sign-on manages this account, so it can't link other accounts.",
    ],
    ["social.link_not_found", "That linked account no longer exists."],
  ])(
    "draws %s's sentence, which names no provider, without a name",
    async (code, words) => {
      history.replaceState(null, "", "/account?state=s1&link_code=c1");

      const client = fakeClient();

      client.start.mockResolvedValueOnce({
        status: "error",
        error: new CanopyAuthError(code),
        returnTo: undefined,
      });
      await mount(client);

      expect(alertText()).toBe(words);
    },
  );

  it("says nothing of a link whose answer names no provider, as the security page does", async () => {
    history.replaceState(null, "", "/account?state=s1&link_code=c1");

    const client = fakeClient();

    client.start.mockResolvedValueOnce({
      status: "linked",
      provider: "",
      returnTo: undefined,
    });
    await mount(client);

    expect(client.start).toHaveBeenCalledTimes(1);
    expect(root().querySelector(".hp-slot .hp-alert")).toBeNull();
  });

  it("names a provider already linked by its linked account when it is no longer offered", async () => {
    history.replaceState(null, "", "/account?state=s1&link_code=c1");

    const client = fakeClient({ links: [LINK] });

    client.start.mockResolvedValueOnce({
      status: "error",
      error: new CanopyAuthError("social.provider_already_linked"),
      returnTo: undefined,
      provider: "github",
    });
    await mount(client);

    expect(alertText()).toBe(
      "You already have a GitHub account linked. Unlink it before linking another.",
    );
  });

  it("no longer takes a linked= return for a link's", async () => {
    history.replaceState(null, "", "/account?state=s1&linked=github");

    const client = fakeClient({ links: [LINK] });

    await mount(client);

    expect(client.start).not.toHaveBeenCalled();
    expect(root().querySelector(".hp-slot .hp-alert")).toBeNull();
  });
});

describe("the session", () => {
  it("drops the step-up proof as it leaves the page, so app code cannot ride on one earned in the form", async () => {
    const client = fakeClient();
    const handle = await mount(client);

    client.clearStepUp.mockClear();
    handle.unmount();
    handle.unmount();

    expect(client.clearStepUp).toHaveBeenCalledTimes(1);
  });

  it("restores the session once before reading, when nothing has yet", async () => {
    const client = fakeClient({ status: "loading" });

    await mount(client);

    expect(client.start).toHaveBeenCalledTimes(1);
    expect(heading()).toBe(M("title"));
  });

  it("with none, shows that the session has ended and tells the app", async () => {
    const client = fakeClient({ status: "signed-out" });
    const ended = vi.fn();
    const events: unknown[] = [];

    client.getSecurity.mockRejectedValue(new CanopyAuthError("login_required"));
    host.addEventListener(SESSION_ENDED_EVENT, (event) => {
      events.push((event as CustomEvent).detail);
    });
    await mount(client, { onSessionEnded: ended });

    expect(heading()).toBe(M("expired_title"));
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      M("session_expired"),
    );
    expect(root().querySelector(".hp-mark--quiet")).not.toBeNull();
    expect(root().querySelector("button")).toBeNull();
    expect(ended).toHaveBeenCalledWith({ reason: "ended" });
    expect(events).toEqual([{ reason: "ended" }]);
  });

  it("when the session ends while open, shows so once", async () => {
    const client = fakeClient();
    const ended = vi.fn();

    await mount(client, { onSessionEnded: ended });
    client.end();
    client.end();
    await settle();

    expect(heading()).toBe(M("expired_title"));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("reads a session the page's server holds, which the client reports as signed out", async () => {
    const client = fakeClient({ status: "signed-out" });
    const ended = vi.fn();

    await mount(client, { onSessionEnded: ended });
    client.end();
    await settle();

    expect(heading()).toBe(M("title"));
    expect(ended).not.toHaveBeenCalled();
  });

  it("when an action is refused for having no session, shows so", async () => {
    const client = fakeClient({ devices: [DEVICE] });
    const ended = vi.fn();

    client.revokeTrustedDevice.mockRejectedValueOnce(
      new CanopyAuthError("login_required"),
    );
    await mount(client, { onSessionEnded: ended });
    await press(M("signedIn.stop_trusting"));

    expect(heading()).toBe(M("expired_title"));
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe("refusals and accessibility", () => {
  it("says how long to wait when asked too often", async () => {
    const client = fakeClient({ devices: [DEVICE] });

    client.revokeTrustedDevice.mockRejectedValueOnce(
      new CanopyAuthError("too_many_requests", undefined, 429, 120),
    );
    await mount(client);
    await press(M("signedIn.stop_trusting"));

    expect(root().querySelector(".hp-alert-title")?.textContent).toBe(
      "Too many attempts",
    );
  });

  it("labels each field, and moves focus to the heading after an action", async () => {
    const client = fakeClient();

    await mount(client);
    (root().querySelectorAll(".hp-row__button")[1] as HTMLElement).click();
    await settle();

    for (const input of Array.from(
      root().querySelectorAll<HTMLInputElement>("input:not([type=hidden])"),
    )) {
      expect(root().querySelector(`label[for="${input.id}"]`)).not.toBeNull();
    }

    expect(document.activeElement?.getAttribute("name")).toBe(
      "current_password",
    );

    await press(M("confirm.cancel"));

    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("names each screen as it changes, and takes everything out on unmount", async () => {
    const screens: string[] = [];
    const client = fakeClient();
    const handle = await mount(client, {
      onScreenChange: (screen) => screens.push(screen),
    });

    await press(M("signedIn.sign_out_everywhere_else"));

    expect(handle.screen).toBe("sign-out-everywhere");
    expect(screens).toEqual(["security", "sign-out-everywhere"]);

    handle.unmount();

    expect(host.children).toHaveLength(0);
    expect(document.head.querySelector("style")).toBeNull();
  });
});
