// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type CanopyDirectClient,
  createCanopyDirectClient,
  type DirectAuthConfig,
  type DirectAuthText,
  type SignInStep,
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
};

function texts(): Record<string, string> {
  return new Proxy(WORDING, {
    get: (target, key: string) => target[key] ?? `T(${key})`,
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
    },
  };
}

function config(overrides: Partial<DirectAuthConfig> = {}): DirectAuthConfig {
  return {
    environment_id: "env-1",
    password_login_enabled: true,
    email_otp_login_enabled: true,
    passkey_login_enabled: false,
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
    getConfig: answer(() => config(answers)),
    getText: vi.fn((language?: string) =>
      Promise.resolve(text(language, language === "ar" ? "rtl" : "ltr")),
    ),
    getCss: answer(() => ({ root_class: "hp-root", css: CSS })),
    start: answer(() => ({ status: "signed-out" as const })),
    signInWithPassword: step(),
    signInWithEmailCode: step(),
    signInWithPasskey: step(),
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
    verifyEmail: done(),
    verifyEmailCode: done(),
    resendVerificationEmail: done(),
    requestPasswordReset: done(),
    resetPassword: done(),
    resolveSso: answer(() => ({ sso_available: false })),
    signInWithSocial: vi.fn(),
    signInWithSso: vi.fn(),
  };

  return client;
}

type FakeClient = ReturnType<typeof fakeClient>;

let host: HTMLElement;
let handles: SignInFormHandle[] = [];

beforeEach(() => {
  history.replaceState(null, "", "/");
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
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
      [LINKS.support_url, "T(authHosted.shell.needHelp)", "_blank", "noopener"],
      [LINKS.terms_url, "T(authHosted.shell.terms)", "_blank", "noopener"],
      [LINKS.privacy_url, "T(authHosted.shell.privacy)", "_blank", "noopener"],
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
    press("T(authHosted.login.forgotPassword)");

    expect(page()).toBe("forgot-password");
    expect(document.activeElement).toBe(
      root().querySelector('input[name="email"]'),
    );

    fill("email", IDENTITY.email);
    press("T(authHosted.forgotPassword.submit)");
    await settle();

    expect(client.requestPasswordReset).toHaveBeenCalledWith(IDENTITY.email);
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

    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(page()).toBe("login");
  });

  it("sends a fresh link and moves to verify first when the address is unverified", async () => {
    const client = fakeClient();

    client.signInWithPassword.mockResolvedValueOnce({
      status: "verify-email",
      email: IDENTITY.email,
    });
    await mount(client);
    await signInWithPassword();

    expect(client.resendVerificationEmail).toHaveBeenCalledWith(IDENTITY.email);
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

  it("leaves for a social provider with the return URL, and takes nothing else", async () => {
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
    press("T(authHosted.login.signInWithSso)");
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

    press("T(authHosted.login.forgotPassword)");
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
