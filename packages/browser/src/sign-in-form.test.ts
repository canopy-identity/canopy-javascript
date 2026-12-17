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

import type { AcceptedInvitation, InvitationInfo } from "./account.js";
import {
  type CanopyDirectClient,
  createCanopyDirectClient,
  type DirectAuthConfig,
  type DirectAuthText,
  type DirectIdentity,
  type SignInStep,
  type CustomSignupField,
  type SignupField,
} from "./direct.js";
import { CanopyAuthError, CanopyConnectionError } from "./errors.js";
import { qrMatrix } from "./qr.js";
import {
  mountSignIn,
  type MountSignInOptions,
  SIGNED_IN_EVENT,
  type SignInFormHandle,
} from "./sign-in-form.js";

const IDENTITY = {
  id: "identity-1",
  email: "ada@acme.test",
  first_name: "Ada",
  last_name: "Lovelace",
};
const CSS = ".hp-root{--_hp-button:#0066cc}";

/** Real wording for the keys a test reads closely; every other key reads as `T(key)`. */
const WORDING: Record<string, string> = {
  "authHosted.login.signInHeading": "Sign in",
  "authHosted.register.heading": "Create your account",
  "authHosted.formVerify.signUpHeading": "Check your email",
  "authHosted.formVerify.codeBody":
    "We've sent a 6-digit code to {{email}}. Enter it below to verify your address.",
  "authHosted.formVerify.codeAndLinkBody":
    "We've sent an email to {{email}}. Enter the 6-digit code from it below, or open the link in it.",
  "authHosted.formVerify.codeResent": "A new code is on its way to {{email}}.",
  "authHosted.formVerify.codeAndLinkResent":
    "A new email with a new code and link is on its way to {{email}}.",
  "authHosted.formVerify.codeInvalid":
    "That code is wrong or has expired. Check it, or send a new one.",
  "authHosted.deliveryTip": "Nothing arriving?",
  "authHosted.mfaChallenge.rememberDeviceLabel":
    "Remember this device for {days, plural, =1 {# day} other {# days}}",
  "authHosted.login.continueWithProvider": "Continue with {{name}}",
  "authHosted.common.genericError": "Something went wrong. Please try again.",
  "authHosted.captcha.reload": "Reload",
  "authHosted.acceptInvite.signedInAs": "You're signed in as {{email}}",
  "authHosted.acceptInvite.signedInAsOther":
    "You're signed in as {{signedIn}}. This invitation is for {{email}}.",
  "authHosted.acceptInvite.windowEndedBody":
    "The access it offered ended on {{date}}.",
  "authHosted.acceptInvite.accessAt": "{{role}} at {{place}}",
  "authHosted.acceptInvite.ends": "Ends {{date}}",
  "authHosted.acceptInvite.joinedTitle": "You've joined {{org}}",
  "authHosted.acceptInvite.joinedAccess": "{{access}}.",
  "authHosted.acceptInvite.joinedStarts":
    "Your access as {{access}} starts on {{date}}.",
  "authHosted.acceptInvite.alreadyMemberTitle":
    "You're already a member of {{org}}",
  "authHosted.acceptInvite.alreadyMemberAccess":
    "Your access as {{access}} has been added.",
  "authHosted.acceptInvite.signInRequiredSso":
    "{{org}} signs its members in with single sign-on. Sign in to accept.",
  "authHosted.acceptInvite.joinedOthersUnchanged":
    "Your other organizations are unchanged.",
  "authHosted.refusals.methodNotAllowedUse":
    "Your organization doesn't allow this way of signing in. Use {{methods}}.",
  "authHosted.refusals.noMethodAllowed":
    "Your organization doesn't allow any of the ways to sign in here.",
  "authHosted.login.ways.password": "your password",
  "authHosted.login.ways.emailOtp": "a code",
  "authHosted.login.ways.passkey": "a passkey",
  "authHosted.login.ways.sso": "single sign-on",
};

function texts(): Record<string, string> {
  return new Proxy(WORDING, {
    // A field's own wording is served only where the Environment wrote it.
    get: (target, key: string) =>
      target[key] ??
      (key.startsWith("signupFields.") ? undefined : `T(${key})`),
    has: () => true,
  });
}

function text(
  language = "en",
  direction: "ltr" | "rtl" = "ltr",
): DirectAuthText {
  return {
    language,
    direction,
    texts: texts(),
    refusals: {
      "auth.invalid_credentials": "That email or password is incorrect.",
      "invite.add_to_app_password_mismatch":
        "That password is incorrect. Enter the password you already use to sign in.",
      "invite.grant_password_mismatch":
        "That password is incorrect. Enter the password you already use to sign in.",
      "auth.password_length": "Choose a password of 8 to 64 characters.",
    },
  };
}

/** What the Environment asks at sign-up unless told otherwise: the API's own default. */
const SIGNUP_FIELDS: SignupField[] = [
  { key: "email", type: "built_in", required: true },
  { key: "password", type: "built_in", required: true },
];

/** What an invitation asks unless told otherwise: both names, then the email and password. */
const INVITE_FIELDS: SignupField[] = [
  { key: "first_name", type: "built_in", required: true },
  { key: "last_name", type: "built_in", required: false },
  ...SIGNUP_FIELDS,
];

function config(overrides: Partial<DirectAuthConfig> = {}): DirectAuthConfig {
  return {
    environment_id: "env-1",
    password_login_enabled: true,
    email_otp_login_enabled: true,
    passkey_login_enabled: false,
    native_passkeys_available: false,
    sso_login_enabled: true,
    social_providers: [],
    allow_self_signup: true,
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
    branding: { product_name: "Acme", hosted_product_name: "show" },
    product_display_name: "Acme",
    languages: ["en", "ar"],
    default_language: "en",
    signup_fields: SIGNUP_FIELDS,
    ...overrides,
  };
}

function signedIn(
  extra: Partial<SignInStep & { status: "signed-in" }> = {},
): SignInStep {
  return {
    status: "signed-in",
    identity: IDENTITY,
    mfaEnrollmentPending: null,
    recoveryCodes: null,
    deviceRemembered: null,
    ...extra,
  };
}

/** A stand-in client: every call is a mock a test can answer. */
function fakeClient(answers: Partial<DirectAuthConfig> = {}) {
  const answer = <T>(value: () => T) => vi.fn(() => Promise.resolve(value()));
  const step = () => answer((): SignInStep => signedIn());
  const done = () => answer((): void => undefined);
  const client = {
    publishableKey: "pk_test_1",
    baseUrl: "https://auth.acme.test",
    session: "browser" as "browser" | "server",
    /** The session status `getSnapshot()` answers with. */
    status: "signed-out" as "loading" | "signed-in" | "signed-out",
    getSnapshot: vi.fn(() => ({
      status: client.status,
      claims: null,
      identity: client.getIdentity(),
      error: null,
    })),
    getConfig: answer(() => config(answers)),
    getText: vi.fn((language?: string) =>
      Promise.resolve(text(language, language === "ar" ? "rtl" : "ltr")),
    ),
    getCss: answer(() => ({ root_class: "hp-root", css: CSS })),
    start: answer(() => ({ status: "signed-out" as const })),
    isReturn: vi.fn((url: URL) => {
      const params = url.searchParams;

      return (
        params.has("state") &&
        ["sso_token", "link_code", "error"].some((name) => params.has(name))
      );
    }),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    }),
    getIdentity: vi.fn((): DirectIdentity | null => null),
    signOut: done(),
    signInWithPassword: step(),
    signInWithEmailCode: step(),
    signInWithPasskey: vi.fn(
      (_options?: {
        organization?: string;
        autofill?: boolean;
        signal?: AbortSignal;
      }): Promise<SignInStep> => Promise.resolve(signedIn()),
    ),
    signInWithSsoRecoveryCode: step(),
    signUp: vi.fn((details: { email: string }) =>
      Promise.resolve({
        status: "verify-email" as const,
        email: details.email,
      }),
    ),
    requestEmailCode: done(),
    verifyMfaCode: step(),
    sendMfaEmailCode: done(),
    verifyMfaWebAuthn: step(),
    enrollTotp: step(),
    enrollWebAuthn: step(),
    completeProfile: step(),
    verifyEmail: done(),
    verifyEmailCode: done(),
    resendVerificationEmail: done(),
    requestPasswordReset: done(),
    resetPassword: done(),
    checkEmailVerificationLink: vi.fn((_token: string): Promise<string> =>
      Promise.resolve("valid"),
    ),
    checkPasswordResetLink: vi.fn((_token: string): Promise<string> =>
      Promise.resolve("valid"),
    ),
    resendVerificationLink: done(),
    getInvitation: vi.fn((_token: string): Promise<InvitationInfo> =>
      Promise.resolve(invitation()),
    ),
    acceptInvitation: vi.fn(
      (_acceptance: Record<string, unknown>): Promise<AcceptedInvitation> =>
        Promise.resolve(accepted()),
    ),
    resolveSso: vi.fn(
      (
        _email: string,
      ): Promise<{
        sso_available: boolean;
        connection_id?: string;
        type?: "saml" | "oidc";
        allowed_methods?: string[];
      }> => Promise.resolve({ sso_available: false }),
    ),
    signInWithSocial: vi.fn(),
    signInWithSso: vi.fn(),
    /** Tell the form the session changed, as the client does. */
    changed: () => {
      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
  const listeners = new Set<() => void>();

  return client;
}

/** An invitation as `getInvitation` answers, `activate` unless told otherwise. */
function invitation(overrides: Partial<InvitationInfo> = {}): InvitationInfo {
  return {
    email: "maya@acme.test",
    intent: "activate",
    organization_name: null,
    node_name: null,
    role_name: null,
    effective_from: null,
    effective_to: null,
    inviter_name: null,
    proof_methods: ["password", "session"],
    first_name: "Maya",
    last_name: "Chen",
    app_name: "Ledger",
    inviter_email: null,
    requires_sso: false,
    signup_fields: INVITE_FIELDS,
    ...overrides,
  };
}

/** What accepting did, as `acceptInvitation` answers: an `activate` into no organization unless told otherwise. */
function accepted(
  overrides: Partial<AcceptedInvitation> = {},
): AcceptedInvitation {
  return {
    intent: "activate",
    app_name: "Ledger",
    organization_name: null,
    node_name: null,
    role_name: null,
    effective_from: null,
    already_member: false,
    ...overrides,
  };
}

type FakeClient = ReturnType<typeof fakeClient>;

/**
 * The classes a `<button>` in the form may carry: those the hosted markup
 * puts on a `<button>`, each of which the kit stylesheet
 * (`apps/canopy-api/src/oauth/views/kit/kit-styles.ts`) styles over the
 * browser's own button look. A class the hosted page draws only on an `<a>`
 * would show the browser's own look on a button.
 */
const BUTTON_CLASSES = new Set([
  // `button()` in kit/components.ts, and its variants.
  "hp-button",
  "hp-button--primary",
  "hp-button--secondary",
  // A social or passkey button (`socialButtons()`, `passkeyButton()`).
  "hp-button--social",
  // A copy button once it has copied (the kit script adds it).
  "hp-button--done",
  // The show-password toggle (`field()`'s `reveal`); `.hp-show` resets it.
  "hp-show",
  // The method rows (`methodRows()`); `.hp-method` resets it.
  "hp-method",
  // A text link drawn as a button (form-verify-page.ts); `.hp-link` resets it.
  "hp-link",
]);

/**
 * The classes the kit draws only on a `<button>` (`field()`'s reveal,
 * `methodRows()`, `socialButtons()` and `passkeyButton()`, `copyButton()`
 * once it has copied): an `<a>` carrying one is a control drawn as a link
 * where the hosted page draws a button. `hp-link` and `hp-button` are not
 * here: the kit draws both on links and on buttons, so a class cannot tell
 * which element a given control should be, and the tests that name each
 * control's tag do.
 */
const BUTTON_ONLY_CLASSES = new Set([
  "hp-show",
  "hp-method",
  "hp-button--social",
  "hp-button--done",
]);

let host: HTMLElement;
let handles: SignInFormHandle[] = [];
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
  history.replaceState(null, "", "/");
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
  options: Omit<MountSignInOptions, "client"> = {},
): Promise<SignInFormHandle> {
  const handle = mountSignIn(host, {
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

function page(): string | undefined {
  return root().dataset["page"];
}

function fill(name: string, value: string, scope: ParentNode = root()): void {
  const input = scope.querySelector<HTMLInputElement>(`input[name="${name}"]`);

  if (!input) {
    throw new Error(`No input named ${name}`);
  }

  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function press(label: string): void {
  const control = Array.from(root().querySelectorAll("button")).find(
    (each) => each.textContent?.trim() === label,
  );

  if (!control) {
    throw new Error(`No button "${label}"`);
  }

  control.click();
}

async function signInWithPassword(): Promise<void> {
  fill("email", IDENTITY.email);
  fill("password", "correct horse");
  press("T(authHosted.login.signInButton)");
  await settle();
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
  it("draws nothing until the configuration, text and stylesheet arrive", async () => {
    const client = fakeClient();
    let release: (value: string) => void = () => undefined;

    client.getCss.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = (css) => resolve({ root_class: "hp-root", css });
        }),
    );

    const handle = mountSignIn(host, {
      client: client as unknown as CanopyDirectClient,
    });

    handles.push(handle);
    await settle();

    expect(root().getAttribute("aria-busy")).toBe("true");
    expect(root().querySelector("h1")).toBeNull();

    release(CSS);
    await handle.ready;

    expect(heading()).toBe("Sign in");
  });

  it("puts the screen in data-page on the root and on the column inside it", async () => {
    await mount(fakeClient());

    expect(root().className).toBe("hp-root");
    expect(root().dataset["page"]).toBe("login");
    expect(root().querySelector(".hp-col")?.getAttribute("data-page")).toBe(
      "login",
    );
  });

  it("injects the stylesheet once and sets the language and direction", async () => {
    await mount(fakeClient(), { language: "ar" });

    expect(document.head.querySelectorAll("style")).toHaveLength(1);
    expect(document.head.querySelector("style")?.textContent).toBe(CSS);
    expect(root().lang).toBe("ar");
    expect(root().dir).toBe("rtl");
  });

  it("follows the browser's language when the Environment offers it, else the default", async () => {
    vi.stubGlobal("navigator", { ...navigator, languages: ["ar-EG", "en"] });

    const client = fakeClient();

    await mount(client);

    expect(client.getText).toHaveBeenCalledWith("ar");
  });

  it("sets appearance tokens on the root", async () => {
    await mount(fakeClient(), {
      appearance: { "--hp-button-radius": "999px" },
    });

    expect(root().style.getPropertyValue("--hp-button-radius")).toBe("999px");
  });

  it("refuses an appearance name that is not a published token", () => {
    expect(() =>
      mountSignIn(host, {
        client: fakeClient() as unknown as CanopyDirectClient,
        appearance: { color: "red" } as unknown as Record<
          `--hp-${string}`,
          string
        >,
      }),
    ).toThrow(TypeError);
  });

  it("draws the product name above the heading, on the card", async () => {
    await mount(fakeClient());

    expect(
      root().querySelector(".hp-col > .hp-card > .hp-brand .hp-wordmark")
        ?.textContent,
    ).toBe("Acme");
  });

  it("shows one message and a retry in English when nothing could be read", async () => {
    const client = { ...fakeClient(), publishableKey: "pk_never_read" };

    client.getConfig.mockRejectedValueOnce(
      new CanopyConnectionError("https://auth.acme.test", new Error("down")),
    );
    await mount(client);

    expect(root().querySelector("[role=alert]")?.textContent).toBe(
      "The sign-in form couldn't load.",
    );

    press("Try again");
    await settle();

    expect(heading()).toBe("Sign in");
  });

  it("says it in the words already read for the language, when it has them", async () => {
    const client = fakeClient();

    await mount(client);
    handles.pop()?.unmount();
    client.getCss.mockRejectedValueOnce(
      new CanopyConnectionError("https://auth.acme.test", new Error("down")),
    );
    await mount(client);

    expect(root().querySelector("[role=alert]")?.textContent).toBe(
      "Something went wrong. Please try again.",
    );
    expect(root().querySelector("button")?.textContent).toBe("Reload");
  });
});

