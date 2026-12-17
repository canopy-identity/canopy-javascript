import type { AcceptedInvitation, InvitationInfo } from "./account.js";
import type { CanopyCaptchaElement } from "./captcha.js";
import type {
  CanopyDirectClient,
  DirectAuthConfig,
  DirectAuthText,
  DirectSessionSnapshot,
  MfaEnrollmentFactor,
  MfaFactor,
  SignInStep,
  SignupField,
  SignupFieldProblem,
  SsoRoute,
} from "./direct.js";
// What the form shares with the main entry comes through that entry, never
// from its modules: the form is built as its own entry, and taking the
// Direct API client and the errors from `./index.js` is what makes its build
// load the main entry's copy rather than carry a second one, so an error the
// form throws is `instanceof` the class an app imports from the main entry.
import {
  CanopyAuthError,
  createCanopyDirectClient,
  signupFieldProblems,
} from "./index.js";
import {
  alert,
  body,
  brandMark,
  busyLabel,
  button,
  checkbox,
  codeField,
  codeGrid,
  conditionalMediationAvailable,
  consent,
  copyBox,
  copyButton,
  customContent,
  type DrawnSignupFields,
  divider,
  DownloadFile,
  dropStylesheet,
  type Field,
  field,
  footerLinks,
  footnote,
  form,
  type FormIcon,
  group,
  h,
  headingNodes,
  icon,
  linkButton,
  links,
  methodRows,
  paragraph,
  providerMark,
  qrBlock,
  signupAnswersOf,
  signupFieldControls,
  step,
  stepIndicator,
  summary,
  textAnchor,
  textLink,
  wearStylesheet,
  webAuthnAvailable,
  whoLine,
  withBold,
} from "./form-dom.js";
import {
  chooseLanguage,
  FALLBACK_WORDS,
  type FormMessage,
  localizeSignupFields,
  signupProblemText,
  signupRangeText,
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
  | "mfa-enrollment-codes"
  | "finish-profile"
  | "accept-invite";

/**
 * A finished sign-in, as `onSignedIn` and the DOM event carry it. Its
 * `recoveryCodes` is always `null`: the form shows the codes of a factor
 * enrolled on the way, and hands them to nothing else on the page.
 */
export type SignedInStep = SignInStep & { status: "signed-in" };

/** A sign-in held until the person answers the sign-up fields they owe. */
type ProfileHold = SignInStep & { status: "profile-completion-required" };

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
   * Sign straight into this organization (its id), on every way in that
   * takes one: password, emailed code, passkey, social and SSO.
   */
  organization?: string;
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

/** Why an invitation can no longer be accepted, as the hosted page names it. */
type InviteRefusal =
  | "invalid"
  | "expired"
  | "revoked"
  | "accepted"
  | "superseded"
  | "windowEnded"
  | "unavailable"
  | "inactive";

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
  | {
      page: "register";
      unavailable?: boolean;
      /** The fields the last sign-up was refused for. */
      problems?: SignupFieldProblem[] | undefined;
    }
  | {
      page: "verify-first";
      email: string;
      reason: "sign_in" | "sign_up";
    }
  | {
      page: "verify-email";
      token: string;
      outcome?:
        "verified" | "already" | "resent" | Exclude<LinkRefusal, "used">;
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
  | {
      page: "mfa-enrollment-codes";
      /** Signed in, or held for answers: what follows the codes. */
      step: SignedInStep | ProfileHold;
      ackError?: boolean;
      /** Whether this sign-in showed a second-factor or setup screen. */
      verify: boolean;
    }
  | {
      page: "finish-profile";
      hold: ProfileHold;
      /**
       * Whether this sign-in showed a second-factor or setup screen on the
       * way here, which the step indicator names between signing in and
       * this screen.
       */
      verify: boolean;
      /** The fields the last answers were refused for. */
      problems?: SignupFieldProblem[] | undefined;
    }
  | {
      page: "accept-invite";
      token: string;
      /** What the invitation offers; `null` when it was refused on opening. */
      invite: InvitationInfo | null;
      refusal?: InviteRefusal | undefined;
      /** When the access ended, for `windowEnded`, as the refusal says it. */
      endedAt?: string | null | undefined;
      /** Who was signed in here when the invitation was read, or `null`. */
      readAs?: string | null | undefined;
      /** What accepting did, once it is accepted. */
      accepted?: AcceptedInvitation | undefined;
      /** "Use my password instead": the password form despite a session. */
      preferPassword?: boolean | undefined;
      errorField?: "password" | "confirm_password" | undefined;
      /** The fields the last acceptance was refused for. */
      problems?: SignupFieldProblem[] | undefined;
    }
);

/** What one screen draws inside the form. */
interface Drawn {
  heading: string;
  subtitle?: string | undefined;
  /** The line above the heading, such as what an invitation is to. */
  context?: string | undefined;
  mark?: { icon: FormIcon; tone?: "quiet" | "success" } | undefined;
  alert?: FormMessage | undefined;
  /** The step indicator, above the heading. */
  progress?: Node | undefined;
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
const LINK_PATHS = {
  verify: "/verify-email",
  reset: "/reset-password",
  invite: "/accept-invite",
};

/** The refusal state each invitation error answers with, as the hosted page maps them. */
const INVITE_REFUSALS: Record<string, InviteRefusal> = {
  "invite.invalid": "invalid",
  "invite.expired": "expired",
  "invite.revoked": "revoked",
  "invite.accepted": "accepted",
  "invite.superseded": "superseded",
  "invite.window_ended": "windowEnded",
  "invite.role_not_assignable": "unavailable",
  "invite.sender_unauthorized": "unavailable",
  "invite.identity_inactive": "inactive",
};

/** The refusals an invitation's password field answers for. */
const INVITE_PASSWORD_REFUSALS = new Set([
  "auth.password_length",
  "auth.password_breached",
  "invite.add_to_app_password_mismatch",
  "invite.grant_password_mismatch",
]);

/** The mark each refused invitation wears. */
const INVITE_REFUSAL_MARKS: Record<
  InviteRefusal,
  { icon: FormIcon; tone: "quiet" | "success" }
> = {
  invalid: { icon: "lock", tone: "quiet" },
  expired: { icon: "clock", tone: "quiet" },
  revoked: { icon: "lock", tone: "quiet" },
  accepted: { icon: "success", tone: "success" },
  superseded: { icon: "mail", tone: "quiet" },
  windowEnded: { icon: "clock", tone: "quiet" },
  unavailable: { icon: "lock", tone: "quiet" },
  inactive: { icon: "lock", tone: "quiet" },
};

/** The words last read in each language, for the message a failed load shows. */
const HELD_TEXTS = new Map<string, DirectAuthText>();

let mounted = 0;

function codeOf(error: unknown): string | undefined {
  return error instanceof CanopyAuthError ? error.code : undefined;
}

/** A social provider's sign-in method, as an organization's policy names it. */
function wayOf(provider: { slug: string; kind: string }): string {
  return provider.kind === "oidc" ? `oidc:${provider.slug}` : provider.kind;
}

/** A day as an invitation shows it ("3 November 2026"), in `language`. */
function inviteDate(value: string, language: string): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  };
  const date = new Date(value);

  try {
    return new Intl.DateTimeFormat(
      language === "en" ? "en-GB" : language,
      options,
    ).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-GB", options).format(date);
  }
}

