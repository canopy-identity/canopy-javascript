import type { CanopyCaptchaElement } from "./captcha.js";
import type {
  CanopyDirectClient,
  DirectAuthConfig,
  DirectAuthText,
  MfaEnrollmentFactor,
  MfaFactor,
  SignInStep,
} from "./direct.js";
// What the form shares with the main entry comes through that entry, never
// from its modules: the form is built as its own entry, and taking the
// Direct API client and the errors from `./index.js` is what makes its build
// load the main entry's copy rather than carry a second one, so an error the
// form throws is `instanceof` the class an app imports from the main entry.
import { CanopyAuthError, createCanopyDirectClient } from "./index.js";
import {
  alert,
  body,
  busyLabel,
  button,
  checkbox,
  codeField,
  codeGrid,
  copyBox,
  copyButton,
  customContent,
  divider,
  downloadLink,
  type Field,
  field,
  footnote,
  form,
  type FormIcon,
  group,
  h,
  icon,
  links,
  methodRows,
  paragraph,
  providerMark,
  qrBlock,
  step,
  textLink,
} from "./form-dom.js";
import {
  chooseLanguage,
  FALLBACK_WORDS,
  type FormMessage,
  Words,
} from "./form-text.js";
import { qrSvg } from "./qr.js";

/**
 * The embedded sign-in and sign-up form: the hosted pages' screens, drawn
 * inside the customer's own page through the Direct API. Every word comes
 * from the Environment's text, every rule from its stylesheet; the form
 * draws the screens and talks to the client, and nothing else.
 */

/** Each screen the form moves between, named as its hosted page is. */
export type SignInScreen =
  | "login"
  | "register"
  | "verify-first"
  | "verify-email"
  | "forgot-password"
  | "reset-password"
  | "mfa-challenge"
  | "mfa-enroll"
  | "mfa-enrollment-codes";

/** A finished sign-in, as `onSignedIn` and the DOM event carry it. */
export type SignedInStep = SignInStep & { status: "signed-in" };

/** The event the form's root dispatches when someone has signed in. Bubbles. */
export const SIGNED_IN_EVENT = "canopy-sign-in:signed-in";

export interface MountSignInOptions {
  /**
   * The Direct API client the form signs in with. Pass the one the rest of
   * the app reads the session from; without one, the form creates its own
   * from `publishableKey` and `baseUrl`.
   */
  client?: CanopyDirectClient;
  /** The Environment's `web` publishable key, when no `client` is passed. */
  publishableKey?: string;
  /** Where the Direct API is, when no `client` is passed (see `createCanopyDirectClient`). */
  baseUrl?: string;
  /**
   * The language to show, when the Environment offers it. Otherwise the
   * browser's first language the Environment offers, else its default.
   */
  language?: string;
  /** Open on signing in (the default) or on signing up. */
  initialScreen?: "sign-in" | "sign-up";
  /**
   * Published tokens to set on the form's root, over the Environment's own
   * look: `{ "--hp-button-radius": "999px" }`.
   */
  appearance?: Record<`--hp-${string}`, string>;
  /**
   * Where a social or SSO sign-in comes back to: one of the Environment's
   * redirect URLs. Default: this page, without its query.
   */
  returnUrl?: string;
  /** Someone signed in. The form does not navigate; the app decides what follows. */
  onSignedIn?: (step: SignedInStep) => void;
  /** The form moved to another screen. */
  onScreenChange?: (screen: SignInScreen) => void;
}

export interface SignInFormHandle {
  /** Settles once the first screen (or the failure to load one) is drawn. */
  readonly ready: Promise<void>;
  /** The screen shown now, or `null` while loading or after a failed load. */
  readonly screen: SignInScreen | null;
  /** Show the form in another language the Environment offers, where it stands. */
  setLanguage(language: string): Promise<void>;
  /** Start over on signing in or on signing up. */
  showScreen(screen: "sign-in" | "sign-up"): void;
  /** Take the form out of the page, with everything it added. */
  unmount(): void;
}

type LoginView = "password" | "code" | "sso" | "providers";
type LinkRefusal = "invalid" | "expired" | "used" | "replaced";

/** Where the form stands: the screen, and what that screen is showing. */
type State = { alert?: FormMessage | undefined } & (
  | {
      page: "login";
      view: LoginView;
      otpSent?: boolean;
      signupView?: boolean;
      /** The address whose organization requires single sign-on. */
      ssoEmail?: string;
      ssoNotFound?: boolean;
      ssoRecoveryOpen?: boolean;
    }
  | { page: "register"; unavailable?: boolean }
  | {
      page: "verify-first";
      email: string;
      reason: "sign_in" | "sign_up";
    }
  | {
      page: "verify-email";
      token: string;
      outcome?: "verified" | "already" | Exclude<LinkRefusal, "used">;
    }
  | { page: "forgot-password" }
  | {
      page: "reset-password";
      token: string;
      outcome?: "updated" | LinkRefusal;
      errorField?: "password" | "confirm_password";
    }
  | {
      page: "mfa-challenge";
      challengeToken: string;
      factors: MfaFactor[];
      active: MfaFactor;
      emailOtpSent?: boolean;
      fieldError?: boolean;
      webauthnFailed?: boolean;
      ended?: boolean;
    }
  | {
      page: "mfa-enroll";
      enrollmentToken: string;
      factors: MfaEnrollmentFactor[];
      totp: { otpauthUri: string; manualEntryKey: string } | null;
      active: MfaEnrollmentFactor;
      webauthnFailed?: boolean;
      expired?: boolean;
    }
  | { page: "mfa-enrollment-codes"; step: SignedInStep; ackError?: boolean }
);

/** What one screen draws inside the form. */
interface Drawn {
  heading: string;
  subtitle?: string | undefined;
  mark?: { icon: FormIcon; tone?: "quiet" } | undefined;
  alert?: FormMessage | undefined;
  body: (Node | null)[];
  /** What takes focus when the screen is drawn after something the person did. */
  focus?: HTMLElement | undefined;
}

/** The fields whose typed value survives the screen being drawn again. */
const KEPT_VALUES = new Set(["email", "first_name", "last_name", "label"]);

/** The second factors, in the order the hosted challenge lists them. */
const FACTOR_ORDER: readonly MfaFactor[] = [
  "webauthn",
  "totp",
  "email_otp",
  "recovery_code",
];

const FACTOR_ICONS: Record<MfaFactor, FormIcon> = {
  webauthn: "key",
  totp: "phone",
  email_otp: "mail",
  recovery_code: "lock",
};

const VERIFY_REFUSALS: Record<string, "invalid" | "expired" | "replaced"> = {
  "auth.invalid_verification_token": "invalid",
  "auth.verification_token_expired": "expired",
  "auth.verification_token_replaced": "replaced",
};

const RESET_REFUSALS: Record<string, LinkRefusal> = {
  "auth.invalid_reset_token": "invalid",
  "auth.reset_token_expired": "expired",
  "auth.reset_token_used": "used",
  "auth.reset_token_replaced": "replaced",
};

/** The mark each refused link wears. */
const REFUSAL_ICONS: Record<LinkRefusal, FormIcon> = {
  invalid: "lock",
  expired: "clock",
  used: "lock",
  replaced: "mail",
};

/** The page each emailed link opens, when the Environment sends links to this app. */
const LINK_PATHS = { verify: "/verify-email", reset: "/reset-password" };

/**
 * The stylesheets the forms on this page wear, each added once and removed
 * with the last form that wears it.
 */
const STYLESHEETS = new Map<
  string,
  { element: HTMLStyleElement; users: number }
>();

/** The words last read in each language, for the message a failed load shows. */
const HELD_TEXTS = new Map<string, DirectAuthText>();

let mounted = 0;

function webAuthnAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential === "function"
  );
}

function codeOf(error: unknown): string | undefined {
  return error instanceof CanopyAuthError ? error.code : undefined;
}

/** Whether `url` is a social or SSO sign-in coming back. */
function isReturn(url: URL): boolean {
  const params = url.searchParams;

  return (
    params.has("state") && (params.has("sso_token") || params.has("error"))
  );
}

/**
 * Draw the sign-in form inside `element`. It reads the Environment's
 * configuration, words and stylesheet first and shows nothing until all
 * three arrive; it finishes a social or SSO sign-in the page has just come
 * back from, and an emailed verification or reset link the page was opened
 * by. After a sign-in it calls `onSignedIn` and dispatches
 * `canopy-sign-in:signed-in` from its root, and leaves the page where it is.
 *
 * On a page a social or SSO sign-in returns to, mount the form before
 * calling the client's `start()`: the form reads the return from the
 * address as it mounts, and the two then share one redemption.
 */
export function mountSignIn(
  element: HTMLElement,
  options: MountSignInOptions,
): SignInFormHandle {
  return new SignInForm(element, options).handle();
}