describe("around the card", () => {
  const LINKS = {
    support_url: "mailto:help@acme.test",
    terms_url: "https://acme.test/terms",
    privacy_url: "https://acme.test/privacy",
  };

  /** The column's children by class, in order. */
  function column(): string[] {
    return Array.from(root().querySelector(".hp-col")?.children ?? []).map(
      (each) => each.className,
    );
  }

  it("draws the support, terms and privacy links and the attribution mark under the card", async () => {
    await mount(
      fakeClient({
        branding: { product_name: "Acme", ...LINKS, attribution: true },
      }),
    );

    const footer = root().querySelector(".hp-col > footer.hp-footer");
    const anchors = Array.from(footer?.querySelectorAll("a") ?? []);
    const mark = footer?.querySelector(".hp-attribution");

    expect(column()).toEqual(["hp-card", "hp-footer"]);
    expect(
      anchors.map((each) => [
        each.getAttribute("href"),
        each.textContent,
        each.getAttribute("target"),
        each.getAttribute("rel"),
      ]),
    ).toEqual([
      [
        LINKS.support_url,
        "T(authHosted.shell.needHelp)",
        "_blank",
        "noopener noreferrer",
      ],
      [
        LINKS.terms_url,
        "T(authHosted.shell.terms)",
        "_blank",
        "noopener noreferrer",
      ],
      [
        LINKS.privacy_url,
        "T(authHosted.shell.privacy)",
        "_blank",
        "noopener noreferrer",
      ],
    ]);
    expect(footer?.lastElementChild).toBe(mark);
    expect(mark?.tagName).toBe("SPAN");
    expect(mark?.getAttribute("role")).toBe("img");
    expect(mark?.getAttribute("aria-label")).toBe(
      "T(authHosted.shell.attribution)",
    );
    expect(mark?.getAttribute("title")).toBe("T(authHosted.shell.attribution)");
    expect(mark?.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  it("draws only the links when the plan removes the attribution", async () => {
    await mount(
      fakeClient({
        branding: { terms_url: LINKS.terms_url, attribution: false },
      }),
    );

    const footer = root().querySelector(".hp-footer");

    expect(footer?.querySelectorAll("a")).toHaveLength(1);
    expect(footer?.querySelector(".hp-attribution")).toBeNull();
  });

  it("draws only the attribution mark when no link is set", async () => {
    await mount(fakeClient({ branding: { attribution: true } }));

    const footer = root().querySelector(".hp-footer");

    expect(footer?.querySelectorAll("a")).toHaveLength(0);
    expect(footer?.querySelector(".hp-attribution")).not.toBeNull();
  });

  it("draws no footer when there is nothing to put in it", async () => {
    await mount(fakeClient({ branding: { attribution: false } }));

    expect(root().querySelector(".hp-footer")).toBeNull();
    expect(column()).toEqual(["hp-card"]);
  });

  it("inserts the notice above the card and the footer content under it, as markup", async () => {
    await mount(
      fakeClient({
        branding: {
          notice_html: "<p>Closed on <strong>Sunday</strong>.</p>",
          footer_html: '<a href="https://acme.test/status">Status</a>',
          ...LINKS,
          attribution: true,
        },
      }),
    );

    const notice = root().querySelector(".hp-custom-notice");
    const footer = root().querySelector(".hp-custom-footer");

    expect(column()).toEqual([
      "hp-custom hp-custom-notice",
      "hp-card",
      "hp-custom hp-custom-footer",
      "hp-footer",
    ]);
    expect(notice?.tagName).toBe("DIV");
    expect(notice?.querySelector("strong")?.textContent).toBe("Sunday");
    expect(footer?.tagName).toBe("DIV");
    expect(footer?.querySelector("a")?.getAttribute("href")).toBe(
      "https://acme.test/status",
    );
  });

  it("draws no notice or footer content when the branding carries none", async () => {
    await mount(
      fakeClient({ branding: { notice_html: null, footer_html: "" } }),
    );

    expect(root().querySelector(".hp-custom")).toBeNull();
  });

  it("keeps the column around the card across screens", async () => {
    const handle = await mount(
      fakeClient({ branding: { notice_html: "<p>Hi</p>", ...LINKS } }),
    );

    handle.showScreen("sign-up");

    expect(page()).toBe("register");
    expect(column()).toEqual([
      "hp-custom hp-custom-notice",
      "hp-card",
      "hp-footer",
    ]);
  });

  it("draws none of it on the failure screen when the configuration never loaded", async () => {
    const client = { ...fakeClient(), publishableKey: "pk_never_framed" };

    client.getConfig.mockRejectedValueOnce(
      new CanopyConnectionError("https://auth.acme.test", new Error("down")),
    );
    await mount(client);

    expect(root().querySelector("[role=alert]")).not.toBeNull();
    expect(column()).toEqual(["hp-card"]);
  });

  it("keeps each hyphenated word of the heading on one line", async () => {
    const client = fakeClient();

    client.getText.mockResolvedValue({
      ...text(),
      texts: {
        ...WORDING,
        "authHosted.login.signInHeading": "Re-enter your e-mail address",
      },
    });
    await mount(client);

    const h1 = root().querySelector("h1") as HTMLElement;

    expect(h1.innerHTML).toBe(
      '<span class="hp-nowrap">Re-enter</span> your <span class="hp-nowrap">e-mail</span> address',
    );
    expect(heading()).toBe("Re-enter your e-mail address");
  });

  it("sets a heading's words as text, never as markup", async () => {
    const client = fakeClient();

    client.getText.mockResolvedValue({
      ...text(),
      texts: {
        ...WORDING,
        "authHosted.login.signInHeading": "<b>Sign</b>-in",
      },
    });
    await mount(client);

    expect(root().querySelector("h1 b")).toBeNull();
    expect(heading()).toBe("<b>Sign</b>-in");
  });
});

describe("screens", () => {
  it("opens on sign-up when asked", async () => {
    await mount(fakeClient(), { initialScreen: "sign-up" });

    expect(page()).toBe("register");
    expect(heading()).toBe("Create your account");
  });

  it("says sign-up is unavailable when the Environment takes no sign-ups", async () => {
    await mount(fakeClient({ allow_self_signup: false }), {
      initialScreen: "sign-up",
    });

    expect(page()).toBe("register");
    expect(root().querySelector(".hp-alert--error")?.textContent).toBe(
      "T(authHosted.register.unavailable)",
    );
    expect(root().querySelector("form")).toBeNull();
  });

  it("moves to the check-your-email screen after signing up, naming the address", async () => {
    const client = fakeClient();

    await mount(client, { initialScreen: "sign-up" });
    fill("email", "new@acme.test");
    fill("password", "correct horse");
    press("T(authHosted.register.createAccountButton)");
    await settle();

    expect(client.signUp).toHaveBeenCalledWith({
      email: "new@acme.test",
      password: "correct horse",
      language: "en",
    });
    expect(page()).toBe("verify-first");
    expect(heading()).toBe("Check your email");
    // The Environment's links point at the customer's site, so the email
    // holds a link beside the code.
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "We've sent an email to new@acme.test. Enter the 6-digit code from it below, or open the link in it.",
    );
    expect(root().querySelector('label[for$="verify-code"]')?.textContent).toBe(
      "T(authHosted.formVerify.codeLabel)",
    );

    fill("code", "123456");
    press("T(authHosted.formVerify.verify)");
    await settle();

    expect(client.verifyEmailCode).toHaveBeenCalledWith({
      email: "new@acme.test",
      code: "123456",
    });
    expect(page()).toBe("login");
    expect(root().querySelector(".hp-alert--success")?.textContent).toBe(
      "T(authHosted.verifyEmail.success)",
    );
    expect(
      (root().querySelector('input[name="email"]') as HTMLInputElement).value,
    ).toBe("new@acme.test");
  });

  it("says a code alone was sent when the Environment's links are Canopy's", async () => {
    const client = fakeClient({ auth_links_base_url: null });

    await mount(client, { initialScreen: "sign-up" });
    fill("email", "new@acme.test");
    fill("password", "correct horse");
    press("T(authHosted.register.createAccountButton)");
    await settle();

    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "We've sent a 6-digit code to new@acme.test. Enter it below to verify your address.",
    );

    press("T(authHosted.formVerify.resend)");
    await settle();

    expect(client.resendVerificationEmail).toHaveBeenCalledWith(
      "new@acme.test",
      { language: "en" },
    );
    expect(root().querySelector(".hp-alert--success")?.textContent).toBe(
      "A new code is on its way to new@acme.test. Nothing arriving?",
    );
  });

  it("says a new code and link were sent when resent with the customer's links", async () => {
    const client = fakeClient();

    await mount(client, { initialScreen: "sign-up" });
    fill("email", "new@acme.test");
    fill("password", "correct horse");
    press("T(authHosted.register.createAccountButton)");
    await settle();
    press("T(authHosted.formVerify.resend)");
    await settle();

    expect(root().querySelector(".hp-alert--success")?.textContent).toBe(
      "A new email with a new code and link is on its way to new@acme.test. Nothing arriving?",
    );
  });

  it("says a wrong code is wrong in the screen's own words, and stays", async () => {
    const client = fakeClient();

    client.verifyEmailCode.mockRejectedValueOnce(
      new CanopyAuthError("auth.verification_code_invalid", undefined, 400),
    );
    await mount(client, { initialScreen: "sign-up" });
    fill("email", "new@acme.test");
    fill("password", "correct horse");
    press("T(authHosted.register.createAccountButton)");
    await settle();
    fill("code", "000000");
    press("T(authHosted.formVerify.verify)");
    await settle();

    expect(page()).toBe("verify-first");
    expect(root().querySelector(".hp-alert--error")?.textContent).toBe(
      "That code is wrong or has expired. Check it, or send a new one.",
    );
  });

  it("reaches forgot-password from sign-in and sends the reset link", async () => {
    const client = fakeClient();

    await mount(client);
    follow("T(authHosted.login.forgotPassword)");

    expect(page()).toBe("forgot-password");
    expect(document.activeElement).toBe(
      root().querySelector('input[name="email"]'),
    );

    fill("email", IDENTITY.email);
    press("T(authHosted.forgotPassword.submit)");
    await settle();

    expect(client.requestPasswordReset).toHaveBeenCalledWith(IDENTITY.email, {
      language: "en",
    });
    expect(root().querySelector(".hp-alert--success")).not.toBeNull();
  });

  it("finishes an emailed verification link the page was opened with", async () => {
    history.replaceState(null, "", "/verify-email?token=verify-1");

    const client = fakeClient();

    await mount(client);

    expect(page()).toBe("verify-email");

    press("T(authHosted.verifyEmail.verify)");
    await settle();

    expect(client.verifyEmail).toHaveBeenCalledWith("verify-1");
    expect(heading()).toBe("T(authHosted.verifyEmail.successTitle)");
    expect(location.search).toBe("");
  });

  it("finishes an emailed reset link, and says why a spent one is refused", async () => {
    history.replaceState(null, "", "/reset-password?token=reset-1");

    const client = fakeClient();

    client.resetPassword.mockRejectedValueOnce(
      new CanopyAuthError("auth.reset_token_used", undefined, 400),
    );
    await mount(client);

    expect(page()).toBe("reset-password");

    fill("password", "new password 1");
    fill("confirm_password", "new password 1");
    press("T(authHosted.resetPassword.submit)");
    await settle();

    expect(client.resetPassword).toHaveBeenCalledWith({
      token: "reset-1",
      password: "new password 1",
    });
    expect(heading()).toBe("T(authHosted.resetPassword.refused.used.title)");
  });

  it("refuses two different new passwords before asking the API", async () => {
    history.replaceState(null, "", "/reset-password?token=reset-1");

    const client = fakeClient();

    await mount(client);
    fill("password", "new password 1");
    fill("confirm_password", "new password 2");
    press("T(authHosted.resetPassword.submit)");

    expect(client.resetPassword).not.toHaveBeenCalled();
    expect(root().querySelector(".hp-alert--error")?.textContent).toBe(
      "T(authHosted.resetPassword.mismatch)",
    );
    expect(
      root()
        .querySelector('input[name="confirm_password"]')
        ?.getAttribute("aria-invalid"),
    ).toBe("true");
  });
});

describe("sign-in steps", () => {
  it("calls onSignedIn and dispatches the event, and does not navigate", async () => {
    const onSignedIn = vi.fn();
    const heard = vi.fn();
    const before = location.href;

    host.addEventListener(SIGNED_IN_EVENT, heard);
    await mount(fakeClient(), { onSignedIn });
    await signInWithPassword();

    expect(onSignedIn).toHaveBeenCalledWith(
      expect.objectContaining({ status: "signed-in" }),
    );
    expect(heard).toHaveBeenCalledTimes(1);
    expect(location.href).toBe(before);
  });

  it("moves to the second-factor challenge, and finishes it with the remembered device", async () => {
    const client = fakeClient();
    const onSignedIn = vi.fn();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["totp", "recovery_code"],
      expiresAt: "2030-01-01T00:00:00Z",
      identity: IDENTITY,
    });
    await mount(client, { onSignedIn });
    await signInWithPassword();

    expect(page()).toBe("mfa-challenge");
    expect(root().querySelectorAll('[role="tab"]')).toHaveLength(2);
    expect(root().textContent).toContain("Remember this device for 30 days");

    const panel = root().querySelector('[data-hp-panel="totp"]') as HTMLElement;

    fill("code", "123456", panel);
    (
      panel.querySelector('input[name="remember_device"]') as HTMLInputElement
    ).checked = true;
    (panel.querySelector("form") as HTMLFormElement).requestSubmit();
    await settle();

    expect(client.verifyMfaCode).toHaveBeenCalledWith({
      challengeToken: "challenge-1",
      factor: "totp",
      code: "123456",
      rememberDevice: true,
    });
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it("ends the challenge when it is locked", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["totp"],
      expiresAt: "2030-01-01T00:00:00Z",
      identity: IDENTITY,
    });
    client.verifyMfaCode.mockRejectedValueOnce(
      new CanopyAuthError("mfa.challenge_locked", undefined, 401),
    );
    await mount(client);
    await signInWithPassword();
    fill("code", "000000");
    press("T(authHosted.mfaChallenge.verify)");
    await settle();

    expect(root().querySelector(".hp-alert--error")?.textContent).toBe(
      "T(authHosted.mfaChallenge.locked)",
    );
    expect(root().querySelector("form")).toBeNull();
  });

  it("moves to setting up a factor with a QR code, then shows the recovery codes once", async () => {
    const client = fakeClient();
    const onSignedIn = vi.fn();
    const uri = "otpauth://totp/Acme:ada?secret=JBSWY3DPEHPK3PXP&issuer=Acme";

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-enrollment-required",
      enrollmentToken: "enroll-1",
      factors: ["totp", "webauthn"],
      totp: { otpauthUri: uri, manualEntryKey: "JBSWY3DPEHPK3PXP" },
      identity: IDENTITY,
    });
    client.enrollTotp.mockResolvedValueOnce(
      signedIn({ recoveryCodes: ["aaaa-bbbb", "cccc-dddd"] }),
    );
    const heard = vi.fn();

    host.addEventListener(SIGNED_IN_EVENT, heard);
    await mount(client, { onSignedIn });
    await signInWithPassword();

    expect(page()).toBe("mfa-enroll");
    expect(root().querySelector(".hp-qr svg")).not.toBeNull();
    expect(root().querySelector(".hp-qr")?.getAttribute("aria-label")).toBe(
      "T(authHosted.mfaEnroll.qrLabel)",
    );
    expect(root().querySelector(".hp-copy code")?.textContent).toBe(
      "JBSWY3DPEHPK3PXP",
    );
    // No WebAuthn in this browser, so the security key is not offered.
    expect(root().querySelector('[role="tab"]')).toBeNull();

    fill("code", "123456");
    press("T(authHosted.mfaEnroll.verifyAndContinue)");
    await settle();

    expect(page()).toBe("mfa-enrollment-codes");
    expect(
      Array.from(root().querySelectorAll(".hp-codes li")).map(
        (li) => li.textContent,
      ),
    ).toEqual(["aaaa-bbbb", "cccc-dddd"]);
    expect(onSignedIn).not.toHaveBeenCalled();

    press("T(authHosted.recoveryCodes.continue)");

    expect(root().querySelector(".hp-check-wrap--error")).not.toBeNull();
    expect(onSignedIn).not.toHaveBeenCalled();

    (
      root().querySelector('input[name="acknowledged"]') as HTMLInputElement
    ).checked = true;
    press("T(authHosted.recoveryCodes.continue)");

    // The form showed the codes; nothing else on the page hears them.
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(onSignedIn.mock.calls[0]?.[0]).toMatchObject({
      status: "signed-in",
      recoveryCodes: null,
    });
    expect(heard).toHaveBeenCalledTimes(1);
    expect((heard.mock.calls[0]?.[0] as CustomEvent).detail).toMatchObject({
      status: "signed-in",
      recoveryCodes: null,
    });
    expect(page()).toBe("login");
  });

  describe("the recovery codes' file", () => {
    async function onCodesScreen() {
      const client = fakeClient();

      client.signInWithPassword.mockResolvedValueOnce({
        status: "mfa-enrollment-required",
        enrollmentToken: "enroll-1",
        factors: ["totp"],
        totp: { otpauthUri: "otpauth://totp/a", manualEntryKey: "KEY" },
        identity: IDENTITY,
      });
      client.enrollTotp.mockResolvedValueOnce(
        signedIn({ recoveryCodes: ["aaaa-bbbb", "cccc-dddd"] }),
      );

      const handle = await mount(client);

      await signInWithPassword();
      fill("code", "123456");
      press("T(authHosted.mfaEnroll.verifyAndContinue)");
      await settle();

      expect(page()).toBe("mfa-enrollment-codes");

      return handle;
    }

    const download = () =>
      root().querySelector("a[download]") as HTMLAnchorElement;

    it("is made on the first press, saved under the hosted name, kept for a second press, and revoked once when the screen is left", async () => {
      const stub = stubFiles();
      const handle = await onCodesScreen();

      expect(
        attributeValues().some(
          (value) => value.includes("aaaa") || value.includes("cccc"),
        ),
      ).toBe(false);
      expect(download().tagName).toBe("A");
      expect(download().getAttribute("href")).toBe("#");
      expect(stub.files).toHaveLength(0);

      download().click();
      // Continue without the box ticked draws the same screen again.
      press("T(authHosted.recoveryCodes.continue)");
      download().click();

      expect(stub.files).toHaveLength(1);
      expect(await stub.files[0]?.text()).toBe("aaaa-bbbb\ncccc-dddd\n");
      expect(stub.downloads).toEqual([
        {
          href: "blob:https://app.acme.test/1",
          download: "recovery-codes.txt",
        },
        {
          href: "blob:https://app.acme.test/1",
          download: "recovery-codes.txt",
        },
      ]);
      expect(stub.revoked).toEqual([]);

      (
        root().querySelector('input[name="acknowledged"]') as HTMLInputElement
      ).checked = true;
      press("T(authHosted.recoveryCodes.continue)");

      expect(page()).toBe("login");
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

  it("sends a fresh link and moves to verify first when the address is unverified", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "verify-email",
      email: IDENTITY.email,
    });
    await mount(client);
    await signInWithPassword();

    expect(client.resendVerificationEmail).toHaveBeenCalledWith(
      IDENTITY.email,
      { language: "en" },
    );
    expect(page()).toBe("verify-first");
    expect(heading()).toBe("T(authHosted.formVerify.signInHeading)");
  });

  it("shows a refusal's message on the screen it belongs to, and the generic one for an unknown code", async () => {
    const client = fakeClient();

    client.signInWithPassword
      .mockRejectedValueOnce(
        new CanopyAuthError("auth.invalid_credentials", undefined, 401),
      )
      .mockRejectedValueOnce(
        new CanopyAuthError("auth.something_new", undefined, 400),
      );
    await mount(client);
    await signInWithPassword();

    expect(page()).toBe("login");
    expect(root().querySelector('[role="alert"]')?.textContent).toBe(
      "That email or password is incorrect.",
    );
    expect(
      (root().querySelector('input[name="email"]') as HTMLInputElement).value,
    ).toBe(IDENTITY.email);
    expect(document.activeElement).toBe(
      root().querySelector('input[name="password"]'),
    );

    fill("password", "again");
    press("T(authHosted.login.signInButton)");
    await settle();

    expect(root().querySelector('[role="alert"]')?.textContent).toBe(
      "Something went wrong. Please try again.",
    );
  });

  it("says how long to wait when refused for asking too often", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockRejectedValueOnce(
      new CanopyAuthError("too_many_requests", undefined, 429, 300),
    );
    await mount(client);
    await signInWithPassword();

    expect(root().querySelector(".hp-alert-title")?.textContent).toBe(
      "T(authHosted.errors.tooManyAttempts.title)",
    );
  });

  it("disables every button while a request is out, so a second press sends nothing", async () => {
    const client = fakeClient();
    let finish: (step: SignInStep) => void = () => undefined;

    client.signInWithPassword.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    await mount(client);
    fill("email", IDENTITY.email);
    fill("password", "correct horse");
    press("T(authHosted.login.signInButton)");

    const buttons = Array.from(root().querySelectorAll("button"));

    expect(buttons.every((each) => each.disabled)).toBe(true);

    (root().querySelector("form") as HTMLFormElement).requestSubmit();
    finish(signedIn());
    await settle();

    expect(client.signInWithPassword).toHaveBeenCalledTimes(1);
  });
});