/**
 * The control a form that asks `fields` opens on: the first that takes
 * typing, as the hosted pages pick it. `own` holds the page's own email and
 * password inputs, where they take typing.
 */
function openingControl(
  fields: readonly SignupField[],
  controls: ReadonlyMap<string, HTMLElement>,
  own: { email?: HTMLElement | undefined; password?: HTMLElement | undefined },
): HTMLElement | undefined {
  for (const asked of fields) {
    if (asked.key === "email" || asked.key === "password") {
      const control = own[asked.key];

      if (control) {
        return control;
      }

      continue;
    }

    if (
      asked.type !== "built_in" &&
      (asked.type === "checkbox" || !asked.person_can_see)
    ) {
      continue;
    }

    const control = controls.get(asked.key);

    if (control) {
      return control;
    }
  }

  return undefined;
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
  /** The passkey request the email field offers, while one waits. */
  #autofill: AbortController | undefined;
  /** Counts the address lookups, so only the latest answer counts. */
  #lookups = 0;
  readonly #unsubscribe: () => void;
  /** The client's session status when the form last heard from it. */
  #status: DirectSessionSnapshot["status"];
  /**
   * Someone signed in on this screen, and the session has not ended since:
   * the email field offers no passkey until it does.
   */
  #signedInHere = false;
  /** An invitation is being read again for the session held now. */
  #rereading = false;
  #busy = false;
  #leaving = false;
  #disposed = false;
  /** The recovery codes' file, while the screen that shows them is shown. */
  readonly #codesFile = new DownloadFile();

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
    this.#status = this.#client.getSnapshot().status;
    this.#unsubscribe = this.#client.subscribe(() => this.#sessionChanged());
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

    wearStylesheet(css);
    this.#stylesheet = css;
  }

  /**
   * The screen the page opens on: a social or SSO sign-in coming back, an
   * emailed link being finished, or the opening screen.
   */
  async #arrival(): Promise<State> {
    const url = this.#arrivedAt;
    const token = url.searchParams.get("token");

    // A return the client answers, but not a social account link's, which
    // answers the page that started it.
    if (this.#client.isReturn(url) && !url.searchParams.has("link_code")) {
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
    } else if (this.#client.getSnapshot().status === "loading") {
      // The form draws for a session whose state is known, so it restores
      // it with the one run the page shares, whoever asks first, as the
      // account form does. A restore that cannot finish leaves nobody
      // signed in to draw for.
      await this.#client.start().catch(() => undefined);
    }

    // A link's page opened without its token is a link nobody issued, which
    // each hosted page answers as an invalid one.
    if (url.pathname.endsWith(LINK_PATHS.verify)) {
      return token
        ? this.#verifyLinkArrival(token)
        : { page: "verify-email", token: "", outcome: "invalid" };
    }

    if (url.pathname.endsWith(LINK_PATHS.reset)) {
      return token
        ? this.#resetLinkArrival(token)
        : { page: "reset-password", token: "", outcome: "invalid" };
    }

    if (url.pathname.endsWith(LINK_PATHS.invite)) {
      return token
        ? this.#readInvitation(token)
        : {
            page: "accept-invite",
            token: "",
            invite: null,
            refusal: "invalid",
          };
    }

    return this.#opening(this.#options.initialScreen ?? "sign-in");
  }

  /**
   * A verification link, asked about on opening as the hosted page asks, so
   * a spent or refused one says so before anyone presses anything. Asking
   * never spends it.
   */
  async #verifyLinkArrival(token: string): Promise<State> {
    try {
      const found = await this.#client.checkEmailVerificationLink(token);

      if (found === "valid") {
        return { page: "verify-email", token };
      }

      return {
        page: "verify-email",
        token,
        outcome: found === "verified" ? "already" : found,
      };
    } catch (caught) {
      if (!(caught instanceof CanopyAuthError)) {
        throw caught;
      }

      return { page: "verify-email", token, alert: this.#refusal(caught) };
    }
  }

  /** A reset link, asked about on opening as the hosted page asks. */
  async #resetLinkArrival(token: string): Promise<State> {
    try {
      const found = await this.#client.checkPasswordResetLink(token);

      if (found === "valid") {
        return { page: "reset-password", token };
      }

      return { page: "reset-password", token, outcome: found };
    } catch (caught) {
      if (!(caught instanceof CanopyAuthError)) {
        throw caught;
      }

      return { page: "reset-password", token, alert: this.#refusal(caught) };
    }
  }

  /**
   * An invitation link: what it offers, or why it can no longer be
   * accepted, which the hosted page answers any refusal with, `invalid`
   * when the refusal names no reason of its own.
   */
  /**
   * The invitation, read with the session held now (known by the time the
   * form opens, see `#arrival`), and who that was.
   */
  async #readInvitation(token: string): Promise<State> {
    const readAs = this.#signedInEmail();

    try {
      return {
        page: "accept-invite",
        token,
        invite: await this.#client.getInvitation(token),
        readAs,
      };
    } catch (caught) {
      if (!(caught instanceof CanopyAuthError)) {
        throw caught;
      }

      return this.#invitationRefused(
        token,
        null,
        INVITE_REFUSALS[caught.code] ?? "invalid",
        caught,
      );
    }
  }

  /**
   * An invitation refused, with the day its access ended when that is the
   * reason, from the date the refusal carries.
   */
  #invitationRefused(
    token: string,
    invite: InvitationInfo | null,
    refusal: InviteRefusal,
    caught: CanopyAuthError,
  ): State {
    const ended = caught.data?.["effective_to"];

    return {
      page: "accept-invite",
      token,
      invite,
      refusal,
      endedAt:
        refusal === "windowEnded" && typeof ended === "string" ? ended : null,
    };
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
    this.#codesFile.release();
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
    this.#unsubscribe();
    this.#stopAutofill();
    this.#root.remove();
    this.#codesFile.release();

    if (this.#stylesheet !== undefined) {
      dropStylesheet(this.#stylesheet);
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
      drawn.context ? h("p", { class: "hp-context" }, drawn.context) : null,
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
        drawn.progress ?? null,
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

    // Leaving the recovery codes screen revokes the file made for it.
    if (state.page !== "mfa-enrollment-codes") {
      this.#codesFile.release();
    }

    if (this.#shown !== state.page) {
      this.#shown = state.page;
      this.#options.onScreenChange?.(state.page);
    }

    if (moveFocus) {
      (drawn.focus ?? (head.querySelector("h1") as HTMLElement)).focus();
    }

    this.#afterDraw(state);
  }

  /**
   * What the hosted sign-in page's script does each time the page is drawn:
   * look up the address already typed and on each change, tidy the ways in
   * and their dividers, and offer passkeys from the email field. Off the
   * sign-in screen, a passkey request still waiting is cancelled.
   */
  #afterDraw(state: State): void {
    if (state.page !== "login") {
      this.#stopAutofill();
      this.#followSession();

      return;
    }

    for (const name of ["email", "otp-email"]) {
      const input = this.#card.querySelector<HTMLInputElement>(
        `#${this.#id(name)}`,
      );

      if (!input || input.readOnly) {
        continue;
      }

      input.addEventListener("change", () => this.#lookUp(input));
      this.#lookUp(input);
    }

    this.#tidy();
    this.#offerAutofill();
  }

  /**
   * The session changed. Signed in, no passkey is offered from the email
   * field; ended after someone was signed in, the sign-in screen is drawn
   * again and may offer one afresh; settled as signed out, a sign-in screen
   * waiting for that offers one. An invitation screen follows who is signed
   * in.
   */
  #sessionChanged(): void {
    const was = this.#status;
    const status = this.#client.getSnapshot().status;

    this.#status = status;

    // A session that stands ends the browser's wait for a passkey from the
    // email field. Only the wait: a sign-in already on its way with a passkey
    // picked from the field may be what opened the session, and its answer
    // is still handled as any sign-in's. A session the form did not open
    // (the app's own, or another tab's) ends the wait unanswered.
    if (status === "signed-in") {
      this.#autofill?.abort();
    }

    if (this.#disposed || !this.#words || !this.#state) {
      return;
    }

    if (
      status === "signed-out" &&
      this.#state.page === "login" &&
      !this.#busy
    ) {
      if (was === "signed-in" || this.#signedInHere) {
        this.#signedInHere = false;
        this.#draw(false);

        return;
      }

      if (was === "loading") {
        this.#offerAutofill();
      }
    }

    this.#followSession();
  }

  /**
   * An invitation read for one session while another is held now is read
   * again, once, and drawn; each draw asks again, so a session that changes
   * while it is read leads to one more read, and none is dropped. Only an
   * invitation for someone who already holds an account asks who is signed
   * in, and nothing is read while the session is still being restored.
   */
  #followSession(): void {
    const state = this.#state;

    if (
      state?.page !== "accept-invite" ||
      state.refusal ||
      state.accepted ||
      (state.invite?.intent !== "grant" &&
        state.invite?.intent !== "add_to_app") ||
      this.#busy ||
      this.#rereading ||
      this.#disposed ||
      this.#client.getSnapshot().status === "loading" ||
      this.#signedInEmail() === (state.readAs ?? null)
    ) {
      return;
    }

    this.#rereading = true;
    void this.#readInvitation(state.token).then(
      (next) => {
        this.#rereading = false;

        if (this.#state === state && !this.#busy && !this.#disposed) {
          this.#go(next);
          this.#draw(false);

          return;
        }

        // The screen moved on while this was read: ask again of what it
        // shows now.
        this.#followSession();
      },
      () => {
        this.#rereading = false;
      },
    );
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
        words ? footerLinks(branding, (key) => words.get(key)) : null,
      ].filter((node): node is HTMLElement => node !== null),
    );
  }

  /** The logo or the product's name above the heading, as the hosted card draws it. */
  #brand(): HTMLElement | null {
    return brandMark(this.#config?.branding ?? {});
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
      case "finish-profile":
        return this.#finishProfile(state);
      case "accept-invite":
        return this.#acceptInvite(state);
    }
  }

  // ── Shared pieces ──

  #t(key: string, vars?: Record<string, string | number>): string {
    return (this.#words as Words).get(key, vars);
  }

  #refusal(error: unknown): FormMessage {
    return (this.#words as Words).refusal(error);
  }

  /** The language the form is shown in, which every email it asks for is written in. */
  #language(): string {
    return (this.#words as Words).text.language;
  }

  /** The organization to sign straight into, for the calls that take one. */
  #organization(): { organization?: string } {
    const organization = this.#options.organization;

    return organization ? { organization } : {};
  }

  #id(name: string): string {
    return `${this.#ids}${name}`;
  }

  /**
   * A link the hosted page draws as an `<a class="hp-link">`, moving between
   * screens. Links stay live while a request is out, as the hosted page's
   * do, so one pressed then does nothing, as every button does.
   */
  #link(
    text: string,
    onClick: () => void,
    options: { back?: boolean; attributes?: Record<string, string> } = {},
  ): HTMLAnchorElement {
    return textAnchor(text, () => this.#unlessBusy(onClick), options);
  }

  /** A link the hosted page draws as a button (`linkButton`), guarded as `#link` is. */
  #linkButton(text: string, onClick: () => void): HTMLAnchorElement {
    return linkButton(text, () => this.#unlessBusy(onClick));
  }

  #unlessBusy(onClick: () => void): void {
    if (this.#busy || this.#disposed) {
      return;
    }

    onClick();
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

  /**
   * The sign-up fields a form asks, as the hosted pages draw them: in the
   * form's language, with what the person typed kept while the screen is
   * drawn again, and each refused field's error beside it. `stray` says a
   * refusal named a field this form does not draw.
   */
  #askFields(
    fields: readonly SignupField[],
    options: {
      problems?: SignupFieldProblem[] | undefined;
      nameLabels: { first_name: string; last_name: string };
      names?: { first_name: string; last_name: string } | undefined;
      email?: (() => Node | null) | undefined;
      password?: (() => Node | null) | undefined;
    },
  ): DrawnSignupFields & { fields: SignupField[]; stray: boolean } {
    const words = this.#words as Words;
    const localized = localizeSignupFields(fields, words);
    const errors = new Map<string, string>();
    const profile: Record<string, string> = {};

    for (const problem of options.problems ?? []) {
      const asked = localized.find(
        (each) =>
          each.key === problem.key &&
          each.key !== "email" &&
          each.key !== "password" &&
          (each.type === "built_in" || each.person_can_see),
      );

      if (asked && !errors.has(asked.key)) {
        errors.set(asked.key, signupProblemText(words, asked, problem));
      }
    }

    for (const [name, value] of this.#values) {
      const key = /^profile\[(.+)]$/.exec(name)?.[1];

      if (key !== undefined) {
        profile[key] = value;
      }
    }

    const drawn = signupFieldControls({
      fields: localized,
      id: (key) =>
        this.#id(
          key === "first_name" || key === "last_name" ? key : `field_${key}`,
        ),
      values: {
        first_name: this.#value("first_name") ?? options.names?.first_name,
        last_name: this.#value("last_name") ?? options.names?.last_name,
        profile,
      },
      errors,
      nameLabels: options.nameLabels,
      words: {
        optional: this.#t("authHosted.common.optional"),
        choose: this.#t("authHosted.fields.choose"),
        limit: (max) => this.#t("authHosted.fields.limit", { max }),
        range: (asked) => signupRangeText(words, asked),
      },
      email: options.email,
      password: options.password,
      onValue: (name, value) => this.#values.set(name, value),
      summaryTitle: this.#t("authHosted.fields.summary"),
    });

    return {
      ...drawn,
      fields: localized,
      stray: (options.problems ?? []).some(
        (problem) => !errors.has(problem.key),
      ),
    };
  }

  /**
   * What a form that asks `fields` sends: each name the list holds, and the
   * answers to the Environment's own fields when it holds any. A name the
   * list does not hold is never sent, since the API refuses it.
   */
  #answers(
    fields: readonly SignupField[],
    target: HTMLFormElement,
  ): {
    firstName?: string;
    lastName?: string;
    profile?: Record<string, string | number | boolean>;
  } {
    const asks = (key: string) => fields.some((each) => each.key === key);

    return {
      ...(asks("first_name")
        ? { firstName: this.#read(target, "first_name") }
        : {}),
      ...(asks("last_name")
        ? { lastName: this.#read(target, "last_name") }
        : {}),
      ...(fields.some((each) => each.type !== "built_in")
        ? { profile: signupAnswersOf(fields, target) }
        : {}),
    };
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
    // Signing in another way cancels the passkey request the email field
    // offers, as leaving the hosted page does.
    this.#stopAutofill();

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

  /**
   * Whether the sign-in standing now has shown a second-factor or setup
   * screen: it is on one, or came from one to the screen it is on. A sign-in
   * started afresh starts from a screen that carries none, so an earlier
   * attempt's factor is never counted.
   */
  #verifyShown(): boolean {
    const state = this.#state;

    switch (state?.page) {
      case "mfa-challenge":
      case "mfa-enroll":
        return true;
      case "mfa-enrollment-codes":
      case "finish-profile":
        return state.verify;
      default:
        return false;
    }
  }

  /** The screen a sign-in step leads to, finishing the sign-in when it is done. */
  async #afterStep(
    step: SignInStep,
    email: string | null,
    fromSignUp: boolean,
  ): Promise<State> {
    const verify = this.#verifyShown();

    if (step.status === "signed-in") {
      if (step.recoveryCodes && step.recoveryCodes.length > 0) {
        return { page: "mfa-enrollment-codes", step, verify };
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

    if (step.status === "profile-completion-required") {
      // The codes of a factor enrolled on the way here are shown once, so
      // before the answers are asked, while the person still has them.
      if (step.recoveryCodes && step.recoveryCodes.length > 0) {
        return { page: "mfa-enrollment-codes", step, verify };
      }

      return { page: "finish-profile", hold: step, verify };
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
      await this.#client.resendVerificationEmail(address, {
        language: this.#language(),
      });
    }

    return {
      page: "verify-first",
      email: address,
      reason: fromSignUp ? "sign_up" : "sign_in",
    };
  }

  #signedIn(signedIn: SignedInStep): void {
    // The form has shown any recovery codes itself: the bubbling event is
    // heard by every script on the page, so neither it nor `onSignedIn`
    // carries them.
    const step: SignedInStep = { ...signedIn, recoveryCodes: null };

    // The sign-in screen drawn next offers no passkey from the email field
    // while this session lasts: a passkey that answers on its own would
    // sign the same person in again.
    this.#signedInHere = true;
    this.#stopAutofill();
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
      ? this.#link(
          tx("signInWithCode"),
          goTo({ page: "login", view: "code" }),
          {
            attributes: { "data-hp-way": "email_otp" },
          },
        )
      : null;
    const passwordLink = passwordless
      ? null
      : this.#link(
          tx("usePasswordInstead"),
          goTo({ page: "login", view: "password" }),
          { attributes: { "data-hp-way": "password" } },
        );
    const ssoLink = config.sso_login_enabled
      ? this.#link(tx("signInWithSso"), goTo({ page: "login", view: "sso" }), {
          attributes: { "data-hp-way": "sso" },
        })
      : null;

    // The way back to every way in, for someone with another address:
    // hidden until the ways are narrowed to one address's organization.
    const differentEmail = this.#link(tx("useDifferentEmail"), () => {
      this.#values.delete("email");
      this.#go(this.#opening("sign-in"));
      this.#draw(true);
    });

    differentEmail.setAttribute("data-hp-narrowed", "");
    differentEmail.hidden = true;

    const otherWays = (others: (HTMLElement | null)[], or: boolean) => {
      const present = others.filter((other): other is HTMLElement => !!other);
      const group = h(
        "div",
        { class: "hp-body", "data-hp-ways": true },
        or && present.length > 0
          ? divider(tx("or"), { "data-hp-or": true })
          : null,
        links(...present, differentEmail),
      );

      group.hidden = present.length === 0;

      return group;
    };

    const signupFootnote = !config.allow_self_signup
      ? null
      : body(
          state.signupView
            ? footnote(
                tx("haveAccount"),
                this.#link(tx("signInLink"), () => {
                  this.#go(this.#opening("sign-in"));
                  this.#draw(true);
                }),
              )
            : footnote(
                tx("noAccount"),
                this.#link(tx("createAccount"), () => {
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
        under: this.#link(tx("forgotPassword"), () => {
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
                  ...this.#organization(),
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
    const providers = this.#opensOnProviders(state)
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

  /**
   * The provider buttons show on the view the form opens on, not on a step
   * the person chose from it or one a form led to.
   */
  #opensOnProviders(state: State & { page: "login" }): boolean {
    const config = this.#config as DirectAuthConfig;

    return (
      (config.social_providers.length > 0 || config.passkey_login_enabled) &&
      state.view === this.#openingView() &&
      !state.otpSent &&
      state.ssoEmail === undefined &&
      state.ssoRecoveryOpen !== true
    );
  }

  /** The sign-in screen after a refused passkey, as the hosted page words it. */
  #passkeyRefused(caught: unknown): State {
    const code = codeOf(caught);

    return {
      page: "login",
      view: this.#openingView(),
      alert:
        code === "auth.invalid_credentials" || code === "passkey_cancelled"
          ? {
              tone: "error",
              text: this.#t("authHosted.refusals.passkeyFailed"),
            }
          : this.#refusal(caught),
    };
  }

  // ── The ways an address's organization allows ──

  /**
   * Ask which ways in the typed address's organization allows, as the
   * hosted script does when the address changes and when the page is drawn
   * with one in it. Only the latest answer counts, and none once the screen
   * has moved on or a form is on its way.
   */
  #lookUp(input: HTMLInputElement): void {
    const email = input.value.trim();

    if (!email) {
      return;
    }

    this.#lookups += 1;

    const mine = this.#lookups;
    const state = this.#state;

    void this.#client.resolveSso(email).then(
      (route) => {
        if (
          mine === this.#lookups &&
          this.#state === state &&
          !this.#disposed
        ) {
          this.#applyAllowedMethods(route, email);
        }
      },
      () => undefined,
    );
  }

  /**
   * Hide every way in the organization rules out. Single sign-on alone, with
   * a connection, opens its step with the address; the form on screen ruled
   * out says so, naming the ways left.
   */
  #applyAllowedMethods(route: SsoRoute, email: string): void {
    const config = this.#config as DirectAuthConfig;
    const allowed = route.allowed_methods;

    if (this.#busy || this.#leaving || !Array.isArray(allowed)) {
      return;
    }

    const ssoOnly =
      allowed.length > 0 && allowed.every((method) => method === "sso");

    if (ssoOnly && route.sso_available) {
      this.#values.set("email", email);
      this.#go(
        config.sso_login_enabled
          ? { page: "login", view: "sso", ssoEmail: email }
          : this.#opening("sign-in"),
      );
      this.#draw(true);

      return;
    }

    // Single sign-on stays offered to an address with no connection: the
    // step itself answers for the address typed there.
    this.#card.querySelectorAll<HTMLElement>("[data-hp-way]").forEach((el) => {
      const method = el.getAttribute("data-hp-way") ?? "";
      const ok =
        allowed.includes(method) || (method === "sso" && !route.sso_available);

      if (!ok && !el.hidden) {
        el.hidden = true;
        el.setAttribute("data-hp-ruled-out", "");
      } else if (ok && el.hasAttribute("data-hp-ruled-out")) {
        el.hidden = false;
        el.removeAttribute("data-hp-ruled-out");
      }
    });

    const shown =
      this.#card.querySelector(`#${this.#id("password-form")}`) ??
      this.#card.querySelector(`#${this.#id("code-form")}`);

    if (
      shown?.hasAttribute("data-hp-ruled-out") &&
      this.#narrow(allowed, email)
    ) {
      return;
    }

    this.#tidy();
  }

  /**
   * The form on screen is ruled out: say so, naming the ways left on the
   * screen, and show the way back for another address. With none left here
   * but one on the opening view, open that with the address. Answers whether
   * it moved to another screen.
   */
  #narrow(allowed: string[], email: string): boolean {
    const config = this.#config as DirectAuthConfig;
    const state = this.#state as State & { page: "login" };
    const passwordlessSignup =
      !config.password_login_enabled && state.signupView === true;
    const offered = this.#wayNames(passwordlessSignup);
    const ways = Array.from(
      this.#card.querySelectorAll<HTMLElement>("[data-hp-way]"),
    );
    const drawn = (method: string) =>
      ways.some((el) => el.getAttribute("data-hp-way") === method) ||
      // The hosted page draws the passkey button hidden where the browser
      // has no WebAuthn; the form leaves it out.
      (method === "passkey" &&
        !webAuthnAvailable() &&
        this.#opensOnProviders(state));
    const names = offered
      .filter(
        ([method]) =>
          allowed.includes(method) &&
          ways.some(
            (el) => el.getAttribute("data-hp-way") === method && !el.hidden,
          ),
      )
      .map(([, name]) => name);
    const elsewhere = offered.some(
      ([method]) => allowed.includes(method) && !drawn(method),
    );
    const offersProviders =
      config.social_providers.length > 0 ||
      (config.passkey_login_enabled && !passwordlessSignup);

    if (
      names.length === 0 &&
      elsewhere &&
      offersProviders &&
      !this.#opensOnProviders(state)
    ) {
      this.#values.set("email", email);
      this.#go(this.#opening("sign-in"));
      this.#draw(true);

      return true;
    }

    this.#showAlert(
      alert(
        "error",
        names.length > 0
          ? this.#t("authHosted.refusals.methodNotAllowedUse", {
              methods: this.#listOf(names),
            })
          : this.#t("authHosted.refusals.noMethodAllowed"),
      ),
    );
    this.#card
      .querySelectorAll<HTMLElement>("[data-hp-narrowed]")
      .forEach((el) => {
        el.hidden = false;
      });
    this.#values.set("email", email);

    return false;
  }

  /**
   * Each way in the screen offers, as its sign-in method and the name a
   * sentence calls it by, in the order the sentence lists them.
   */
  #wayNames(passwordlessSignup: boolean): [string, string][] {
    const config = this.#config as DirectAuthConfig;
    const name = (key: string) => this.#t(`authHosted.login.ways.${key}`);
    const names: [string, string][] = [];

    if (config.password_login_enabled) {
      names.push(["password", name("password")]);
    }

    if (config.email_otp_login_enabled) {
      names.push(["email_otp", name("emailOtp")]);
    }

    if (config.passkey_login_enabled && !passwordlessSignup) {
      names.push(["passkey", name("passkey")]);
    }

    for (const provider of config.social_providers) {
      names.push([wayOf(provider), provider.display_name]);
    }

    if (config.sso_login_enabled) {
      names.push(["sso", name("sso")]);
    }

    return names;
  }

  /** `names` as one "or" list in the form's language. */
  #listOf(names: string[]): string {
    try {
      return new Intl.ListFormat(this.#root.lang, {
        type: "disjunction",
      }).format(names);
    } catch {
      return names.join(", ");
    }
  }

  /** A message in the card's one alert slot, under the heading. */
  #showAlert(node: HTMLElement): void {
    let slot = this.#card.querySelector(":scope > .hp-slot");

    if (!slot) {
      slot = h("div", { class: "hp-slot" });
      this.#card.querySelector(":scope > .hp-head")?.after(slot);
    }

    slot.replaceChildren(node);
  }

  /**
   * A group with nothing left to show goes with its ways, and a divider
   * stays only between two ways that still show.
   */
  #tidy(): void {
    const showing = (el: Element) => !el.closest("[hidden]");
    const isWay = (el: Element) => el.hasAttribute("data-hp-way");

    this.#card
      .querySelectorAll<HTMLElement>("[data-hp-ways]")
      .forEach((group) => {
        group.hidden = !group.querySelector(
          "[data-hp-way]:not([hidden]), [data-hp-narrowed]:not([hidden])",
        );
      });

    const marks = Array.from(
      this.#card.querySelectorAll<HTMLElement>("[data-hp-way], [data-hp-or]"),
    );

    let wayBefore = false;

    marks.forEach((el, index) => {
      if (isWay(el)) {
        wayBefore = wayBefore || showing(el);

        return;
      }

      const wayAfter = marks
        .slice(index + 1)
        .some((next) => isWay(next) && showing(next));

      el.hidden = !(wayBefore && wayAfter);

      if (!el.hidden) {
        wayBefore = false;
      }
    });
  }

  // ── Passkeys from the email field ──

  /**
   * Offer the person's passkeys from the email field, where the screen has
   * the passkey button and a field that takes them, and the browser can:
   * one request at a time, the one before cancelled. A passkey picked from
   * the field signs in as the button does; the person moving on cancels it.
   */
  #offerAutofill(): void {
    this.#stopAutofill();

    if (
      !this.#card.querySelector(`#${this.#id("passkey-button")}`) ||
      !this.#card.querySelector('input[autocomplete~="webauthn"]')
    ) {
      return;
    }

    // Only for someone signed out: never while a session stands, nor while
    // it is being restored (the session's settling offers it then).
    if (
      this.#signedInHere ||
      this.#client.getSnapshot().status !== "signed-out"
    ) {
      return;
    }

    const controller = new AbortController();
    const current = () => this.#autofill === controller && !this.#disposed;

    this.#autofill = controller;

    void conditionalMediationAvailable()
      .then((supported) => {
        if (!supported || !current()) {
          return;
        }

        return this.#client
          .signInWithPasskey({
            ...this.#organization(),
            autofill: true,
            signal: controller.signal,
          })
          .then(
            (step) => {
              // `null`: Canopy would not start the request, and the hosted
              // script then offers nothing and says nothing.
              if (!step || this.#disposed) {
                return;
              }

              // A step means the passkey picked from the field was verified:
              // the sign-in happened, so it is answered as any sign-in is,
              // whatever the form moved on to while it was on its way.
              if (this.#autofill === controller) {
                this.#autofill = undefined;
              }

              if (this.#busy) {
                // Another request is out and will draw the screen; the
                // finished sign-in is still told.
                if (
                  step.status === "signed-in" &&
                  !(step.recoveryCodes && step.recoveryCodes.length > 0)
                ) {
                  this.#signedIn(step);
                }

                return;
              }

              this.#act(null, async () => {
                this.#go(await this.#afterStep(step, null, false));
              });
            },
            (caught: unknown) => {
              const code = codeOf(caught);

              // The browser's request ended without a passkey (cancelled,
              // or refused by the browser), which the hosted script lets
              // pass. Only the sign-in with the passkey picked is answered.
              if (
                !current() ||
                code === "passkey_cancelled" ||
                code === "passkey_failed"
              ) {
                return;
              }

              this.#autofill = undefined;
              this.#go(this.#passkeyRefused(caught));
              this.#draw(true);
            },
          );
      })
      .catch(() => undefined);
  }

  /** Cancel the passkey request the email field offers, if one waits. */
  #stopAutofill(): void {
    const controller = this.#autofill;

    this.#autofill = undefined;
    controller?.abort();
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
            language: this.#language(),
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
                    ...this.#organization(),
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
              this.#link(tx("useDifferentEmail"), () => {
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
      ? tx(required ? "ssoRequiredUnavailable" : "ssoNotSetUp")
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
                      language: this.#language(),
                      ...this.#organization(),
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
              ? this.#link(tx("useAnotherWay"), () => {
                  this.#go(this.#opening("sign-in"));
                  this.#draw(true);
                })
              : null,
            required
              ? this.#link(tx("useDifferentEmail"), () => {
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
            const step = await this.#client.signInWithPasskey(
              this.#organization(),
            );

            this.#go(await this.#afterStep(step, null, false));
          } catch (caught) {
            this.#go(this.#passkeyRefused(caught));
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
              language: this.#language(),
              ...this.#organization(),
            });

            return Promise.resolve();
          });
        },
        { "data-provider": provider.slug, "data-hp-way": wayOf(provider) },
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
            links(this.#link(tx("backToSignIn"), backToSignIn, { back: true })),
          ),
        ],
      };
    }

    const list = config.signup_fields;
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
    const asked = this.#askFields(list, {
      problems: state.problems,
      nameLabels: {
        first_name: tx("firstNameLabel"),
        last_name: tx("lastNameLabel"),
      },
      email: () => email.element,
      password: () => password.element,
    });
    const providers =
      config.social_providers.length > 0 ? this.#providerButtons(true) : null;

    return {
      heading: tx("heading"),
      subtitle: tx("subtitle"),
      alert: asked.stray
        ? { tone: "error", text: this.#t("authHosted.common.genericError") }
        : state.alert,
      focus:
        asked.summary ??
        asked.refused[0]?.control ??
        openingControl(asked.fields, asked.controls, {
          email: email.input,
          password: password.input,
        }),
      body: [
        providers,
        providers ? body(divider(this.#t("authHosted.login.or"))) : null,
        form(
          [
            asked.summary,
            ...asked.nodes,
            this.#captchaFor("signup"),
            button(tx("createAccountButton")),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const address = this.#read(target, "email");
            const answers = this.#answers(list, target);

            this.#act(this.#submitter(event), async () => {
              try {
                const step = await this.#client.signUp({
                  email: address,
                  password: this.#read(target, "password"),
                  ...answers,
                  ...this.#withCaptcha(),
                  language: this.#language(),
                });

                this.#go(await this.#afterStep(step, address, true));
              } catch (caught) {
                const problems = signupFieldProblems(caught);

                this.#go(
                  problems.length > 0
                    ? { page: "register", problems }
                    : { page: "register", alert: this.#refusal(caught) },
                );
              }
            });
          },
          { "data-hp-fields": true },
        ),
        body(
          footnote(
            tx("haveAccount"),
            this.#link(tx("signInLink"), backToSignIn),
          ),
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
              await this.#client.resendVerificationEmail(state.email, {
                language: this.#language(),
              });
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
        this.#link(this.#t("authHosted.common.signIn"), () => {
          this.#go(this.#opening("sign-in"));
          this.#draw(true);
        }),
      ),
    );

    if (state.outcome === "resent") {
      return {
        heading: tx("resentTitle"),
        subtitle: `${tx("resentBody")} ${this.#t("authHosted.deliveryTip")}`,
        mark: { icon: "mail" },
        body: [],
      };
    }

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
      const outcome = state.outcome;

      // An expired or replaced link still names its address, so the screen
      // offers a fresh one in one press. An invalid link names nobody:
      // signing in is the way to a new one.
      return {
        heading: tx(`refused.${outcome}.title`),
        subtitle: tx(`refused.${outcome}.body`),
        mark: { icon: REFUSAL_ICONS[outcome], tone: "quiet" },
        alert: state.alert,
        body: [
          outcome === "invalid"
            ? signIn
            : form([button(tx("resendButton"))], (event) => {
                this.#act(this.#submitter(event), async () => {
                  await this.#client.resendVerificationLink(state.token, {
                    language: this.#language(),
                  });
                  this.#go({ ...state, outcome: "resent", alert: undefined });
                });
              }),
        ],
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
              await this.#client.requestPasswordReset(address, {
                language: this.#language(),
              });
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
            this.#link(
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
          this.#link(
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
              this.#link(tx("requestNewLink"), () => {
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
              this.#link(this.#t("authHosted.common.back"), back, {
                back: true,
              }),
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
          alert: { tone: "error", text: tx("expired") },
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
            await this.#client.sendMfaEmailCode(state.challengeToken, {
              language: this.#language(),
            });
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
              this.#link(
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
          this.#codesFile.link(codes, "recovery-codes.txt", tx("download")),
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

        const next = state.step;

        if (next.status === "profile-completion-required") {
          this.#go({
            page: "finish-profile",
            hold: { ...next, recoveryCodes: null },
            verify: state.verify,
          });
          this.#draw(true);

          return;
        }

        this.#signedIn(next);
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

  // ── Finish your profile ──

  /**
   * The hosted "Finish your profile" page: every factor has cleared, and
   * the person owes answers to required sign-up fields. It asks only those,
   * drawn as the sign-up page draws them, with one way on (Continue) and one
   * way out (Sign out), which leaves the held sign-in to lapse. A refused
   * answer, or a profile changed meanwhile, keeps the sign-in held for
   * another try; a hold that has ended sends the person back to sign in.
   */
  #finishProfile(state: State & { page: "finish-profile" }): Drawn {
    const { hold } = state;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.profile.${key}`, vars);
    const email = hold.identity.email;
    const toSignIn = (alert?: FormMessage) => {
      this.#values.set("email", email);
      this.#go({ ...this.#opening("sign-in"), alert });
    };
    const asked = this.#askFields(hold.fields, {
      problems: state.problems,
      nameLabels: {
        first_name: this.#t("authHosted.register.firstNameLabel"),
        last_name: this.#t("authHosted.register.lastNameLabel"),
      },
    });
    const signOut = textLink(this.#t("authHosted.acceptInvite.signOut"), () =>
      this.#unlessBusy(() => {
        toSignIn();
        this.#draw(true);
      }),
    );

    return {
      progress: this.#profileProgress(state.verify),
      heading: tx("title"),
      subtitle: tx(hold.fields.length === 1 ? "subtitleOne" : "subtitleMany", {
        app: (this.#config as DirectAuthConfig).product_display_name,
      }),
      alert: asked.stray
        ? { tone: "error", text: this.#t("authHosted.common.genericError") }
        : state.alert,
      focus:
        asked.summary ??
        asked.refused[0]?.control ??
        openingControl(asked.fields, asked.controls, {}),
      body: [
        form(
          [
            asked.summary,
            ...asked.nodes,
            button(this.#t("authHosted.acceptInvite.continue")),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const answers = this.#answers(hold.fields, target);

            this.#act(this.#submitter(event), async () => {
              try {
                const step = await this.#client.completeProfile({
                  completionToken: hold.completionToken,
                  ...answers,
                });

                this.#go(await this.#afterStep(step, email, false));
              } catch (caught) {
                const code = codeOf(caught);
                const problems = signupFieldProblems(caught);

                if (problems.length > 0) {
                  this.#go({
                    page: "finish-profile",
                    hold,
                    verify: state.verify,
                    problems,
                  });

                  return;
                }

                // The hold expired, was used, or its person can no longer
                // sign in: signing in again is the way on.
                if (code === "auth.profile_completion_invalid") {
                  toSignIn({
                    tone: "error",
                    text: this.#t("authHosted.mfaChallenge.expired"),
                  });

                  return;
                }

                if (code === "auth.account_deactivated") {
                  toSignIn(this.#refusal(caught));

                  return;
                }

                this.#go({
                  page: "finish-profile",
                  hold,
                  verify: state.verify,
                  alert:
                    code === "version_mismatch"
                      ? { tone: "error", text: tx("changed") }
                      : this.#refusal(caught),
                });
              }
            });
          },
          { "data-hp-fields": true },
        ),
        body(
          whoLine([
            ...withBold(tx("signedInAs", { email: "%%email%%" }), { email }),
            " ",
            signOut,
          ]),
        ),
      ],
    };
  }

  /**
   * The steps this sign-in showed, as the hosted page names them: signing
   * in, a second factor where one was asked, and this screen, the last.
   */
  #profileProgress(verify: boolean): HTMLElement {
    const labels = [
      this.#t("authHosted.common.signIn"),
      ...(verify ? [this.#t("authHosted.mfaEnroll.verifyStep")] : []),
      this.#t("authHosted.profile.stepLabel"),
    ];

    return stepIndicator({
      labels,
      current: labels.length,
      count: this.#t("authHosted.steps.count", {
        n: labels.length,
        total: labels.length,
      }),
      label: this.#t("authHosted.steps.progress"),
      done: (name) => this.#t("authHosted.steps.done", { step: name }),
    });
  }

  // ── Invitations ──

  /**
   * The hosted "Accept your invitation" page, chosen by the invitation:
   * `activate` asks for the names and a new password, `password_reset` for a
   * new password, and `add_to_app` and `grant` for the person's own
   * password, or for nothing while they are signed in here as the invited
   * address. Accept is never drawn where the API would refuse it.
   */
  #acceptInvite(state: State & { page: "accept-invite" }): Drawn {
    const config = this.#config as DirectAuthConfig;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.acceptInvite.${key}`, vars);
    const invite = state.invite;
    const language = this.#language();
    // Accepting opens no session: signing in follows, with the address in.
    const toSignIn = () => {
      if (invite) {
        this.#values.set("email", invite.email);
      }

      this.#go(this.#opening("sign-in"));
      this.#draw(true);
    };
    const signInLink = () =>
      body(links(this.#link(this.#t("authHosted.common.signIn"), toSignIn)));

    if (state.refusal || !invite) {
      return this.#inviteRefusal(
        state.refusal ?? "invalid",
        state.endedAt ?? null,
        signInLink,
      );
    }

    if (state.accepted) {
      return this.#inviteAccepted(state.accepted, toSignIn, signInLink);
    }

    const intent = invite.intent;
    const isReset = intent === "password_reset";
    const heading = isReset ? tx("resetTitle") : tx("title");
    const offer = invite.organization_name !== null ? invite : null;
    const access = offer ? this.#accessLine(offer) : null;

    const email = invite.email;
    const context =
      !isReset && invite.app_name
        ? tx("invitedTo", { app: invite.app_name })
        : undefined;
    const start =
      offer?.effective_from && Date.parse(offer.effective_from) > Date.now()
        ? offer.effective_from
        : null;
    const when = [
      start ? tx("starts", { date: inviteDate(start, language) }) : null,
      offer?.effective_to
        ? tx("ends", { date: inviteDate(offer.effective_to, language) })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const summaryBlock =
      offer && access
        ? summary(tx("summaryLabel"), [
            {
              term: tx("summaryOrganization"),
              value: offer.organization_name as string,
            },
            { term: tx("summaryAccess"), value: access },
            ...(when ? [{ term: tx("summaryWhen"), value: when }] : []),
            ...(offer.inviter_name
              ? [{ term: tx("summaryFrom"), value: offer.inviter_name }]
              : []),
          ])
        : null;
    const consentBlock =
      intent === "grant" && offer
        ? consent(tx("consent", { org: offer.organization_name as string }))
        : null;
    const reveal = this.#reveal();
    const readOnlyEmail = () =>
      // Shown, not sent: the invitation already names the address.
      field({
        id: this.#id("email"),
        name: "",
        label: tx("emailLabel"),
        type: "email",
        value: email,
        readonly: true,
      }).element;
    const accept = (
      event: SubmitEvent,
      details: {
        firstName?: string;
        lastName?: string;
        profile?: Record<string, string | number | boolean>;
        password?: string;
      },
    ) => {
      this.#act(this.#submitter(event), async () => {
        try {
          const accepted = await this.#client.acceptInvitation({
            token: state.token,
            ...details,
            language,
          });

          this.#go({
            page: "accept-invite",
            token: state.token,
            invite,
            accepted,
          });
          this.#forgetToken();
        } catch (caught) {
          const code = codeOf(caught) ?? "";
          const refusal = INVITE_REFUSALS[code];

          if (refusal && caught instanceof CanopyAuthError) {
            this.#go(
              this.#invitationRefused(state.token, invite, refusal, caught),
            );

            return;
          }

          const problems = signupFieldProblems(caught);

          // A password that came in was the person choosing it: the
          // password form stays in front of them. Refused fields say so
          // beside each.
          this.#go({
            page: "accept-invite",
            token: state.token,
            invite,
            readAs: state.readAs,
            preferPassword: Boolean(details.password),
            problems,
            alert: problems.length > 0 ? undefined : this.#refusal(caught),
            errorField: INVITE_PASSWORD_REFUSALS.has(code)
              ? "password"
              : undefined,
          });
        }
      });
    };

    // Someone already holding an account proves it is them. Which way is
    // open to them decides what the screen draws.
    if (intent === "grant" || intent === "add_to_app") {
      // The API says whether the person signed in here is the invitee, from
      // the token the invitation was read with; absent, nobody is.
      const invitee = state.preferPassword
        ? undefined
        : invite.signed_in_as_invitee;
      const passwordAllowed = invite.proof_methods.includes("password");

      if (invitee === true) {
        return {
          heading,
          subtitle: tx("subtitleGrantSession", { email }),
          context,
          alert: state.alert,
          body: [
            form(
              [
                summaryBlock,
                readOnlyEmail(),
                whoLine(
                  withBold(tx("signedInAs", { email: "%%email%%" }), {
                    email,
                  }),
                  { ok: true },
                ),
                consentBlock,
                button(tx("submit")),
              ],
              (event) => accept(event, {}),
            ),
          ],
        };
      }

      if (invitee === false) {
        const reopen = paragraph(tx("signOutThenReopen", { email }));
        // The API never names who is signed in; the client knows it when
        // the session is its own, was opened in this page, or was handed
        // to it by the page's server.
        const signedIn = this.#signedInEmail();

        return {
          heading,
          subtitle: tx("subtitleGrant"),
          context,
          alert: state.alert,
          body: [
            body(
              summaryBlock,
              signedIn === null
                ? null
                : whoLine(
                    withBold(
                      tx("signedInAsOther", {
                        signedIn: "%%signedIn%%",
                        email: "%%email%%",
                      }),
                      { signedIn, email },
                    ),
                  ),
              // The client ends the session wherever it is held: here, or
              // on the page's server, through its sign-out route.
              form(
                [
                  button(tx("signOut"), {
                    variant: "secondary",
                    icon: "signOut",
                  }),
                ],
                (event) => {
                  this.#act(this.#submitter(event), async () => {
                    await this.#client.signOut();
                    // Read again with nobody signed in, as reopening the
                    // hosted page does.
                    this.#go(await this.#readInvitation(state.token));
                  });
                },
              ),
              passwordAllowed
                ? links(
                    this.#link(tx("usePassword"), () => {
                      this.#go({
                        ...state,
                        preferPassword: true,
                        alert: undefined,
                      });
                      this.#draw(true);
                    }),
                  )
                : reopen,
            ),
          ],
        };
      }

      if (!passwordAllowed) {
        return {
          heading,
          subtitle: tx("subtitleGrant"),
          context,
          alert: state.alert,
          body: [
            body(
              summaryBlock,
              whoLine(
                [
                  offer && invite.requires_sso
                    ? tx("signInRequiredSso", {
                        org: offer.organization_name as string,
                      })
                    : tx("signInRequired"),
                ],
                { icon: "sso" },
              ),
              consentBlock,
              this.#linkButton(tx("signInToAccept"), toSignIn),
              paragraph(tx("signInThenReopen")),
            ),
          ],
        };
      }

      const password = field({
        id: this.#id("password"),
        name: "password",
        label: tx("passwordLabel"),
        type: "password",
        autocomplete: "current-password",
        after: intent === "grant" ? tx("existingPasswordHint") : undefined,
        error:
          state.errorField === "password" ? tx("checkPassword") : undefined,
        reveal,
      });

      return {
        heading,
        subtitle:
          intent === "grant" ? tx("subtitleGrant") : tx("subtitleAddToApp"),
        context,
        alert: state.alert,
        focus: password.input,
        body: [
          form(
            [
              summaryBlock,
              readOnlyEmail(),
              password.element,
              consentBlock,
              button(tx("submit")),
            ],
            (event) =>
              accept(event, {
                password: this.#read(
                  event.currentTarget as HTMLFormElement,
                  "password",
                ),
              }),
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
      reveal,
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
      reveal,
    });
    // Where the list places the password, both password fields go there;
    // a list without one, and a reset, ask them last.
    let passwordsPlaced = false;
    // A new person is asked what the invitation's Environment asks at
    // sign-up, the address shown and not typed; a reset asks a password.
    const list = intent === "activate" ? (invite.signup_fields ?? []) : [];
    const asked =
      intent === "activate"
        ? this.#askFields(list, {
            problems: state.problems,
            nameLabels: {
              first_name: tx("firstNameLabel"),
              last_name: tx("lastNameLabel"),
            },
            names: {
              first_name: invite.first_name,
              last_name: invite.last_name,
            },
            email: readOnlyEmail,
            password: () => {
              passwordsPlaced = true;

              const both = document.createDocumentFragment();

              both.append(password.element, confirm.element);

              return both;
            },
          })
        : null;

    return {
      heading,
      subtitle: isReset ? tx("subtitlePasswordReset") : tx("subtitleActivate"),
      context,
      alert: asked?.stray
        ? { tone: "error", text: this.#t("authHosted.common.genericError") }
        : state.alert,
      focus:
        state.errorField === "confirm_password"
          ? confirm.input
          : state.errorField === "password"
            ? password.input
            : (asked?.summary ??
              asked?.refused[0]?.control ??
              (asked
                ? openingControl(asked.fields, asked.controls, {
                    password: password.input,
                  })
                : password.input)),
      body: [
        form(
          [
            asked?.summary,
            asked ? summaryBlock : null,
            ...(asked?.nodes ?? []),
            passwordsPlaced ? null : password.element,
            passwordsPlaced ? null : confirm.element,
            button(isReset ? tx("resetSubmit") : tx("submit")),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const chosen = this.#read(target, "password");

            // Both passwords are compared before anything is sent.
            if (chosen !== this.#read(target, "confirm_password")) {
              this.#go({
                ...state,
                alert: { tone: "error", text: tx("mismatch") },
                errorField: "confirm_password",
              });
              this.#draw(true);

              return;
            }

            accept(event, {
              ...(asked ? this.#answers(list, target) : {}),
              password: chosen,
            });
          },
          { "data-hp-fields": true },
        ),
      ],
    };
  }

  /** "Agent at EU Office", "Agent at Acme", or the access with no role. */
  #accessLine(offer: {
    organization_name: string | null;
    node_name: string | null;
    role_name: string | null;
  }): string {
    if (!offer.role_name) {
      return this.#t("authHosted.acceptInvite.accessNoRole");
    }

    return this.#t("authHosted.acceptInvite.accessAt", {
      role: offer.role_name,
      place: offer.node_name ?? (offer.organization_name as string),
    });
  }

  /** The address signed in with this client now, or `null`. */
  #signedInEmail(): string | null {
    return this.#client.getIdentity()?.email ?? null;
  }

  /** Why the invitation can no longer be accepted, each reason in its own words. */
  #inviteRefusal(
    refusal: InviteRefusal,
    ended: string | null,
    signInLink: () => HTMLElement,
  ): Drawn {
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.acceptInvite.${key}`, vars);
    const mark = INVITE_REFUSAL_MARKS[refusal];

    if (refusal === "windowEnded") {
      return {
        heading: tx("windowEndedTitle"),
        subtitle: ended
          ? tx("windowEndedBody", {
              date: inviteDate(ended, this.#language()),
            })
          : tx("unavailableBody"),
        mark,
        body: [],
      };
    }

    if (refusal === "unavailable" || refusal === "inactive") {
      return {
        heading: tx("unavailableTitle"),
        subtitle:
          refusal === "inactive" ? tx("inactiveBody") : tx("unavailableBody"),
        mark,
        body: [],
      };
    }

    // The way on for someone who now holds an account is signing in.
    return {
      heading: tx(`${refusal}Title`),
      subtitle: tx(`${refusal}Body`),
      mark,
      body: refusal === "accepted" ? [signInLink()] : [],
    };
  }

  /**
   * The invitation accepted, said as the hosted page says it from what
   * accepting did, with the way on.
   */
  #inviteAccepted(
    accepted: AcceptedInvitation,
    toSignIn: () => void,
    signInLink: () => HTMLElement,
  ): Drawn {
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#t(`authHosted.acceptInvite.${key}`, vars);
    const isReset = accepted.intent === "password_reset";
    const org = accepted.organization_name;

    if (org === null) {
      // An Account invitation into no Environment names no application, and
      // leaves nowhere to sign in yet.
      if (accepted.app_name === null && !isReset) {
        return {
          heading: tx("title"),
          alert: { tone: "success", text: tx("successDirectoryOnly") },
          body: [],
        };
      }

      return {
        heading: isReset ? tx("resetTitle") : tx("title"),
        alert: { tone: "success", text: tx("success") },
        body: [signInLink()],
      };
    }

    const access = this.#accessLine(accepted);
    const exit = body(this.#linkButton(tx("continue"), toSignIn));

    if (accepted.already_member) {
      return {
        heading: tx("alreadyMemberTitle", { org }),
        subtitle: accepted.role_name
          ? tx("alreadyMemberAccess", { access })
          : undefined,
        mark: { icon: "success", tone: "success" },
        body: [exit],
      };
    }

    const start =
      accepted.effective_from &&
      Date.parse(accepted.effective_from) > Date.now()
        ? accepted.effective_from
        : null;
    const line = start
      ? tx("joinedStarts", {
          access,
          date: inviteDate(start, this.#language()),
        })
      : tx("joinedAccess", { access });

    return {
      heading: tx("joinedTitle", { org }),
      subtitle:
        accepted.intent === "grant"
          ? `${line} ${tx("joinedOthersUnchanged")}`
          : line,
      mark: { icon: "success", tone: "success" },
      body: [exit],
    };
  }
}