/** Hyphenated words, each kept on one line in a heading. */
const HYPHENATED = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu;

/**
 * A heading's text with each hyphenated word kept on one line, as the
 * hosted pages draw it. Balanced wrapping still breaks at a hyphen, which
 * on a narrow card leaves "two-" on one line and "factor" on the next.
 */
function headingNodes(heading: string): (Node | string)[] {
  const nodes: (Node | string)[] = [];

  let at = 0;

  for (const match of heading.matchAll(HYPHENATED)) {
    const start = match.index;

    if (start > at) {
      nodes.push(heading.slice(at, start));
    }

    nodes.push(h("span", { class: "hp-nowrap" }, match[0]));
    at = start + match[0].length;
  }

  if (at < heading.length) {
    nodes.push(heading.slice(at));
  }

  return nodes;
}

/**
 * The support, terms and privacy links the branding sets, and the
 * attribution mark while it stays, as the hosted pages' footer draws them.
 * Nothing when there are none.
 */
function footerLinks(
  branding: Record<string, unknown>,
  words: Words,
): HTMLElement | null {
  const items: HTMLElement[] = [];
  const entries: [unknown, string][] = [
    [branding["support_url"], "authHosted.shell.needHelp"],
    [branding["terms_url"], "authHosted.shell.terms"],
    [branding["privacy_url"], "authHosted.shell.privacy"],
  ];

  for (const [href, key] of entries) {
    if (typeof href === "string" && href !== "") {
      items.push(
        h("a", { href, target: "_blank", rel: "noopener" }, words.get(key)),
      );
    }
  }

  if (branding["attribution"] === true) {
    const label = words.get("authHosted.shell.attribution");

    items.push(
      h(
        "span",
        {
          class: "hp-attribution",
          role: "img",
          "aria-label": label,
          title: label,
        },
        icon("canopy"),
      ),
    );
  }

  if (items.length === 0) {
    return null;
  }

  return h("footer", { class: "hp-footer" }, ...items);
}

class SignInForm {
  readonly #client: CanopyDirectClient;
  readonly #options: MountSignInOptions;
  readonly #root: HTMLDivElement;
  readonly #col: HTMLDivElement;
  /** The card the screens are drawn on, in the branding's own surface. */
  readonly #card: HTMLDivElement;
  readonly #ids: string;
  readonly #values = new Map<string, string>();
  readonly #ready: Promise<void>;
  /**
   * The page's address as the form found it. Read at once, because the
   * client's `start()`, which the app may call while the form is loading,
   * takes a social or SSO return out of the address.
   */
  readonly #arrivedAt: URL;

  #config: DirectAuthConfig | undefined;
  #words: Words | undefined;
  #stylesheet: string | undefined;
  #state: State | undefined;
  #shown: SignInScreen | null = null;
  #captcha: CanopyCaptchaElement | null = null;
  #busy = false;
  #leaving = false;
  #disposed = false;

  constructor(element: HTMLElement, options: MountSignInOptions) {
    if (!options.client && !(options.publishableKey && options.baseUrl)) {
      throw new TypeError(
        "mountSignIn needs a client, or a publishableKey and a baseUrl.",
      );
    }

    for (const name of Object.keys(options.appearance ?? {})) {
      if (!name.startsWith("--hp-")) {
        throw new TypeError(
          `appearance takes the published --hp- tokens; "${name}" is not one.`,
        );
      }
    }

    mounted += 1;
    this.#ids = `hp-f${mounted}-`;
    this.#options = options;
    this.#client =
      options.client ??
      createCanopyDirectClient({
        publishableKey: options.publishableKey as string,
        baseUrl: options.baseUrl as string,
      });
    this.#card = h("div", { class: "hp-card" });
    this.#col = h("div", { class: "hp-col" }, this.#card);
    this.#root = h("div", { "aria-busy": "true" }, this.#col);

    for (const [name, value] of Object.entries(options.appearance ?? {})) {
      this.#root.style.setProperty(name, value);
    }

    element.appendChild(this.#root);
    this.#arrivedAt = new URL(location.href);
    this.#ready = this.#load();
  }

  handle(): SignInFormHandle {
    const shown = () => this.#shown;

    return {
      ready: this.#ready,
      get screen() {
        return shown();
      },
      setLanguage: (language) => this.#setLanguage(language),
      showScreen: (screen) => {
        if (!this.#config || !this.#words) {
          return;
        }

        this.#values.clear();
        this.#state = this.#opening(screen);
        this.#draw(true);
      },
      unmount: () => this.#unmount(),
    };
  }

  // ── Loading ──

  async #load(): Promise<void> {
    try {
      const config = await this.#client.getConfig();
      const language = chooseLanguage(
        this.#options.language,
        config.languages,
        config.default_language,
      );
      const [text, css] = await Promise.all([
        this.#client.getText(language),
        this.#client.getCss(),
      ]);

      if (this.#disposed) {
        return;
      }

      this.#config = config;
      this.#hold(text);
      this.#wear(css.root_class, css.css);
      this.#state = await this.#arrival();
    } catch {
      if (!this.#disposed) {
        this.#failed();
      }

      return;
    }

    if (!this.#disposed) {
      this.#draw(false);
    }
  }