describe("methods", () => {
  it("offers only the ways in the configuration returns, social buttons first", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});

    const client = fakeClient({
      email_otp_login_enabled: false,
      sso_login_enabled: false,
      passkey_login_enabled: true,
      social_providers: [
        { slug: "google", kind: "google", display_name: "Google" },
      ],
    });

    await mount(client);

    const social = root().querySelector(".hp-social") as HTMLElement;

    expect(
      Array.from(social.querySelectorAll("[data-provider]")).map((item) =>
        item.getAttribute("data-provider"),
      ),
    ).toEqual(["passkey", "google"]);
    expect(social.textContent).toContain("Continue with Google");
    expect(root().querySelector('[data-hp-way="email_otp"]')).toBeNull();
    expect(root().querySelector('[data-hp-way="sso"]')).toBeNull();
    expect(root().querySelector('input[name="password"]')).not.toBeNull();
  });

  it("leaves for a social provider with the return URL and its own language, and takes nothing else", async () => {
    const client = fakeClient({
      social_providers: [
        { slug: "google", kind: "google", display_name: "Google" },
      ],
    });

    await mount(client, { returnUrl: "http://localhost:3000/back" });
    press("Continue with Google");
    await settle();

    expect(client.signInWithSocial).toHaveBeenCalledWith("google", {
      returnUrl: "http://localhost:3000/back",
      language: "en",
    });
  });

  it("opens on the code when passwords are off, and signs in with the emailed code", async () => {
    const client = fakeClient({ password_login_enabled: false });

    await mount(client);

    expect(root().querySelector('input[name="password"]')).toBeNull();

    fill("email", IDENTITY.email);
    press("T(authHosted.login.emailMeACode)");
    await settle();

    expect(client.requestEmailCode).toHaveBeenCalledWith({
      email: IDENTITY.email,
      language: "en",
    });
    expect(root().querySelector(".hp-alert--success")).not.toBeNull();

    fill("code", "654321");
    press("T(authHosted.login.verifyAndSignIn)");
    await settle();

    expect(client.signInWithEmailCode).toHaveBeenCalledWith({
      email: IDENTITY.email,
      code: "654321",
    });
  });

  it("sends a work email to its identity provider, and says when it has none", async () => {
    const client = fakeClient();

    client.resolveSso
      .mockResolvedValueOnce({ sso_available: false })
      .mockResolvedValueOnce({
        sso_available: true,
        connection_id: "conn-1",
        type: "saml",
      } as never);
    await mount(client);
    follow("T(authHosted.login.signInWithSso)");
    fill("email", "ada@corp.test");
    press("T(authHosted.login.continueWithSso)");
    await settle();

    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      "T(authHosted.login.ssoNotSetUp)",
    );

    press("T(authHosted.login.continueWithSso)");
    await settle();

    expect(client.signInWithSso).toHaveBeenCalledWith({
      connectionId: "conn-1",
      type: "saml",
      returnUrl: "http://localhost:3000/",
      language: "en",
    });
  });

  it("shows the CAPTCHA where the configuration requires it and sends its token", async () => {
    const client = fakeClient({ require_captcha_login: true });

    await mount(client);

    const captcha = root().querySelector("canopy-captcha") as HTMLElement & {
      getToken?: () => string | null;
    };

    expect(captcha.getAttribute("publishable-key")).toBe("pk_test_1");
    expect(captcha.getAttribute("flow")).toBe("login");

    captcha.getToken = () => "captcha-1";
    await signInWithPassword();

    expect(client.signInWithPassword).toHaveBeenCalledWith({
      email: IDENTITY.email,
      password: "correct horse",
      captchaToken: "captcha-1",
    });
  });
});

describe("coming back from a social or SSO sign-in", () => {
  it("finishes the sign-in the page came back with", async () => {
    history.replaceState(null, "", "/?sso_token=t-1&state=s-1");

    const client = fakeClient();
    const onSignedIn = vi.fn();

    client.start.mockResolvedValueOnce({
      ...signedIn(),
      returnTo: undefined,
    } as never);
    await mount(client, { onSignedIn });

    expect(client.start).toHaveBeenCalledTimes(1);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it("finishes the return when the app calls start() while the form loads", async () => {
    history.replaceState(null, "", "/?sso_token=t-1&state=s-1");

    const client = fakeClient();
    const onSignedIn = vi.fn();

    client.start.mockImplementation(() => {
      history.replaceState(null, "", "/");

      return Promise.resolve({
        status: "mfa-required",
        challengeToken: "challenge-1",
        factors: ["totp"],
        expiresAt: "2030-01-01T00:00:00Z",
        identity: IDENTITY,
        returnTo: undefined,
      } as never);
    });

    const handle = mountSignIn(host, {
      client: client as unknown as CanopyDirectClient,
      onSignedIn,
    });

    handles.push(handle);
    void client.start();
    await handle.ready;

    expect(page()).toBe("mfa-challenge");
  });

  it("shows the provider's refusal on the sign-in screen", async () => {
    history.replaceState(null, "", "/?error=social.email_unverified&state=s-1");

    const client = fakeClient();

    client.start.mockResolvedValueOnce({
      status: "error",
      error: new CanopyAuthError("social.email_unverified"),
      returnTo: undefined,
    } as never);
    await mount(client);

    expect(page()).toBe("login");
    expect(root().querySelector('[role="alert"]')?.textContent).toBe(
      "Something went wrong. Please try again.",
    );
  });

  it("opens as usual on another provider's refusal the client does not take as its return", async () => {
    history.replaceState(null, "", "/?error=access_denied&state=slack-1");

    const client = fakeClient();

    client.isReturn.mockReturnValue(false);
    client.status = "loading";
    await mount(client);

    expect(client.isReturn).toHaveBeenCalled();
    expect(client.start).toHaveBeenCalledTimes(1);
    expect(page()).toBe("login");
    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it("opens as usual on a social account link's return, never taking the link for a sign-in", async () => {
    history.replaceState(null, "", "/?link_code=c-1&state=s-1");

    const client = fakeClient();
    const onSignedIn = vi.fn();

    client.status = "loading";
    client.start.mockResolvedValueOnce({
      status: "linked",
      provider: "google",
      returnTo: undefined,
    } as never);
    await mount(client, { onSignedIn });

    expect(client.start).toHaveBeenCalledTimes(1);
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(page()).toBe("login");
  });

  it("does not ask the client to redeem anything on an ordinary visit", async () => {
    const client = fakeClient();

    await mount(client);

    expect(client.start).not.toHaveBeenCalled();
  });
});

describe("language", () => {
  it("redraws in another language where it stands", async () => {
    const client = fakeClient();
    const handle = await mount(client);

    follow("T(authHosted.login.forgotPassword)");
    await handle.setLanguage("ar");

    expect(client.getText).toHaveBeenLastCalledWith("ar");
    expect(root().dir).toBe("rtl");
    expect(page()).toBe("forgot-password");
  });
});

describe("unmount", () => {
  it("removes the form and its stylesheet once no other form wears it", async () => {
    const first = await mount(fakeClient());
    const second = await mount(fakeClient());

    expect(document.head.querySelectorAll("style")).toHaveLength(1);

    first.unmount();

    expect(document.head.querySelectorAll("style")).toHaveLength(1);
    expect(host.children).toHaveLength(1);

    second.unmount();

    expect(document.head.querySelectorAll("style")).toHaveLength(0);
    expect(host.children).toHaveLength(0);
  });

  it("draws nothing for an answer that arrives after it", async () => {
    const client = fakeClient();
    let release: () => void = () => undefined;

    client.getConfig.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(config()))),
    );

    const handle = mountSignIn(host, {
      client: client as unknown as CanopyDirectClient,
    });

    handle.unmount();
    release();
    await handle.ready;

    expect(host.children).toHaveLength(0);
    expect(document.head.querySelectorAll("style")).toHaveLength(0);
  });
});

describe("a session the page's server holds", () => {
  it("reads from Canopy, signs in through the page's server and hands the CAPTCHA Canopy's origin", async () => {
    const urls: string[] = [];
    const answer = (data: unknown) =>
      new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const fetch = vi.fn((input: string | URL | Request) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const route = url.split("?")[0] as string;

      urls.push(route);

      const answers: Record<string, unknown> = {
        "https://canopy.acme.test/v1/identity/auth/config": config({
          require_captcha_login: true,
        }),
        // As JSON, so the words are listed rather than read through a proxy.
        "https://canopy.acme.test/v1/identity/auth/config/text": {
          ...text(),
          texts: {
            ...WORDING,
            "authHosted.login.signInButton": "T(authHosted.login.signInButton)",
          },
        },
        "https://canopy.acme.test/v1/identity/auth/config/css": {
          root_class: "hp-root",
          css: CSS,
        },
        "/auth/direct/v1/identity/auth/login": {
          requires_mfa_challenge: false,
          identity: IDENTITY,
        },
      };

      return Promise.resolve(answer(answers[route]));
    });
    const client = createCanopyDirectClient({
      publishableKey: "pk_test_1",
      baseUrl: "/auth/direct",
      publicBaseUrl: "https://canopy.acme.test",
      session: "server",
      fetch,
    });
    const onSignedIn = vi.fn();
    const handle = mountSignIn(host, { client, onSignedIn });

    handles.push(handle);
    await handle.ready;

    const captcha = root().querySelector("canopy-captcha") as HTMLElement & {
      getToken?: () => string | null;
    };

    expect(captcha.getAttribute("api-base")).toBe("https://canopy.acme.test");

    captcha.getToken = () => "captcha-1";
    await signInWithPassword();

    expect(urls).toEqual([
      "https://canopy.acme.test/v1/identity/auth/config",
      "https://canopy.acme.test/v1/identity/auth/config/text",
      "https://canopy.acme.test/v1/identity/auth/config/css",
      "/auth/direct/v1/identity/auth/login",
    ]);
    expect(onSignedIn).toHaveBeenCalledWith(signedIn());
    expect(client.getSnapshot()).toMatchObject({
      status: "signed-in",
      identity: IDENTITY,
    });
  });
});

describe("qrMatrix", () => {
  it("draws the smallest symbol that holds the text, finder patterns in three corners", () => {
    const matrix = qrMatrix("hi");
    const size = matrix.length;
    const finder = (x: number, y: number) =>
      [0, 1, 2, 3, 4, 5, 6].every(
        (i) => matrix[y]?.[x + i] && matrix[y + 6]?.[x + i],
      );

    expect(size).toBe(21);
    expect(finder(0, 0)).toBe(true);
    expect(finder(size - 7, 0)).toBe(true);
    expect(finder(0, size - 7)).toBe(true);
    expect(finder(size - 7, size - 7)).toBe(false);
  });
});

/** A button, or a link the hosted page draws as an `<a>`, by its text. */
function control(label: string): HTMLElement | undefined {
  return Array.from(root().querySelectorAll<HTMLElement>("button, a")).find(
    (each) => each.textContent?.trim() === label && !each.closest("[hidden]"),
  );
}

function follow(label: string): void {
  const found = control(label);

  if (!found) {
    throw new Error(`No control "${label}"`);
  }

  found.click();
}

function slotText(): string {
  return root().querySelector(".hp-slot .hp-alert")?.textContent ?? "";
}

function inputValue(name: string): string | undefined {
  return root().querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value;
}

