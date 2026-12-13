import type {
  AccountFactor,
  AccountProfile,
  AccountSecurity,
  AccountSessionsPage,
  FactorEnrolled,
  LinkedAccount,
  StepUpProofKind,
  TotpEnrollmentStart,
  TrustedDevice,
} from "./account.js";
import type {
  BuiltInSignupField,
  CanopyDirectClient,
  CustomSignupField,
  DirectAuthConfig,
  DirectAuthText,
  DirectSessionSnapshot,
  SignupAnswer,
  SignupAnswers,
  SignupField,
  SignupFieldProblem,
} from "./direct.js";
// Through the main entry, as `sign-in-form.ts` explains: the form is its own
// entry, and taking the client and the errors from `./index.js` makes its
// build load the main entry's copy rather than carry a second one.
import {
  CanopyAuthError,
  createCanopyDirectClient,
  SIGNUP_FIELDS_INVALID,
  signupFieldProblems,
} from "./index.js";
import {
  alert,
  backLink,
  body,
  brandMark,
  busyLabel,
  button,
  checkbox,
  choice,
  codeField,
  codeGrid,
  copyBox,
  copyButton,
  customContent,
  DownloadFile,
  dropStylesheet,
  emptyState,
  errorSummary,
  type Field,
  field,
  fieldset,
  footerLinks,
  form,
  type FormIcon,
  h,
  headingNodes,
  icon,
  linkButton,
  links,
  listRow,
  methodRows,
  noteWithCounts,
  pageTabs,
  pair,
  paragraph,
  providerMark,
  qrBlock,
  radioChoices,
  rowButton,
  rowLink,
  rowMenu,
  rows,
  rowsWithFooter,
  saveBar,
  type SaveBarState,
  section,
  sectionButton,
  type SignupFieldValues,
  signupFieldControls,
  stateBadge,
  textAnchor,
  wearStylesheet,
  webAuthnAvailable,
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
import { SESSION_OVER_CODES } from "./session-over.js";

/**
 * The embedded account form: the hosted security pages, drawn inside the
 * customer's own page through the Direct API for the person signed in
 * there. Every word comes from the Environment's text for the `account`
 * form, every rule from its stylesheet; the form draws the screens, reads
 * what each needs and talks to the client, and nothing else.
 */

/** Each screen the form moves between. */
export type AccountScreen =
  | "security"
  | "profile"
  | "change-password"
  | "set-password"
  | "change-email"
  | "confirm-email"
  | "link-account"
  | "unlink-account"
  | "verify"
  | "add-method"
  | "add-authenticator"
  | "add-security-key"
  | "add-passkey"
  | "recovery-codes"
  | "remove-method"
  | "regenerate-codes"
  | "sign-out-everywhere"
  | "stop-trusting-devices"
  | "session-ended"
  | "signed-out-everywhere";

/** Why the form stopped: the session ended, or the person signed out everywhere. */
export interface AccountSessionEnded {
  reason: "ended" | "signed-out-everywhere";
}

/**
 * The event the form's root dispatches when there is no session to show,
 * or the session ends while the form is open. Bubbles; its `detail` is an
 * `AccountSessionEnded`.
 */
export const SESSION_ENDED_EVENT = "canopy-account:session-ended";

export interface MountAccountOptions {
  /**
   * The Direct API client the person is signed in with. Pass the one the
   * rest of the app reads the session from; without one, the form creates
   * its own from `publishableKey` and `baseUrl`.
   */
  client?: CanopyDirectClient;
  /** The Environment's `web` publishable key, when no `client` is passed. */
  publishableKey?: string;
  /** Where the Direct API is, when no `client` is passed (see `createCanopyDirectClient`). */
  baseUrl?: string;
  /**
   * The language to show, when the Environment offers it. Otherwise the
   * browser's first language the Environment offers, else its default.
   * Emails the form sends are written in the language shown.
   */
  language?: string;
  /** Open on the security settings (the default) or on the profile. */
  initialScreen?: "security" | "profile";
  /**
   * Published tokens to set on the form's root, over the Environment's own
   * look: `{ "--hp-button-radius": "999px" }`.
   */
  appearance?: Record<`--hp-${string}`, string>;
  /**
   * Where linking a social account comes back to: one of the Environment's
   * redirect URLs. Default: this page, without its query.
   */
  returnUrl?: string;
  /**
   * There is no session, or it ended while the form was open. The form
   * shows that the session has ended and does not navigate; the app decides
   * where to send the person.
   */
  onSessionEnded?: (ended: AccountSessionEnded) => void;
  /** The form moved to another screen. */
  onScreenChange?: (screen: AccountScreen) => void;
}

export interface AccountFormHandle {
  /** Settles once the first screen (or the failure to load one) is drawn. */
  readonly ready: Promise<void>;
  /** The screen shown now, or `null` while loading or after a failed load. */
  readonly screen: AccountScreen | null;
  /** Show the form in another language the Environment offers, where it stands. */
  setLanguage(language: string): Promise<void>;
  /** Go to the security settings or the profile, read afresh. */
  showScreen(screen: "security" | "profile"): void;
  /** Take the form out of the page, with everything it added. */
  unmount(): void;
}

/** A second factor a step-up can be given with. */
type SecondProof = "webauthn" | "totp" | "recovery_code";

/** How the person proves it's them before a change, from `step_up_proofs`. */
type Proof =
  | { kind: "factors"; factors: SecondProof[] }
  | { kind: "password" }
  | { kind: "email_code" }
  | { kind: "none" };

/** What a "Verify it's you" is in front of. */
type Purpose =
  | { kind: "add" }
  | { kind: "add_passkey" }
  | { kind: "remove"; factor: { id: string; label: string }; passkey: boolean }
  | { kind: "regenerate" };

/** The field a refusal belongs to, so its message sits under it. */
type AccountField =
  | "current_password"
  | "new_password"
  | "confirm_password"
  | "new_email"
  | "code";

/** What a change form remembers between drawings of itself. */
interface ChangeForm {
  errorField?: AccountField | undefined;
  selected?: SecondProof | undefined;
  codeSent?: boolean | undefined;
  webauthnFailed?: boolean | undefined;
}

/** Everything the security settings show, as last read. */
interface Overview {
  security: AccountSecurity;
  profile: AccountProfile;
  factors: AccountFactor[];
  devices: TrustedDevice[];
  sessions: AccountSessionsPage;
  links: LinkedAccount[];
}

/** Where the form stands: the screen, and what that screen is showing. */
type State = { alert?: FormMessage | undefined } & (
  | { page: "security"; data: Overview }
  | {
      page: "profile";
      profile: AccountProfile;
      /** What the person had in the form when a save was refused. */
      typed?: SignupFieldValues;
      /** The fields the refused save was refused for. */
      problems?: SignupFieldProblem[];
      /** The changes were just saved. */
      saved?: boolean;
    }
  | ({ page: "password" } & ChangeForm)
  | ({ page: "email"; newEmail?: string; ssoManaged?: boolean } & ChangeForm)
  | { page: "email-code"; email: string }
  | ({
      page: "linked";
      action: "link" | "unlink";
      id: string;
      name: string;
    } & ChangeForm)
  | {
      page: "step-up";
      purpose: Purpose;
      active?: SecondProof;
      fieldError?: boolean;
      webauthnFailed?: boolean;
    }
  | {
      page: "first-proof";
      purpose: Purpose;
      codeSent?: boolean;
      errorField?: AccountField | undefined;
    }
  | { page: "add-method" }
  | {
      page: "add-totp";
      enrollment: TotpEnrollmentStart;
      label?: string;
      codeRejected?: boolean;
      expired?: boolean;
    }
  | {
      page: "add-webauthn";
      passkey: boolean;
      failed?: boolean;
      label?: string;
    }
  | {
      page: "codes";
      codes: string[];
      done: FormMessage | undefined;
      ackError?: boolean;
    }
  | { page: "confirm"; kind: "sign_out_everywhere" | "revoke_all_devices" }
  | { page: "ended" }
  | { page: "signed-out" }
);

/** What one screen draws inside the form. */
interface Drawn {
  heading: string;
  subtitle?: string | undefined;
  mark?: { icon: FormIcon; tone?: "quiet" | "success" | undefined } | undefined;
  alert?: FormMessage | undefined;
  /** What goes between the heading and the alert, such as the tabs. */
  lead?: Node | undefined;
  /** The way back to the security settings above the heading. */
  back?: boolean;
  body: (Node | null)[];
  /** What takes focus when the screen is drawn after something the person did. */
  focus?: HTMLElement | undefined;
}

/** The step-up proofs that are second factors, in the order the hosted page offers them. */
const SECOND_PROOFS: readonly SecondProof[] = [
  "webauthn",
  "totp",
  "recovery_code",
];

/** Each second factor's icon in the method rows, the same as the sign-in challenge's. */
const PROOF_ICONS: Record<SecondProof, FormIcon> = {
  webauthn: "key",
  totp: "phone",
  recovery_code: "lock",
};

/** The hint a change form's step-up shows for its one factor. */
const PROOF_HINTS: Record<SecondProof, string> = {
  webauthn: "stepUp.webauthn_hint",
  totp: "stepUp.totp_hint",
  recovery_code: "stepUp.recovery_hint",
};

/** The short line under the field a refusal belongs to. */
const FIELD_HINTS: Record<AccountField, string> = {
  current_password: "account.check_current",
  new_password: "account.choose_different",
  confirm_password: "account.enter_same_twice",
  new_email: "account.enter_different_address",
  code: "stepUp.check_code",
};

/**
 * The words the security page shows for a refused link or unlink, by the
 * refusal's code. Any other code reads as a link that did not work
 * (`failed`), as it does on that page: a link code that is spent, expired
 * or another's (`social.link_code_invalid`, `social.link_code_not_yours`)
 * has no words of its own there, by design, and neither has a claim made
 * with nobody signed in (`login_required`).
 */
const LINKED_ACCOUNT_REFUSALS: Record<string, string> = {
  "social.link_taken": "linkTaken",
  "social.provider_already_linked": "alreadyLinked",
  "social.identity_sso_managed": "ssoManaged",
  "social.provider_not_enabled": "providerOff",
  "social.provider_unavailable": "providerUnreachable",
  "social.last_sign_in_method": "lastSignInMethod",
  "social.link_not_found": "notFound",
  "mfa.step_up_email_code_not_offered": "codeNotOffered",
  "mfa.email_otp_rate_limited": "codeTooSoon",
};

/** The refusals whose sentence names the provider, as the security page lists them. */
const NAMED_REFUSALS: ReadonlySet<string> = new Set([
  "linkTaken",
  "alreadyLinked",
  "providerOff",
  "providerUnreachable",
  "failed",
]);

/** The browser and the operating system a user-agent string names, as the hosted page reads them. */
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\b(OPR|Opera)\//, "Opera"],
  [/\b(Firefox|FxiOS)\//, "Firefox"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(Chrome|CriOS)\//, "Chrome"],
  [/\bVersion\/[\d.]+.*\bSafari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, "iOS"],
  [/\biPad\b/, "iPadOS"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows NT\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMac OS X\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

/** The longest first or last name the profile saves. */
const NAME_MAX_LENGTH = 100;

const NAME_KEYS = ["first_name", "last_name"] as const;

/**
 * The two names as the profile asks them: each required only where the
 * Environment's list holds it as required, as the API checks them.
 */
function nameFields(fields: readonly SignupField[]): BuiltInSignupField[] {
  return NAME_KEYS.map((key) => ({
    key,
    type: "built_in",
    required: fields.some((asked) => asked.key === key && asked.required),
  }));
}

/** Saved answers as the controls hold them: text, and a ticked box as `"true"`. */
function formValues(answers: SignupAnswers): Record<string, string> {
  const values: Record<string, string> = {};

  for (const [key, answer] of Object.entries(answers)) {
    if (answer === false) {
      continue;
    }

    values[key] = String(answer);
  }

  return values;
}

/**
 * What each field shows: after a refused save, what the person had in each
 * field they may change, and otherwise what is saved.
 */
function shownValues(
  saved: SignupFieldValues,
  typed: SignupFieldValues | undefined,
  editable: ReadonlySet<string>,
): SignupFieldValues {
  if (!typed) {
    return saved;
  }

  const profile: Record<string, string> = { ...saved.profile };

  for (const key of editable) {
    if (key === "first_name" || key === "last_name") {
      continue;
    }

    const value = typed.profile?.[key];

    if (value === undefined) {
      delete profile[key];
    } else {
      profile[key] = value;
    }
  }

  return {
    first_name: editable.has("first_name")
      ? (typed.first_name ?? saved.first_name)
      : saved.first_name,
    last_name: editable.has("last_name")
      ? (typed.last_name ?? saved.last_name)
      : saved.last_name,
    profile,
  };
}

/** What the profile form holds for each field the person may change. */
function typedValues(
  target: HTMLFormElement,
  shown: readonly CustomSignupField[],
  editable: ReadonlySet<string>,
): SignupFieldValues {
  const read = (name: string): string | undefined => {
    const control = target.elements.namedItem(name);

    if (control instanceof HTMLInputElement && control.type === "checkbox") {
      return control.checked ? "true" : undefined;
    }

    return control instanceof HTMLInputElement ||
      control instanceof HTMLTextAreaElement ||
      control instanceof HTMLSelectElement
      ? control.value
      : undefined;
  };
  const profile: Record<string, string> = {};

  for (const asked of shown) {
    const value = editable.has(asked.key)
      ? read(`profile[${asked.key}]`)
      : undefined;

    if (value !== undefined) {
      profile[asked.key] = value;
    }
  }

  return {
    first_name: editable.has("first_name") ? read("first_name") : undefined,
    last_name: editable.has("last_name") ? read("last_name") : undefined,
    profile,
  };
}

/**
 * The profile form read as a change to the answers, as the hosted Profile
 * tab reads it: every field the person may change, by its type. A box left
 * unticked is sent as unticked unless it is optional and was never
 * answered, where leaving it alone is not an answer; text left empty takes
 * away the answer given; a number is sent as one where the text reads as one, and
 * otherwise as the text, for the API to refuse with the field named.
 */
function profileChange(
  shown: readonly CustomSignupField[],
  typed: SignupFieldValues,
  answered: SignupAnswers,
): Record<string, SignupAnswer | null> {
  const change: Record<string, SignupAnswer | null> = {};

  for (const asked of shown) {
    if (!asked.person_can_edit) {
      continue;
    }

    const raw = typed.profile?.[asked.key];

    if (asked.type === "checkbox") {
      const ticked = raw === "true";

      if (ticked || asked.required || Object.hasOwn(answered, asked.key)) {
        change[asked.key] = ticked;
      }

      continue;
    }

    const text = (raw ?? "").trim();

    // Empty takes an answer away; with none given, there is nothing to send.
    if (text === "") {
      if (Object.hasOwn(answered, asked.key)) {
        change[asked.key] = null;
      }

      continue;
    }

    change[asked.key] =
      asked.type === "number" && /^-?\d+(\.\d+)?$/.test(text)
        ? Number(text)
        : // A form holds a line break as CR LF; an answer keeps LF alone.
          text.replace(/\r\n/g, "\n");
  }

  return change;
}

/** The words last read in each language, for the message a failed load shows. */
const HELD_TEXTS = new Map<string, DirectAuthText>();

let mounted = 0;

function codeOf(error: unknown): string | undefined {
  return error instanceof CanopyAuthError ? error.code : undefined;
}

function sessionEnded(error: unknown): boolean {
  return SESSION_OVER_CODES.has(codeOf(error) ?? "");
}

/** Whether `url` is a social account link coming back. */
function isLinkReturn(url: URL): boolean {
  const params = url.searchParams;

  return (
    params.has("state") && (params.has("link_code") || params.has("error"))
  );
}

function first(table: [RegExp, string][], value: string): string | null {
  return table.find(([pattern]) => pattern.test(value))?.[1] ?? null;
}

/**
 * Thrown inside a submit when the browser's passkey prompt did not prove
 * it, which the form shows in its passkey panel rather than as a refusal.
 */
const PASSKEY_FAILED = new Error("The passkey did not prove it.");

/**
 * Draw the account form inside `element`, for the person signed in with
 * the client. It reads the Environment's configuration, the `account`
 * form's words and the stylesheet, then the security settings, and shows
 * nothing until they arrive. It finishes a social account link the page has
 * just come back from. With no session, or once the session ends, it shows
 * that the session has ended, calls `onSessionEnded` and dispatches
 * `canopy-account:session-ended` from its root, and leaves the page where
 * it is.
 *
 * On a page a link returns to, mount the form before calling the client's
 * `start()`: the form reads the return from the address as it mounts, and
 * the two then share one redemption.
 */
export function mountAccount(
  element: HTMLElement,
  options: MountAccountOptions,
): AccountFormHandle {
  return new AccountForm(element, options).handle();
}

class AccountForm {
  readonly #client: CanopyDirectClient;
  readonly #options: MountAccountOptions;
  readonly #root: HTMLDivElement;
  readonly #col: HTMLDivElement;
  /** The card the screens are drawn on, in the branding's own surface. */
  readonly #card: HTMLDivElement;
  readonly #ids: string;
  readonly #ready: Promise<void>;
  /**
   * The page's address as the form found it. Read at once, because the
   * client's `start()`, which the app may call while the form is loading,
   * takes a link's return out of the address.
   */
  readonly #arrivedAt: URL;
  readonly #unsubscribe: () => void;

  #config: DirectAuthConfig | undefined;
  #words: Words | undefined;
  #stylesheet: string | undefined;
  #state: State | undefined;
  /** The security settings as last read, which the screens they open act on. */
  #data: Overview | undefined;
  #shown: AccountScreen | null = null;
  /** The session's status as the client last reported it. */
  #status: DirectSessionSnapshot["status"];
  /** Signing out everywhere, which ends this session on purpose. */
  #signingOut = false;
  #busy = false;
  #leaving = false;
  #ending = false;
  #disposed = false;
  /** The recovery codes' file, while the screen that shows them is shown. */
  readonly #codesFile = new DownloadFile();

  constructor(element: HTMLElement, options: MountAccountOptions) {
    if (!options.client && !(options.publishableKey && options.baseUrl)) {
      throw new TypeError(
        "mountAccount needs a client, or a publishableKey and a baseUrl.",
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
    this.#ids = `hp-a${mounted}-`;
    this.#options = options;
    this.#client =
      options.client ??
      createCanopyDirectClient({
        publishableKey: options.publishableKey as string,
        baseUrl: options.baseUrl as string,
      });
    this.#card = h("div", { class: "hp-card" });
    this.#col = h("div", { class: "hp-col hp-col--wide" }, this.#card);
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

  handle(): AccountFormHandle {
    const shown = () => this.#shown;

    return {
      ready: this.#ready,
      get screen() {
        return shown();
      },
      setLanguage: (language) => this.#setLanguage(language),
      showScreen: (screen) => {
        if (!this.#config || !this.#words || this.#ending) {
          return;
        }

        this.#goTo(screen);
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
        this.#client.getText(language, { form: "account" }),
        this.#client.getCss(),
      ]);

      if (this.#disposed) {
        return;
      }

      this.#config = config;
      this.#hold(text);
      this.#wear(css.root_class, css.css);
      this.#state = await this.#arrival();
    } catch (caught) {
      if (this.#disposed) {
        return;
      }

      if (sessionEnded(caught)) {
        this.#end("ended");

        return;
      }

      this.#failed();

      return;
    }

    if (!this.#disposed && !this.#ending) {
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
   * The screen the form opens on: a social account link coming back, read
   * with the session restored; otherwise the opening screen, once the
   * session is known.
   */
  async #arrival(): Promise<State> {
    const url = this.#arrivedAt;

    if (isLinkReturn(url)) {
      // `start()` redeems the return once, even when the app also calls it.
      const result = await this.#client.start();

      if (result.status === "linked") {
        return this.#overview((data) =>
          this.#notice(
            "account_linked",
            data.links.find((link) => link.slug === result.provider)?.label ??
              result.provider,
          ),
        );
      }

      if (result.status === "error") {
        const refusal = result.error;
        const slug = result.provider;

        // Named as the page offering the provider names it, or as the
        // account already linked there does.
        return this.#overview((data) =>
          this.#linkRefusal(
            refusal,
            data.security.linkable_social_providers.find(
              (provider) => provider.slug === slug,
            )?.label ??
              data.links.find((link) => link.slug === slug)?.label ??
              slug ??
              "",
          ),
        );
      }
    } else if (this.#client.getSnapshot().status === "loading") {
      // The session is restored once, whoever asks for it first.
      await this.#client.start();
    }

    return this.#options.initialScreen === "profile"
      ? this.#profile()
      : this.#overview();
  }

  /** The security settings, read afresh, with the message `alert` writes from them. */
  async #overview(
    alert?: (data: Overview) => FormMessage | undefined,
  ): Promise<State> {
    const client = this.#client;
    const [security, profile, factors, devices, sessions, links] =
      await Promise.all([
        client.getSecurity(),
        client.getProfile(),
        client.listMfaFactors(),
        client.listTrustedDevices(),
        client.listSessions(),
        client.listLinkedAccounts(),
      ]);
    const data = { security, profile, factors, devices, sessions, links };

    this.#data = data;

    return { page: "security", data, alert: alert?.(data) };
  }

  /** The profile, read afresh. */
  async #profile(alert?: FormMessage): Promise<State> {
    const profile = await this.#client.getProfile();

    return { page: "profile", profile, alert };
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
      FALLBACK_WORDS.retry,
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
          : FALLBACK_WORDS.accountMessage,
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
    const text = await this.#client.getText(chosen, { form: "account" });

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
    this.#root.remove();
    this.#codesFile.release();
    // A proof earned in the form leaves with it, so app code cannot ride on
    // it once the form is gone; the page's server drops one it holds.
    this.#client.clearStepUp();

    if (this.#stylesheet !== undefined) {
      dropStylesheet(this.#stylesheet);
    }
  }

  // ── The session ending ──

  /**
   * The client's session changed: one that was signed in and now is not
   * has ended. A session the page's server holds may read as signed out
   * all along, so only the change is read, never the status alone.
   */
  #sessionChanged(): void {
    const was = this.#status;

    this.#status = this.#client.getSnapshot().status;

    if (
      was === "signed-in" &&
      this.#status === "signed-out" &&
      !this.#signingOut &&
      this.#words &&
      !this.#disposed
    ) {
      this.#end("ended");
    }
  }

  /** Show that the session has ended, and tell the app, once. */
  #end(reason: AccountSessionEnded["reason"]): void {
    if (this.#ending || this.#disposed) {
      return;
    }

    this.#ending = true;
    this.#data = undefined;
    this.#state = { page: reason === "ended" ? "ended" : "signed-out" };

    if (this.#words) {
      this.#draw(true);
    }

    const detail: AccountSessionEnded = { reason };

    this.#options.onSessionEnded?.(detail);
    this.#root.dispatchEvent(
      new CustomEvent(SESSION_ENDED_EVENT, {
        bubbles: true,
        composed: true,
        detail,
      }),
    );
  }

  // ── Drawing ──

  #draw(moveFocus: boolean): void {
    const state = this.#state;

    if (!state || !this.#words) {
      return;
    }

    const drawn = this.#screen(state);
    const wide = state.page !== "ended" && state.page !== "signed-out";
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
    const screen = this.#screenName(state);
    const page = this.#pageOf(state);

    this.#root.removeAttribute("aria-busy");
    this.#root.dataset["page"] = page;
    this.#col.dataset["page"] = page;
    this.#col.className = wide ? "hp-col hp-col--wide" : "hp-col";
    this.#card.replaceChildren(
      ...[
        brandMark(this.#config?.branding ?? {}),
        drawn.back
          ? backLink(
              this.#t("authHosted.mfaManage.done.back_to_security"),
              () => this.#goTo("security"),
            )
          : null,
        head,
        drawn.lead ?? null,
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
    if (state.page !== "codes") {
      this.#codesFile.release();
    }

    if (this.#shown !== screen) {
      this.#shown = screen;
      this.#options.onScreenChange?.(screen);
    }

    if (moveFocus) {
      (drawn.focus ?? (head.querySelector("h1") as HTMLElement)).focus();
    }
  }

  /**
   * The column around the card, as the hosted pages draw it: the
   * customer's notice above the card, and under it their footer content
   * and then the support, terms and privacy links and the attribution mark.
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

  /** The screen's name, for `screen` and `onScreenChange`. */
  #screenName(state: State): AccountScreen {
    switch (state.page) {
      case "security":
        return "security";
      case "profile":
        return "profile";
      case "password":
        return this.#settingPassword() ? "set-password" : "change-password";
      case "email":
        return "change-email";
      case "email-code":
        return "confirm-email";
      case "linked":
        return state.action === "link" ? "link-account" : "unlink-account";
      case "step-up":
      case "first-proof":
        return state.purpose.kind === "remove"
          ? "remove-method"
          : state.purpose.kind === "regenerate"
            ? "regenerate-codes"
            : "verify";
      case "add-method":
        return "add-method";
      case "add-totp":
        return "add-authenticator";
      case "add-webauthn":
        return state.passkey ? "add-passkey" : "add-security-key";
      case "codes":
        return "recovery-codes";
      case "confirm":
        return state.kind === "sign_out_everywhere"
          ? "sign-out-everywhere"
          : "stop-trusting-devices";
      case "ended":
        return "session-ended";
      case "signed-out":
        return "signed-out-everywhere";
    }
  }

  /** The hosted page the screen is, which `data-page` carries. */
  #pageOf(state: State): string {
    switch (state.page) {
      case "password":
      case "email":
      case "email-code":
      case "linked":
      case "first-proof":
        return "security-account";
      case "step-up":
        return state.purpose.kind === "remove"
          ? "security-remove-factor"
          : state.purpose.kind === "regenerate"
            ? "security-codes-regen"
            : "security-add-factor";
      case "add-method":
      case "add-totp":
      case "add-webauthn":
      case "codes":
        return "security-add-factor";
      default:
        return "security";
    }
  }

  #screen(state: State): Drawn {
    switch (state.page) {
      case "security":
        return this.#securityPage(state);
      case "profile":
        return this.#profilePage(state);
      case "password":
        return this.#passwordPage(state);
      case "email":
        return this.#emailPage(state);
      case "email-code":
        return this.#emailCodePage(state);
      case "linked":
        return this.#linkedPage(state);
      case "step-up":
        return this.#stepUpPage(state);
      case "first-proof":
        return this.#firstProofPage(state);
      case "add-method":
        return this.#addMethodPage(state);
      case "add-totp":
        return this.#totpPage(state);
      case "add-webauthn":
        return this.#webAuthnPage(state);
      case "codes":
        return this.#codesPage(state);
      case "confirm":
        return this.#confirmPage(state);
      case "ended":
        return {
          heading: this.#m("expired_title"),
          subtitle: this.#m("session_expired"),
          mark: { icon: "clock", tone: "quiet" },
          body: [],
        };
      case "signed-out":
        return {
          heading: this.#m("sessions.signed_out_title"),
          subtitle: this.#m("sessions.signed_out_body"),
          mark: { icon: "signOut", tone: "success" },
          body: [],
        };
    }
  }

  // ── Shared pieces ──

  #t(key: string, vars?: Record<string, string | number>): string {
    return (this.#words as Words).get(key, vars);
  }

  /** A security page text, by its key under `authHosted.mfaManage`. */
  #m(key: string, vars?: Record<string, string | number>): string {
    return this.#t(`authHosted.mfaManage.${key}`, vars);
  }

  #refusal(error: unknown): FormMessage {
    return (this.#words as Words).refusal(error);
  }

  #id(name: string): string {
    return `${this.#ids}${name}`;
  }

  #language(): string {
    return (this.#words as Words).text.language;
  }

  #security(): AccountSecurity {
    return (this.#data as Overview).security;
  }

  #settingPassword(): boolean {
    return !this.#data?.security.can_change_password;
  }

  #reveal() {
    return {
      show: this.#t("authHosted.shell.show"),
      hide: this.#t("authHosted.shell.hide"),
    };
  }

  /** A field value from a submitted form. */
  #read(target: HTMLFormElement, name: string): string {
    const value = new FormData(target).get(name);

    return typeof value === "string" ? value : "";
  }

  #go(state: State): void {
    this.#state = state;
  }

  /**
   * Drop the step-up proof the client holds: an action that finished, or
   * one the person left, carries none into the next, as on the hosted page.
   */
  #forget(): void {
    this.#client.clearStepUp();
  }

  /** Open the security settings or the profile, read afresh, leaving whatever was open. */
  #goTo(screen: "security" | "profile"): void {
    this.#act(null, async () => {
      this.#forget();
      this.#go(
        screen === "profile" ? await this.#profile() : await this.#overview(),
      );
    });
  }

  /** Back to the security settings, saying what the action did. */
  async #done(key: string, name?: string): Promise<void> {
    this.#forget();
    this.#go(await this.#overview(() => this.#notice(key, name)));
  }

  /**
   * The success alert for what an action did, as the security page draws
   * it: a notice that names something (`name` given) is drawn only with a
   * name, trimmed and kept short; with an empty one, nothing is said.
   */
  #notice(key: string, name?: string): FormMessage | undefined {
    if (name === undefined) {
      return { tone: "success", text: this.#m(`notices.${key}`) };
    }

    const named = name.trim().slice(0, 80);

    if (named === "") {
      return undefined;
    }

    return {
      tone: "success",
      text: this.#m(`notices.${key}`, { name: named }),
    };
  }

  /**
   * Move to `state` and draw it, with no request. Links stay live while a
   * request is out, as the hosted page's do, so one pressed then does
   * nothing, as every button does.
   */
  #show(state: State): void {
    if (this.#busy) {
      return;
    }

    this.#go(state);
    this.#draw(true);
  }

  /**
   * Run what a control asks for, once: every button is disabled while the
   * request is out, a second press does nothing, and the screen is drawn
   * again with the answer. A session that ended on the way shows so.
   */
  #act(
    trigger: HTMLElement | null,
    task: () => Promise<void>,
    busyText?: string,
  ): void {
    if (this.#busy || this.#disposed || this.#ending) {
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
        if (sessionEnded(caught)) {
          this.#busy = false;
          this.#end("ended");

          return;
        }

        this.#state = {
          ...(this.#state as State),
          alert: this.#refusal(caught),
        };
      })
      .finally(() => {
        this.#busy = false;

        if (!this.#disposed && !this.#leaving && !this.#ending) {
          this.#draw(true);
        }
      });
  }

  #submitter(event: SubmitEvent): HTMLElement | null {
    return event.submitter;
  }

  /**
   * The proof the person gives before a change, from what they hold. A
   * proof given for an earlier action is never taken for this one, as the
   * hosted pages carry none from one action to the next.
   */
  #proof(): Proof {
    const proofs: readonly StepUpProofKind[] = this.#security().step_up_proofs;
    const factors = proofs.filter((proof): proof is SecondProof =>
      (SECOND_PROOFS as readonly string[]).includes(proof),
    );

    if (factors.length > 0) {
      return { kind: "factors", factors };
    }

    if (proofs.includes("password")) {
      return { kind: "password" };
    }

    if (proofs.includes("email_code")) {
      return { kind: "email_code" };
    }

    return { kind: "none" };
  }

  /** Give a step-up with a second factor; a passkey that did not prove it throws `PASSKEY_FAILED`. */
  async #stepUp(factor: SecondProof, code: string): Promise<void> {
    if (factor === "webauthn") {
      try {
        await this.#client.stepUpWithPasskey();
      } catch (caught) {
        if (sessionEnded(caught)) {
          throw caught;
        }

        throw PASSKEY_FAILED;
      }

      return;
    }

    if (factor === "totp") {
      await this.#client.stepUpWithTotp(code);

      return;
    }

    await this.#client.stepUpWithRecoveryCode(code);
  }

  /** "Email me a code": the code that confirms it's them, for a person with no password and no factor. */
  async #sendCode(): Promise<void> {
    await this.#client.sendStepUpEmailCode({ language: this.#language() });
  }

  /** What a change form says about a refusal, and the field it belongs to. */
  #accountRefusal(error: unknown): {
    message: FormMessage;
    field?: AccountField;
    ssoManaged?: boolean;
  } {
    const own = (key: string, field?: AccountField) => ({
      message: { tone: "error" as const, text: this.#t(key) },
      ...(field ? { field } : {}),
    });

    switch (codeOf(error)) {
      case "auth.current_password_incorrect":
        return own(
          "authHosted.mfaManage.account.current_incorrect",
          "current_password",
        );
      case "auth.password_breached":
        return own("authHosted.mfaManage.account.breached", "new_password");
      case "auth.password_length":
        return {
          message: {
            tone: "error",
            text: this.#t("authHosted.mfaManage.account.length", {
              min: (this.#config as DirectAuthConfig).password_policy
                .min_length,
              max: (this.#config as DirectAuthConfig).password_policy
                .max_length,
            }),
          },
          field: "new_password",
        };
      case "mfa.step_up_required":
      case "mfa.step_up_invalid":
        return own("authHosted.mfaManage.stepUp.invalid", "code");
      case "auth.email_change_same_email":
        return own("authHosted.mfaManage.account.same_email", "new_email");
      case "auth.email_change_sso_managed":
        return {
          ...own("authHosted.mfaManage.account.sso_managed"),
          ssoManaged: true,
        };
      default:
        return { message: this.#refusal(error) };
    }
  }

  /**
   * What the security page says about a refused link or unlink. A sentence
   * that names the provider is never drawn with no name in it: with none
   * known (a return this browser did not start names no provider), the form
   * says only that something went wrong, as the hosted page does.
   */
  #linkRefusal(error: unknown, name: string): FormMessage {
    const refusal = LINKED_ACCOUNT_REFUSALS[codeOf(error) ?? ""] ?? "failed";

    if (NAMED_REFUSALS.has(refusal) && name.trim() === "") {
      return { tone: "error", text: this.#t("authHosted.common.genericError") };
    }

    return {
      tone: "error",
      text: this.#t(`authHosted.mfaManage.linkedAccounts.refusals.${refusal}`, {
        name,
      }),
    };
  }

  /** Cancel beside a form's main button, each half the row; Cancel saves nothing. */
  #submitWithCancel(submit: HTMLButtonElement): HTMLElement {
    const cancel = linkButton(
      this.#m("confirm.cancel"),
      () => this.#goTo("security"),
      "secondary",
    );

    return h("div", { class: "hp-actions" }, cancel, submit);
  }

  /** The code emailed to confirm it's them, in a change form. */
  #emailCodeField(errorField: AccountField | undefined): Field {
    return codeField({
      id: this.#id("code"),
      name: "code",
      label: this.#m("emailCode.label"),
      maxlength: 6,
      error: errorField === "code" ? this.#m(FIELD_HINTS.code) : undefined,
    });
  }

  #fieldError(
    errorField: AccountField | undefined,
    name: AccountField,
  ): string | undefined {
    return errorField === name ? this.#m(FIELD_HINTS[name]) : undefined;
  }

  /** "Send another code", under a form that takes an emailed code. */
  #resendForm(onSent: (alert?: FormMessage) => State): HTMLFormElement {
    return form(
      [button(this.#m("emailCode.resend"), { variant: "secondary" })],
      (event) => {
        this.#act(this.#submitter(event), async () => {
          try {
            await this.#sendCode();
            this.#go(onSent());
          } catch (caught) {
            if (sessionEnded(caught)) {
              throw caught;
            }

            this.#go(onSent(this.#accountRefusal(caught).message));
          }
        });
      },
    );
  }

  /**
   * The first step for a person who confirms it's them with an emailed
   * code: what will happen, and "Email me a code".
   */
  #emailCodeIntro(
    heading: string,
    subtitle: string,
    alert: FormMessage | undefined,
    onSent: (alert?: FormMessage) => State,
  ): Drawn {
    const send = button(this.#m("emailCode.send"));

    return {
      heading,
      subtitle,
      alert,
      back: true,
      focus: send,
      body: [
        body(
          paragraph(
            this.#m("emailCode.intro", {
              email: (this.#data as Overview).profile.email,
            }),
          ),
        ),
        form([send], (event) => {
          this.#act(this.#submitter(event), async () => {
            try {
              await this.#sendCode();
              this.#go(onSent());
            } catch (caught) {
              if (sessionEnded(caught)) {
                throw caught;
              }

              this.#go(onSent(this.#accountRefusal(caught).message));
            }
          });
        }),
      ],
    };
  }

  /** "We sent a 6-digit code to …", while a change form takes an emailed code. */
  #codeSentAlert(): FormMessage {
    return {
      tone: "success",
      text: this.#m("emailCode.sent", {
        email: (this.#data as Overview).profile.email,
      }),
    };
  }

  /**
   * The "Verify it's you" fieldset a change form carries when the person
   * has a second factor: a choice when there are several, the code, and a
   * passkey answered in the browser. A passkey is chosen first where the
   * browser can use one, as the hosted page's script chooses it.
   */
  #stepUpFields(
    factors: SecondProof[],
    state: ChangeForm,
  ): { element: HTMLElement; focus: HTMLElement | undefined } {
    const passkeyUsable = webAuthnAvailable();
    const offered = factors.filter(
      (factor) => factor !== "webauthn" || passkeyUsable,
    );
    const codeFactors = factors.filter((factor) => factor !== "webauthn");
    const hasPasskey = factors.includes("webauthn");
    const active: SecondProof =
      state.selected && offered.includes(state.selected)
        ? state.selected
        : hasPasskey && passkeyUsable
          ? "webauthn"
          : (codeFactors[0] ?? "webauthn");
    const code =
      codeFactors.length > 0
        ? codeField({
            id: this.#id("code"),
            name: "code",
            label: this.#m("stepUp.code_label"),
            alphanumeric: true,
            maxlength: 19,
            error: this.#fieldError(state.errorField, "code"),
          })
        : null;
    const codeBox = code
      ? h("div", { "data-hp-code": true }, code.element)
      : null;
    const hint = hasPasskey
      ? h("p", { class: "hp-hint" }, this.#m("stepUp.webauthn_hint"))
      : null;
    const failed = hasPasskey
      ? h("div", {}, alert("error", this.#m("stepUp.webauthn_error")))
      : null;
    const sync = (factor: string): void => {
      const passkey = factor === "webauthn";

      if (codeBox && code) {
        codeBox.hidden = passkey;
        code.input.required = !passkey;
      }

      if (hint) {
        hint.hidden = !passkey;
      }

      if (failed) {
        failed.hidden =
          !(passkey && state.webauthnFailed) && !(!passkeyUsable && !codeBox);
      }
    };
    const choiceOf =
      factors.length === 1
        ? h("input", {
            type: "hidden",
            name: "factor",
            value: factors[0] as string,
          })
        : radioChoices(
            this.#m("stepUp.heading"),
            "factor",
            offered.map((factor) => ({
              value: factor,
              text: this.#m(`stepUp.factor_tab.${factor}`),
              checked: factor === active,
            })),
            sync,
          );
    const intro =
      factors.length === 1
        ? `${this.#m("stepUp.intro")} ${this.#m(PROOF_HINTS[factors[0] as SecondProof])}`
        : this.#m("stepUp.intro");

    sync(active);

    return {
      element: fieldset(
        this.#m("stepUp.heading"),
        h("p", { class: "hp-hint" }, intro),
        choiceOf,
        codeBox,
        hint,
        failed,
      ),
      focus: active === "webauthn" ? undefined : code?.input,
    };
  }

  /**
   * Give the proof a change form carried: the second factor chosen, or the
   * emailed code. A proof already held rides along on its own.
   */
  async #proveForm(target: HTMLFormElement, proof: Proof): Promise<void> {
    if (proof.kind === "factors") {
      const chosen = this.#read(target, "factor") as SecondProof;

      await this.#stepUp(chosen, this.#read(target, "code"));

      return;
    }

    if (proof.kind === "email_code") {
      await this.#client.stepUpWithEmailCode(this.#read(target, "code"));
    }
  }

  // ── Security settings ──

  #securityPage(state: State & { page: "security" }): Drawn {
    const { security, profile, factors, devices, sessions, links } = state.data;
    const language = this.#language();
    const date = (iso: string) =>
      new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(
        new Date(iso),
      );
    const actions = (name: string) => this.#m("twoStep.actions", { name });
    const note = (key: string, counts: Record<string, number>) =>
      noteWithCounts(
        this.#m(
          key,
          Object.fromEntries(
            Object.keys(counts).map((name) => [name, `%%${name}%%`]),
          ),
        ),
        counts,
      );
    const lastUse = (factor: AccountFactor) =>
      factor.last_used_at
        ? this.#m("factors.last_used", { date: date(factor.last_used_at) })
        : this.#m("factors.never_used");
    const removeMenu = (factor: AccountFactor) =>
      rowMenu(actions(factor.label), [
        {
          text: this.#m("factors.remove_link"),
          danger: true,
          onClick: () => this.#startRemove(factor),
        },
      ]);
    const secondFactors = factors.filter(
      (factor) => factor.counts_as_second_factor,
    );
    const signInPasskeys = factors.filter(
      (factor) => !factor.counts_as_second_factor,
    );
    const twoStepOn = secondFactors.length > 0;
    const twoStepShown = twoStepOn || security.can_add_second_factor;

    // How you sign in: the address, the password, the passkeys that are not
    // a second factor, and the providers. A row is left out only when there
    // is nothing the person could do or know there.
    const signInRows = [
      listRow({
        icon: icon("mail"),
        title: this.#m("signIn.email_label"),
        detail: security.can_change_email
          ? profile.email
          : `${profile.email} · ${this.#m("signIn.email_managed")}`,
        action: security.can_change_email
          ? rowButton(this.#m("signIn.change"), () =>
              this.#show({ page: "email" }),
            )
          : undefined,
      }),
      security.can_change_password || security.can_set_password
        ? listRow({
            icon: icon("lock"),
            title: this.#m("signIn.password_label"),
            detail: security.can_change_password
              ? this.#m("password.set")
              : `${this.#m("password.not_set")} · ${this.#m("signIn.not_set_detail")}`,
            action: rowButton(
              security.can_change_password
                ? this.#m("signIn.change")
                : this.#m("password.set_link"),
              () => this.#show({ page: "password" }),
            ),
          })
        : null,
      ...signInPasskeys.map((factor) =>
        listRow({
          icon: icon("key"),
          title: factor.label,
          detail: `${this.#m("signIn.passkey_label")} · ${lastUse(factor)}`,
          action: removeMenu(factor),
        }),
      ),
      security.can_add_sign_in_passkey
        ? listRow({
            icon: icon("key"),
            title: this.#m("signIn.passkey_label"),
            detail: this.#m("signIn.passkey_add_detail"),
            action: rowButton(this.#m("signIn.passkey_add_link"), () =>
              this.#startAdd(true),
            ),
          })
        : null,
      ...links.map((link) =>
        listRow({
          icon: providerMark(link.kind ?? "oidc"),
          title: link.label,
          detail: [
            link.email,
            this.#m("linkedAccounts.linked_on", { date: date(link.linked_at) }),
          ]
            .filter(Boolean)
            .join(" · "),
          action: rowMenu(actions(link.label), [
            {
              text: this.#m("linkedAccounts.unlink_link"),
              danger: true,
              onClick: () =>
                this.#show({
                  page: "linked",
                  action: "unlink",
                  id: link.id,
                  name: link.label,
                }),
            },
          ]),
        }),
      ),
      ...security.linkable_social_providers.map((provider) =>
        listRow({
          icon: providerMark(provider.kind),
          title: provider.label,
          detail: this.#m("linkedAccounts.not_linked"),
          action: rowButton(this.#m("linkedAccounts.link_link"), () =>
            this.#show({
              page: "linked",
              action: "link",
              id: provider.slug,
              name: provider.label,
            }),
          ),
        }),
      ),
    ].filter((row): row is HTMLElement => row !== null);

    const notAllowed = secondFactors.filter((factor) => !factor.allowed).length;
    const methods = !twoStepOn
      ? emptyState({
          icon: "key",
          title: this.#m("twoStep.empty_title"),
          detail: this.#m("twoStep.empty_detail"),
          action: sectionButton(
            this.#m("twoStep.set_up_first"),
            () => this.#startAdd(false),
            { variant: "primary", icon: "plus" },
          ),
        })
      : rowsWithFooter(
          [
            ...secondFactors.map((factor) =>
              listRow({
                icon: icon(factor.type === "totp" ? "phone" : "key"),
                title: factor.label,
                badges: factor.allowed
                  ? undefined
                  : [{ text: this.#m("factors.not_allowed"), tone: "warning" }],
                detail: `${this.#m(`factors.types.${factor.type}`)} · ${lastUse(factor)}`,
                action: removeMenu(factor),
              }),
            ),
            listRow({
              icon: icon("codes"),
              title: this.#m("twoStep.codes_title"),
              detail: this.#m("twoStep.codes_detail", {
                count: security.recovery_codes_remaining,
              }),
              action: rowLink(this.#m("twoStep.new_codes"), () =>
                this.#show({
                  page: "step-up",
                  purpose: { kind: "regenerate" },
                }),
              ),
            }),
          ],
          {
            note: [
              ...note("twoStep.footer_methods", {
                count: secondFactors.length,
              }),
              ...(notAllowed > 0
                ? [
                    " · ",
                    ...note("twoStep.footer_not_allowed", {
                      count: notAllowed,
                    }),
                  ]
                : []),
            ],
            actions: security.can_add_second_factor
              ? sectionButton(
                  this.#m("twoStep.add_method"),
                  () => this.#startAdd(false),
                  { icon: "plus" },
                )
              : null,
          },
        );

    const listed = sessions.items;
    const sessionRows = listed.map((session) => {
      const name = this.#deviceName(
        session.user_agent,
        this.#m("sessions.unknown_device"),
      );

      return listRow({
        icon: icon(
          !session.user_agent
            ? "question"
            : /mobile|iphone|android/i.test(session.user_agent)
              ? "phone"
              : "laptop",
        ),
        title: name,
        badges: session.is_current
          ? [{ text: this.#m("sessions.this_device") }]
          : undefined,
        detail: [
          this.#m("sessions.signed_in", { date: date(session.created_at) }),
          session.ip_address,
        ]
          .filter(Boolean)
          .join(" · "),
        action: session.is_current
          ? undefined
          : rowMenu(actions(name), [
              {
                text: this.#m("sessions.sign_out_link"),
                acts: true,
                danger: true,
                onClick: () =>
                  this.#act(null, async () => {
                    await this.#client.revokeSession(session.id);
                    await this.#done("session_signed_out");
                  }),
              },
            ]),
      });
    });
    const total = sessions.pagination.item_count;
    const sessionList = rowsWithFooter(sessionRows, {
      note:
        total > listed.length
          ? note("sessions.footer_more", { shown: listed.length, total })
          : note("sessions.footer_count", { count: listed.length }),
      actions: sectionButton(
        this.#m("signedIn.sign_out_everywhere_else"),
        () => this.#show({ page: "confirm", kind: "sign_out_everywhere" }),
        { variant: "danger", icon: "signOut" },
      ),
    });

    const trusted = rowsWithFooter(
      devices.map((device) => {
        const name = this.#deviceName(
          device.label,
          this.#m("trustedDevices.unnamed_device"),
        );

        return listRow({
          icon: icon("laptop"),
          title: name,
          detail: this.#m("trustedDevices.last_seen", {
            date: date(device.last_seen_at),
          }),
          action: rowMenu(actions(name), [
            {
              text: this.#m("signedIn.stop_trusting"),
              acts: true,
              danger: true,
              onClick: () =>
                this.#act(null, async () => {
                  await this.#client.revokeTrustedDevice(device.id);
                  await this.#done("device_revoked");
                }),
            },
          ]),
        });
      }),
      {
        note: note("signedIn.footer_trusted", { count: devices.length }),
        actions: sectionButton(
          this.#m("signedIn.stop_trusting_all"),
          () => this.#show({ page: "confirm", kind: "revoke_all_devices" }),
          { icon: "shieldOff" },
        ),
      },
    );

    return {
      heading: this.#m("title"),
      subtitle: this.#m("subtitle"),
      alert: state.alert,
      lead: this.#tabs("security"),
      body: [
        section(
          this.#m("signIn.section_title"),
          this.#m("signIn.section_detail"),
          rows(...signInRows),
          { icon: "lock" },
        ),
        twoStepShown
          ? section(
              this.#m("twoStep.section_title"),
              twoStepOn
                ? this.#m("twoStep.section_detail")
                : this.#m("twoStep.off_detail"),
              methods,
              {
                icon: "key",
                badge: stateBadge(
                  twoStepOn
                    ? this.#m("twoStep.state_on")
                    : this.#m("twoStep.state_off"),
                  twoStepOn ? "on" : "off",
                ),
              },
            )
          : null,
        section(
          this.#m("signedIn.section_title"),
          this.#m("signedIn.section_detail"),
          sessionList,
          { icon: "laptop" },
        ),
        devices.length === 0
          ? null
          : section(
              this.#m("signedIn.trusted_title"),
              this.#m("signedIn.trusted_detail"),
              trusted,
              { icon: "shield" },
            ),
      ],
    };
  }

  /** A short device name ("Chrome on macOS") for a user-agent string. */
  #deviceName(userAgent: string | null, fallback: string): string {
    const browser = userAgent ? first(BROWSERS, userAgent) : null;
    const os = userAgent ? first(SYSTEMS, userAgent) : null;

    if (browser && os) {
      return this.#m("device_name", { browser, os });
    }

    return browser ?? os ?? fallback;
  }

  /** The tabs between the security settings and the profile. */
  #tabs(current: "security" | "profile"): HTMLElement {
    return pageTabs(this.#m("tabs.label"), [
      {
        text: this.#m("tabs.security"),
        icon: "shield",
        current: current === "security",
        onClick: () => this.#goTo("security"),
      },
      {
        text: this.#m("tabs.profile"),
        icon: "user",
        current: current === "profile",
        onClick: () => this.#goTo("profile"),
      },
    ]);
  }

  // ── Profile ──

  #profilePage(state: State & { page: "profile" }): Drawn {
    const { profile } = state;
    const words = this.#words as Words;
    const tx = (key: string, vars?: Record<string, string | number>) =>
      this.#m(`profile.${key}`, vars);
    const config = this.#config as DirectAuthConfig;
    const app = { app: config.product_display_name };
    const managed = profile.name_managed;
    const shown = localizeSignupFields(config.signup_fields, words).filter(
      (asked): asked is CustomSignupField =>
        asked.type !== "built_in" && asked.person_can_see,
    );
    const editable = new Set<string>([
      ...(managed ? [] : NAME_KEYS),
      ...shown
        .filter((asked) => asked.person_can_edit)
        .map((asked) => asked.key),
    ]);
    const saved: SignupFieldValues = {
      first_name: profile.first_name,
      last_name: profile.last_name,
      profile: formValues(profile.profile),
    };
    const values = shownValues(saved, state.typed, editable);
    // A refusal for a field this page does not ask (one that changed since
    // the page was drawn) has no field to sit on.
    const problems = (state.problems ?? []).filter((problem) =>
      editable.has(problem.key),
    );
    const stray = (state.problems ?? []).some(
      (problem) => !editable.has(problem.key),
    );
    const errors = new Map<string, string>();

    for (const problem of problems) {
      const asked =
        shown.find((each) => each.key === problem.key) ??
        nameFields(config.signup_fields).find(
          (each) => each.key === problem.key,
        );

      if (asked && !errors.has(asked.key)) {
        errors.set(asked.key, signupProblemText(words, asked, problem));
      }
    }

    const nameLabels = {
      first_name: tx("first_label"),
      last_name: tx("last_label"),
    };
    const drawing = {
      id: (key: string) =>
        this.#id(
          key === "first_name" || key === "last_name" ? key : `field_${key}`,
        ),
      values,
      errors,
      nameLabels,
      words: {
        optional: this.#t("authHosted.common.optional"),
        choose: this.#t("authHosted.fields.choose"),
        limit: (max: number) => this.#t("authHosted.fields.limit", { max }),
        range: (asked: CustomSignupField) => signupRangeText(words, asked),
      },
      saved,
      summaryTitle: this.#t("authHosted.fields.summary"),
    };
    const names = managed
      ? null
      : signupFieldControls({
          ...drawing,
          fields: nameFields(config.signup_fields),
          nameMaxLength: NAME_MAX_LENGTH,
        });
    const nameNodes: Node[] = names
      ? names.nodes
      : [
          pair(
            field({
              id: this.#id("first_name"),
              label: nameLabels.first_name,
              value: profile.first_name,
              readonly: true,
            }).element,
            field({
              id: this.#id("last_name"),
              label: nameLabels.last_name,
              value: profile.last_name,
              readonly: true,
            }).element,
          ),
          h("p", { class: "hp-section__detail" }, tx("managed")),
        ];
    const answers =
      shown.length > 0
        ? signupFieldControls({
            ...drawing,
            fields: shown,
            locked: tx("locked", app),
          })
        : null;
    const refused = [...(names?.refused ?? []), ...(answers?.refused ?? [])];
    const sections = [
      section(tx("section_title"), tx("section_detail"), body(...nameNodes), {
        icon: "user",
      }),
      answers
        ? section(
            tx("details_title"),
            tx("details_detail", app),
            body(...answers.nodes),
            { icon: "codes" },
          )
        : null,
    ];
    const alert =
      state.alert ??
      (stray
        ? { tone: "error" as const, text: tx("fields_changed") }
        : undefined);
    const drawn = {
      heading: this.#m("title"),
      subtitle: this.#m("subtitle"),
      alert,
      lead: this.#tabs("profile"),
    };

    // With nothing the person may change there is nothing to save.
    if (editable.size === 0) {
      return { ...drawn, body: [body(...sections)] };
    }

    const summary =
      refused.length > 1
        ? errorSummary(this.#t("authHosted.fields.summary"), refused)
        : null;
    const editor = form(
      [summary, ...sections],
      (event) => {
        const target = event.currentTarget as HTMLFormElement;
        const typed = typedValues(target, shown, editable);

        this.#act(
          this.#submitter(event),
          async () => {
            try {
              const next = await this.#client.updateProfile({
                ...(managed
                  ? {}
                  : {
                      firstName: (typed.first_name ?? "").trim(),
                      lastName: (typed.last_name ?? "").trim(),
                    }),
                profile: profileChange(shown, typed, profile.profile),
                version: profile.version,
              });

              this.#go({ page: "profile", profile: next, saved: true });
            } catch (caught) {
              const code = codeOf(caught);

              if (code === SIGNUP_FIELDS_INVALID) {
                this.#go({
                  page: "profile",
                  profile,
                  typed,
                  problems: signupFieldProblems(caught),
                });

                return;
              }

              if (code === "version_mismatch") {
                this.#go(
                  await this.#profile({ tone: "error", text: tx("conflict") }),
                );

                return;
              }

              // A name now managed elsewhere is shown read-only.
              if (code === "auth.name_managed") {
                this.#go(await this.#profile());

                return;
              }

              throw caught;
            }
          },
          tx("saving"),
        );
      },
      { "data-hp-fields": true },
    );
    const barState: SaveBarState =
      problems.length > 0 ? "refused" : state.saved ? "saved" : "clean";
    const notes: Record<SaveBarState, string> = {
      clean: tx("footer_plain"),
      saved: tx("footer_saved"),
      refused: tx("footer_refused", { count: problems.length }),
    };
    const bar = saveBar(editor, {
      state: barState,
      note: notes[barState],
      clean: tx("footer_clean"),
      unsaved: (count) => tx("footer_unsaved", { count }),
      save: tx("save"),
      discard: tx("discard"),
      onDiscard: () => this.#show({ page: "profile", profile }),
    });

    editor.append(bar.element);

    return {
      ...drawn,
      focus: summary ?? refused[0]?.control,
      body: [editor],
    };
  }

  // ── Password ──

  #passwordPage(state: State & { page: "password" }): Drawn {
    const setting = this.#settingPassword();
    const heading = this.#m(
      setting ? "password.set_page_title" : "password.page_title",
    );
    const subtitle = this.#m(
      setting ? "password.set_subtitle" : "password.subtitle",
    );
    const proof = this.#proof();
    const emailCode = proof.kind === "email_code";
    const again = (alert?: FormMessage): State => ({
      page: "password",
      codeSent: true,
      alert,
    });

    if (emailCode && !state.codeSent) {
      return this.#emailCodeIntro(heading, subtitle, state.alert, again);
    }

    const reveal = this.#reveal();
    const current = setting
      ? null
      : field({
          id: this.#id("current_password"),
          name: "current_password",
          label: this.#m("password.current_label"),
          type: "password",
          autocomplete: "current-password",
          error: this.#fieldError(state.errorField, "current_password"),
          reveal,
        });
    const chosen = field({
      id: this.#id("new_password"),
      name: "new_password",
      label: this.#m("password.new_label"),
      type: "password",
      autocomplete: "new-password",
      error: this.#fieldError(state.errorField, "new_password"),
      reveal,
    });
    const confirm = field({
      id: this.#id("confirm_password"),
      name: "confirm_password",
      label: this.#m("password.confirm_label"),
      type: "password",
      autocomplete: "new-password",
      error: this.#fieldError(state.errorField, "confirm_password"),
      after: this.#t("authHosted.resetPassword.policyHint", {
        min: (this.#config as DirectAuthConfig).password_policy.min_length,
        max: (this.#config as DirectAuthConfig).password_policy.max_length,
      }),
      reveal,
    });
    const stepUp =
      proof.kind === "factors"
        ? this.#stepUpFields(proof.factors, state)
        : null;
    const code = emailCode ? this.#emailCodeField(state.errorField) : null;
    const focusOn: Record<AccountField, HTMLElement | undefined> = {
      current_password: current?.input,
      new_password: chosen.input,
      confirm_password: confirm.input,
      new_email: undefined,
      code: stepUp?.focus ?? code?.input,
    };

    return {
      heading,
      subtitle,
      back: true,
      alert: state.alert ?? (emailCode ? this.#codeSentAlert() : undefined),
      focus: state.errorField
        ? focusOn[state.errorField]
        : (current ?? chosen).input,
      body: [
        form(
          [
            current?.element,
            chosen.element,
            confirm.element,
            stepUp?.element,
            code?.element,
            this.#submitWithCancel(
              button(
                this.#m(setting ? "password.set_submit" : "password.submit"),
              ),
            ),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const newPassword = this.#read(target, "new_password");
            const selected = this.#selected(target);
            const redraw = (refusal: {
              message?: FormMessage;
              field?: AccountField;
              webauthnFailed?: boolean;
            }): State => ({
              page: "password",
              selected,
              codeSent: true,
              alert: refusal.message,
              errorField: refusal.field,
              webauthnFailed: refusal.webauthnFailed,
            });

            if (newPassword !== this.#read(target, "confirm_password")) {
              this.#show(
                redraw({
                  message: {
                    tone: "error",
                    text: this.#m("password.mismatch"),
                  },
                  field: "confirm_password",
                }),
              );

              return;
            }

            this.#act(this.#submitter(event), async () => {
              try {
                await this.#proveForm(target, proof);

                if (setting) {
                  await this.#client.setPassword(newPassword);
                } else {
                  await this.#client.changePassword({
                    currentPassword: this.#read(target, "current_password"),
                    newPassword,
                  });
                }
              } catch (caught) {
                this.#go(redraw(this.#changeRefused(caught)));

                return;
              }

              await this.#done(setting ? "password_set" : "password_changed");
            });
          },
        ),
        emailCode ? this.#resendForm(again) : null,
      ],
    };
  }

  /** The step-up factor a submitted change form chose. */
  #selected(target: HTMLFormElement): SecondProof | undefined {
    const factor = this.#read(target, "factor");

    return (SECOND_PROOFS as readonly string[]).includes(factor)
      ? (factor as SecondProof)
      : undefined;
  }

  /** A change form's refusal: a passkey that did not prove it shows in the fieldset. */
  #changeRefused(caught: unknown): {
    message?: FormMessage;
    field?: AccountField;
    webauthnFailed?: boolean;
    ssoManaged?: boolean;
  } {
    // A change form asks for its proof every time it is sent.
    this.#forget();

    if (sessionEnded(caught)) {
      throw caught;
    }

    if (caught === PASSKEY_FAILED) {
      return { webauthnFailed: true };
    }

    return this.#accountRefusal(caught);
  }

  // ── Email ──

  #emailPage(state: State & { page: "email" }): Drawn {
    const heading = this.#m("email.page_title");
    const subtitle = this.#m("email.subtitle");

    if (state.ssoManaged) {
      return {
        heading,
        subtitle,
        back: true,
        alert: {
          tone: "error",
          text: this.#m("account.sso_managed"),
        },
        body: [],
      };
    }

    const security = this.#security();
    const proof = this.#proof();
    const emailCode = proof.kind === "email_code";
    const again = (alert?: FormMessage): State => ({
      page: "email",
      codeSent: true,
      alert,
    });

    if (emailCode && !state.codeSent) {
      return this.#emailCodeIntro(heading, subtitle, state.alert, again);
    }

    const address = field({
      id: this.#id("new_email"),
      name: "new_email",
      label: this.#m("email.new_label"),
      type: "email",
      value: state.newEmail,
      autocomplete: "email",
      error: this.#fieldError(state.errorField, "new_email"),
    });
    const password = security.can_change_password
      ? field({
          id: this.#id("current_password"),
          name: "current_password",
          label: this.#m("email.password_label"),
          type: "password",
          autocomplete: "current-password",
          error: this.#fieldError(state.errorField, "current_password"),
          reveal: this.#reveal(),
        })
      : null;
    const stepUp =
      proof.kind === "factors"
        ? this.#stepUpFields(proof.factors, state)
        : null;
    const code = emailCode ? this.#emailCodeField(state.errorField) : null;
    const focusOn: Record<AccountField, HTMLElement | undefined> = {
      current_password: password?.input,
      new_password: undefined,
      confirm_password: undefined,
      new_email: address.input,
      code: stepUp?.focus ?? code?.input,
    };

    return {
      heading,
      subtitle,
      back: true,
      alert: state.alert ?? (emailCode ? this.#codeSentAlert() : undefined),
      focus: state.errorField ? focusOn[state.errorField] : address.input,
      body: [
        form(
          [
            address.element,
            password?.element,
            stepUp?.element,
            code?.element,
            this.#submitWithCancel(button(this.#m("email.submit"))),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const newEmail = this.#read(target, "new_email");
            const selected = this.#selected(target);

            this.#act(this.#submitter(event), async () => {
              try {
                await this.#proveForm(target, proof);
                await this.#client.requestEmailChange({
                  newEmail,
                  ...(password
                    ? {
                        currentPassword: this.#read(target, "current_password"),
                      }
                    : {}),
                  language: this.#language(),
                });
              } catch (caught) {
                const refusal = this.#changeRefused(caught);

                this.#go({
                  page: "email",
                  newEmail,
                  selected,
                  codeSent: true,
                  ssoManaged: refusal.ssoManaged === true,
                  alert: refusal.ssoManaged ? undefined : refusal.message,
                  errorField: refusal.field,
                  webauthnFailed: refusal.webauthnFailed,
                });

                return;
              }

              this.#forget();
              this.#go({
                page: "email-code",
                email: newEmail.toLowerCase().trim(),
              });
            });
          },
        ),
        emailCode ? this.#resendForm(again) : null,
      ],
    };
  }

  /** The code emailed to the new address, which makes it the sign-in address. */
  #emailCodePage(state: State & { page: "email-code" }): Drawn {
    const tx = (key: string, vars?: Record<string, string>) =>
      this.#t(`authHosted.formEmailChange.${key}`, vars);
    const code = codeField({
      id: this.#id("email-change-code"),
      name: "code",
      label: tx("codeLabel"),
      maxlength: 6,
    });

    return {
      heading: tx("heading"),
      subtitle: tx("codeBody", { email: state.email }),
      alert: state.alert,
      back: true,
      focus: code.input,
      body: [
        form([code.element, button(tx("confirm"))], (event) => {
          const target = event.currentTarget as HTMLFormElement;

          this.#act(this.#submitter(event), async () => {
            try {
              await this.#client.confirmEmailChange(this.#read(target, "code"));
            } catch (caught) {
              if (codeOf(caught) === "auth.email_change_code_invalid") {
                this.#go({
                  ...state,
                  alert: { tone: "error", text: tx("codeInvalid") },
                });

                return;
              }

              throw caught;
            }

            await this.#done("email_changed");
          });
        }),
      ],
    };
  }

  // ── Linked accounts ──

  #linkedPage(state: State & { page: "linked" }): Drawn {
    const say = (key: string) =>
      this.#m(`linkedAccounts.${state.action}_${key}`, { name: state.name });
    const heading = say("title");
    const subtitle = say("subtitle");
    const security = this.#security();
    const proof = this.#proof();
    const emailCode = proof.kind === "email_code";
    const again = (alert?: FormMessage): State & { page: "linked" } => ({
      page: "linked",
      action: state.action,
      id: state.id,
      name: state.name,
      codeSent: true,
      alert,
    });

    if (emailCode && !state.codeSent) {
      return this.#emailCodeIntro(heading, subtitle, state.alert, again);
    }

    const password = security.can_change_password
      ? field({
          id: this.#id("current_password"),
          name: "current_password",
          label: this.#m("email.password_label"),
          type: "password",
          autocomplete: "current-password",
          error: this.#fieldError(state.errorField, "current_password"),
          reveal: this.#reveal(),
        })
      : null;
    const stepUp =
      proof.kind === "factors"
        ? this.#stepUpFields(proof.factors, state)
        : null;
    const code = emailCode ? this.#emailCodeField(state.errorField) : null;
    const submit = button(say("submit"));

    return {
      heading,
      subtitle,
      back: true,
      alert: state.alert ?? (emailCode ? this.#codeSentAlert() : undefined),
      focus:
        state.errorField === "code"
          ? (stepUp?.focus ?? code?.input)
          : (password?.input ?? stepUp?.focus ?? code?.input ?? submit),
      body: [
        form(
          [
            password?.element,
            stepUp?.element,
            code?.element,
            this.#submitWithCancel(submit),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const selected = this.#selected(target);
            const currentPassword = password
              ? { currentPassword: this.#read(target, "current_password") }
              : {};

            this.#act(this.#submitter(event), async () => {
              try {
                await this.#proveForm(target, proof);

                if (state.action === "link") {
                  this.#leaving = true;
                  await this.#client.linkSocialAccount(state.id, {
                    returnUrl:
                      this.#options.returnUrl ??
                      `${location.origin}${location.pathname}`,
                    ...currentPassword,
                  });
                  this.#forget();

                  return;
                }

                await this.#client.unlinkSocialAccount(
                  state.id,
                  currentPassword,
                );
              } catch (caught) {
                this.#leaving = false;
                this.#forget();

                if (sessionEnded(caught)) {
                  throw caught;
                }

                const refusalCode = codeOf(caught);
                const refusal: {
                  message?: FormMessage;
                  field?: AccountField;
                  webauthnFailed?: boolean;
                } =
                  caught === PASSKEY_FAILED
                    ? { webauthnFailed: true }
                    : refusalCode === "auth.current_password_incorrect" ||
                        refusalCode === "mfa.step_up_invalid" ||
                        refusalCode === "mfa.step_up_required"
                      ? this.#accountRefusal(caught)
                      : { message: this.#linkRefusal(caught, state.name) };

                this.#go({
                  ...again(refusal.message),
                  selected,
                  errorField: refusal.field,
                  webauthnFailed: refusal.webauthnFailed === true,
                });

                return;
              }

              await this.#done("account_unlinked", state.name);
            });
          },
        ),
        emailCode ? this.#resendForm(again) : null,
      ],
    };
  }

  // ── Verify it's you ──

  /**
   * Start adding a second factor, or a passkey to sign in with: "Verify
   * it's you" first, every time. The proof it gives is held until that add
   * succeeds or the person leaves it, as the hosted page holds it.
   */
  #startAdd(passkey: boolean): void {
    const purpose: Purpose = passkey
      ? { kind: "add_passkey" }
      : { kind: "add" };

    if (this.#busy) {
      return;
    }

    this.#forget();
    this.#show(
      this.#proof().kind === "factors"
        ? { page: "step-up", purpose }
        : { page: "first-proof", purpose },
    );
  }

  /**
   * Start removing a method. The proof is the confirmation, so it is asked
   * for every time, as the hosted page asks.
   */
  #startRemove(factor: AccountFactor): void {
    const purpose: Purpose = {
      kind: "remove",
      factor: { id: factor.id, label: factor.label },
      passkey: !factor.counts_as_second_factor,
    };

    this.#show(
      this.#proof().kind === "factors"
        ? { page: "step-up", purpose }
        : { page: "first-proof", purpose },
    );
  }

  /** The words of the "Verify it's you" in front of `purpose`. */
  #purposeCopy(purpose: Purpose): {
    heading: string;
    subtitle: string;
    callout: string;
    submit: string;
    noFactor: string;
  } {
    if (purpose.kind === "remove") {
      const label = { label: purpose.factor.label };
      const passkey = purpose.passkey;

      return {
        heading: this.#m(
          `removeFactor.${passkey ? "passkey_page_title" : "page_title"}`,
        ),
        subtitle: this.#m(
          `removeFactor.${passkey ? "passkey_subtitle" : "subtitle"}`,
          label,
        ),
        callout: this.#m("removeFactor.callout", label),
        submit: this.#m("removeFactor.submit"),
        noFactor: this.#m(
          `removeFactor.${passkey ? "passkey_no_step_up_proof" : "no_step_up_factor"}`,
        ),
      };
    }

    if (purpose.kind === "regenerate") {
      return {
        heading: this.#m("regenerateCodes.page_title"),
        subtitle: this.#m("regenerateCodes.subtitle"),
        callout: this.#m("regenerateCodes.callout"),
        submit: this.#m("regenerateCodes.submit"),
        noFactor: this.#m("regenerateCodes.no_step_up_factor"),
      };
    }

    return {
      heading: this.#m("addFactor.step_up_title"),
      subtitle: this.#m("addFactor.step_up_subtitle"),
      callout: this.#m("addFactor.step_up_callout"),
      submit: this.#m("addFactor.step_up_submit"),
      noFactor: this.#m("addFactor.no_step_up_factor"),
    };
  }

  /** What follows a proof: the change it was in front of. */
  async #afterProof(purpose: Purpose): Promise<void> {
    if (purpose.kind === "add") {
      this.#go({ page: "add-method" });

      return;
    }

    if (purpose.kind === "add_passkey") {
      this.#go({ page: "add-webauthn", passkey: true });

      return;
    }

    // The proof confirms this one change, done or refused, and no other.
    if (purpose.kind === "remove") {
      try {
        await this.#client.removeMfaFactor(purpose.factor.id, {
          language: this.#language(),
        });
      } finally {
        this.#forget();
      }

      await this.#done("method_removed", purpose.factor.label);

      return;
    }

    let batch: Awaited<
      ReturnType<CanopyDirectClient["regenerateRecoveryCodes"]>
    >;

    try {
      batch = await this.#client.regenerateRecoveryCodes({
        language: this.#language(),
      });
    } finally {
      this.#forget();
    }

    this.#go({
      page: "codes",
      codes: batch.recovery_codes,
      done: { tone: "success", text: this.#m("notices.codes_regenerated") },
    });
  }

  /**
   * The second factors a "Verify it's you" page offers: those
   * `step_up_proofs` lists. New recovery codes offer an unused recovery
   * code even to a person whose other factors the Environment no longer
   * accepts, as the hosted page's pool does; `step_up_proofs` then lists
   * the password or the emailed code instead.
   */
  #stepUpFactors(purpose: Purpose): SecondProof[] {
    const proof = this.#proof();

    if (proof.kind === "factors") {
      return proof.factors;
    }

    if (
      purpose.kind === "regenerate" &&
      this.#security().recovery_codes_remaining > 0
    ) {
      return ["recovery_code"];
    }

    return [];
  }

  /**
   * "Verify it's you" with a second factor: a panel for each factor the
   * person can prove with and the method rows under them, as the hosted
   * page draws them once its script has run. Proven, the change follows.
   */
  #stepUpPage(state: State & { page: "step-up" }): Drawn {
    const copy = this.#purposeCopy(state.purpose);
    const factors = this.#stepUpFactors(state.purpose).filter(
      (factor) => factor !== "webauthn" || webAuthnAvailable(),
    );

    if (factors.length === 0) {
      return {
        heading: copy.heading,
        subtitle: copy.subtitle,
        back: true,
        alert: { tone: "error", text: copy.noFactor },
        body: [
          this.#security().can_add_second_factor
            ? body(
                links(
                  textAnchor(this.#m("addFactor.add_first_button"), () =>
                    this.#startAdd(false),
                  ),
                ),
              )
            : null,
        ],
      };
    }

    const active: SecondProof =
      state.active && factors.includes(state.active)
        ? state.active
        : (factors.find((factor) => factor !== "webauthn") ??
          (factors[0] as SecondProof));

    let focus: HTMLElement | undefined;

    const refused = (factor: SecondProof, caught: unknown): State => {
      if (sessionEnded(caught)) {
        throw caught;
      }

      if (caught === PASSKEY_FAILED) {
        return {
          ...state,
          active: factor,
          webauthnFailed: true,
          alert: undefined,
        };
      }

      return {
        ...state,
        active: factor,
        fieldError: true,
        webauthnFailed: false,
        alert: this.#accountRefusal(caught).message,
      };
    };
    const prove = (
      trigger: HTMLElement | null,
      factor: SecondProof,
      code: string,
      busyText?: string,
    ) => {
      this.#act(
        trigger,
        async () => {
          try {
            await this.#stepUp(factor, code);
          } catch (caught) {
            this.#go(refused(factor, caught));

            return;
          }

          await this.#afterProof(state.purpose);
        },
        busyText,
      );
    };
    const panel = (factor: SecondProof): HTMLElement => {
      if (factor === "webauthn") {
        const trigger = button(copy.submit, { type: "button", icon: "key" });

        if (active === "webauthn") {
          focus = trigger;
        }

        trigger.addEventListener("click", () =>
          prove(trigger, "webauthn", "", this.#m("stepUp.webauthn_waiting")),
        );

        return h(
          "div",
          { class: "hp-body", "data-hp-webauthn": true },
          paragraph(this.#m("stepUp.webauthn_hint")),
          state.webauthnFailed
            ? h("div", {}, alert("error", this.#m("stepUp.webauthn_error")))
            : null,
          trigger,
        );
      }

      const totp = factor === "totp";
      const code = codeField({
        id: this.#id(`code-${factor}`),
        name: "code",
        label: this.#m(totp ? "stepUp.totp_label" : "stepUp.recovery_label"),
        hint: this.#m(totp ? "stepUp.totp_hint" : "stepUp.recovery_hint"),
        alphanumeric: !totp,
        maxlength: totp ? 6 : 19,
        error:
          state.fieldError && factor === active
            ? this.#m("stepUp.check_code")
            : undefined,
      });

      if (factor === active) {
        focus = code.input;
      }

      return form(
        [code.element, this.#submitWithCancel(button(copy.submit))],
        (event) => {
          prove(
            this.#submitter(event),
            factor,
            this.#read(event.currentTarget as HTMLFormElement, "code"),
          );
        },
      );
    };
    const order = [
      active,
      ...factors.filter((factor) => factor === "webauthn" && factor !== active),
      ...factors.filter((factor) => factor !== active && factor !== "webauthn"),
    ];
    const panels = order.map((factor) => {
      const element = h("section", { "data-hp-panel": factor }, panel(factor));

      element.hidden = factor !== active;

      return element;
    });
    const rowsOf = methodRows(
      this.#m("stepUp.heading"),
      factors.map((factor) => ({
        factor,
        icon: PROOF_ICONS[factor],
        title: this.#t(`authHosted.mfaChallenge.methods.${factor}.title`),
        detail: this.#t(`authHosted.mfaChallenge.methods.${factor}.detail`),
        selected: factor === active,
      })),
      (factor) => {
        this.#go({
          ...state,
          active: factor as SecondProof,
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
      heading: copy.heading,
      subtitle: copy.subtitle,
      back: true,
      alert: state.alert,
      focus,
      body: [
        h(
          "div",
          { class: "hp-body" },
          alert("warning", copy.callout),
          fieldset(
            this.#m("stepUp.heading"),
            h("p", { class: "hp-hint" }, this.#m("stepUp.intro")),
            ...panels,
            rowsOf,
          ),
        ),
      ],
    };
  }

  /**
   * "Verify it's you" for a person who holds no second factor: the current
   * password, or with none a code emailed to their address.
   */
  #firstProofPage(state: State & { page: "first-proof" }): Drawn {
    const purpose = state.purpose;
    const removing = purpose.kind === "remove" ? purpose : null;
    const passkeyAdd = purpose.kind === "add_passkey";
    const heading = removing
      ? this.#purposeCopy(purpose).heading
      : this.#m("addFactor.step_up_title");
    const subtitle = removing
      ? this.#purposeCopy(purpose).subtitle
      : this.#m(
          passkeyAdd
            ? "addFactor.passkey_step_up_subtitle"
            : "addFactor.first_step_up_subtitle",
        );
    const noProof = removing
      ? this.#m(
          removing.passkey
            ? "removeFactor.passkey_no_step_up_proof"
            : "removeFactor.no_first_step_up_proof",
        )
      : this.#m(
          passkeyAdd
            ? "addFactor.passkey_no_step_up_proof"
            : "addFactor.no_first_step_up_proof",
        );
    const submitText = removing
      ? this.#m("removeFactor.submit")
      : this.#m("addFactor.step_up_submit");
    const proof = this.#proof();
    const again = (alert?: FormMessage): State & { page: "first-proof" } => ({
      page: "first-proof",
      purpose,
      codeSent: true,
      alert,
    });

    if (proof.kind !== "password" && proof.kind !== "email_code") {
      return {
        heading,
        back: true,
        alert: { tone: "error", text: noProof },
        body: [],
      };
    }

    if (proof.kind === "email_code" && !state.codeSent) {
      return this.#emailCodeIntro(heading, subtitle, state.alert, again);
    }

    const byPassword = proof.kind === "password";
    const input = byPassword
      ? field({
          id: this.#id("password"),
          name: "password",
          label: this.#m("password.current_label"),
          type: "password",
          autocomplete: "current-password",
          error: this.#fieldError(state.errorField, "current_password"),
          reveal: this.#reveal(),
        })
      : this.#emailCodeField(state.errorField);

    return {
      heading,
      subtitle,
      back: true,
      alert: state.alert ?? (byPassword ? undefined : this.#codeSentAlert()),
      focus: input.input,
      body: [
        form(
          [input.element, this.#submitWithCancel(button(submitText))],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;

            this.#act(this.#submitter(event), async () => {
              try {
                if (byPassword) {
                  await this.#client.stepUpWithPassword(
                    this.#read(target, "password"),
                  );
                } else {
                  await this.#client.stepUpWithEmailCode(
                    this.#read(target, "code"),
                  );
                }
              } catch (caught) {
                if (sessionEnded(caught)) {
                  throw caught;
                }

                const refusal = byPassword
                  ? {
                      message: {
                        tone: "error" as const,
                        text: this.#m("account.current_incorrect"),
                      },
                      field: "current_password" as const,
                    }
                  : this.#accountRefusal(caught);

                this.#go({
                  ...again(refusal.message),
                  errorField: refusal.field,
                });

                return;
              }

              await this.#afterProof(purpose);
            });
          },
        ),
        byPassword ? null : this.#resendForm(again),
      ],
    };
  }

  // ── Adding a method ──

  #addMethodPage(state: State & { page: "add-method" }): Drawn {
    const kinds = this.#security().second_factor_kinds;
    const add = (screen: () => Promise<State>) => () =>
      this.#act(null, async () => {
        this.#go(await screen());
      });

    return {
      heading: this.#m("addFactor.page_title"),
      subtitle: this.#m("addFactor.picker_subtitle"),
      alert: state.alert,
      back: true,
      body: [
        body(
          kinds.includes("totp")
            ? choice(
                "phone",
                this.#m("addFactor.totp_card_title"),
                this.#m("addFactor.totp_card_body"),
                add(async () => ({
                  page: "add-totp",
                  enrollment: await this.#client.startTotpEnrollment(),
                })),
              )
            : null,
          kinds.includes("webauthn")
            ? choice(
                "key",
                this.#m("addFactor.webauthn_card_title"),
                this.#m("addFactor.webauthn_card_body"),
                () => this.#show({ page: "add-webauthn", passkey: false }),
              )
            : null,
        ),
      ],
    };
  }

  #totpPage(state: State & { page: "add-totp" }): Drawn {
    const tx = (key: string) => this.#m(`addFactor.totp.${key}`);

    if (state.expired) {
      return {
        heading: tx("page_title"),
        back: true,
        alert: { tone: "error", text: tx("session_expired") },
        body: [],
      };
    }

    const { enrollment } = state;
    const label = field({
      id: this.#id("label"),
      name: "label",
      label: tx("label_field"),
      hint: tx("label_hint"),
      // Named as sign-in's setup names it until the person changes it.
      value: state.label ?? this.#t("authHosted.mfaEnroll.totpDefaultName"),
      maxlength: 80,
    });
    const code = codeField({
      id: this.#id("code"),
      name: "code",
      label: tx("code_field"),
      maxlength: 6,
      error: state.codeRejected ? tx("enter_current") : undefined,
    });

    return {
      heading: tx("page_title"),
      subtitle: tx("subtitle"),
      back: true,
      alert: state.codeRejected
        ? { tone: "error", text: tx("invalid_code") }
        : state.alert,
      focus: code.input,
      body: [
        form(
          [
            enrollment.otpauth_uri
              ? qrBlock(qrSvg(enrollment.otpauth_uri), tx("qr_label"))
              : null,
            enrollment.manual_entry_key
              ? h(
                  "div",
                  {},
                  h("p", { class: "hp-label" }, tx("scan_hint")),
                  copyBox(this.#id("manual-key"), enrollment.manual_entry_key, {
                    copy: this.#t("authHosted.shell.copy"),
                    copied: this.#t("authHosted.shell.copied"),
                  }),
                )
              : null,
            label.element,
            code.element,
            this.#submitWithCancel(button(tx("submit"))),
          ],
          (event) => {
            const target = event.currentTarget as HTMLFormElement;
            const name = this.#read(target, "label");

            this.#act(this.#submitter(event), async () => {
              let result: FactorEnrolled;

              try {
                result = await this.#client.verifyTotpEnrollment({
                  enrollmentToken: enrollment.enrollment_token,
                  code: this.#read(target, "code"),
                  label: name,
                  language: this.#language(),
                });
              } catch (caught) {
                const refusalCode = codeOf(caught);

                if (
                  refusalCode === "mfa.enrollment_token_invalid" ||
                  refusalCode === "mfa.enrollment_token_mismatch"
                ) {
                  this.#go({ ...state, label: name, expired: true });

                  return;
                }

                if (refusalCode === "mfa.totp_code_invalid") {
                  this.#go({
                    ...state,
                    label: name,
                    codeRejected: true,
                    alert: undefined,
                  });

                  return;
                }

                this.#go({ ...state, label: name, codeRejected: false });

                throw caught;
              }

              await this.#added(
                result,
                "method_added",
                name.trim() || this.#m("factors.types.totp"),
              );
            });
          },
        ),
      ],
    };
  }

  /** A factor added: its recovery codes first when it was the first, else the notice. */
  async #added(
    result: FactorEnrolled,
    notice: "method_added" | "passkey_added",
    name: string,
  ): Promise<void> {
    this.#forget();

    if (result.recovery_codes && result.recovery_codes.length > 0) {
      this.#go({
        page: "codes",
        codes: result.recovery_codes,
        done: this.#notice("method_added", name),
      });

      return;
    }

    await this.#done(notice, name);
  }

  #webAuthnPage(state: State & { page: "add-webauthn" }): Drawn {
    const passkey = state.passkey;
    const copy = (key: string) =>
      this.#m(`addFactor.webauthn.${passkey ? `passkey_${key}` : key}`);
    const heading = copy("page_title");

    // A browser that cannot use a security key sees the reason and the
    // authenticator alternative, never a button that cannot work.
    if (!webAuthnAvailable()) {
      const kinds = this.#security().second_factor_kinds;

      return {
        heading,
        back: true,
        alert: state.alert,
        body: [
          body(
            h(
              "div",
              { class: "hp-body", "data-hp-webauthn-unsupported": true },
              alert("warning", copy("browser_unsupported")),
              passkey || !kinds.includes("totp")
                ? null
                : links(
                    textAnchor(
                      this.#m("addFactor.webauthn.use_authenticator"),
                      () =>
                        this.#act(null, async () => {
                          this.#go({
                            page: "add-totp",
                            enrollment:
                              await this.#client.startTotpEnrollment(),
                          });
                        }),
                    ),
                  ),
            ),
          ),
        ],
      };
    }

    const label = field({
      id: this.#id("label"),
      name: "label",
      label: copy("label_field"),
      hint: this.#m("addFactor.webauthn.label_hint"),
      // A security key is named as sign-in's setup names it; a passkey's
      // name starts empty, for the person to say which device holds it.
      value:
        state.label ??
        (passkey
          ? undefined
          : this.#t("authHosted.mfaEnroll.webauthnDefaultName")),
      maxlength: 80,
    });
    const trigger = button(copy("cta"), { type: "button" });

    trigger.addEventListener("click", () => {
      const name = label.input.value.trim();

      if (!name) {
        label.input.focus();

        return;
      }

      this.#act(
        trigger,
        async () => {
          let result: FactorEnrolled;

          try {
            const options = { label: name, language: this.#language() };

            result = passkey
              ? await this.#client.addSignInPasskey(options)
              : await this.#client.addSecurityKey(options);
          } catch (caught) {
            if (sessionEnded(caught)) {
              throw caught;
            }

            this.#go({ ...state, label: name, failed: true, alert: undefined });

            return;
          }

          await this.#added(
            result,
            result.factor.second_factor ? "method_added" : "passkey_added",
            result.factor.label,
          );
        },
        copy("waiting"),
      );
    });

    return {
      heading,
      back: true,
      alert: state.alert,
      focus: label.input,
      body: [
        body(
          h(
            "div",
            { class: "hp-body", "data-hp-webauthn": true },
            paragraph(this.#m("addFactor.webauthn.subtitle")),
            label.element,
            state.failed
              ? h("div", {}, alert("error", copy("ceremony_failed")))
              : null,
            trigger,
          ),
        ),
      ],
    };
  }

  /**
   * The recovery codes, shown once: saved and acknowledged, the person goes
   * back to the security settings. The screen has no way back but that.
   */
  #codesPage(state: State & { page: "codes" }): Drawn {
    const tx = (key: string) => this.#t(`authHosted.recoveryCodes.${key}`);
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
        codeGrid(this.#id("codes"), tx("listLabel"), state.codes),
        h(
          "div",
          { class: "hp-actions" },
          copyButton(state.codes, {
            copy: this.#t("authHosted.shell.copy"),
            copied: this.#t("authHosted.shell.copied"),
          }),
          this.#codesFile.link(
            state.codes,
            "recovery-codes.txt",
            tx("download"),
          ),
        ),
        acknowledged.element,
        button(tx("continue")),
      ],
      (event) => {
        if (!acknowledged.input.checked) {
          this.#show({ ...state, ackError: true });

          return;
        }

        this.#act(this.#submitter(event), async () => {
          this.#go(await this.#overview(() => state.done));
        });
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

  // ── Signing out everywhere, and trusted devices ──

  #confirmPage(state: State & { page: "confirm" }): Drawn {
    const tx = (key: string) => this.#m(`confirm.${state.kind}.${key}`);
    const signingOut = state.kind === "sign_out_everywhere";
    const thisDevice = signingOut
      ? checkbox(tx("include_this_device"), {
          id: this.#id("include_this_device"),
          name: "include_this_device",
        })
      : null;

    return {
      heading: tx("title"),
      subtitle: tx("body"),
      back: true,
      alert: state.alert,
      body: [
        form(
          [
            thisDevice?.element,
            this.#submitWithCancel(button(tx("submit"), { variant: "danger" })),
          ],
          (event) => {
            const everywhere = thisDevice?.input.checked === true;

            this.#act(this.#submitter(event), async () => {
              if (!signingOut) {
                await this.#client.revokeAllTrustedDevices();
                await this.#done("devices_revoked");

                return;
              }

              if (!everywhere) {
                await this.#client.revokeOtherSessions();
                await this.#done("other_sessions_signed_out");

                return;
              }

              // The client ends this session as it ends them all; the form
              // says so itself rather than as a session that ran out.
              this.#signingOut = true;

              try {
                await this.#client.revokeAllSessions();
              } finally {
                this.#signingOut = false;
              }

              this.#end("signed-out-everywhere");
            });
          },
        ),
      ],
    };
  }
}