  #hold(text: DirectAuthText): void {
    this.#words = new Words(text);
    HELD_TEXTS.set(`${this.#client.publishableKey}\n${text.language}`, text);
    this.#root.lang = text.language;
    this.#root.dir = text.direction;
  }

  #wear(rootClass: string, css: string | null): void {
    this.#root.className = rootClass;

    if (!css || this.#stylesheet !== undefined) {
      return;
    }

    const held = STYLESHEETS.get(css);

    if (held) {
      held.users += 1;
    } else {
      const element = document.createElement("style");

      element.textContent = css;
      document.head.appendChild(element);
      STYLESHEETS.set(css, { element, users: 1 });
    }

    this.#stylesheet = css;
  }

  /**
   * The screen the page opens on: a social or SSO sign-in coming back, an
   * emailed link being finished, or the opening screen.
   */
  async #arrival(): Promise<State> {
    const url = this.#arrivedAt;
    const token = url.searchParams.get("token");

    if (isReturn(url)) {
      // `start()` redeems the return once, even when the app also calls it.
      const result = await this.#client.start().catch((caught: unknown) => ({
        status: "error" as const,
        error: caught,
      }));

      if (result.status === "error") {
        return {
          ...this.#opening("sign-in"),
          alert: this.#refusal(result.error),
        };
      }

      // A social account's link return answers the page that started it,
      // not the form: it opens as usual.
      if (result.status !== "signed-out" && result.status !== "linked") {
        return this.#afterStep(result, null, false);
      }
    }

    if (token && url.pathname.endsWith(LINK_PATHS.verify)) {
      return { page: "verify-email", token };
    }

    if (token && url.pathname.endsWith(LINK_PATHS.reset)) {
      return { page: "reset-password", token };
    }

    return this.#opening(this.#options.initialScreen ?? "sign-in");
  }

  /**
   * One plain message and a retry, in the words last read for the language
   * the form would show when it has them, else in the built-in English.
   */
  #failed(): void {
    const language = chooseLanguage(
      this.#options.language,
      this.#config?.languages ?? [],
      this.#config?.default_language ?? FALLBACK_WORDS.language,
    );
    const held = HELD_TEXTS.get(`${this.#client.publishableKey}\n${language}`);
    const words = held ? new Words(held) : null;
    const retry = h(
      "button",
      { type: "button", class: "hp-button hp-button--secondary" },
      words ? words.get("authHosted.captcha.reload") : FALLBACK_WORDS.retry,
    );

    retry.addEventListener("click", () => {
      this.#card.replaceChildren();
      this.#root.setAttribute("aria-busy", "true");
      void this.#load();
    });

    this.#shown = null;
    this.#root.removeAttribute("aria-busy");
    this.#root.removeAttribute("data-page");
    this.#root.lang = held?.language ?? FALLBACK_WORDS.language;
    this.#root.dir = held?.direction ?? "ltr";
    this.#col.removeAttribute("data-page");
    this.#card.replaceChildren(
      h(
        "p",
        { class: "hp-p", role: "alert" },
        words
          ? words.get("authHosted.common.genericError")
          : FALLBACK_WORDS.message,
      ),
      h("div", { class: "hp-body" }, retry),
    );
    this.#frame(words);
  }

  async #setLanguage(language: string): Promise<void> {
    await this.#ready;

    const config = this.#config;

    if (!config || this.#disposed) {
      return;
    }

    const chosen = chooseLanguage(
      language,
      config.languages,
      config.default_language,
      [],
    );
    const text = await this.#client.getText(chosen);

    if (this.#disposed) {
      return;
    }

    this.#hold(text);
    this.#draw(false);
  }

  #unmount(): void {
    if (this.#disposed) {
      return;
    }

    this.#disposed = true;
    this.#root.remove();

    const css = this.#stylesheet;
    const held = css === undefined ? undefined : STYLESHEETS.get(css);

    if (css !== undefined && held) {
      held.users -= 1;

      if (held.users === 0) {
        held.element.remove();
        STYLESHEETS.delete(css);
      }
    }
  }

  // ── Drawing ──

  #draw(moveFocus: boolean): void {
    const state = this.#state;

    if (!state || !this.#words) {
      return;
    }

    this.#captcha = null;

    const drawn = this.#screen(state);
    const head = h(
      "div",
      { class: `hp-head${drawn.mark ? " hp-head--outcome" : ""}` },
      drawn.mark
        ? h(
            "div",
            {
              class: `hp-mark${drawn.mark.tone ? ` hp-mark--${drawn.mark.tone}` : ""}`,
            },
            icon(drawn.mark.icon),
          )
        : null,
      h("h1", { tabindex: "-1" }, ...headingNodes(drawn.heading)),
      drawn.subtitle ? h("p", { class: "hp-sub" }, drawn.subtitle) : null,
    );
    const message = drawn.alert;

    this.#root.removeAttribute("aria-busy");
    this.#root.dataset["page"] = state.page;
    this.#col.dataset["page"] = state.page;
    this.#card.replaceChildren(
      ...[
        this.#brand(),
        head,
        message
          ? h(
              "div",
              { class: "hp-slot" },
              alert(message.tone, message.text, message.title),
            )
          : null,
        ...drawn.body,
      ].filter((node): node is Node => node !== null),
    );
    this.#frame(this.#words);

    if (this.#shown !== state.page) {
      this.#shown = state.page;
      this.#options.onScreenChange?.(state.page);
    }

    if (moveFocus) {
      (drawn.focus ?? (head.querySelector("h1") as HTMLElement)).focus();
    }
  }

  /**
   * The column around the card, as the hosted pages draw it: the
   * customer's notice above the card, and under it their footer content
   * and then the support, terms and privacy links and the attribution mark.
   * All of it comes from the config, so without one the card stands alone;
   * the links and the mark also need the words.
   */
  #frame(words: Words | null | undefined): void {
    const branding = this.#config?.branding;

    if (!branding) {
      this.#col.replaceChildren(this.#card);

      return;
    }

    this.#col.replaceChildren(
      ...[
        customContent("notice", branding["notice_html"]),
        this.#card,
        customContent("footer", branding["footer_html"]),
        words ? footerLinks(branding, words) : null,
      ].filter((node): node is HTMLElement => node !== null),
    );
  }

  /** The logo or the product's name above the heading, as the hosted card draws it. */
  #brand(): HTMLElement | null {
    const branding = this.#config?.branding ?? {};
    const text = (key: string): string | null => {
      const value = branding[key];

      return typeof value === "string" && value !== "" ? value : null;
    };
    const logo = branding["hosted_logo"] === "hide" ? null : text("logo_url");
    const productName = text("product_name");
    const shownName =
      branding["hosted_product_name"] === "hide" ? null : productName;
    const image = (src: string, alt: string): HTMLElement => {
      const dark = text("logo_dark_url");
      const scheme = branding["color_scheme"];
      const img = h("img", {
        src: dark && scheme === "dark" ? dark : src,
        alt,
      });

      if (!dark || scheme === "light" || scheme === "dark") {
        return img;
      }

      return h(
        "picture",
        {},
        h("source", { srcset: dark, media: "(prefers-color-scheme: dark)" }),
        img,
      );
    };
    const wordmark = (name: string) =>
      h("span", { class: "hp-wordmark" }, name);

    if (logo && branding["logo_kind"] === "icon") {
      return h(
        "div",
        { class: "hp-brand hp-brand--icon" },
        image(logo, shownName ? "" : (productName ?? "")),
        shownName ? wordmark(shownName) : null,
      );
    }

    if (logo) {
      return h("div", { class: "hp-brand" }, image(logo, productName ?? ""));
    }

    if (shownName) {
      return h("div", { class: "hp-brand" }, wordmark(shownName));
    }

    return null;
  }

  #screen(state: State): Drawn {
    switch (state.page) {
      case "login":
        return this.#login(state);
      case "register":
        return this.#register(state);
      case "verify-first":
        return this.#verifyFirst(state);
      case "verify-email":
        return this.#verifyEmail(state);
      case "forgot-password":
        return this.#forgotPassword(state);
      case "reset-password":
        return this.#resetPassword(state);
      case "mfa-challenge":
        return this.#mfaChallenge(state);
      case "mfa-enroll":
        return this.#mfaEnroll(state);
      case "mfa-enrollment-codes":
        return this.#recoveryCodes(state);
    }
  }

  // ── Shared pieces ──

  #t(key: string, vars?: Record<string, string | number>): string {
    return (this.#words as Words).get(key, vars);
  }

  #refusal(error: unknown): FormMessage {
    return (this.#words as Words).refusal(error);
  }

  #id(name: string): string {
    return `${this.#ids}${name}`;
  }

  /** A field whose typed value is kept while the screen is redrawn. */
  #field(made: Field): Field {
    const name = made.input.name;

    if (KEPT_VALUES.has(name)) {
      made.input.addEventListener("input", () => {
        this.#values.set(name, made.input.value);
      });
    }

    return made;
  }

  #value(name: string): string | undefined {
    return this.#values.get(name);
  }

  #reveal() {
    return {
      show: this.#t("authHosted.shell.show"),
      hide: this.#t("authHosted.shell.hide"),
    };
  }

  /** `<canopy-captcha>` for `flow`, when the configuration asks for one. */
  #captchaFor(flow: "login" | "signup"): HTMLElement | null {
    const config = this.#config as DirectAuthConfig;
    const required =
      flow === "login"
        ? config.require_captcha_login
        : config.require_captcha_signup;

    if (!required) {
      return null;
    }

    const element = document.createElement("canopy-captcha");

    element.className = "hp-captcha";
    element.setAttribute("publishable-key", this.#client.publishableKey);
    element.setAttribute("flow", flow);
    // The widget fetches its challenge itself, so it goes where the browser
    // reaches Canopy, which a server-held session's proxy does not forward.
    element.setAttribute("api-base", this.#client.publicBaseUrl);
    element.setAttribute(
      "aria-label",
      this.#t("authHosted.login.captchaLabel"),
    );
    this.#captcha = element;

    return element;
  }

  #captchaToken(): string | undefined {
    const captcha = this.#captcha;
    const token =
      captcha && typeof captcha.getToken === "function"
        ? captcha.getToken()
        : null;

    return token ?? undefined;
  }

  /** A field value from a submitted form. */
  #read(target: HTMLFormElement, name: string): string {
    const value = new FormData(target).get(name);

    return typeof value === "string" ? value : "";
  }

  #go(state: State): void {
    if (this.#state && this.#state.page !== state.page) {
      for (const key of [...this.#values.keys()]) {
        if (key !== "email") {
          this.#values.delete(key);
        }
      }
    }

    this.#state = state;
  }

  /**
   * Run what a control asks for, once: every button is disabled while the
   * request is out, a second press does nothing, and the screen is drawn
   * again with the answer.
   */
  #act(
    trigger: HTMLElement | null,
    task: () => Promise<void>,
    busyText?: string,
  ): void {
    if (this.#busy || this.#disposed) {
      return;
    }

    this.#busy = true;

    this.#col.querySelectorAll("button").forEach((control) => {
      control.disabled = true;
    });

    if (trigger instanceof HTMLButtonElement && busyText) {
      busyLabel(trigger, busyText);
    } else {
      trigger?.setAttribute("aria-busy", "true");
    }

    void task()
      .catch((caught: unknown) => {
        this.#state = {
          ...(this.#state as State),
          alert: this.#refusal(caught),
        };
      })
      .finally(() => {
        this.#busy = false;

        if (!this.#disposed && !this.#leaving) {
          this.#draw(true);
        }
      });
  }

  #submitter(event: SubmitEvent): HTMLElement | null {
    return event.submitter;
  }

  /** The screen a sign-in step leads to, finishing the sign-in when it is done. */
  async #afterStep(
    step: SignInStep,
    email: string | null,
    fromSignUp: boolean,
  ): Promise<State> {
    if (step.status === "signed-in") {
      if (step.recoveryCodes && step.recoveryCodes.length > 0) {
        return { page: "mfa-enrollment-codes", step };
      }

      this.#signedIn(step);

      return this.#opening("sign-in");
    }

    if (step.status === "mfa-required") {
      const factors = FACTOR_ORDER.filter(
        (factor) =>
          step.factors.includes(factor) &&
          (factor !== "webauthn" || webAuthnAvailable()),
      );

      return {
        page: "mfa-challenge",
        challengeToken: step.challengeToken,
        factors,
        active:
          factors.find((factor) => factor !== "webauthn") ??
          factors[0] ??
          "totp",
      };
    }

    if (step.status === "mfa-enrollment-required") {
      const factors = step.factors.filter(
        (factor) => factor !== "webauthn" || webAuthnAvailable(),
      );

      return {
        page: "mfa-enroll",
        enrollmentToken: step.enrollmentToken,
        factors: factors.length > 0 ? factors : step.factors,
        totp: step.totp,
        active: factors.includes("totp") ? "totp" : "webauthn",
      };
    }

    const address = step.email ?? email;

    if (!address) {
      return {
        ...this.#opening("sign-in"),
        alert: this.#refusal(null),
      };
    }

    // An unverified sign-in lands where the hosted page sends a fresh link;
    // through the Direct API that is a fresh code for the screen to take,
    // with a link beside it where the Environment's links are the customer's.
    if (!fromSignUp) {
      await this.#client.resendVerificationEmail(address);
    }

    return {
      page: "verify-first",
      email: address,
      reason: fromSignUp ? "sign_up" : "sign_in",
    };
  }

  #signedIn(step: SignedInStep): void {
    this.#values.clear();
    this.#options.onSignedIn?.(step);
    this.#root.dispatchEvent(
      new CustomEvent(SIGNED_IN_EVENT, {
        bubbles: true,
        composed: true,
        detail: step,
      }),
    );
  }

  /** The opening screen for signing in or signing up. */
  #opening(screen: "sign-in" | "sign-up"): State {
    const config = this.#config as DirectAuthConfig;
    const passwordless = !config.password_login_enabled;

    if (screen === "sign-up") {
      if (!config.allow_self_signup) {
        return { page: "register", unavailable: true };
      }

      if (passwordless && config.email_otp_login_enabled) {
        return { page: "login", view: "code", signupView: true };
      }

      if (!passwordless) {
        return { page: "register" };
      }
    }

    return { page: "login", view: this.#openingView() };
  }

  /** The way in the sign-in screen opens on, as the hosted page picks it. */
  #openingView(): LoginView {
    const config = this.#config as DirectAuthConfig;

    if (config.password_login_enabled) {
      return "password";
    }

    if (config.email_otp_login_enabled) {
      return "code";
    }

    if (
      !config.sso_login_enabled &&
      (config.social_providers.length > 0 || config.passkey_login_enabled)
    ) {
      return "providers";
    }

    return "sso";
  }

  #returnUrl(): string {
    return this.#options.returnUrl ?? `${location.origin}${location.pathname}`;
  }

  /** Take an emailed link's token out of the page's address once it is spent. */
  #forgetToken(): void {
    const url = new URL(location.href);

    if (!url.searchParams.has("token")) {
      return;
    }

    url.searchParams.delete("token");
    history.replaceState(history.state, "", url.toString());
  }

  // ── Sign in ──

  #login(state: State & { page: "login" }): Drawn {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.login.${key}`, vars);
    const passwordless = !config.password_login_enabled;
    const passwordlessSignup = passwordless && state.signupView === true;
    const nothing =
      passwordless &&
      !config.email_otp_login_enabled &&
      !config.passkey_login_enabled &&
      !config.sso_login_enabled &&
      config.social_providers.length === 0;
    const view = state.view;
    const goTo = (next: State & { page: "login" }) => () => {
      this.#go(next);
      this.#draw(true);
    };

    const codeLink = config.email_otp_login_enabled
      ? textLink(tx("signInWithCode"), goTo({ page: "login", view: "code" }), {
          attributes: { "data-hp-way": "email_otp" },
        })
      : null;
    const passwordLink = passwordless
      ? null
      : textLink(
          tx("usePasswordInstead"),
          goTo({ page: "login", view: "password" }),
          { attributes: { "data-hp-way": "password" } },
        );
    const ssoLink = config.sso_login_enabled
      ? textLink(tx("signInWithSso"), goTo({ page: "login", view: "sso" }), {
          attributes: { "data-hp-way": "sso" },
        })
      : null;

    const otherWays = (others: (HTMLElement | null)[], or: boolean) => {
      const present = others.filter((other): other is HTMLElement => !!other);

      if (present.length === 0) {
        return null;
      }

      return h(
        "div",
        { class: "hp-body", "data-hp-ways": true },
        or ? divider(tx("or"), { "data-hp-or": true }) : null,
        links(...present),
      );
    };

    const signupFootnote = !config.allow_self_signup
      ? null
      : body(
          state.signupView
            ? footnote(
                tx("haveAccount"),
                textLink(tx("signInLink"), () => {
                  this.#go(this.#opening("sign-in"));
                  this.#draw(true);
                }),
              )
            : footnote(
                tx("noAccount"),
                textLink(tx("createAccount"), () => {
                  this.#go(this.#opening("sign-up"));
                  this.#draw(true);
                }),
              ),
        );

    let focus: HTMLElement | undefined;
    let viewNodes: (HTMLElement | null)[];

    if (view === "password") {
      const email = this.#field(
        field({
          id: this.#id("email"),
          name: "email",
          label: tx("emailLabel"),
          type: "email",
          value: this.#value("email"),
          autocomplete: config.passkey_login_enabled
            ? "username webauthn"
            : "username",
        }),
      );
      const password = field({
        id: this.#id("password"),
        name: "password",
        label: tx("passwordLabel"),
        type: "password",
        autocomplete: "current-password",
        reveal: this.#reveal(),
        under: textLink(tx("forgotPassword"), () => {
          this.#go({ page: "forgot-password" });
          this.#draw(true);
        }),
      });

      focus = this.#value("email") ? password.input : email.input;
      viewNodes = [
        form(
          [
            email.element,
            password.element,
            this.#captchaFor("login"),
            button(tx("signInButton")),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const address = this.#read(target, "email");

            this.#values.set("email", address);
            this.#act(this.#submitter(event), async () => {
              try {
                const step = await this.#client.signInWithPassword({
                  email: address,
                  password: this.#read(target, "password"),
                  ...this.#withCaptcha(),
                });

                this.#go(await this.#afterStep(step, address, false));
              } catch (caught) {
                this.#go(this.#loginRefused(caught, address, "password"));
              }
            });
          },
          { id: this.#id("password-form"), "data-hp-way": "password" },
        ),
        otherWays([codeLink, ssoLink], true),
        signupFootnote,
      ];
    } else if (view === "code") {
      ({ nodes: viewNodes, focus } = this.#codeView(
        state,
        otherWays([passwordLink, ssoLink], false),
        signupFootnote,
      ));
    } else if (view === "sso") {
      ({ nodes: viewNodes, focus } = this.#ssoView(state));
    } else {
      viewNodes = [signupFootnote];
    }

    // The provider buttons show on the view the form opens on, not on a step
    // the person chose from it or one a form led to.
    const opensOnProviders =
      (config.social_providers.length > 0 || config.passkey_login_enabled) &&
      view === this.#openingView() &&
      !state.otpSent &&
      state.ssoEmail === undefined &&
      state.ssoRecoveryOpen !== true;
    const providers = opensOnProviders
      ? this.#providerButtons(passwordlessSignup)
      : null;
    const bodyNodes = nothing
      ? []
      : providers && view !== "providers"
        ? [
            providers,
            h(
              "div",
              { class: "hp-body", "data-hp-or": true },
              divider(tx("or")),
            ),
            ...viewNodes,
          ]
        : [providers, ...viewNodes];

    return {
      heading: passwordlessSignup ? tx("signupHeading") : tx("signInHeading"),
      subtitle: passwordlessSignup
        ? tx("signupSubtitle")
        : tx("signInSubtitle"),
      alert: nothing
        ? { tone: "error", text: tx("unavailable") }
        : (state.alert ??
          (state.otpSent
            ? { tone: "success", text: tx("codeSent") }
            : undefined)),
      body: bodyNodes,
      focus,
    };
  }

  #withCaptcha(): { captchaToken?: string } {
    const token = this.#captchaToken();

    return token ? { captchaToken: token } : {};
  }

  /**
   * The sign-in screen after a refusal: on the SSO step with the address
   * when its organization requires single sign-on, else where it was with
   * the refusal's sentence.
   */
  #loginRefused(
    caught: unknown,
    email: string,
    view: LoginView,
  ): State & { page: "login" } {
    if (codeOf(caught) === "organization.sso_required") {
      return { page: "login", view: "sso", ssoEmail: email };
    }

    return { page: "login", view, alert: this.#refusal(caught) };
  }

  #codeView(
    state: State & { page: "login" },
    others: HTMLElement | null,
    signupFootnote: HTMLElement | null,
  ): { nodes: (HTMLElement | null)[]; focus: HTMLElement } {
    const tx = (key: string) => this.#t(`authHosted.login.${key}`);
    const address = this.#value("email") ?? "";

    const start = (
      target: HTMLFormElement | null,
      trigger: HTMLElement | null,
    ) => {
      const email = target ? this.#read(target, "email") : address;

      this.#values.set("email", email);
      this.#act(trigger, async () => {
        try {
          await this.#client.requestEmailCode({
            email,
            ...this.#withCaptcha(),
          });
          this.#go({ ...state, otpSent: true, alert: undefined });
        } catch (caught) {
          this.#go(this.#loginRefused(caught, email, "code"));
        }
      });
    };

    if (state.otpSent) {
      const email = field({
        id: this.#id("otp-email"),
        name: "email",
        label: tx("emailLabel"),
        type: "email",
        value: address,
        readonly: true,
      });
      const code = codeField({
        id: this.#id("otp-code"),
        name: "code",
        label: tx("signInCodeLabel"),
        hint: tx("signInCodeHint"),
        maxlength: 6,
      });

      return {
        focus: code.input,
        nodes: [
          form(
            [email.element, code.element, button(tx("verifyAndSignIn"))],
            (event) => {
              const target = event.currentTarget as HTMLFormElement;

              this.#act(this.#submitter(event), async () => {
                try {
                  const step = await this.#client.signInWithEmailCode({
                    email: address,
                    code: this.#read(target, "code"),
                  });

                  this.#go(await this.#afterStep(step, address, false));
                } catch (caught) {
                  const next = this.#loginRefused(caught, address, "code");

                  this.#go(
                    next.view === "code" ? { ...next, otpSent: true } : next,
                  );
                }
              });
            },
          ),
          form(
            [
              this.#captchaFor("login"),
              button(tx("resendCode"), { variant: "secondary" }),
            ],
            (event) => start(null, this.#submitter(event)),
          ),
          body(
            links(
              textLink(tx("useDifferentEmail"), () => {
                this.#go({
                  page: "login",
                  view: "code",
                  signupView: state.signupView === true,
                });
                this.#draw(true);
              }),
            ),
          ),
        ],
      };
    }

    const email = this.#field(
      field({
        id: this.#id("otp-email"),
        name: "email",
        label: tx("emailLabel"),
        type: "email",
        value: address,
        autocomplete: (this.#config as DirectAuthConfig).passkey_login_enabled
          ? "username webauthn"
          : "username",
      }),
    );

    return {
      focus: email.input,
      nodes: [
        form(
          [
            email.element,
            this.#captchaFor("login"),
            button(tx("emailMeACode")),
          ],
          (event) =>
            start(
              event.currentTarget as HTMLFormElement,
              this.#submitter(event),
            ),
          { id: this.#id("code-form"), "data-hp-way": "email_otp" },
        ),
        others,
        signupFootnote,
      ],
    };
  }

  #ssoView(state: State & { page: "login" }): {
    nodes: (HTMLElement | null)[];
    focus: HTMLElement;
  } {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string) => this.#t(`authHosted.login.${key}`);
    const required = state.ssoEmail !== undefined;
    const address = state.ssoEmail ?? this.#value("email") ?? "";
    const hasOtherWays =
      config.password_login_enabled || config.email_otp_login_enabled;
    const notFound = state.ssoNotFound
      ? (this.#words as Words).getOr(
          required
            ? "authHosted.login.ssoRequiredUnavailable"
            : "authHosted.login.ssoNotSetUp",
          "authHosted.login.ssoNotSetUp",
        )
      : undefined;
    const email = this.#field(
      field({
        id: this.#id("sso-email"),
        name: "email",
        label: tx("workEmailLabel"),
        type: "email",
        value: address,
        placeholder: tx("workEmailPlaceholder"),
        autocomplete: "username",
        error: notFound,
        after: !notFound && required ? tx("ssoRequiredHint") : undefined,
      }),
    );
    const recoveryEmail = this.#field(
      field({
        id: this.#id("sso-recovery-email"),
        name: "email",
        label: tx("emailLabel"),
        type: "email",
        value: address,
        autocomplete: "username",
      }),
    );
    const recoveryCode = codeField({
      id: this.#id("sso-recovery-code"),
      name: "code",
      label: tx("ssoRecoveryCodeLabel"),
      alphanumeric: true,
    });
    const recovery = h(
      "details",
      {
        class: "hp-other-factor hp-other-factor--centered",
        open: state.ssoRecoveryOpen === true,
      },
      h("summary", {}, tx("ssoRecoveryToggle")),
      form(
        [
          paragraph(tx("ssoRecoveryHint")),
          recoveryEmail.element,
          recoveryCode.element,
          button(tx("ssoRecoverySubmit")),
        ],
        (event) => {
          const target = event.currentTarget as HTMLFormElement;
          const recoveryAddress = this.#read(target, "email");

          this.#values.set("email", recoveryAddress);
          this.#act(this.#submitter(event), async () => {
            try {
              const step = await this.#client.signInWithSsoRecoveryCode({
                email: recoveryAddress,
                code: this.#read(target, "code"),
              });

              this.#go(await this.#afterStep(step, recoveryAddress, false));
            } catch (caught) {
              this.#go({
                ...state,
                ssoNotFound: false,
                ssoRecoveryOpen: true,
                alert: this.#refusal(caught),
              });
            }
          });
        },
      ),
    );

    return {
      focus: state.ssoRecoveryOpen ? recoveryCode.input : email.input,
      nodes: [
        form(
          [email.element, button(tx("continueWithSso"))],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const typed = this.#read(target, "email");

            this.#values.set("email", typed);
            this.#act(
              this.#submitter(event),
              async () => {
                try {
                  const route = await this.#client.resolveSso(typed);

                  if (
                    route.sso_available &&
                    route.connection_id &&
                    route.type
                  ) {
                    this.#leaving = true;
                    this.#client.signInWithSso({
                      connectionId: route.connection_id,
                      type: route.type,
                      returnUrl: this.#returnUrl(),
                    });

                    return;
                  }

                  this.#go({ ...state, ssoNotFound: true, alert: undefined });
                } catch (caught) {
                  this.#go({
                    ...state,
                    ssoNotFound: false,
                    alert: this.#refusal(caught),
                  });
                }
              },
              tx("checkingEmail"),
            );
          },
          { id: this.#id("sso-form"), "data-hp-way": "sso" },
        ),
        body(
          recovery,
          links(
            hasOtherWays && !required
              ? textLink(tx("useAnotherWay"), () => {
                  this.#go(this.#opening("sign-in"));
                  this.#draw(true);
                })
              : null,
            required
              ? textLink(tx("useDifferentEmail"), () => {
                  this.#values.delete("email");
                  this.#go(this.#opening("sign-in"));
                  this.#draw(true);
                })
              : null,
          ),
        ),
      ],
    };
  }

  /** The passkey and social provider buttons the opening view leads with. */
  #providerButtons(passwordlessSignup: boolean): HTMLElement | null {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.login.${key}`, vars);
    const items: HTMLElement[] = [];

    // A first passkey is added after signing in another way, so signing up
    // offers none.
    if (
      config.passkey_login_enabled &&
      !passwordlessSignup &&
      webAuthnAvailable()
    ) {
      const trigger = h(
        "button",
        {
          type: "button",
          id: this.#id("passkey-button"),
          class: "hp-button hp-button--secondary hp-button--social",
        },
        h("span", { class: "hp-button__mark" }, icon("key")),
        h("span", { class: "hp-button__label" }, tx("signInWithPasskey")),
      );

      trigger.addEventListener("click", () => {
        this.#act(trigger, async () => {
          try {
            const step = await this.#client.signInWithPasskey();

            this.#go(await this.#afterStep(step, null, false));
          } catch (caught) {
            const code = codeOf(caught);

            this.#go({
              page: "login",
              view: this.#openingView(),
              alert:
                code === "auth.invalid_credentials" ||
                code === "passkey_cancelled"
                  ? {
                      tone: "error",
                      text: this.#t("authHosted.refusals.passkeyFailed"),
                    }
                  : this.#refusal(caught),
            });
          }
        });
      });
      items.push(
        h(
          "form",
          {
            class: "hp-social__item",
            id: this.#id("passkey-form"),
            "data-provider": "passkey",
            "data-hp-way": "passkey",
          },
          trigger,
        ),
      );
    }

    for (const provider of config.social_providers) {
      const item = form(
        [
          h(
            "button",
            {
              type: "submit",
              class: "hp-button hp-button--secondary hp-button--social",
            },
            h(
              "span",
              { class: "hp-button__mark" },
              providerMark(provider.kind),
            ),
            h(
              "span",
              { class: "hp-button__label" },
              tx("continueWithProvider", { name: provider.display_name }),
            ),
          ),
        ],
        (event) => {
          this.#act(this.#submitter(event), () => {
            this.#leaving = true;
            this.#client.signInWithSocial(provider.slug, {
              returnUrl: this.#returnUrl(),
            });

            return Promise.resolve();
          });
        },
        {
          "data-provider": provider.slug,
          "data-hp-way":
            provider.kind === "oidc" ? `oidc:${provider.slug}` : provider.kind,
        },
      );

      item.className = "hp-social__item";
      items.push(item);
    }

    if (items.length === 0) {
      return null;
    }

    return h(
      "div",
      {
        class: "hp-body hp-social",
        role: "group",
        "aria-label": tx("socialGroupLabel"),
        "data-hp-ways": true,
      },
      ...items,
    );
  }

  // ── Sign up ──

  #register(state: State & { page: "register" }): Drawn {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.register.${key}`, vars);
    const backToSignIn = () => {
      this.#go(this.#opening("sign-in"));
      this.#draw(true);
    };

    if (state.unavailable) {
      return {
        heading: tx("heading"),
        subtitle: tx("subtitle"),
        alert: { tone: "error", text: tx("unavailable") },
        body: [
          body(
            links(textLink(tx("backToSignIn"), backToSignIn, { back: true })),
          ),
        ],
      };
    }

    const optional = this.#t("authHosted.common.optional");
    const firstName = this.#field(
      field({
        id: this.#id("first_name"),
        name: "first_name",
        label: tx("firstNameLabel"),
        value: this.#value("first_name"),
        optional,
        autocomplete: "given-name",
      }),
    );
    const lastName = this.#field(
      field({
        id: this.#id("last_name"),
        name: "last_name",
        label: tx("lastNameLabel"),
        value: this.#value("last_name"),
        optional,
        autocomplete: "family-name",
      }),
    );
    const email = this.#field(
      field({
        id: this.#id("email"),
        name: "email",
        label: tx("emailLabel"),
        type: "email",
        value: this.#value("email"),
        autocomplete: "email",
      }),
    );
    const password = field({
      id: this.#id("password"),
      name: "password",
      label: tx("passwordLabel"),
      type: "password",
      autocomplete: "new-password",
      after: tx("policyHint", {
        min: config.password_policy.min_length,
        max: config.password_policy.max_length,
      }),
      reveal: this.#reveal(),
    });
    const providers =
      config.social_providers.length > 0 ? this.#providerButtons(true) : null;

    return {
      heading: tx("heading"),
      subtitle: tx("subtitle"),
      alert: state.alert,
      focus: email.input,
      body: [
        providers,
        providers ? body(divider(this.#t("authHosted.login.or"))) : null,
        form(
          [
            firstName.element,
            lastName.element,
            email.element,
            password.element,
            this.#captchaFor("signup"),
            button(tx("createAccountButton")),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const address = this.#read(target, "email");
            const first = this.#read(target, "first_name");
            const last = this.#read(target, "last_name");

            this.#act(this.#submitter(event), async () => {
              try {
                const step = await this.#client.signUp({
                  email: address,
                  password: this.#read(target, "password"),
                  ...(first ? { firstName: first } : {}),
                  ...(last ? { lastName: last } : {}),
                  ...this.#withCaptcha(),
                });

                this.#go(await this.#afterStep(step, address, true));
              } catch (caught) {
                this.#go({ page: "register", alert: this.#refusal(caught) });
              }
            });
          },
        ),
        body(
          footnote(tx("haveAccount"), textLink(tx("signInLink"), backToSignIn)),
        ),
      ],
    };
  }

  // ── Email verification ──

  /**
   * "Check your email", for an address waiting to be verified. The Direct
   * API emails a six-digit code, and beside it a link to the customer's
   * site when the Environment's auth links point there, so the screen says
   * which the email holds and takes the code: verified, the person is sent
   * back to sign in with their address filled in.
   */
  #verifyFirst(state: State & { page: "verify-first" }): Drawn {
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.formVerify.${key}`, vars);
    const withLink = Boolean(
      (this.#config as DirectAuthConfig).auth_links_base_url,
    );
    const code = codeField({
      id: this.#id("verify-code"),
      name: "code",
      label: tx("codeLabel"),
      maxlength: 6,
    });

    return {
      heading: tx(
        state.reason === "sign_up" ? "signUpHeading" : "signInHeading",
      ),
      subtitle: tx(withLink ? "codeAndLinkBody" : "codeBody", {
        email: state.email,
      }),
      alert: state.alert,
      focus: code.input,
      body: [
        form([code.element, button(tx("verify"))], (event) => {
          const target = event.currentTarget as HTMLFormElement;

          this.#act(this.#submitter(event), async () => {
            try {
              await this.#client.verifyEmailCode({
                email: state.email,
                code: this.#read(target, "code"),
              });
              this.#values.set("email", state.email);
              this.#go({
                page: "login",
                view: this.#openingView(),
                alert: {
                  tone: "success",
                  text: this.#t("authHosted.verifyEmail.success"),
                },
              });
            } catch (caught) {
              this.#go({
                ...state,
                alert:
                  codeOf(caught) === "auth.verification_code_invalid"
                    ? { tone: "error", text: tx("codeInvalid") }
                    : this.#refusal(caught),
              });
            }
          });
        }),
        form([button(tx("resend"), { variant: "secondary" })], (event) => {
          this.#act(this.#submitter(event), async () => {
            try {
              await this.#client.resendVerificationEmail(state.email);
              this.#go({
                ...state,
                alert: {
                  tone: "success",
                  text: `${tx(withLink ? "codeAndLinkResent" : "codeResent", { email: state.email })} ${this.#t("authHosted.deliveryTip")}`,
                },
              });
            } catch (caught) {
              this.#go({ ...state, alert: this.#refusal(caught) });
            }
          });
        }),
        body(
          links(
            textLink(
              this.#t("authHosted.common.back"),
              () => {
                this.#go(this.#opening("sign-in"));
                this.#draw(true);
              },
              { back: true },
            ),
          ),
        ),
      ],
    };
  }

  #verifyEmail(state: State & { page: "verify-email" }): Drawn {
    const tx = (key: string) => this.#t(`authHosted.verifyEmail.${key}`);
    const signIn = body(
      links(
        textLink(this.#t("authHosted.common.signIn"), () => {
          this.#go(this.#opening("sign-in"));
          this.#draw(true);
        }),
      ),
    );

    if (state.outcome === "verified" || state.outcome === "already") {
      return {
        heading: tx(
          state.outcome === "already" ? "alreadyVerifiedTitle" : "successTitle",
        ),
        alert: { tone: "success", text: tx("success") },
        body: [signIn],
      };
    }

    if (state.outcome) {
      return {
        heading: tx(`refused.${state.outcome}.title`),
        subtitle: tx(`refused.${state.outcome}.body`),
        mark: { icon: REFUSAL_ICONS[state.outcome], tone: "quiet" },
        body: [signIn],
      };
    }

    const verify = button(tx("verify"));

    // A button rather than verifying on arrival, as the hosted page does, so
    // a mail scanner that opens the link does not spend it.
    return {
      heading: tx("title"),
      subtitle: tx("body"),
      mark: { icon: "mail" },
      alert: state.alert,
      focus: verify,
      body: [
        form([verify], (event) => {
          this.#act(this.#submitter(event), async () => {
            try {
              await this.#client.verifyEmail(state.token);
              this.#go({ ...state, outcome: "verified", alert: undefined });
              this.#forgetToken();
            } catch (caught) {
              const code = codeOf(caught) ?? "";
              const refusal = VERIFY_REFUSALS[code];

              if (code === "auth.email_already_verified" || refusal) {
                this.#go({
                  ...state,
                  outcome: refusal ?? "already",
                  alert: undefined,
                });
                this.#forgetToken();

                return;
              }

              this.#go({ ...state, alert: this.#refusal(caught) });
            }
          });
        }),
      ],
    };
  }

  // ── Password reset ──

  #forgotPassword(state: State & { page: "forgot-password" }): Drawn {
    const tx = (key: string) => this.#t(`authHosted.forgotPassword.${key}`);
    const email = this.#field(
      field({
        id: this.#id("email"),
        name: "email",
        label: tx("emailLabel"),
        type: "email",
        value: this.#value("email"),
        autocomplete: "email",
      }),
    );

    return {
      heading: tx("title"),
      subtitle: tx("subtitle"),
      alert: state.alert,
      focus: email.input,
      body: [
        form([email.element, button(tx("submit"))], (event) => {
          const address = this.#read(
            event.currentTarget as HTMLFormElement,
            "email",
          );

          this.#act(this.#submitter(event), async () => {
            try {
              await this.#client.requestPasswordReset(address);
              this.#values.delete("email");
              this.#go({
                page: "forgot-password",
                alert: {
                  tone: "success",
                  text: `${tx("sent")} ${this.#t("authHosted.deliveryTip")}`,
                },
              });
            } catch (caught) {
              this.#values.set("email", address);
              this.#go({
                page: "forgot-password",
                alert: this.#refusal(caught),
              });
            }
          });
        }),
        body(
          links(
            textLink(
              this.#t("authHosted.common.back"),
              () => {
                this.#go(this.#opening("sign-in"));
                this.#draw(true);
              },
              { back: true },
            ),
          ),
        ),
      ],
    };
  }

  #resetPassword(state: State & { page: "reset-password" }): Drawn {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.resetPassword.${key}`, vars);
    const toSignIn = (label: string, back: boolean) =>
      body(
        links(
          textLink(
            label,
            () => {
              this.#go(this.#opening("sign-in"));
              this.#draw(true);
            },
            { back },
          ),
        ),
      );

    if (state.outcome === "updated") {
      return {
        heading: tx("successTitle"),
        alert: { tone: "success", text: tx("success") },
        body: [toSignIn(this.#t("authHosted.common.signIn"), false)],
      };
    }

    if (state.outcome) {
      return {
        heading: tx(`refused.${state.outcome}.title`),
        subtitle: tx(`refused.${state.outcome}.body`),
        mark: { icon: REFUSAL_ICONS[state.outcome], tone: "quiet" },
        body: [
          body(
            links(
              textLink(tx("requestNewLink"), () => {
                this.#go({ page: "forgot-password" });
                this.#draw(true);
              }),
            ),
          ),
        ],
      };
    }

    const password = field({
      id: this.#id("password"),
      name: "password",
      label: tx("passwordLabel"),
      type: "password",
      autocomplete: "new-password",
      error:
        state.errorField === "password" ? tx("chooseDifferent") : undefined,
      reveal: this.#reveal(),
    });
    const confirm = field({
      id: this.#id("confirm_password"),
      name: "confirm_password",
      label: tx("confirmLabel"),
      type: "password",
      autocomplete: "new-password",
      error:
        state.errorField === "confirm_password"
          ? tx("enterSameTwice")
          : undefined,
      after: tx("policyHint", {
        min: config.password_policy.min_length,
        max: config.password_policy.max_length,
      }),
      reveal: this.#reveal(),
    });

    return {
      heading: tx("title"),
      subtitle: tx("subtitle"),
      alert: state.alert,
      focus:
        state.errorField === "confirm_password"
          ? confirm.input
          : password.input,
      body: [
        form(
          [password.element, confirm.element, button(tx("submit"))],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const chosen = this.#read(target, "password");

            if (chosen !== this.#read(target, "confirm_password")) {
              this.#go({
                page: "reset-password",
                token: state.token,
                errorField: "confirm_password",
                alert: { tone: "error", text: tx("mismatch") },
              });
              this.#draw(true);

              return;
            }

            this.#act(this.#submitter(event), async () => {
              try {
                await this.#client.resetPassword({
                  token: state.token,
                  password: chosen,
                });
                this.#go({
                  page: "reset-password",
                  token: state.token,
                  outcome: "updated",
                });
                this.#forgetToken();
              } catch (caught) {
                const code = codeOf(caught) ?? "";
                const refusal = RESET_REFUSALS[code];

                if (refusal) {
                  this.#go({
                    page: "reset-password",
                    token: state.token,
                    outcome: refusal,
                  });
                  this.#forgetToken();

                  return;
                }

                this.#go({
                  page: "reset-password",
                  token: state.token,
                  alert: this.#refusal(caught),
                  ...(code === "auth.password_breached"
                    ? { errorField: "password" as const }
                    : {}),
                });
              }
            });
          },
        ),
        toSignIn(this.#t("authHosted.common.back"), true),
      ],
    };
  }

  // ── Second factor ──

  #mfaChallenge(state: State & { page: "mfa-challenge" }): Drawn {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.mfaChallenge.${key}`, vars);
    const back = () => {
      this.#go(this.#opening("sign-in"));
      this.#draw(true);
    };

    if (state.ended) {
      return {
        heading: tx("title"),
        subtitle: tx("subtitle"),
        alert: state.alert,
        body: [
          body(
            links(
              textLink(this.#t("authHosted.common.back"), back, { back: true }),
            ),
          ),
        ],
      };
    }

    const ended = (caught: unknown): State | null => {
      const code = codeOf(caught);

      if (code === "mfa.challenge_locked") {
        return {
          ...state,
          ended: true,
          alert: { tone: "error", text: tx("locked") },
        };
      }

      if (code === "mfa.challenge_invalid") {
        return {
          ...state,
          ended: true,
          alert: {
            tone: "error",
            text: (this.#words as Words).getOr(
              "authHosted.mfaChallenge.expired",
              "authHosted.common.genericError",
            ),
          },
        };
      }

      return null;
    };
    const remember = (factor: MfaFactor) =>
      config.mfa_trusted_device_days > 0
        ? checkbox(
            tx("rememberDeviceLabel", { days: config.mfa_trusted_device_days }),
            {
              id: this.#id(`remember_device-${factor}`),
              name: "remember_device",
            },
          ).element
        : null;
    let focus: HTMLElement | undefined;

    const verifyCode =
      (factor: "totp" | "recovery_code" | "email_otp") =>
      (event: SubmitEvent) => {
        const target = event.currentTarget as HTMLFormElement;

        this.#act(this.#submitter(event), async () => {
          try {
            const step = await this.#client.verifyMfaCode({
              challengeToken: state.challengeToken,
              factor,
              code: this.#read(target, "code"),
              rememberDevice: this.#read(target, "remember_device") === "true",
            });

            this.#go(await this.#afterStep(step, null, false));
          } catch (caught) {
            this.#go(
              ended(caught) ?? {
                ...state,
                active: factor,
                fieldError: true,
                alert: this.#refusal(caught),
              },
            );
          }
        });
      };

    const codePanel = (factor: "totp" | "recovery_code") => {
      const isTotp = factor === "totp";
      const code = codeField({
        id: this.#id(`code-${factor}`),
        name: "code",
        label: isTotp ? tx("totpLabel") : tx("recoveryLabel"),
        hint: isTotp ? tx("totpHint") : tx("recoveryHint"),
        alphanumeric: !isTotp,
        maxlength: isTotp ? 6 : 19,
        error:
          state.fieldError && state.active === factor
            ? tx("checkCode")
            : undefined,
      });

      if (state.active === factor) {
        focus = code.input;
      }

      return form(
        [code.element, remember(factor), button(tx("verify"))],
        verifyCode(factor),
      );
    };

    const emailPanel = (): HTMLElement => {
      const send = (trigger: HTMLElement | null) => {
        this.#act(trigger, async () => {
          try {
            await this.#client.sendMfaEmailCode(state.challengeToken);
            this.#go({
              ...state,
              active: "email_otp",
              emailOtpSent: true,
              fieldError: false,
              alert: undefined,
            });
          } catch (caught) {
            this.#go(
              ended(caught) ?? {
                ...state,
                active: "email_otp",
                alert: this.#refusal(caught),
              },
            );
          }
        });
      };

      if (!state.emailOtpSent) {
        const sendButton = button(tx("emailOtpSend"));

        if (state.active === "email_otp") {
          focus = sendButton;
        }

        return form([paragraph(tx("emailOtpSendHint")), sendButton], (event) =>
          send(this.#submitter(event)),
        );
      }

      const code = codeField({
        id: this.#id("code-email_otp"),
        name: "code",
        label: tx("emailOtpLabel"),
        hint: tx("emailOtpSentHint"),
        maxlength: 8,
        error:
          state.fieldError && state.active === "email_otp"
            ? tx("checkCode")
            : undefined,
      });

      if (state.active === "email_otp") {
        focus = code.input;
      }

      return h(
        "div",
        {},
        form(
          [code.element, remember("email_otp"), button(tx("verify"))],
          verifyCode("email_otp"),
        ),
        form(
          [button(tx("emailOtpResend"), { variant: "secondary" })],
          (event) => send(this.#submitter(event)),
        ),
      );
    };

    const webauthnPanel = (): HTMLElement => {
      const rememberBox = remember("webauthn");
      const trigger = button(tx("webauthnCta"), { type: "button" });

      if (state.active === "webauthn") {
        focus = trigger;
      }

      trigger.addEventListener("click", () => {
        const checked = rememberBox?.querySelector("input")?.checked === true;

        this.#act(
          trigger,
          async () => {
            try {
              const step = await this.#client.verifyMfaWebAuthn({
                challengeToken: state.challengeToken,
                rememberDevice: checked,
              });

              this.#go(await this.#afterStep(step, null, false));
            } catch (caught) {
              this.#go(
                ended(caught) ?? {
                  ...state,
                  active: "webauthn",
                  webauthnFailed: true,
                  alert: undefined,
                },
              );
            }
          },
          tx("webauthnWaiting"),
        );
      });

      return h(
        "div",
        { class: "hp-body", "data-hp-webauthn": true },
        paragraph(tx("webauthnHint")),
        state.webauthnFailed
          ? h("div", {}, alert("error", tx("webauthnError")))
          : null,
        rememberBox,
        trigger,
      );
    };

    const panels = state.factors.map((factor) => {
      const panel =
        factor === "webauthn"
          ? webauthnPanel()
          : factor === "email_otp"
            ? emailPanel()
            : codePanel(factor);
      const section = h("section", { "data-hp-panel": factor }, panel);

      section.hidden = factor !== state.active;

      return section;
    });
    const rows = methodRows(
      tx("tabsLabel"),
      state.factors.map((factor) => ({
        factor,
        icon: FACTOR_ICONS[factor],
        title: tx(`methods.${factor}.title`),
        detail: tx(`methods.${factor}.detail`),
        selected: factor === state.active,
      })),
      (factor) => {
        this.#go({
          ...state,
          active: factor as MfaFactor,
          fieldError: false,
          webauthnFailed: false,
          alert: undefined,
        });
        this.#draw(false);
        this.#col
          .querySelector<HTMLElement>(`[data-factor="${factor}"]`)
          ?.focus();
      },
    );

    return {
      heading: tx("title"),
      subtitle: tx("subtitle"),
      alert: state.alert,
      focus,
      body: [h("div", { class: "hp-body" }, ...panels, rows)],
    };
  }

  #mfaEnroll(state: State & { page: "mfa-enroll" }): Drawn {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string) => this.#t(`authHosted.mfaEnroll.${key}`);

    if (state.expired) {
      return {
        heading: tx("title"),
        subtitle: tx("subtitle"),
        alert: { tone: "error", text: tx("expired") },
        body: [
          body(
            links(
              textLink(
                this.#t("authHosted.common.back"),
                () => {
                  this.#go(this.#opening("sign-in"));
                  this.#draw(true);
                },
                { back: true },
              ),
            ),
          ),
        ],
      };
    }

    const refused = (caught: unknown, webauthn: boolean): State =>
      codeOf(caught) === "mfa.enrollment_token_invalid"
        ? { ...state, expired: true }
        : webauthn
          ? { ...state, webauthnFailed: true, alert: undefined }
          : { ...state, alert: this.#refusal(caught) };
    const totpOffered = state.factors.includes("totp") && state.totp !== null;
    const keyOffered = state.factors.includes("webauthn");
    const keyUsable = keyOffered && webAuthnAvailable();
    let focus: HTMLElement | undefined;
    const panels: HTMLElement[] = [];

    if (totpOffered && state.totp) {
      const totp = state.totp;
      const label = this.#field(
        field({
          id: this.#id("label"),
          name: "label",
          label: tx("nameLabel"),
          value: this.#value("label") ?? tx("totpDefaultName"),
          maxlength: 80,
        }),
      );
      const code = codeField({
        id: this.#id("code"),
        name: "code",
        label: tx("codeLabel"),
        maxlength: 6,
      });

      if (state.active === "totp") {
        focus = code.input;
      }

      const section = h(
        "section",
        { "data-hp-panel": "totp" },
        form(
          [
            group(
              step(1, tx("scanStep")),
              paragraph(tx("scanBody")),
              totp.otpauthUri
                ? qrBlock(qrSvg(totp.otpauthUri), tx("qrLabel"))
                : null,
              totp.manualEntryKey
                ? h(
                    "div",
                    {},
                    h("p", { class: "hp-label" }, tx("manualKey")),
                    copyBox(this.#id("manual-key"), totp.manualEntryKey, {
                      copy: this.#t("authHosted.shell.copy"),
                      copied: this.#t("authHosted.shell.copied"),
                    }),
                  )
                : null,
            ),
            group(
              step(2, tx("verifyStep")),
              label.element,
              code.element,
              button(tx("verifyAndContinue")),
            ),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const name = this.#read(target, "label");

            this.#act(this.#submitter(event), async () => {
              try {
                const step = await this.#client.enrollTotp({
                  enrollmentToken: state.enrollmentToken,
                  code: this.#read(target, "code"),
                  ...(name ? { label: name } : {}),
                });

                this.#go(await this.#afterStep(step, null, false));
              } catch (caught) {
                this.#go(refused(caught, false));
              }
            });
          },
        ),
      );

      section.hidden = state.active !== "totp";
      panels.push(section);
    }

    if (keyOffered && !keyUsable && !totpOffered) {
      panels.push(h("div", {}, alert("error", tx("webauthnUnsupported"))));
    }

    if (keyUsable) {
      const label = field({
        id: this.#id("webauthn-label"),
        name: "label",
        label: tx("nameLabel"),
        value: tx("webauthnDefaultName"),
        maxlength: 80,
      });
      const trigger = button(tx("webauthnCta"), { type: "button" });

      if (state.active === "webauthn") {
        focus = trigger;
      }

      trigger.addEventListener("click", () => {
        const name = label.input.value || label.input.defaultValue;

        this.#act(
          trigger,
          async () => {
            try {
              const step = await this.#client.enrollWebAuthn({
                enrollmentToken: state.enrollmentToken,
                ...(name ? { label: name } : {}),
              });

              this.#go(await this.#afterStep(step, null, false));
            } catch (caught) {
              this.#go(refused(caught, true));
            }
          },
          tx("webauthnWaiting"),
        );
      });

      const section = h(
        "section",
        { "data-hp-panel": "webauthn" },
        h(
          "div",
          { class: "hp-body", "data-hp-webauthn": true },
          paragraph(tx("webauthnBody")),
          config.passkey_login_enabled
            ? paragraph(tx("webauthnSignsIn"))
            : null,
          label.element,
          state.webauthnFailed
            ? h("div", {}, alert("error", tx("webauthnError")))
            : null,
          trigger,
        ),
      );

      section.hidden = totpOffered && state.active !== "webauthn";
      panels.push(section);
    }

    const rows =
      totpOffered && keyUsable
        ? methodRows(
            tx("tabsLabel"),
            (["totp", "webauthn"] as const).map((factor) => ({
              factor,
              icon: factor === "totp" ? ("phone" as const) : ("key" as const),
              title: tx(`methods.${factor}.title`),
              detail: tx(`methods.${factor}.detail`),
              selected: factor === state.active,
            })),
            (factor) => {
              this.#go({
                ...state,
                active: factor as MfaEnrollmentFactor,
                webauthnFailed: false,
                alert: undefined,
              });
              this.#draw(false);
              this.#col
                .querySelector<HTMLElement>(`[data-factor="${factor}"]`)
                ?.focus();
            },
          )
        : null;

    return {
      heading: tx("title"),
      subtitle: tx("subtitle"),
      alert: state.alert,
      focus,
      body: [h("div", { class: "hp-body" }, ...panels, rows)],
    };
  }

  #recoveryCodes(state: State & { page: "mfa-enrollment-codes" }): Drawn {
    const tx = (key: string) => this.#t(`authHosted.recoveryCodes.${key}`);
    const codes = state.step.recoveryCodes ?? [];
    const acknowledged = checkbox(tx("acknowledge"), {
      id: this.#id("acknowledged"),
      name: "acknowledged",
      error: state.ackError ? tx("acknowledgeRequired") : undefined,
    });

    acknowledged.input.required = true;

    // The box is checked when the form is sent rather than by the browser,
    // as the hosted page's server checks it, so Continue is never disabled.
    const continueForm = form(
      [
        alert("warning", tx("warning")),
        codeGrid(this.#id("codes"), tx("listLabel"), codes),
        h(
          "div",
          { class: "hp-actions" },
          copyButton(codes, {
            copy: this.#t("authHosted.shell.copy"),
            copied: this.#t("authHosted.shell.copied"),
          }),
          downloadLink(codes, "recovery-codes.txt", tx("download")),
        ),
        acknowledged.element,
        button(tx("continue")),
      ],
      () => {
        if (!acknowledged.input.checked) {
          this.#go({ ...state, ackError: true });
          this.#draw(true);

          return;
        }

        this.#signedIn(state.step);
        this.#go(this.#opening("sign-in"));
        this.#draw(false);
      },
    );

    continueForm.noValidate = true;

    return {
      heading: tx("title"),
      subtitle: tx("subtitle"),
      alert: state.alert,
      focus: state.ackError ? acknowledged.input : undefined,
      body: [continueForm],
    };
  }
}