const A = (key: string) => `T(authHosted.acceptInvite.${key})`;

describe("invitations", () => {
  async function open(
    client: FakeClient,
    options: Omit<MountSignInOptions, "client"> = {},
  ): Promise<SignInFormHandle> {
    history.replaceState(null, "", "/accept-invite?token=inv-1");

    return mount(client, options);
  }

  it("asks a new person for their names and a password, and accepts in the form's language", async () => {
    const client = fakeClient();

    await open(client, { language: "ar" });

    expect(client.getInvitation).toHaveBeenCalledWith("inv-1");
    expect(page()).toBe("accept-invite");
    expect(heading()).toBe(A("title"));
    expect(root().querySelector(".hp-head > .hp-context")?.textContent).toBe(
      A("invitedTo"),
    );
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      A("subtitleActivate"),
    );
    expect(
      Array.from(root().querySelectorAll("form input")).map((input) =>
        input.getAttribute("name"),
      ),
    ).toEqual(["first_name", "last_name", "", "password", "confirm_password"]);
    // The email is shown where the list places it, read-only and never sent.
    expect(
      root().querySelector<HTMLInputElement>('form input[name=""]'),
    ).toMatchObject({ value: "maya@acme.test", readOnly: true });
    expect(inputValue("first_name")).toBe("Maya");
    expect(inputValue("last_name")).toBe("Chen");

    fill("first_name", "Maya");
    fill("last_name", "Chen-Ellis");
    fill("password", "correct horse");
    fill("confirm_password", "correct horse");
    press(A("submit"));
    await settle();

    expect(client.acceptInvitation).toHaveBeenCalledWith({
      token: "inv-1",
      firstName: "Maya",
      lastName: "Chen-Ellis",
      password: "correct horse",
      language: "ar",
    });
    expect(heading()).toBe(A("title"));
    expect(root().querySelector(".hp-alert--success")?.textContent).toBe(
      A("success"),
    );
    expect(location.search).toBe("");

    const signIn = control("T(authHosted.common.signIn)");

    expect(signIn?.tagName).toBe("A");
    expect(signIn?.className).toBe("hp-link");

    follow("T(authHosted.common.signIn)");

    expect(page()).toBe("login");
    expect(inputValue("email")).toBe("maya@acme.test");
  });

  it("refuses two different passwords before asking the API, keeping the names typed", async () => {
    const client = fakeClient();

    await open(client);
    fill("first_name", "Mia");
    fill("password", "one password");
    fill("confirm_password", "another password");
    press(A("submit"));

    expect(client.acceptInvitation).not.toHaveBeenCalled();
    expect(slotText()).toBe(A("mismatch"));
    expect(
      root()
        .querySelector('input[name="confirm_password"]')
        ?.getAttribute("aria-invalid"),
    ).toBe("true");
    expect(inputValue("first_name")).toBe("Mia");
  });

  it("asks only for a new password to reset one, under its own heading", async () => {
    const client = fakeClient();

    client.getInvitation.mockResolvedValueOnce(
      invitation({ intent: "password_reset" }),
    );
    client.acceptInvitation.mockResolvedValueOnce(
      accepted({ intent: "password_reset" }),
    );
    await open(client);

    expect(heading()).toBe(A("resetTitle"));
    expect(root().querySelector(".hp-context")).toBeNull();
    expect(root().querySelector('input[name="first_name"]')).toBeNull();

    fill("password", "correct horse");
    fill("confirm_password", "correct horse");
    press(A("resetSubmit"));
    await settle();

    expect(client.acceptInvitation).toHaveBeenCalledWith({
      token: "inv-1",
      password: "correct horse",
      language: "en",
    });
    expect(heading()).toBe(A("resetTitle"));
  });

  it("asks someone joining another application for the password they use, and says a wrong one is wrong", async () => {
    const client = fakeClient();

    client.getInvitation.mockResolvedValueOnce(
      invitation({ intent: "add_to_app" }),
    );
    client.acceptInvitation.mockRejectedValueOnce(
      new CanopyAuthError(
        "invite.add_to_app_password_mismatch",
        undefined,
        403,
      ),
    );
    await open(client);

    const email = root().querySelector<HTMLInputElement>("input[type=email]");

    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      A("subtitleAddToApp"),
    );
    expect(email?.value).toBe("maya@acme.test");
    expect(email?.readOnly).toBe(true);
    expect(email?.getAttribute("name")).toBe("");

    fill("password", "wrong");
    press(A("submit"));
    await settle();

    expect(client.acceptInvitation).toHaveBeenCalledWith({
      token: "inv-1",
      password: "wrong",
      language: "en",
    });
    expect(slotText()).toBe(
      "That password is incorrect. Enter the password you already use to sign in.",
    );
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      A("checkPassword"),
    );
  });

  describe("joining an organization", () => {
    const GRANT = {
      intent: "grant" as const,
      organization_name: "Northwind",
      node_name: "EMEA",
      role_name: "Billing Administrator",
      effective_to: "2027-05-10T00:00:00Z",
      inviter_name: "Priya Raman",
    };

    it("shows what the invitation offers, and the consent, above the password", async () => {
      const client = fakeClient();

      client.getInvitation.mockResolvedValueOnce(invitation(GRANT));
      await open(client);

      const rows = Array.from(root().querySelectorAll("dl.hp-sum > div")).map(
        (row) => [
          row.querySelector("dt")?.textContent,
          row.querySelector("dd")?.textContent,
        ],
      );

      expect(
        root().querySelector("dl.hp-sum")?.getAttribute("aria-label"),
      ).toBe(A("summaryLabel"));
      expect(rows).toEqual([
        [A("summaryOrganization"), "Northwind"],
        [A("summaryAccess"), "Billing Administrator at EMEA"],
        [A("summaryWhen"), "Ends 10 May 2027"],
        [A("summaryFrom"), "Priya Raman"],
      ]);
      expect(root().querySelector("p.hp-consent")?.textContent).toBe(
        A("consent"),
      );
      expect(
        root()
          .querySelector('input[name="password"]')
          ?.getAttribute("autocomplete"),
      ).toBe("current-password");
      expect(root().textContent).toContain(A("existingPasswordHint"));
    });

    it("accepts with no password for the invited person signed in here", async () => {
      const client = fakeClient();

      client.getIdentity.mockReturnValue({
        ...IDENTITY,
        email: "maya@acme.test",
      });
      client.getInvitation.mockResolvedValueOnce(
        invitation({ ...GRANT, signed_in_as_invitee: true }),
      );
      client.acceptInvitation.mockResolvedValueOnce(
        accepted({
          intent: "grant",
          organization_name: "Northwind",
          node_name: "EMEA",
          role_name: "Billing Administrator",
        }),
      );
      await open(client);

      const who = root().querySelector(".hp-who");

      expect(who?.className).toBe("hp-who hp-who--ok");
      expect(who?.querySelector("b")?.textContent).toBe("maya@acme.test");
      expect(who?.textContent).toBe("You're signed in as maya@acme.test");
      expect(root().querySelector('input[name="password"]')).toBeNull();

      press(A("submit"));
      await settle();

      expect(client.acceptInvitation).toHaveBeenCalledWith({
        token: "inv-1",
        language: "en",
      });
      expect(heading()).toBe("You've joined Northwind");
      expect(root().querySelector(".hp-sub")?.textContent).toBe(
        "Billing Administrator at EMEA. Your other organizations are unchanged.",
      );
      expect(root().querySelector(".hp-mark")?.className).toBe(
        "hp-mark hp-mark--success",
      );

      const next = control(A("continue"));

      expect(next?.tagName).toBe("A");
      expect(next?.className).toBe("hp-button hp-button--primary");

      follow(A("continue"));

      expect(page()).toBe("login");
      expect(inputValue("email")).toBe("maya@acme.test");
    });

    it("tells someone signed in as another person so, and offers sign out and the password", async () => {
      const client = fakeClient();

      client.getIdentity.mockReturnValue({
        ...IDENTITY,
        email: "jordan@acme.test",
      });
      client.getInvitation.mockResolvedValueOnce(
        invitation({ ...GRANT, signed_in_as_invitee: false }),
      );
      await open(client);

      const who = root().querySelector(".hp-who");
      const signOut = control(A("signOut"));

      expect(who?.className).toBe("hp-who");
      expect(
        Array.from(who?.querySelectorAll("b") ?? []).map((b) => b.textContent),
      ).toEqual(["jordan@acme.test", "maya@acme.test"]);
      expect(signOut?.tagName).toBe("BUTTON");
      expect(signOut?.className).toBe("hp-button hp-button--secondary");
      expect(signOut?.querySelector("svg")).not.toBeNull();
      expect(control(A("submit"))).toBeUndefined();
      expect(control(A("usePassword"))?.tagName).toBe("A");

      follow(A("usePassword"));

      expect(root().querySelector('input[name="password"]')).not.toBeNull();
    });

    it("signs out, then asks for the invited person's own way in", async () => {
      const client = fakeClient();

      client.getIdentity.mockReturnValue({
        ...IDENTITY,
        email: "jordan@acme.test",
      });
      client.signOut.mockImplementationOnce(() => {
        client.getIdentity.mockReturnValue(null);
        client.changed();

        return Promise.resolve();
      });
      client.getInvitation
        .mockResolvedValueOnce(
          invitation({ ...GRANT, signed_in_as_invitee: false }),
        )
        .mockResolvedValueOnce(invitation(GRANT));
      await open(client);
      press(A("signOut"));
      await settle();

      expect(client.signOut).toHaveBeenCalledTimes(1);
      // Read again with nobody signed in, as reopening the page does.
      expect(client.getInvitation).toHaveBeenCalledTimes(2);
      expect(root().querySelector(".hp-who")).toBeNull();
      expect(root().querySelector('input[name="password"]')).not.toBeNull();
    });

    it("says to sign out and reopen the link when only a sign-in proves it", async () => {
      const client = fakeClient();

      client.getIdentity.mockReturnValue({
        ...IDENTITY,
        email: "jordan@acme.test",
      });
      client.getInvitation.mockResolvedValueOnce(
        invitation({
          ...GRANT,
          proof_methods: ["session"],
          signed_in_as_invitee: false,
        }),
      );
      await open(client);

      expect(control(A("usePassword"))).toBeUndefined();
      expect(root().querySelector(".hp-body > p.hp-p")?.textContent).toBe(
        A("signOutThenReopen"),
      );
    });

    it("says why a sign-in comes first, and leads to it with the address", async () => {
      const client = fakeClient();

      client.getInvitation.mockResolvedValueOnce(
        invitation({ ...GRANT, proof_methods: ["session"] }),
      );
      await open(client);

      const who = root().querySelector(".hp-who");
      const signIn = control(A("signInToAccept"));

      expect(who?.textContent).toBe(A("signInRequired"));
      expect(control(A("submit"))).toBeUndefined();
      expect(signIn?.tagName).toBe("A");
      expect(signIn?.className).toBe("hp-button hp-button--primary");
      expect(root().textContent).toContain(A("signInThenReopen"));

      follow(A("signInToAccept"));

      expect(page()).toBe("login");
      expect(inputValue("email")).toBe("maya@acme.test");
    });

    it("reads the invitation again with a session restored after the screen was drawn", async () => {
      const client = fakeClient();

      client.getInvitation
        .mockResolvedValueOnce(invitation(GRANT))
        .mockResolvedValueOnce(
          invitation({ ...GRANT, signed_in_as_invitee: true }),
        );
      await open(client);

      expect(root().querySelector('input[name="password"]')).not.toBeNull();

      client.getIdentity.mockReturnValue({
        ...IDENTITY,
        email: "maya@acme.test",
      });
      client.changed();
      await settle();

      expect(client.getInvitation).toHaveBeenCalledTimes(2);
      expect(root().querySelector(".hp-who--ok")).not.toBeNull();
      expect(root().querySelector('input[name="password"]')).toBeNull();
    });
  });

  it.each([
    ["invite.invalid", "invalid", "hp-mark hp-mark--quiet"],
    ["invite.expired", "expired", "hp-mark hp-mark--quiet"],
    ["invite.revoked", "revoked", "hp-mark hp-mark--quiet"],
    ["invite.superseded", "superseded", "hp-mark hp-mark--quiet"],
    ["invite.accepted", "accepted", "hp-mark hp-mark--success"],
    ["invite.something_new", "invalid", "hp-mark hp-mark--quiet"],
  ])(
    "says an invitation refused on opening with %s is %s",
    async (code, refusal, mark) => {
      const client = fakeClient();

      client.getInvitation.mockRejectedValueOnce(
        new CanopyAuthError(code, undefined, 400),
      );
      await open(client);

      expect(page()).toBe("accept-invite");
      expect(heading()).toBe(A(`${refusal}Title`));
      expect(root().querySelector(".hp-sub")?.textContent).toBe(
        A(`${refusal}Body`),
      );
      expect(root().querySelector(".hp-mark")?.className).toBe(mark);
      expect(root().querySelector("form")).toBeNull();
      expect(control("T(authHosted.common.signIn)") !== undefined).toBe(
        refusal === "accepted",
      );
    },
  );

  it.each([
    ["invite.role_not_assignable", "unavailableTitle", "unavailableBody"],
    ["invite.sender_unauthorized", "unavailableTitle", "unavailableBody"],
    ["invite.identity_inactive", "unavailableTitle", "inactiveBody"],
  ])(
    "says an invitation refused on opening with %s can't be accepted",
    async (code, title, body) => {
      const client = fakeClient();

      client.getInvitation.mockRejectedValueOnce(
        new CanopyAuthError(code, undefined, 409),
      );
      await open(client);

      expect(heading()).toBe(A(title));
      expect(root().querySelector(".hp-sub")?.textContent).toBe(A(body));
    },
  );

  it("names the day the access ended when accepting finds it has", async () => {
    const client = fakeClient();

    client.getInvitation.mockResolvedValueOnce(
      invitation({
        intent: "grant",
        organization_name: "Northwind",
        role_name: "Agent",
        effective_to: "2026-10-31T00:00:00Z",
      }),
    );
    client.acceptInvitation.mockRejectedValueOnce(
      new CanopyAuthError("invite.window_ended", undefined, 400, undefined, {
        effective_to: "2026-10-31T00:00:00.000Z",
      }),
    );
    await open(client);
    fill("password", "correct horse");
    press(A("submit"));
    await settle();

    expect(heading()).toBe(A("windowEndedTitle"));
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "The access it offered ended on 31 October 2026.",
    );
  });

  it("says an invitation revoked while open is revoked", async () => {
    const client = fakeClient();

    client.acceptInvitation.mockRejectedValueOnce(
      new CanopyAuthError("invite.revoked", undefined, 409),
    );
    await open(client);
    fill("password", "correct horse");
    fill("confirm_password", "correct horse");
    press(A("submit"));
    await settle();

    expect(heading()).toBe(A("revokedTitle"));
  });
});

describe("emailed links on opening", () => {
  it("says at once that a verification link has expired, and sends a new one in the form's language", async () => {
    history.replaceState(null, "", "/verify-email?token=verify-1");

    const client = fakeClient();

    client.checkEmailVerificationLink.mockResolvedValueOnce("expired");
    await mount(client, { language: "ar" });

    expect(client.checkEmailVerificationLink).toHaveBeenCalledWith("verify-1");
    expect(client.verifyEmail).not.toHaveBeenCalled();
    expect(heading()).toBe("T(authHosted.verifyEmail.refused.expired.title)");
    expect(root().querySelector(".hp-mark")?.className).toBe(
      "hp-mark hp-mark--quiet",
    );
    expect(control("T(authHosted.common.signIn)")).toBeUndefined();

    press("T(authHosted.verifyEmail.resendButton)");
    await settle();

    expect(client.resendVerificationLink).toHaveBeenCalledWith("verify-1", {
      language: "ar",
    });
    expect(heading()).toBe("T(authHosted.verifyEmail.resentTitle)");
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "T(authHosted.verifyEmail.resentBody) Nothing arriving?",
    );
  });

  it("offers a new link from a replaced one, and only signing in from an invalid one", async () => {
    history.replaceState(null, "", "/verify-email?token=verify-1");

    const client = fakeClient();

    client.checkEmailVerificationLink
      .mockResolvedValueOnce("replaced")
      .mockResolvedValueOnce("invalid");
    await mount(client);

    expect(heading()).toBe("T(authHosted.verifyEmail.refused.replaced.title)");
    expect(control("T(authHosted.verifyEmail.resendButton)")).toBeDefined();

    handles.pop()?.unmount();
    await mount(client);

    expect(heading()).toBe("T(authHosted.verifyEmail.refused.invalid.title)");
    expect(control("T(authHosted.verifyEmail.resendButton)")).toBeUndefined();
    expect(control("T(authHosted.common.signIn)")).toBeDefined();
  });

  it("says a link already used was verified", async () => {
    history.replaceState(null, "", "/verify-email?token=verify-1");

    const client = fakeClient();

    client.checkEmailVerificationLink.mockResolvedValueOnce("verified");
    await mount(client);

    expect(heading()).toBe("T(authHosted.verifyEmail.alreadyVerifiedTitle)");
  });

  it("says at once that a reset link was used, with no form", async () => {
    history.replaceState(null, "", "/reset-password?token=reset-1");

    const client = fakeClient();

    client.checkPasswordResetLink.mockResolvedValueOnce("used");
    await mount(client);

    expect(client.checkPasswordResetLink).toHaveBeenCalledWith("reset-1");
    expect(heading()).toBe("T(authHosted.resetPassword.refused.used.title)");
    expect(root().querySelector('input[name="password"]')).toBeNull();
  });
});

describe("the ways an address's organization allows", () => {
  /** The ways in on screen, by method, that show. */
  function ways(): string[] {
    return Array.from(root().querySelectorAll("[data-hp-way]"))
      .filter((el) => !el.closest("[hidden]"))
      .map((el) => el.getAttribute("data-hp-way") as string);
  }

  async function typeEmail(value: string): Promise<void> {
    fill("email", value);
    root()
      .querySelector('input[name="email"]')
      ?.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  }

  it("asks nothing until an address is left in the field, and once for it", async () => {
    const client = fakeClient();

    await mount(client);
    fill("email", "ada@acme.test");

    expect(client.resolveSso).not.toHaveBeenCalled();

    await typeEmail("ada@acme.test");

    expect(client.resolveSso).toHaveBeenCalledTimes(1);
    expect(client.resolveSso).toHaveBeenCalledWith("ada@acme.test");
  });

  it("leaves every way in for an address no organization narrows", async () => {
    const client = fakeClient();

    client.resolveSso.mockResolvedValue({
      sso_available: false,
      allowed_methods: ["password", "email_otp"],
    });
    await mount(client);

    const before = ways();

    await typeEmail("ada@acme.test");

    expect(before).toEqual(["password", "email_otp", "sso"]);
    expect(ways()).toEqual(before);
    expect(slotText()).toBe("");
    expect(control("T(authHosted.login.useDifferentEmail)")).toBeUndefined();
  });

  it("names the ways left when the organization rules out the form on screen", async () => {
    const client = fakeClient();

    client.resolveSso.mockResolvedValue({
      sso_available: false,
      allowed_methods: ["email_otp"],
    });
    await mount(client);
    await typeEmail("ada@acme.test");

    // Single sign-on stays for an address with no connection.
    expect(ways()).toEqual(["email_otp", "sso"]);
    expect(slotText()).toBe(
      "Your organization doesn't allow this way of signing in. Use a code.",
    );
    expect(control("T(authHosted.login.useDifferentEmail)")?.tagName).toBe("A");

    // The way back is for someone with another address: every way in again.
    follow("T(authHosted.login.useDifferentEmail)");

    expect(inputValue("email")).toBe("");
    expect(ways()).toEqual(["password", "email_otp", "sso"]);

    await typeEmail("ada@acme.test");
    follow("T(authHosted.login.signInWithCode)");
    await settle();

    // The step opens with the address, and asks again as the page does on
    // loading; the code form is allowed, so nothing more is said.
    expect(inputValue("email")).toBe("ada@acme.test");
    expect(client.resolveSso).toHaveBeenCalledTimes(3);
    expect(slotText()).toBe("");
  });

  it("opens single sign-on with the address when the organization requires it", async () => {
    const client = fakeClient();

    client.resolveSso.mockResolvedValue({
      sso_available: true,
      connection_id: "conn-1",
      type: "saml",
      allowed_methods: ["sso"],
    });
    await mount(client);
    await typeEmail("ada@corp.test");

    expect(inputValue("email")).toBe("ada@corp.test");
    expect(root().querySelector('[data-hp-way="password"]')).toBeNull();
    expect(root().textContent).toContain("T(authHosted.login.ssoRequiredHint)");
    expect(client.resolveSso).toHaveBeenCalledTimes(1);
  });

  it("says when the organization allows none of the ways offered", async () => {
    const client = fakeClient();

    client.resolveSso.mockResolvedValue({
      sso_available: true,
      allowed_methods: [],
    });
    await mount(client);
    await typeEmail("ada@corp.test");

    expect(ways()).toEqual([]);
    expect(slotText()).toBe(
      "Your organization doesn't allow any of the ways to sign in here.",
    );
  });

  it("asks again when the screen is drawn with the address in it, as the page does on loading", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockRejectedValueOnce(
      new CanopyAuthError("auth.invalid_credentials", undefined, 401),
    );
    await mount(client);
    await signInWithPassword();

    expect(client.resolveSso).toHaveBeenCalledWith(IDENTITY.email);
    expect(client.resolveSso).toHaveBeenCalledTimes(1);
  });

  it("changes nothing with an answer that arrives after a form was sent", async () => {
    const client = fakeClient();
    let answer: (route: {
      sso_available: boolean;
      allowed_methods: string[];
    }) => void = () => undefined;

    client.resolveSso.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    client.signInWithPassword.mockRejectedValueOnce(
      new CanopyAuthError("auth.invalid_credentials", undefined, 401),
    );
    await mount(client);
    await typeEmail("ada@acme.test");
    fill("password", "wrong");
    press("T(authHosted.login.signInButton)");
    answer({ sso_available: false, allowed_methods: ["email_otp"] });
    await settle();

    expect(ways()).toContain("password");
    expect(slotText()).toBe("That email or password is incorrect.");
  });
});

describe("passkeys from the email field", () => {
  let waiting: {
    signal: AbortSignal;
    resolve: (step: SignInStep) => void;
  }[] = [];

  function withConditionalMediation(available: boolean): void {
    const credential = function PublicKeyCredential() {};

    credential.isConditionalMediationAvailable = () =>
      Promise.resolve(available);
    vi.stubGlobal("PublicKeyCredential", credential);
  }

  function passkeyClient(answers: Partial<DirectAuthConfig> = {}) {
    const client = fakeClient({ passkey_login_enabled: true, ...answers });

    waiting = [];
    client.signInWithPasskey.mockImplementation((options) => {
      if (!options?.autofill) {
        return Promise.resolve(signedIn());
      }

      return new Promise((resolve, reject) => {
        const signal = options.signal as AbortSignal;

        signal.addEventListener("abort", () =>
          reject(new CanopyAuthError("passkey_cancelled")),
        );
        waiting.push({ signal, resolve });
      });
    });

    return client;
  }

  const autofillCalls = (client: FakeClient) =>
    client.signInWithPasskey.mock.calls.filter((call) => call[0]?.autofill);

  it("offers the passkeys from the email field where the browser can", async () => {
    withConditionalMediation(true);

    const client = passkeyClient();

    await mount(client, { organization: "org-1" });
    await settle();

    expect(
      root().querySelector('input[name="email"]')?.getAttribute("autocomplete"),
    ).toBe("username webauthn");
    expect(autofillCalls(client)).toHaveLength(1);
    expect(autofillCalls(client)[0]?.[0]).toMatchObject({
      autofill: true,
      organization: "org-1",
    });
  });

  it("offers nothing from the field where the browser cannot, or passkeys are off", async () => {
    withConditionalMediation(false);

    const unsupported = passkeyClient();

    await mount(unsupported);
    await settle();

    expect(autofillCalls(unsupported)).toHaveLength(0);

    handles.pop()?.unmount();
    withConditionalMediation(true);

    const off = passkeyClient({ passkey_login_enabled: false });

    await mount(off);
    await settle();

    expect(off.signInWithPasskey).not.toHaveBeenCalled();
  });

  it("cancels the field's request when the person signs in another way", async () => {
    withConditionalMediation(true);

    const client = passkeyClient();

    await mount(client);
    await settle();

    const first = waiting[0];

    expect(first?.signal.aborted).toBe(false);

    await signInWithPassword();

    expect(first?.signal.aborted).toBe(true);
    expect(client.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(slotText()).toBe("");
  });

  it("cancels the field's request when the passkey button is pressed, and signs in with the button", async () => {
    withConditionalMediation(true);

    const client = passkeyClient();
    const onSignedIn = vi.fn();

    await mount(client, { onSignedIn });
    await settle();
    press("T(authHosted.login.signInWithPasskey)");
    await settle();

    expect(waiting[0]?.signal.aborted).toBe(true);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it("signs in with a passkey picked from the field", async () => {
    withConditionalMediation(true);

    const client = passkeyClient();
    const onSignedIn = vi.fn();

    await mount(client, { onSignedIn });
    await settle();
    waiting[0]?.resolve(signedIn());
    await settle();

    expect(onSignedIn).toHaveBeenCalledWith(
      expect.objectContaining({ status: "signed-in" }),
    );
  });

  it("cancels the field's request when the form is taken out of the page", async () => {
    withConditionalMediation(true);

    const client = passkeyClient();
    const handle = await mount(client);

    await settle();
    handle.unmount();

    expect(waiting[0]?.signal.aborted).toBe(true);
  });
});

describe("organization", () => {
  it("reaches every sign-in method that takes one", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});

    const client = fakeClient({
      passkey_login_enabled: true,
      social_providers: [
        { slug: "google", kind: "google", display_name: "Google" },
      ],
    });

    client.resolveSso.mockResolvedValue({
      sso_available: true,
      connection_id: "conn-1",
      type: "oidc",
    });
    await mount(client, { organization: "org-1", returnUrl: "http://x/back" });
    await signInWithPassword();

    expect(client.signInWithPassword).toHaveBeenCalledWith(
      expect.objectContaining({ organization: "org-1" }),
    );

    press("T(authHosted.login.signInWithPasskey)");
    await settle();

    expect(client.signInWithPasskey).toHaveBeenCalledWith({
      organization: "org-1",
    });

    press("Continue with Google");
    await settle();

    expect(client.signInWithSocial).toHaveBeenCalledWith("google", {
      returnUrl: "http://x/back",
      language: "en",
      organization: "org-1",
    });
  });

  it("reaches the emailed code and single sign-on", async () => {
    const first = fakeClient({ password_login_enabled: false });

    await mount(first, { organization: "org-1" });
    fill("email", IDENTITY.email);
    press("T(authHosted.login.emailMeACode)");
    await settle();
    fill("code", "123456");
    press("T(authHosted.login.verifyAndSignIn)");
    await settle();

    expect(first.signInWithEmailCode).toHaveBeenCalledWith({
      email: IDENTITY.email,
      code: "123456",
      organization: "org-1",
    });

    handles.pop()?.unmount();

    const second = fakeClient();

    second.resolveSso.mockResolvedValue({
      sso_available: true,
      connection_id: "conn-1",
      type: "saml",
    });
    await mount(second, { organization: "org-1" });
    follow("T(authHosted.login.signInWithSso)");
    fill("email", "ada@corp.test");
    press("T(authHosted.login.continueWithSso)");
    await settle();

    expect(second.signInWithSso).toHaveBeenCalledWith({
      connectionId: "conn-1",
      type: "saml",
      returnUrl: "http://localhost:3000/",
      language: "en",
      organization: "org-1",
    });
  });
});

describe("the form's language on emails", () => {
  it("sends it with the second factor's emailed code", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["email_otp"],
      expiresAt: "2030-01-01T00:00:00Z",
      identity: IDENTITY,
    });
    await mount(client, { language: "ar" });
    await signInWithPassword();
    press("T(authHosted.mfaChallenge.emailOtpSend)");
    await settle();

    expect(client.sendMfaEmailCode).toHaveBeenCalledWith("challenge-1", {
      language: "ar",
    });
  });
});

describe("the form's language on a social or SSO sign-in", () => {
  it("sends it with a social provider's start, so a person it creates keeps it", async () => {
    const client = fakeClient({
      social_providers: [
        { slug: "google", kind: "google", display_name: "Google" },
      ],
    });

    await mount(client, { language: "ar" });
    press("Continue with Google");
    await settle();

    expect(client.signInWithSocial).toHaveBeenCalledWith(
      "google",
      expect.objectContaining({ language: "ar" }),
    );
  });

  it("sends it with an SSO start, so a person it creates keeps it", async () => {
    const client = fakeClient();

    client.resolveSso.mockResolvedValue({
      sso_available: true,
      connection_id: "conn-1",
      type: "oidc",
    });
    await mount(client, { language: "ar" });
    follow("T(authHosted.login.signInWithSso)");
    fill("email", "ada@corp.test");
    press("T(authHosted.login.continueWithSso)");
    await settle();

    expect(client.signInWithSso).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: "conn-1", language: "ar" }),
    );
  });
});

describe("each control is the element the hosted page draws", () => {
  /** The tag of the control with this text. */
  function tagOf(label: string): string | undefined {
    return control(label)?.tagName;
  }

  it("draws the sign-in screen's links as links, keeping the way each names", async () => {
    await mount(fakeClient());

    expect(tagOf("T(authHosted.login.forgotPassword)")).toBe("A");
    expect(tagOf("T(authHosted.login.signInWithCode)")).toBe("A");
    expect(tagOf("T(authHosted.login.signInWithSso)")).toBe("A");
    expect(tagOf("T(authHosted.login.createAccount)")).toBe("A");
    expect(
      control("T(authHosted.login.signInWithCode)")?.getAttribute(
        "data-hp-way",
      ),
    ).toBe("email_otp");
    expect(tagOf("T(authHosted.login.signInButton)")).toBe("BUTTON");

    follow("T(authHosted.login.signInWithCode)");

    expect(tagOf("T(authHosted.login.usePasswordInstead)")).toBe("A");

    fill("email", IDENTITY.email);
    press("T(authHosted.login.emailMeACode)");
    await settle();

    expect(tagOf("T(authHosted.login.useDifferentEmail)")).toBe("A");
    expect(tagOf("T(authHosted.login.resendCode)")).toBe("BUTTON");

    follow("T(authHosted.login.useDifferentEmail)");
    follow("T(authHosted.login.signInWithSso)");

    expect(tagOf("T(authHosted.login.useAnotherWay)")).toBe("A");
    expect(
      root().querySelector("details.hp-other-factor > summary"),
    ).not.toBeNull();
  });

  it("draws sign-up's links as links", async () => {
    const handle = await mount(fakeClient(), { initialScreen: "sign-up" });

    expect(tagOf("T(authHosted.register.signInLink)")).toBe("A");

    handles.pop()?.unmount();
    handle.unmount();
    await mount(fakeClient({ allow_self_signup: false }), {
      initialScreen: "sign-up",
    });

    expect(tagOf("T(authHosted.register.backToSignIn)")).toBe("A");
  });

  it("draws the form's own verification screen's way back as the button it draws", async () => {
    await mount(fakeClient(), { initialScreen: "sign-up" });
    fill("email", "new@acme.test");
    fill("password", "correct horse");
    press("T(authHosted.register.createAccountButton)");
    await settle();

    expect(tagOf("T(authHosted.common.back)")).toBe("BUTTON");
  });

  it("draws forgot and reset password's links as links", async () => {
    await mount(fakeClient());
    follow("T(authHosted.login.forgotPassword)");

    expect(tagOf("T(authHosted.common.back)")).toBe("A");

    handles.pop()?.unmount();
    history.replaceState(null, "", "/reset-password?token=reset-1");

    const client = fakeClient();

    client.checkPasswordResetLink.mockResolvedValueOnce("expired");
    await mount(client);

    expect(tagOf("T(authHosted.resetPassword.requestNewLink)")).toBe("A");
  });

  it("draws the second factor's way back as a link and its methods as buttons", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["totp", "recovery_code"],
      expiresAt: "2030-01-01T00:00:00Z",
      identity: IDENTITY,
    });
    client.verifyMfaCode.mockRejectedValueOnce(
      new CanopyAuthError("mfa.challenge_locked", undefined, 401),
    );
    await mount(client);
    await signInWithPassword();

    expect(root().querySelector('[role="tab"]')?.tagName).toBe("BUTTON");

    fill("code", "000000");
    press("T(authHosted.mfaChallenge.verify)");
    await settle();

    expect(tagOf("T(authHosted.common.back)")).toBe("A");
  });

  it("draws an expired factor set-up's way back as a link, and the recovery codes' download as a link", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-enrollment-required",
      enrollmentToken: "enroll-1",
      factors: ["totp"],
      totp: { otpauthUri: "otpauth://totp/a", manualEntryKey: "KEY" },
      identity: IDENTITY,
    });
    client.enrollTotp
      .mockRejectedValueOnce(
        new CanopyAuthError("mfa.enrollment_token_invalid", undefined, 401),
      )
      .mockResolvedValueOnce(signedIn({ recoveryCodes: ["aaaa-bbbb"] }));
    await mount(client);
    await signInWithPassword();
    fill("code", "123456");
    press("T(authHosted.mfaEnroll.verifyAndContinue)");
    await settle();

    expect(tagOf("T(authHosted.common.back)")).toBe("A");
  });

  it("leaves a link pressed while a request is out doing nothing, as a button would", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    await mount(client);
    fill("email", IDENTITY.email);
    fill("password", "correct horse");
    press("T(authHosted.login.signInButton)");
    follow("T(authHosted.login.forgotPassword)");

    expect(page()).toBe("login");
  });
});

describe("an emailed link's page opened without its token", () => {
  it("says a verification link is invalid, asking nothing", async () => {
    history.replaceState(null, "", "/verify-email");

    const client = fakeClient();

    await mount(client);

    expect(client.checkEmailVerificationLink).not.toHaveBeenCalled();
    expect(heading()).toBe("T(authHosted.verifyEmail.refused.invalid.title)");
    expect(control("T(authHosted.common.signIn)")).toBeDefined();
  });

  it("says a reset link is invalid and offers a new one", async () => {
    history.replaceState(null, "", "/reset-password");

    const client = fakeClient();

    await mount(client);

    expect(client.checkPasswordResetLink).not.toHaveBeenCalled();
    expect(heading()).toBe("T(authHosted.resetPassword.refused.invalid.title)");
    expect(control("T(authHosted.resetPassword.requestNewLink)")).toBeDefined();
  });

  it("says an invitation link is invalid", async () => {
    history.replaceState(null, "", "/accept-invite");

    const client = fakeClient();

    await mount(client);

    expect(client.getInvitation).not.toHaveBeenCalled();
    expect(page()).toBe("accept-invite");
    expect(heading()).toBe(A("invalidTitle"));
  });
});

describe("a passkey from the email field refused", () => {
  function autofilling(answer: () => Promise<SignInStep | null>) {
    const credential = function PublicKeyCredential() {};

    credential.isConditionalMediationAvailable = () => Promise.resolve(true);
    vi.stubGlobal("PublicKeyCredential", credential);

    const client = fakeClient({ passkey_login_enabled: true });

    client.signInWithPasskey.mockImplementation((options) =>
      options?.autofill
        ? (answer() as Promise<SignInStep>)
        : Promise.resolve(signedIn()),
    );

    return client;
  }

  it("says nothing when Canopy would not start the request", async () => {
    const client = autofilling(() => Promise.resolve(null));

    await mount(client);
    await settle();

    expect(page()).toBe("login");
    expect(slotText()).toBe("");
  });

  it("says the passkey could not be used when signing in with it is refused", async () => {
    let answered = false;
    // The first request is refused once a passkey is picked; the next one
    // waits for the person, as the browser's does.
    const client = autofilling(() => {
      if (answered) {
        return new Promise(() => undefined);
      }

      answered = true;

      return Promise.reject(
        new CanopyAuthError("auth.invalid_credentials", undefined, 401),
      );
    });

    await mount(client);
    await settle();

    expect(slotText()).toBe("T(authHosted.refusals.passkeyFailed)");
  });
});

describe("an invitation for someone signed in as another person, the page's server holding the session", () => {
  it("draws Sign out, as in the browser's own session, and reads the invitation again once it has signed out", async () => {
    history.replaceState(null, "", "/accept-invite?token=inv-1");

    const client = fakeClient();
    const grant = { intent: "grant" as const, organization_name: "Northwind" };

    client.session = "server";
    client.getIdentity.mockReturnValue({
      ...IDENTITY,
      email: "jordan@acme.test",
    });
    client.signOut.mockImplementationOnce(() => {
      client.getIdentity.mockReturnValue(null);
      client.changed();

      return Promise.resolve();
    });
    client.getInvitation
      .mockResolvedValueOnce(
        invitation({ ...grant, signed_in_as_invitee: false }),
      )
      .mockResolvedValueOnce(invitation(grant));
    await mount(client);

    expect(control(A("signOut"))?.tagName).toBe("BUTTON");
    expect(control(A("usePassword"))?.tagName).toBe("A");
    expect(root().textContent).not.toContain(A("signOutThenReopen"));

    press(A("signOut"));
    await settle();

    expect(client.signOut).toHaveBeenCalledTimes(1);
    expect(client.getInvitation).toHaveBeenCalledTimes(2);
    expect(root().querySelector(".hp-who")).toBeNull();
    expect(root().querySelector('input[name="password"]')).not.toBeNull();
  });
});

describe("an invitation that makes or resets an account, opened while someone else is signed in", () => {
  // The hosted page reads the session only for `grant` and `add_to_app`
  // (accept-invite-page.ts, `if (params.intent === "grant" ||
  // params.intent === "add_to_app")`); `activate` and `password_reset` draw
  // their set-up form whoever is signed in, and so does the form.
  it.each([
    [
      "activate",
      ["first_name", "last_name", "", "password", "confirm_password"],
    ],
    ["password_reset", ["password", "confirm_password"]],
  ] as const)(
    "draws the %s form, with no Sign out and no line about who is signed in",
    async (intent, fields) => {
      history.replaceState(null, "", "/accept-invite?token=inv-1");

      for (const session of ["browser", "server"] as const) {
        const client = fakeClient();

        client.session = session;
        client.getIdentity.mockReturnValue({
          ...IDENTITY,
          email: "jordan@acme.test",
        });
        client.getInvitation.mockResolvedValueOnce(
          invitation({ intent, signed_in_as_invitee: false }),
        );
        await mount(client);

        expect(
          Array.from(root().querySelectorAll("form input")).map((input) =>
            input.getAttribute("name"),
          ),
        ).toEqual(fields);
        expect(control(A("signOut"))).toBeUndefined();
        expect(root().querySelector(".hp-who")).toBeNull();
        expect(root().textContent).not.toContain("jordan@acme.test");

        for (const handle of handles) {
          handle.unmount();
        }

        handles = [];
      }
    },
  );
});

describe("invitations, as the API now answers them", () => {
  async function open(client: FakeClient): Promise<SignInFormHandle> {
    history.replaceState(null, "", "/accept-invite?token=inv-1");

    return mount(client);
  }

  async function acceptActivate(client: FakeClient): Promise<void> {
    await open(client);
    fill("password", "correct horse");
    fill("confirm_password", "correct horse");
    press(A("submit"));
    await settle();
  }

  it("names the day the access ended on opening, from the refusal", async () => {
    const client = fakeClient();

    client.getInvitation.mockRejectedValueOnce(
      new CanopyAuthError("invite.window_ended", undefined, 400, undefined, {
        effective_to: "2026-10-31T00:00:00.000Z",
      }),
    );
    await open(client);

    expect(heading()).toBe(A("windowEndedTitle"));
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "The access it offered ended on 31 October 2026.",
    );
  });

  it("says the organization signs its members in with single sign-on when that is why a sign-in comes first", async () => {
    const client = fakeClient();

    client.getInvitation.mockResolvedValueOnce(
      invitation({
        intent: "grant",
        organization_name: "Northwind",
        role_name: "Agent",
        proof_methods: ["session"],
        requires_sso: true,
      }),
    );
    await open(client);

    expect(root().querySelector(".hp-who")?.textContent).toBe(
      "Northwind signs its members in with single sign-on. Sign in to accept.",
    );
  });

  it("says an Account invitation into no application leaves nowhere to sign in yet", async () => {
    const client = fakeClient();

    client.acceptInvitation.mockResolvedValueOnce(accepted({ app_name: null }));
    await acceptActivate(client);

    expect(heading()).toBe(A("title"));
    expect(root().querySelector(".hp-alert--success")?.textContent).toBe(
      A("successDirectoryOnly"),
    );
    expect(control("T(authHosted.common.signIn)")).toBeUndefined();
  });

  it("says a member with no role yet joined, and when access that starts later begins", async () => {
    const client = fakeClient();

    client.acceptInvitation.mockResolvedValueOnce(
      accepted({
        organization_name: "Northwind",
        effective_from: "2099-03-01T00:00:00.000Z",
      }),
    );
    await acceptActivate(client);

    expect(heading()).toBe("You've joined Northwind");
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "Your access as T(authHosted.acceptInvite.accessNoRole) starts on 1 March 2099.",
    );
  });

  it("says when the person was already a member, with their access only when there is a role", async () => {
    const client = fakeClient();

    client.acceptInvitation.mockResolvedValueOnce(
      accepted({
        intent: "grant",
        organization_name: "Northwind",
        role_name: "Agent",
        already_member: true,
      }),
    );
    client.getInvitation.mockResolvedValueOnce(
      invitation({ intent: "grant", organization_name: "Northwind" }),
    );
    await open(client);
    fill("password", "correct horse");
    press(A("submit"));
    await settle();

    expect(heading()).toBe("You're already a member of Northwind");
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "Your access as Agent at Northwind has been added.",
    );

    handles.pop()?.unmount();

    const noRole = fakeClient();

    noRole.acceptInvitation.mockResolvedValueOnce(
      accepted({ organization_name: "Northwind", already_member: true }),
    );
    await acceptActivate(noRole);

    expect(heading()).toBe("You're already a member of Northwind");
    expect(root().querySelector(".hp-sub")).toBeNull();
  });

  it("says a new password outside the policy's length in the hosted words, on the field", async () => {
    const client = fakeClient();

    client.acceptInvitation.mockRejectedValueOnce(
      new CanopyAuthError("auth.password_length", undefined, 400),
    );
    await acceptActivate(client);

    expect(slotText()).toBe("Choose a password of 8 to 64 characters.");
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      A("chooseDifferent"),
    );
  });

  it("sends an existing password of any length, and says a wrong one for an organization on the field", async () => {
    const client = fakeClient();

    client.getInvitation.mockResolvedValueOnce(
      invitation({ intent: "grant", organization_name: "Northwind" }),
    );
    client.acceptInvitation.mockRejectedValueOnce(
      new CanopyAuthError("invite.grant_password_mismatch", undefined, 403),
    );
    await open(client);

    const password = root().querySelector<HTMLInputElement>(
      'input[name="password"]',
    );

    expect(password?.hasAttribute("minlength")).toBe(false);
    expect(password?.hasAttribute("maxlength")).toBe(false);

    fill("password", "abc");
    press(A("submit"));
    await settle();

    expect(client.acceptInvitation).toHaveBeenCalledWith({
      token: "inv-1",
      password: "abc",
      language: "en",
    });
    expect(slotText()).toBe(
      "That password is incorrect. Enter the password you already use to sign in.",
    );
    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      A("checkPassword"),
    );
  });
});

describe("words the sign-in form's text now carries", () => {
  it("says single sign-on is unavailable in the required step's own words", async () => {
    const client = fakeClient();

    client.resolveSso.mockResolvedValueOnce({
      sso_available: true,
      connection_id: "conn-1",
      type: "saml",
      allowed_methods: ["sso"],
    });
    await mount(client);
    fill("email", "ada@corp.test");
    root()
      .querySelector('input[name="email"]')
      ?.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    press("T(authHosted.login.continueWithSso)");
    await settle();

    expect(root().querySelector(".hp-field-error")?.textContent).toBe(
      "T(authHosted.login.ssoRequiredUnavailable)",
    );
  });

  it("says an ended second-factor challenge expired", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["totp"],
      expiresAt: "2030-01-01T00:00:00Z",
      identity: IDENTITY,
    });
    client.verifyMfaCode.mockRejectedValueOnce(
      new CanopyAuthError("mfa.challenge_invalid", undefined, 401),
    );
    await mount(client);
    await signInWithPassword();
    fill("code", "000000");
    press("T(authHosted.mfaChallenge.verify)");
    await settle();

    expect(slotText()).toBe("T(authHosted.mfaChallenge.expired)");
    expect(root().querySelector("form")).toBeNull();
  });
});

describe("an invitation opened while the session is still being restored", () => {
  const GRANT = {
    intent: "grant" as const,
    organization_name: "Northwind",
    role_name: "Agent",
  };
  const MAYA = { ...IDENTITY, email: "maya@acme.test" };

  /** A client whose invitation answers as the API does: with the token of whoever is signed in. */
  function inviteClient() {
    const client = fakeClient();

    client.getInvitation.mockImplementation(() => {
      const identity = client.getIdentity();

      return Promise.resolve(
        invitation({
          ...GRANT,
          ...(identity
            ? { signed_in_as_invitee: identity.email === "maya@acme.test" }
            : {}),
        }),
      );
    });

    return client;
  }

  function signInAsMaya(client: FakeClient): void {
    client.getIdentity.mockReturnValue(MAYA);
    client.status = "signed-in";
    client.changed();
  }

  function onInviteeScreen(): boolean {
    return (
      root().querySelector(".hp-who--ok") !== null &&
      root().querySelector('input[name="password"]') === null
    );
  }

  beforeEach(() => {
    history.replaceState(null, "", "/accept-invite?token=inv-1");
  });

  it("asks nothing until the restore the page shares settles, then reads it once with the session", async () => {
    const client = inviteClient();
    let restore: () => void = () => undefined;

    client.status = "loading";
    client.start.mockImplementation(
      () =>
        new Promise((resolve) => {
          restore = () => {
            client.getIdentity.mockReturnValue(MAYA);
            client.status = "signed-in";
            resolve({ status: "signed-out" as const });
          };
        }),
    );

    const handle = mountSignIn(host, {
      client: client as unknown as CanopyDirectClient,
    });

    handles.push(handle);
    await settle();

    expect(client.start).toHaveBeenCalledTimes(1);
    expect(client.getInvitation).not.toHaveBeenCalled();

    restore();
    client.changed();
    await handle.ready;
    await settle();

    expect(client.getInvitation).toHaveBeenCalledTimes(1);
    expect(onInviteeScreen()).toBe(true);
  });

  it("reads it once when the session was restored before the form opened", async () => {
    const client = inviteClient();

    client.getIdentity.mockReturnValue(MAYA);
    client.status = "signed-in";
    await mount(client);
    await settle();

    expect(client.start).not.toHaveBeenCalled();
    expect(client.getInvitation).toHaveBeenCalledTimes(1);
    expect(onInviteeScreen()).toBe(true);
  });

  it("reads it once more when the session arrives while the first answer is on its way", async () => {
    const client = inviteClient();
    let answer: () => void = () => undefined;

    client.getInvitation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(invitation(GRANT));
        }),
    );

    const handle = mountSignIn(host, {
      client: client as unknown as CanopyDirectClient,
    });

    handles.push(handle);
    await settle();
    signInAsMaya(client);
    answer();
    await handle.ready;
    await settle();

    expect(client.getInvitation).toHaveBeenCalledTimes(2);
    expect(onInviteeScreen()).toBe(true);
  });

  it("reads it once more when the session arrives after the screen is drawn", async () => {
    const client = inviteClient();

    await mount(client);

    expect(root().querySelector('input[name="password"]')).not.toBeNull();

    signInAsMaya(client);
    await settle();

    expect(client.getInvitation).toHaveBeenCalledTimes(2);
    expect(onInviteeScreen()).toBe(true);

    // The same session told of again reads nothing more.
    client.changed();
    await settle();

    expect(client.getInvitation).toHaveBeenCalledTimes(2);
  });
});

describe("passkeys from the email field, once someone is signed in", () => {
  function autofillClient() {
    const credential = function PublicKeyCredential() {};

    credential.isConditionalMediationAvailable = () => Promise.resolve(true);
    vi.stubGlobal("PublicKeyCredential", credential);

    const client = fakeClient({ passkey_login_enabled: true });
    const waiting: ((step: SignInStep) => void)[] = [];

    client.signInWithPasskey.mockImplementation((options) => {
      if (!options?.autofill) {
        return Promise.resolve(signedIn());
      }

      return new Promise((resolve, reject) => {
        options.signal?.addEventListener("abort", () =>
          reject(new CanopyAuthError("passkey_cancelled")),
        );
        waiting.push(resolve);
      });
    });

    return { client, waiting };
  }

  /** How many times the email field asked Canopy for a passkey request (`login/passkey/options`). */
  const offered = (client: FakeClient) =>
    client.signInWithPasskey.mock.calls.filter((call) => call[0]?.autofill)
      .length;

  /** The session the client now holds, as a sign-in leaves it. */
  const holdSession = (client: FakeClient) => () => {
    client.status = "signed-in";
    client.changed();
  };

  /** The app signs the person out: the session ends and the sign-in screen is drawn again. */
  async function signOutFromApp(client: FakeClient): Promise<void> {
    client.status = "signed-out";
    client.changed();
    await settle();
  }

  it("asks for no passkey after one picked from the field signs in, and again only once signed out", async () => {
    const { client, waiting } = autofillClient();

    await mount(client, { onSignedIn: holdSession(client) });
    await settle();

    expect(offered(client)).toBe(1);

    waiting[0]?.(signedIn());
    await settle();

    expect(page()).toBe("login");
    expect(offered(client)).toBe(1);

    await signOutFromApp(client);

    expect(offered(client)).toBe(2);
  });

  it("asks for no passkey after the passkey button signs in, and again only once signed out", async () => {
    const { client } = autofillClient();

    await mount(client, { onSignedIn: holdSession(client) });
    await settle();
    press("T(authHosted.login.signInWithPasskey)");
    await settle();

    expect(offered(client)).toBe(1);

    await signOutFromApp(client);

    expect(offered(client)).toBe(2);
  });

  it("asks for no passkey after a password signs in, even with a client that never says so, and again only once signed out", async () => {
    const { client } = autofillClient();

    // This client's snapshot stays signed out: the form's own record of the
    // sign-in is what holds the field back.
    await mount(client);
    await settle();
    await signInWithPassword();

    expect(offered(client)).toBe(1);

    await signOutFromApp(client);

    expect(offered(client)).toBe(2);
  });

  it("asks for no passkey after a second factor finishes the sign-in", async () => {
    const { client } = autofillClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["totp"],
      expiresAt: "2030-01-01T00:00:00Z",
      identity: IDENTITY,
    });
    await mount(client, { onSignedIn: holdSession(client) });
    await settle();
    await signInWithPassword();
    fill("code", "123456");
    press("T(authHosted.mfaChallenge.verify)");
    await settle();

    expect(page()).toBe("login");
    expect(offered(client)).toBe(1);
  });

  it("asks for none while the session is signed in or still being restored, and once it settles signed out", async () => {
    const restoring = autofillClient().client;

    restoring.status = "loading";
    await mount(restoring);
    await settle();

    expect(offered(restoring)).toBe(0);

    restoring.status = "signed-out";
    restoring.changed();
    await settle();

    expect(offered(restoring)).toBe(1);

    handles.pop()?.unmount();

    const signedInAlready = autofillClient().client;

    signedInAlready.status = "signed-in";
    await mount(signedInAlready);
    await settle();

    expect(offered(signedInAlready)).toBe(0);
  });
});

describe("the session's state when the form opens", () => {
  function conditional(): void {
    const credential = function PublicKeyCredential() {};

    credential.isConditionalMediationAvailable = () => Promise.resolve(true);
    vi.stubGlobal("PublicKeyCredential", credential);
  }

  /** Requests from the email field (`login/passkey/options`). */
  const offered = (client: FakeClient) =>
    client.signInWithPasskey.mock.calls.filter((call) => call[0]?.autofill)
      .length;

  it("restores the session itself when the app never does, then offers a passkey from the field once", async () => {
    conditional();

    const client = fakeClient({ passkey_login_enabled: true });
    let settleSession: () => void = () => undefined;

    client.signInWithPasskey.mockImplementation(
      () => new Promise<SignInStep>(() => undefined),
    );
    client.status = "loading";
    client.start.mockImplementation(
      () =>
        new Promise((resolve) => {
          settleSession = () => {
            client.status = "signed-out";
            client.changed();
            resolve({ status: "signed-out" as const });
          };
        }),
    );

    const handle = mountSignIn(host, {
      client: client as unknown as CanopyDirectClient,
    });

    handles.push(handle);
    await settle();

    // Nothing is drawn, and no passkey asked for, until the session is known.
    expect(client.start).toHaveBeenCalledTimes(1);
    expect(root().querySelector("h1")).toBeNull();
    expect(offered(client)).toBe(0);

    settleSession();
    await handle.ready;
    await settle();

    expect(page()).toBe("login");
    expect(client.start).toHaveBeenCalledTimes(1);
    expect(offered(client)).toBe(1);
  });

  it("draws the sign-in screen, calls nothing back and asks for no passkey when the session settles signed in", async () => {
    conditional();

    const client = fakeClient({ passkey_login_enabled: true });
    const onSignedIn = vi.fn();

    client.status = "loading";
    client.start.mockImplementation(() => {
      client.status = "signed-in";
      client.getIdentity.mockReturnValue(IDENTITY);

      return Promise.resolve({ ...signedIn(), returnTo: undefined } as never);
    });
    await mount(client, { onSignedIn });
    await settle();

    expect(page()).toBe("login");
    expect(heading()).toBe("Sign in");
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(offered(client)).toBe(0);
  });
});

describe("one restore, shared with the page", () => {
  /** A real client over a stand-in Direct API, counting each refresh it sends. */
  function counted(session: "browser" | "server") {
    let refreshes = 0;
    let answerRefresh: () => void = () => undefined;
    const answer = (data: unknown, status = 200) =>
      new Response(JSON.stringify(status === 200 ? { data } : data), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    const fetch = vi.fn((input: string | URL | Request) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const route = (url.split("?")[0] as string).split(
        "/v1/identity/auth/",
      )[1];

      if (route === "refresh") {
        refreshes += 1;

        // Held until the test lets it go, so the page's and the form's
        // asking overlap.
        return new Promise<Response>((resolve) => {
          answerRefresh = () =>
            resolve(
              answer(
                { error: { code: "auth.refresh_token_missing", message: "" } },
                401,
              ),
            );
        });
      }

      const answers: Record<string, unknown> = {
        config: config(),
        "config/text": {
          ...text(),
          texts: { "authHosted.login.signInHeading": "Sign in" },
        },
        "config/css": { root_class: "hp-root", css: CSS },
      };

      return Promise.resolve(answer(answers[route ?? ""]));
    });
    // On the page's own site, as the session cookie needs.
    const client = createCanopyDirectClient({
      publishableKey: "pk_test_1",
      baseUrl: "/auth/direct",
      session,
      fetch,
    });

    return {
      client,
      refreshes: () => refreshes,
      answerRefresh: () => answerRefresh(),
    };
  }

  it("sends one refresh when the page has already started restoring the session", async () => {
    const { client, refreshes, answerRefresh } = counted("browser");
    const restored = client.start();
    const handle = mountSignIn(host, { client });

    handles.push(handle);
    await settle();
    answerRefresh();
    await restored;
    await handle.ready;

    expect(refreshes()).toBe(1);
    expect(heading()).toBe("Sign in");
  });

  it("sends one refresh when the page never restores the session itself", async () => {
    const { client, refreshes, answerRefresh } = counted("browser");
    const handle = mountSignIn(host, { client });

    handles.push(handle);
    await settle();
    answerRefresh();
    await handle.ready;

    expect(refreshes()).toBe(1);
    expect(client.getSnapshot().status).toBe("signed-out");
  });

  it("sends no refresh at all when the page's server holds the session", async () => {
    const { client, refreshes } = counted("server");
    const handle = mountSignIn(host, { client });

    handles.push(handle);
    await handle.ready;

    expect(refreshes()).toBe(0);
    expect(client.getSnapshot().status).toBe("signed-out");
    expect(heading()).toBe("Sign in");
  });
});

describe("every way in tells the page once", () => {
  type Order = "before" | "after" | "held";

  /**
   * A sign-in answering `step`, with the client reporting the new session
   * `order` its promise resolves: before, as the Direct API client does
   * (it holds the session, then answers), or after. A sign-in `held` for
   * answers opens no session, so reports none.
   */
  function answering<T>(client: FakeClient, step: T, order: Order) {
    return (): Promise<T> => {
      const open = () => {
        client.status = "signed-in";
        client.changed();
      };

      if (order === "held") {
        return Promise.resolve(step);
      }

      if (order === "before") {
        open();

        return Promise.resolve(step);
      }

      setTimeout(open, 0);

      return Promise.resolve(step);
    };
  }

  function conditional(available: boolean): void {
    const credential = function PublicKeyCredential() {};

    credential.isConditionalMediationAvailable = () =>
      Promise.resolve(available);
    vi.stubGlobal("PublicKeyCredential", credential);
  }

  const MFA: SignInStep = {
    status: "mfa-required",
    challengeToken: "challenge-1",
    factors: ["totp"],
    expiresAt: "2030-01-01T00:00:00Z",
    identity: IDENTITY,
  };
  const ENROLL: SignInStep = {
    status: "mfa-enrollment-required",
    enrollmentToken: "enroll-1",
    factors: ["totp"],
    totp: { otpauthUri: "otpauth://totp/a", manualEntryKey: "KEY" },
    identity: IDENTITY,
  };

  interface Way {
    name: string;
    /** The step the way in finishes with. */
    step: SignInStep;
    config?: Partial<DirectAuthConfig>;
    /** Before mounting: the address the page opens on, the stand-in's answers. */
    arrange?: (client: FakeClient, order: Order, step: SignInStep) => void;
    /** After mounting: what the person does. */
    act: (client: FakeClient, order: Order, step: SignInStep) => Promise<void>;
  }

  const WAYS: Way[] = [
    {
      name: "password",
      step: signedIn(),
      arrange: (client, order, step) => {
        client.signInWithPassword.mockImplementation(
          answering(client, step, order),
        );
      },
      act: () => signInWithPassword(),
    },
    {
      name: "emailed code",
      step: signedIn(),
      config: { password_login_enabled: false },
      arrange: (client, order, step) => {
        client.signInWithEmailCode.mockImplementation(
          answering(client, step, order),
        );
      },
      act: async () => {
        fill("email", IDENTITY.email);
        press("T(authHosted.login.emailMeACode)");
        await settle();
        fill("code", "123456");
        press("T(authHosted.login.verifyAndSignIn)");
        await settle();
      },
    },
    {
      name: "passkey button",
      step: signedIn(),
      config: { passkey_login_enabled: true },
      arrange: (client, order, step) => {
        conditional(false);
        client.signInWithPasskey.mockImplementation(
          answering(client, step, order),
        );
      },
      act: async () => {
        press("T(authHosted.login.signInWithPasskey)");
        await settle();
      },
    },
    {
      name: "passkey picked from the email field",
      step: signedIn(),
      config: { passkey_login_enabled: true },
      arrange: (client, order, step) => {
        conditional(true);
        client.signInWithPasskey.mockImplementation((options) =>
          options?.autofill
            ? // The authenticator answers the field's request on its own.
              answering(client, step, order)()
            : Promise.resolve(signedIn()),
        );
      },
      act: () => settle(),
    },
    {
      name: "social or SSO return redeemed by start()",
      step: signedIn(),
      arrange: (client, order, step) => {
        history.replaceState(null, "", "/?sso_token=t-1&state=s-1");
        client.start.mockImplementation(() =>
          answering(client, { ...step, returnTo: undefined } as never, order)(),
        );
      },
      act: () => settle(),
    },
    {
      name: "second factor",
      step: signedIn({ deviceRemembered: false }),
      arrange: (client, order, step) => {
        client.signInWithPassword.mockResolvedValue(MFA);
        client.verifyMfaCode.mockImplementation(answering(client, step, order));
      },
      act: async () => {
        await signInWithPassword();
        fill("code", "123456");
        press("T(authHosted.mfaChallenge.verify)");
        await settle();
      },
    },
    {
      name: "first factor enrolled during sign-in",
      step: signedIn({ recoveryCodes: ["aaaa-bbbb"] }),
      arrange: (client, order, step) => {
        client.signInWithPassword.mockResolvedValue(ENROLL);
        client.enrollTotp.mockImplementation(answering(client, step, order));
      },
      act: async () => {
        await signInWithPassword();
        fill("code", "123456");
        press("T(authHosted.mfaEnroll.verifyAndContinue)");
        await settle();
        (
          root().querySelector('input[name="acknowledged"]') as HTMLInputElement
        ).checked = true;
        press("T(authHosted.recoveryCodes.continue)");
        await settle();
      },
    },
    {
      name: "SSO recovery code",
      step: signedIn(),
      arrange: (client, order, step) => {
        client.signInWithSsoRecoveryCode.mockImplementation(
          answering(client, step, order),
        );
      },
      act: async () => {
        follow("T(authHosted.login.signInWithSso)");

        const recovery = root().querySelector(
          "details.hp-other-factor form",
        ) as HTMLFormElement;

        fill("email", IDENTITY.email, recovery);
        fill("code", "ABCD-EFGH", recovery);
        recovery.requestSubmit();
        await settle();
      },
    },
  ];

  const CASES = WAYS.flatMap((way) =>
    (["before", "after"] as const).map((order) => ({ ...way, order })),
  );

  it.each(CASES)(
    "$name, the session reported $order the answer: onSignedIn and the event once each, with its step",
    async ({ step, config: answers, arrange, act, order }) => {
      const client = fakeClient(answers);
      const onSignedIn = vi.fn();
      const heard = vi.fn();

      host.addEventListener(SIGNED_IN_EVENT, heard);
      arrange?.(client, order, step);
      await mount(client, { onSignedIn });
      await act(client, order, step);
      await settle();

      // Recovery codes stay in the form, which showed them.
      const told = { ...step, recoveryCodes: null };

      expect(onSignedIn).toHaveBeenCalledTimes(1);
      expect(onSignedIn).toHaveBeenCalledWith(told);
      expect(heard).toHaveBeenCalledTimes(1);
      expect((heard.mock.calls[0]?.[0] as CustomEvent).detail).toEqual(told);
    },
  );

  it.each(WAYS)(
    "$name, held for answers: the finish screen after any recovery codes, then onSignedIn once",
    async ({ step, config: answers, arrange, act }) => {
      const client = fakeClient(answers);
      const onSignedIn = vi.fn();
      const hold: SignInStep = {
        status: "profile-completion-required",
        completionToken: "complete-1",
        fields: [
          ownField({
            key: "company",
            type: "short_text",
            label: "Company",
            required: true,
          }),
        ],
        expiresAt: "2030-01-01T00:00:00Z",
        identity: IDENTITY,
        // A factor enrolled on the way in brings its codes with the hold.
        recoveryCodes: step.status === "signed-in" ? step.recoveryCodes : null,
      };

      arrange?.(client, "held", hold);
      await mount(client, { onSignedIn });
      await act(client, "held", hold);
      await settle();

      expect(page()).toBe("finish-profile");
      expect(onSignedIn).not.toHaveBeenCalled();

      fill("profile[company]", "Acme");
      press("T(authHosted.acceptInvite.continue)");
      await settle();

      expect(client.completeProfile).toHaveBeenCalledWith({
        completionToken: "complete-1",
        profile: { company: "Acme" },
      });
      expect(onSignedIn).toHaveBeenCalledTimes(1);
    },
  );
});

/** One of the Environment's own fields, as the list holds it. */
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

/** A list with every kind of field the Environment can ask, and no names. */
const OWN_FIELDS: SignupField[] = [
  { key: "email", type: "built_in", required: true },
  ownField({
    key: "company",
    type: "short_text",
    label: "Company",
    required: true,
    max_length: 40,
  }),
  ownField({
    key: "bio",
    type: "long_text",
    label: "About you",
    help_text: "A line or two.",
  }),
  ownField({ key: "seats", type: "number", label: "Seats", min: 1, max: 50 }),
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
    key: "terms",
    type: "checkbox",
    label:
      "I accept the [terms](https://acme.test/terms) and [this](javascript:alert(1))",
    required: true,
  }),
  { key: "password", type: "built_in", required: true },
];

describe("sign-up fields", () => {
  it("draws the sign-up form from the Environment's list, in its order, one control per kind", async () => {
    await mount(fakeClient({ signup_fields: OWN_FIELDS }), {
      initialScreen: "sign-up",
    });

    const named = Array.from(
      root().querySelectorAll("form input, form textarea, form select"),
    ).map((control) => control.getAttribute("name"));

    expect(named).toEqual([
      "email",
      "profile[company]",
      "profile[bio]",
      "profile[seats]",
      "profile[team]",
      "profile[terms]",
      "password",
    ]);
    // No name is asked when the list holds none.
    expect(root().querySelector('[name="first_name"]')).toBeNull();
    expect(root().querySelector(".hp-input--area textarea")).not.toBeNull();
    expect(root().querySelector(".hp-input--select select")).not.toBeNull();
    expect(
      Array.from(root().querySelectorAll("select option")).map(
        (option) => option.textContent,
      ),
    ).toEqual(["T(authHosted.fields.choose)", "Operations", "Engineering"]);
    expect(
      root().querySelector<HTMLInputElement>('[name="profile[seats]"]')
        ?.inputMode,
    ).toBe("decimal");
    expect(root().querySelector(".hp-check-wrap .hp-check")).not.toBeNull();
    expect(root().querySelector("form")?.hasAttribute("data-hp-fields")).toBe(
      true,
    );
  });

  it("links a checkbox label's https address in a new tab, and draws any other as its words", async () => {
    await mount(fakeClient({ signup_fields: OWN_FIELDS }), {
      initialScreen: "sign-up",
    });

    const label = root().querySelector(".hp-check-wrap label");
    const links = Array.from(label?.querySelectorAll("a") ?? []);

    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("https://acme.test/terms");
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toContain("noopener");
    expect(label?.textContent).toContain("[this](javascript:alert(1))");
    expect(label?.innerHTML).not.toContain("<script");
  });

  it("sends the answers by their types, and never a name the list does not ask", async () => {
    const client = fakeClient({ signup_fields: OWN_FIELDS });

    await mount(client, { initialScreen: "sign-up" });
    fill("email", "new@acme.test");
    fill("profile[company]", " Acme ");
    fill("profile[seats]", "12");
    (
      root().querySelector('input[name="profile[terms]"]') as HTMLInputElement
    ).checked = true;
    fill("password", "correct horse");
    press("T(authHosted.register.createAccountButton)");
    await settle();

    expect(client.signUp).toHaveBeenCalledWith({
      email: "new@acme.test",
      password: "correct horse",
      profile: { company: "Acme", seats: 12, terms: true },
      language: "en",
    });
  });

  it("shows each refused field's reason beside it, with the list of them above the form", async () => {
    const client = fakeClient({ signup_fields: OWN_FIELDS });

    client.signUp.mockRejectedValueOnce(
      new CanopyAuthError(
        "auth.signup_fields_invalid",
        undefined,
        400,
        undefined,
        {
          fields: [
            { key: "company", code: "required" },
            { key: "seats", code: "too_high", max: 50 },
          ],
        },
      ),
    );
    await mount(client, { initialScreen: "sign-up" });
    fill("email", "new@acme.test");
    fill("profile[company]", "x");
    fill("profile[seats]", "99");
    (
      root().querySelector('input[name="profile[terms]"]') as HTMLInputElement
    ).checked = true;
    fill("password", "correct horse");
    press("T(authHosted.register.createAccountButton)");
    await settle();

    expect(page()).toBe("register");
    expect(
      Array.from(root().querySelectorAll(".hp-field-error")).map(
        (error) => error.textContent,
      ),
    ).toEqual([
      "T(authHosted.fields.required)",
      "T(authHosted.fields.numberBetween)",
    ]);
    expect(
      root().querySelector(".hp-errors .hp-alert-title")?.textContent,
    ).toBe("T(authHosted.fields.summary)");
    expect(
      Array.from(root().querySelectorAll(".hp-errors li a")).map(
        (link) => link.textContent,
      ),
    ).toEqual(["Company", "Seats"]);
    // What was typed stays.
    expect(
      root().querySelector<HTMLInputElement>('[name="profile[seats]"]')?.value,
    ).toBe("99");
  });
});

describe("a sign-in held to finish the profile", () => {
  const HOLD: SignInStep = {
    status: "profile-completion-required",
    completionToken: "complete-1",
    fields: [
      { key: "first_name", type: "built_in", required: true },
      ownField({
        key: "company",
        type: "short_text",
        label: "Company",
        required: true,
      }),
    ],
    expiresAt: "2027-01-15T08:10:00Z",
    identity: IDENTITY,
    recoveryCodes: null,
  };

  it("asks for the missing answers, then finishes signing in", async () => {
    const client = fakeClient();
    const onSignedIn = vi.fn();

    client.signInWithPassword.mockResolvedValueOnce(HOLD);
    await mount(client, { onSignedIn });
    await signInWithPassword();

    expect(page()).toBe("finish-profile");
    expect(heading()).toBe("T(authHosted.profile.title)");
    expect(root().querySelector(".hp-sub")?.textContent).toBe(
      "T(authHosted.profile.subtitleMany)",
    );
    expect(root().querySelector(".hp-who")?.textContent).toContain(
      "T(authHosted.acceptInvite.signOut)",
    );
    expect(onSignedIn).not.toHaveBeenCalled();

    fill("first_name", "Ada");
    fill("profile[company]", "Acme");
    press("T(authHosted.acceptInvite.continue)");
    await settle();

    expect(client.completeProfile).toHaveBeenCalledWith({
      completionToken: "complete-1",
      firstName: "Ada",
      profile: { company: "Acme" },
    });
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it("shows the recovery codes that came with the hold before asking", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      ...HOLD,
      recoveryCodes: ["aaaa-bbbb"],
    });
    await mount(client);
    await signInWithPassword();

    expect(page()).toBe("mfa-enrollment-codes");

    (
      root().querySelector('input[name="acknowledged"]') as HTMLInputElement
    ).checked = true;
    press("T(authHosted.recoveryCodes.continue)");

    expect(page()).toBe("finish-profile");
  });

  it("goes back to sign in, saying so, when the hold has ended", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce(HOLD);
    client.completeProfile.mockRejectedValueOnce(
      new CanopyAuthError("auth.profile_completion_invalid", undefined, 401),
    );
    await mount(client);
    await signInWithPassword();
    fill("first_name", "Ada");
    fill("profile[company]", "Acme");
    press("T(authHosted.acceptInvite.continue)");
    await settle();

    expect(page()).toBe("login");
    expect(root().querySelector(".hp-alert--error")?.textContent).toBe(
      "T(authHosted.mfaChallenge.expired)",
    );
    expect(
      root().querySelector<HTMLInputElement>('input[name="email"]')?.value,
    ).toBe(IDENTITY.email);
  });

  it("says the profile changed, and stays, when it changed meanwhile", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce(HOLD);
    client.completeProfile.mockRejectedValueOnce(
      new CanopyAuthError("version_mismatch", undefined, 409),
    );
    await mount(client);
    await signInWithPassword();
    fill("first_name", "Ada");
    fill("profile[company]", "Acme");
    press("T(authHosted.acceptInvite.continue)");
    await settle();

    expect(page()).toBe("finish-profile");
    expect(root().querySelector(".hp-alert--error")?.textContent).toBe(
      "T(authHosted.profile.changed)",
    );
  });

  describe("the step indicator", () => {
    const TICK =
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4.8 10.4l3.4 3.4 7-7.4"></path></svg>';
    const MFA_REQUIRED: SignInStep = {
      status: "mfa-required",
      challengeToken: "challenge-1",
      factors: ["totp"],
      expiresAt: "2030-01-01T00:00:00Z",
      identity: IDENTITY,
    };

    /** A client whose form reads the hosted pages' English for the indicator. */
    function stepsClient() {
      const client = fakeClient();
      const wording: Record<string, string> = {
        ...WORDING,
        "authHosted.common.signIn": "Sign in",
        "authHosted.mfaEnroll.verifyStep": "Verify",
        "authHosted.profile.stepLabel": "Your profile",
        "authHosted.steps.progress": "Progress",
        "authHosted.steps.count": "Step {{n}} of {{total}}",
        "authHosted.steps.done": "{{step}}, done",
      };

      client.getText.mockResolvedValue({
        ...text(),
        texts: new Proxy(wording, {
          get: (target, key: string) =>
            target[key] ??
            (key.startsWith("signupFields.") ? undefined : `T(${key})`),
          has: () => true,
        }),
      });

      return client;
    }

    function progress(): HTMLElement | null {
      return root().querySelector(".hp-progress");
    }

    it("names signing in and this screen after a sign-in with no second factor", async () => {
      const client = stepsClient();

      client.signInWithPassword.mockResolvedValueOnce(HOLD);
      await mount(client);
      await signInWithPassword();

      expect(page()).toBe("finish-profile");
      expect(progress()?.outerHTML).toBe(
        '<nav class="hp-progress" aria-label="Progress"><div class="hp-progress__top"><span></span><span class="hp-progress__count">Step 2 of 2</span></div><ol class="hp-progress__bar"><li class="hp-progress__segment hp-progress__segment--done"><span class="hp-progress__sr">Sign in, done</span></li><li class="hp-progress__segment hp-progress__segment--current" aria-current="step"><span class="hp-progress__sr">Your profile</span></li></ol><p class="hp-progress__labels" aria-hidden="true">' +
          `<span class="hp-progress__label hp-progress__label--done">${TICK}Sign in</span><span class="hp-progress__label hp-progress__label--current">Your profile</span></p></nav>`,
      );
      // Above the heading, after the brand, as the hosted shell puts it.
      expect(progress()?.nextElementSibling?.className).toBe("hp-head");
      expect(root().querySelector(".hp-back")).toBeNull();
    });

    it("names the second factor between them after a sign-in that asked one", async () => {
      const client = stepsClient();

      client.signInWithPassword.mockResolvedValueOnce(MFA_REQUIRED);
      client.verifyMfaCode.mockResolvedValueOnce(HOLD);
      await mount(client);
      await signInWithPassword();

      expect(page()).toBe("mfa-challenge");
      expect(progress()).toBeNull();

      fill("code", "123456");
      press("T(authHosted.mfaChallenge.verify)");
      await settle();

      expect(page()).toBe("finish-profile");
      expect(progress()?.outerHTML).toBe(
        '<nav class="hp-progress" aria-label="Progress"><div class="hp-progress__top"><span></span><span class="hp-progress__count">Step 3 of 3</span></div><ol class="hp-progress__bar"><li class="hp-progress__segment hp-progress__segment--done"><span class="hp-progress__sr">Sign in, done</span></li><li class="hp-progress__segment hp-progress__segment--done"><span class="hp-progress__sr">Verify, done</span></li><li class="hp-progress__segment hp-progress__segment--current" aria-current="step"><span class="hp-progress__sr">Your profile</span></li></ol><p class="hp-progress__labels" aria-hidden="true">' +
          `<span class="hp-progress__label hp-progress__label--done">${TICK}Sign in</span><span class="hp-progress__label hp-progress__label--done">${TICK}Verify</span><span class="hp-progress__label hp-progress__label--current">Your profile</span></p></nav>`,
      );
    });

    it("names the second factor after setting one up, past the recovery codes", async () => {
      const client = stepsClient();

      client.signInWithPassword.mockResolvedValueOnce({
        status: "mfa-enrollment-required",
        enrollmentToken: "enroll-1",
        factors: ["totp"],
        totp: {
          otpauthUri: "otpauth://totp/Acme:ada?secret=JBSWY3DPEHPK3PXP",
          manualEntryKey: "JBSWY3DPEHPK3PXP",
        },
        identity: IDENTITY,
      });
      client.enrollTotp.mockResolvedValueOnce({
        ...HOLD,
        recoveryCodes: ["aaaa-bbbb"],
      });
      await mount(client);
      await signInWithPassword();

      expect(page()).toBe("mfa-enroll");
      expect(progress()).toBeNull();

      fill("code", "123456");
      press("T(authHosted.mfaEnroll.verifyAndContinue)");
      await settle();

      expect(page()).toBe("mfa-enrollment-codes");
      expect(progress()).toBeNull();

      (
        root().querySelector('input[name="acknowledged"]') as HTMLInputElement
      ).checked = true;
      press("T(authHosted.recoveryCodes.continue)");

      expect(page()).toBe("finish-profile");
      expect(
        Array.from(root().querySelectorAll(".hp-progress__label")).map(
          (label) => [label.className, label.textContent],
        ),
      ).toEqual([
        ["hp-progress__label hp-progress__label--done", "Sign in"],
        ["hp-progress__label hp-progress__label--done", "Verify"],
        ["hp-progress__label hp-progress__label--current", "Your profile"],
      ]);
      expect(root().querySelector(".hp-progress__count")?.textContent).toBe(
        "Step 3 of 3",
      );
    });

    it("keeps its steps when answers are refused", async () => {
      const client = stepsClient();

      client.signInWithPassword.mockResolvedValueOnce(MFA_REQUIRED);
      client.verifyMfaCode.mockResolvedValueOnce(HOLD);
      client.completeProfile.mockRejectedValueOnce(
        new CanopyAuthError("version_mismatch", undefined, 409),
      );
      await mount(client);
      await signInWithPassword();
      fill("code", "123456");
      press("T(authHosted.mfaChallenge.verify)");
      await settle();
      fill("first_name", "Ada");
      fill("profile[company]", "Acme");
      press("T(authHosted.acceptInvite.continue)");
      await settle();

      expect(page()).toBe("finish-profile");
      expect(root().querySelector(".hp-progress__count")?.textContent).toBe(
        "Step 3 of 3",
      );
    });

    it("counts only this sign-in's steps when the person signs out and signs in again", async () => {
      const client = stepsClient();

      client.signInWithPassword
        .mockResolvedValueOnce(MFA_REQUIRED)
        .mockResolvedValueOnce(HOLD);
      client.verifyMfaCode.mockResolvedValueOnce(HOLD);
      await mount(client);
      await signInWithPassword();
      fill("code", "123456");
      press("T(authHosted.mfaChallenge.verify)");
      await settle();

      expect(root().querySelector(".hp-progress__count")?.textContent).toBe(
        "Step 3 of 3",
      );

      follow("T(authHosted.acceptInvite.signOut)");

      expect(page()).toBe("login");
      expect(progress()).toBeNull();

      await signInWithPassword();

      expect(page()).toBe("finish-profile");
      expect(root().querySelector(".hp-progress__count")?.textContent).toBe(
        "Step 2 of 2",
      );
      expect(
        Array.from(root().querySelectorAll(".hp-progress__label")).map(
          (label) => label.textContent,
        ),
      ).toEqual(["Sign in", "Your profile"]);
    });

    it("is drawn on no other screen", async () => {
      const client = stepsClient();

      const handle = await mount(client);

      expect(page()).toBe("login");
      expect(progress()).toBeNull();

      handle.showScreen("sign-up");

      expect(page()).toBe("register");
      expect(progress()).toBeNull();
    });
  });
});

describe("an invitation's own fields", () => {
  it("asks them in the activate form, and sends the answers when accepting", async () => {
    const client = fakeClient();

    client.getInvitation.mockResolvedValueOnce(
      invitation({
        signup_fields: [
          { key: "email", type: "built_in", required: true },
          ownField({ key: "company", type: "short_text", label: "Company" }),
          { key: "password", type: "built_in", required: true },
        ],
      }),
    );
    history.replaceState(null, "", "/accept-invite?token=inv-1");
    await mount(client);

    expect(
      Array.from(root().querySelectorAll("form input")).map((input) =>
        input.getAttribute("name"),
      ),
    ).toEqual(["", "profile[company]", "password", "confirm_password"]);

    fill("profile[company]", "Acme");
    fill("password", "correct horse");
    fill("confirm_password", "correct horse");
    press("T(authHosted.acceptInvite.submit)");
    await settle();

    expect(client.acceptInvitation.mock.calls[0]?.[0]).toMatchObject({
      token: "inv-1",
      profile: { company: "Acme" },
    });
    expect(client.acceptInvitation.mock.calls[0]?.[0]).not.toHaveProperty(
      "firstName",
    );
  });
});
