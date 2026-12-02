/**
 * The parts the sign-in form is drawn from, each the same element, classes
 * and accessibility attributes as the hosted pages' own (`hp-*`), so a
 * stylesheet written for the hosted pages styles the form too. Every text is
 * set as text, never as markup; the only markup parsed is this file's own
 * icons, the QR code the package draws, and the customer's own content
 * around the card, which the API serves already cleaned to the markup the
 * hosted pages allow and which is parsed inert and rebuilt here by the same
 * rule before any of it reaches the page.
 */

import { isSecureAddress } from "./site.js";

type Attributes = Record<string, string | boolean | null | undefined>;
type Child = Node | string | null | undefined | false;

/** An element with its attributes and children. `true` sets a bare attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Attributes = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);

  for (const [name, value] of Object.entries(attributes)) {
    if (value === true) {
      element.setAttribute(name, "");
    } else if (typeof value === "string") {
      element.setAttribute(name, value);
    }
  }

  append(element, children);

  return element;
}

function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }

    parent.appendChild(
      typeof child === "string" ? document.createTextNode(child) : child,
    );
  }
}

/** Markup this file trusts, as one element. */
function parsed(markup: string): Element {
  const template = document.createElement("template");

  template.innerHTML = markup;

  return template.content.firstElementChild as Element;
}

const STROKE =
  'viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
const MARK = 'aria-hidden="true" focusable="false"';

/** The hosted pages' icons, the same drawings. */
const ICONS = {
  error: `<svg ${STROKE}><circle cx="10" cy="10" r="7.6"/><path d="M10 6.2v4.6M10 13.7v.1"/></svg>`,
  success: `<svg ${STROKE}><circle cx="10" cy="10" r="7.6"/><path d="M6.8 10.3l2.2 2.2 4.3-4.7"/></svg>`,
  warning: `<svg ${STROKE}><path d="M10 3.2l7.6 13.1H2.4z"/><path d="M10 8.3v3.6M10 14.1v.1"/></svg>`,
  back: `<svg ${STROKE}><path d="M12 5l-5 5 5 5"/></svg>`,
  key: `<svg ${STROKE}><circle cx="7" cy="12.5" r="3.6"/><path d="M9.6 10l6-6M13.4 6.2l2 2M11.8 7.8l1.6 1.6"/></svg>`,
  phone: `<svg ${STROKE}><rect x="5.5" y="2.5" width="9" height="15" rx="2"/><path d="M9 14.8h2"/></svg>`,
  mail: `<svg ${STROKE}><rect x="2.8" y="4.5" width="14.4" height="11" rx="2"/><path d="M3.5 5.5l6.5 5 6.5-5"/></svg>`,
  clock: `<svg ${STROKE}><circle cx="10" cy="10" r="7.6"/><path d="M10 6v4.2l2.8 1.8"/></svg>`,
  lock: `<svg ${STROKE}><rect x="4" y="8.5" width="12" height="9" rx="2"/><path d="M6.8 8.5V6.3a3.2 3.2 0 016.4 0v2.2"/></svg>`,
  copy: `<svg ${STROKE}><rect x="7" y="7" width="9.5" height="9.5" rx="1.8"/><path d="M13 7V5.3A1.8 1.8 0 0011.2 3.5H5.3A1.8 1.8 0 003.5 5.3v5.9A1.8 1.8 0 005.3 13H7"/></svg>`,
  download: `<svg ${STROKE}><path d="M10 3.5v9M6.3 9l3.7 3.7L13.7 9M4 16.5h12"/></svg>`,
  chevron: `<svg ${STROKE}><path d="M8 5l5 5-5 5"/></svg>`,
  signOut: `<svg ${STROKE}><path d="M8 3.5H5a1.5 1.5 0 00-1.5 1.5v10A1.5 1.5 0 005 16.5h3M12.5 13.5L16 10l-3.5-3.5M16 10H8"/></svg>`,
  link: `<svg ${STROKE}><path d="M8.5 11.5a3.2 3.2 0 004.6 0l2.6-2.6a3.2 3.2 0 00-4.6-4.6l-1 1M11.5 8.5a3.2 3.2 0 00-4.6 0l-2.6 2.6a3.2 3.2 0 004.6 4.6l1-1"/></svg>`,
  user: `<svg ${STROKE}><circle cx="10" cy="7" r="3.2"/><path d="M3.8 17c.6-3 3.2-4.8 6.2-4.8s5.6 1.8 6.2 4.8"/></svg>`,
  shield: `<svg ${STROKE}><path d="M10 2.8l6 2.3v4.4c0 3.8-2.6 6.4-6 7.7-3.4-1.3-6-3.9-6-7.7V5.1z"/><path d="M7.3 10l1.9 1.9 3.6-3.8"/></svg>`,
  laptop: `<svg ${STROKE}><rect x="4" y="4.5" width="12" height="8.5" rx="1.5"/><path d="M2.5 15.5h15"/></svg>`,
  more: `<svg viewBox="0 0 20 20" fill="currentColor" ${MARK}><circle cx="5" cy="10" r="1.5"/><circle cx="10" cy="10" r="1.5"/><circle cx="15" cy="10" r="1.5"/></svg>`,
  plus: `<svg ${STROKE}><path d="M10 4.5v11M4.5 10h11"/></svg>`,
  pencil: `<svg ${STROKE}><path d="M3.8 16.2h3.3l8.7-8.7a1.8 1.8 0 00-2.5-2.5l-8.7 8.7v2.5z"/><path d="M11.8 6.5l2.5 2.5"/></svg>`,
  shieldOff: `<svg ${STROKE}><path d="M10 2.8l6 2.3v4.4c0 3.8-2.6 6.4-6 7.7-3.4-1.3-6-3.9-6-7.7V5.1z"/><path d="M8 8l4 4M12 8l-4 4"/></svg>`,
  close: `<svg ${STROKE}><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>`,
  codes: `<svg ${STROKE}><rect x="3" y="4" width="14" height="12" rx="2"/><path d="M6.5 8h7M6.5 12h4"/></svg>`,
  question: `<svg ${STROKE}><circle cx="10" cy="10" r="7.6"/><path d="M7.9 7.8a2.2 2.2 0 014.2.9c0 1.5-2.1 1.8-2.1 3M10 14.1v.1"/></svg>`,
  sso: `<svg ${STROKE}><rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="M6.5 7.5h3M6.5 10.5h7M6.5 13.5h5"/></svg>`,
  canopy: `<svg viewBox="0 0 28 28" fill="none" ${MARK}><circle cx="14" cy="8.5" r="2.6" fill="currentColor"/><circle cx="8.5" cy="19" r="2.2" fill="currentColor" opacity=".85"/><circle cx="19.5" cy="19" r="2.2" fill="currentColor" opacity=".85"/><path d="M14 11v3M14 14H8.5v2.6M14 14h5.5v2.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity=".7"/></svg>`,
} as const;

export type FormIcon = keyof typeof ICONS;

/** The icons that point along the line of text, turned around right to left. */
const DIRECTIONAL: ReadonlySet<FormIcon> = new Set<FormIcon>([
  "back",
  "chevron",
  "signOut",
]);

/** An icon, with a class on its root when one is given. */
export function icon(name: FormIcon, className?: string): Element {
  const svg = parsed(ICONS[name]);
  const classes = [className, DIRECTIONAL.has(name) ? "hp-mirror" : undefined]
    .filter(Boolean)
    .join(" ");

  if (classes) {
    svg.setAttribute("class", classes);
  }

  return svg;
}

/**
 * The customer's own content for a place around the card, as the hosted
 * pages draw it. The API serves it cleaned, and it is cleaned again here by
 * the same rule, so a page never relies on the answer alone: parsed inert
 * (no script runs, no image loads) and rebuilt element by element from
 * what the rule keeps. Nothing when there is none, or none is left.
 */
export function customContent(
  place: "notice" | "footer",
  html: unknown,
): HTMLElement | null {
  if (typeof html !== "string" || html === "") {
    return null;
  }

  const element = h("div", { class: `hp-custom hp-custom-${place}` });
  const parsed = new DOMParser().parseFromString(html, "text/html");

  // A leading `<style>` or `<title>` is parsed into the head: read both, in order.
  keepContent(parsed.head, element);
  keepContent(parsed.body, element);

  const left = Array.from(element.childNodes).some(
    (node) => !(node instanceof Text) || node.data.trim() !== "",
  );

  return left ? element : null;
}

/**
 * An absolute https address, as the API's sanitiser reads a link's and an
 * image's (`HTTPS` in its `branding-content.ts`): a relative or
 * scheme-relative one is not one.
 */
const CONTENT_ADDRESS = /^https:\/\/[^\s/?#]/i;

/**
 * The elements customer content keeps, the API's `HOSTED_CONTENT_TAGS`.
 * Their attributes are the API's too: a link's `href` and an image's `src`
 * and `alt`, with every link opening in a new tab that cannot reach this
 * page, as `renderHostedContent` draws it.
 */
const CONTENT_TAGS: ReadonlySet<string> = new Set([
  "a",
  "p",
  "strong",
  "em",
  "br",
  "ul",
  "ol",
  "li",
  "img",
]);

/**
 * The elements whose content is never text for the page, dropped whole:
 * the API's `nonTextTags`.
 */
const NON_TEXT_TAGS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "textarea",
  "option",
  "noscript",
  "iframe",
]);

/**
 * Rebuild `from`'s children into `into` by the API's rule: text as text, a
 * kept element as a new element with only its kept attributes, any other
 * element replaced by its own content, and comments dropped.
 */
function keepContent(from: Node, into: Node): void {
  for (const node of Array.from(from.childNodes)) {
    if (node instanceof Text) {
      into.appendChild(document.createTextNode(node.data));

      continue;
    }

    if (!(node instanceof Element) || NON_TEXT_TAGS.has(node.localName)) {
      continue;
    }

    const kept = keptElement(node);

    if (kept === "drop") {
      continue;
    }

    if (kept === "unwrap") {
      keepContent(node, into);

      continue;
    }

    keepContent(node, kept);
    into.appendChild(kept);
  }
}

/**
 * The element the rule keeps for `source`, built anew; `unwrap` keeps only
 * its content (any other element, and a link whose address is not https),
 * `drop` keeps nothing (an image whose address is not https).
 */
function keptElement(source: Element): HTMLElement | "unwrap" | "drop" {
  const tag = source.localName;

  if (!CONTENT_TAGS.has(tag)) {
    return "unwrap";
  }

  if (tag === "a") {
    const href = source.getAttribute("href") ?? "";

    return CONTENT_ADDRESS.test(href)
      ? h("a", { href, target: "_blank", rel: "noopener noreferrer" })
      : "unwrap";
  }

  if (tag === "img") {
    const src = source.getAttribute("src") ?? "";
    const alt = source.getAttribute("alt");

    return CONTENT_ADDRESS.test(src)
      ? h("img", { src, ...(alt ? { alt } : {}) })
      : "drop";
  }

  return document.createElement(tag);
}

/** The social providers' marks; a custom provider shows the sign-in arrow. */
const PROVIDER_MARKS: Record<string, string> = {
  google: `<svg viewBox="0 0 48 48" ${MARK}><path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/><path fill="#FF3D00" d="m6.306 14.691 6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/><path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/><path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/></svg>`,
  microsoft: `<svg viewBox="0 0 23 23" ${MARK}><path fill="#F25022" d="M1 1h10v10H1z"/><path fill="#7FBA00" d="M12 1h10v10H12z"/><path fill="#00A4EF" d="M1 12h10v10H1z"/><path fill="#FFB900" d="M12 12h10v10H12z"/></svg>`,
  github: `<svg viewBox="0 0 24 24" ${MARK}><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>`,
  apple: `<svg viewBox="0 0 24 24" ${MARK}><path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>`,
  oidc: `<svg class="hp-mirror" ${STROKE}><path d="M8 4H5.5A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8M11 6.5l3.5 3.5-3.5 3.5M14.5 10H8"/></svg>`,
};

export function providerMark(kind: string): Element {
  return parsed(PROVIDER_MARKS[kind] ?? (PROVIDER_MARKS["oidc"] as string));
}

/** One message in the alert slot or inside a form. */
export function alert(
  tone: "error" | "success" | "warning",
  text: string,
  title?: string,
): HTMLElement {
  return h(
    "div",
    {
      class: `hp-alert hp-alert--${tone}`,
      role: tone === "error" ? "alert" : "status",
    },
    icon(tone),
    h(
      "div",
      {},
      title ? h("p", { class: "hp-alert-title" }, title) : null,
      text,
    ),
  );
}

export interface FieldOptions {
  id: string;
  name: string;
  label: string;
  type?: "text" | "email" | "password";
  value?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  optional?: string | undefined;
  readonly?: boolean | undefined;
  autocomplete?: string | undefined;
  inputmode?: "numeric" | "text" | undefined;
  placeholder?: string | undefined;
  maxlength?: number | undefined;
  mono?: boolean | undefined;
  after?: string | undefined;
  under?: Node | undefined;
  reveal?: { show: string; hide: string } | undefined;
  /**
   * Shows the field as its saved value with a pencil at its end, opened for
   * typing by the pencil, with a cancel in its place and a Save beside it.
   * `value` is what was saved, which cancel puts back; the field's own
   * `value` may be what the person typed.
   */
  edit?:
    { value: string; edit: string; cancel: string; save: string } | undefined;
  extra?: Attributes | undefined;
}

/** A field and the input in it, for the form to read and focus. */
export interface Field {
  element: HTMLElement;
  input: HTMLInputElement;
}

/** A labelled input with its hint, error and anything under it. */
export function field(options: FieldOptions): Field {
  const hintId = options.hint ? `${options.id}-hint` : null;
  const errorId = options.error ? `${options.id}-error` : null;
  const afterId = options.after ? `${options.id}-after` : null;
  const describedBy = [hintId, errorId, afterId].filter(Boolean).join(" ");
  const classes = [
    "hp-input",
    options.error && "hp-input--error",
    options.mono && "hp-input--mono",
    options.readonly && "hp-input--readonly",
  ]
    .filter(Boolean)
    .join(" ");
  const input = h("input", {
    id: options.id,
    name: options.name,
    type: options.type ?? "text",
    autocomplete: options.autocomplete,
    inputmode: options.inputmode,
    placeholder: options.placeholder,
    maxlength: options.maxlength ? String(options.maxlength) : undefined,
    readonly: options.readonly,
    required: !options.optional && !options.readonly,
    "aria-invalid": options.error ? "true" : undefined,
    "aria-describedby": describedBy || undefined,
    ...options.extra,
  });

  input.value = options.value ?? "";

  const box = h("div", { class: classes }, input);

  if (options.reveal && !options.edit) {
    const { show, hide } = options.reveal;
    const toggle = h(
      "button",
      {
        type: "button",
        class: "hp-show",
        "aria-controls": options.id,
        "aria-pressed": "false",
      },
      show,
    );

    toggle.addEventListener("click", () => {
      const reveal = input.type === "password";

      input.type = reveal ? "text" : "password";
      toggle.setAttribute("aria-pressed", String(reveal));
      toggle.textContent = reveal ? hide : show;
    });
    box.appendChild(toggle);
  }

  const element = h(
    "div",
    { class: "hp-field" },
    h(
      "label",
      { for: options.id },
      options.label,
      options.optional ? " " : null,
      options.optional
        ? h("span", { class: "hp-optional" }, options.optional)
        : null,
    ),
    hintId
      ? h("p", { class: "hp-hint", id: hintId }, options.hint ?? "")
      : null,
    options.edit ? editable(box, input, options.id, options.edit) : box,
    errorId
      ? h(
          "p",
          { class: "hp-field-error", id: errorId },
          icon("error"),
          h("span", {}, options.error ?? ""),
        )
      : null,
    afterId
      ? h("p", { class: "hp-hint", id: afterId }, options.after ?? "")
      : null,
    options.under ? h("div", { class: "hp-under" }, options.under) : null,
  );

  return { element, input };
}

/**
 * A field's input shown as its saved value until its pencil opens it, as
 * the hosted pages' kit script draws it: the pencil turns to a cancel that
 * puts the saved value back, and its Save shows while it is open. A field
 * that was refused, or that holds what was typed, opens as it was left.
 */
function editable(
  box: HTMLElement,
  input: HTMLInputElement,
  id: string,
  labels: { value: string; edit: string; cancel: string; save: string },
): HTMLElement {
  const toggle = h(
    "button",
    {
      type: "button",
      class: "hp-edit__toggle",
      "data-hp-edit-toggle": true,
      "aria-controls": id,
      "aria-label": labels.edit,
      "data-hp-cancel": labels.cancel,
    },
    icon("pencil"),
    icon("close"),
  );
  const save = button(labels.save, {
    small: true,
    attributes: { "data-hp-edit-save": true },
  });
  const element = h(
    "div",
    { class: "hp-edit", "data-hp-edit": true, "data-hp-value": labels.value },
    box,
    save,
  );
  const open = (on: boolean): void => {
    element.classList.toggle("hp-edit--editing", on);
    input.readOnly = !on;
    save.hidden = !on;
    toggle.setAttribute("aria-label", on ? labels.cancel : labels.edit);
  };
  const start = (): void => {
    open(true);
    input.focus();
    input.select();
  };
  const cancel = (): void => {
    input.value = labels.value;
    open(false);
    toggle.focus();
  };

  box.appendChild(toggle);
  open(
    input.getAttribute("aria-invalid") === "true" ||
      input.value !== labels.value,
  );
  toggle.addEventListener("click", () => {
    if (input.readOnly) {
      start();
    } else {
      cancel();
    }
  });
  input.addEventListener("click", () => {
    if (input.readOnly) {
      start();
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !input.readOnly) {
      cancel();
    }
  });

  return element;
}

/** A one-time code input: monospaced, numeric keyboard unless `alphanumeric`. */
export function codeField(
  options: Omit<FieldOptions, "type" | "mono" | "inputmode"> & {
    alphanumeric?: boolean;
  },
): Field {
  const { alphanumeric, ...rest } = options;

  return field({
    autocomplete: "one-time-code",
    ...rest,
    type: "text",
    mono: true,
    inputmode: alphanumeric ? "text" : "numeric",
    extra: {
      spellcheck: "false",
      autocapitalize: alphanumeric ? "characters" : undefined,
    },
  });
}

export function button(
  text: string,
  options: {
    /** `danger` for an action that ends or removes something. */
    variant?: "primary" | "secondary" | "danger";
    type?: "submit" | "button";
    small?: boolean;
    icon?: FormIcon;
    attributes?: Attributes;
  } = {},
): HTMLButtonElement {
  return h(
    "button",
    {
      type: options.type ?? "submit",
      class: `hp-button hp-button--${options.variant ?? "primary"}${options.small ? " hp-button--small" : ""}`,
      ...options.attributes,
    },
    options.icon ? icon(options.icon) : null,
    text,
  );
}

/**
 * A link that reads as text. Inside the form it moves between screens
 * rather than leaving the page, so it is a button wearing the link's class.
 */
export function textLink(
  text: string,
  onClick: () => void,
  options: { back?: boolean; attributes?: Attributes } = {},
): HTMLButtonElement {
  const element = h(
    "button",
    { type: "button", class: "hp-link", ...options.attributes },
    options.back ? icon("back") : null,
    text,
  );

  element.addEventListener("click", onClick);

  return element;
}

/** Centred stack of links under a form. */
export function links(
  ...items: (Node | null | undefined | false)[]
): HTMLElement | null {
  const present = items.filter((item): item is Node => Boolean(item));

  if (present.length === 0) {
    return null;
  }

  return h("div", { class: "hp-links" }, ...present);
}

/** "or" between two ways in. */
export function divider(
  text: string,
  attributes: Attributes = {},
): HTMLElement {
  return h("div", { class: "hp-divider", ...attributes }, text);
}

/** A sentence and its link, under a rule. */
export function footnote(text: string, link: Node): HTMLElement {
  return h("p", { class: "hp-sep" }, text, " ", link);
}

/** A form, its contents, and what submitting it does. */
export function form(
  children: Child[],
  onSubmit: (event: SubmitEvent) => void,
  attributes: Attributes = {},
): HTMLFormElement {
  const element = h("form", { class: "hp-body", ...attributes }, ...children);

  element.addEventListener("submit", (event) => {
    event.preventDefault();
    onSubmit(event);
  });

  return element;
}

/** The body of a part that is not one form. */
export function body(...children: Child[]): HTMLElement {
  return h("div", { class: "hp-body" }, ...children);
}

export function paragraph(text: string): HTMLElement {
  return h("p", { class: "hp-p" }, text);
}

/** A numbered step heading ("1 Scan"). */
export function step(number: number, text: string): HTMLElement {
  return h(
    "div",
    { class: "hp-step" },
    h("i", { "aria-hidden": "true" }, String(number)),
    text,
  );
}

/** Related controls kept together. */
export function group(...children: Child[]): HTMLElement {
  return h("div", { class: "hp-group" }, ...children);
}

export function checkbox(
  label: string,
  options: {
    id: string;
    name: string;
    checked?: boolean;
    error?: string | undefined;
  },
): { element: HTMLElement; input: HTMLInputElement } {
  const errorId = options.error ? `${options.id}-error` : null;
  const input = h("input", {
    type: "checkbox",
    id: options.id,
    name: options.name,
    value: "true",
    "aria-invalid": options.error ? "true" : undefined,
    "aria-describedby": errorId ?? undefined,
  });

  input.checked = options.checked === true;

  const element = h(
    "div",
    { class: `hp-check-wrap${options.error ? " hp-check-wrap--error" : ""}` },
    h("label", { class: "hp-check" }, input, h("span", {}, label)),
    errorId
      ? h(
          "p",
          { class: "hp-field-error", id: errorId },
          icon("error"),
          h("span", {}, options.error ?? ""),
        )
      : null,
  );

  return { element, input };
}

/** One way to verify or set up, as a row at the foot of the form. */
export interface MethodRow {
  factor: string;
  icon: FormIcon;
  title: string;
  detail: string;
  selected: boolean;
}

/** The ways to verify (or to set up), as equal rows; choosing one shows its panel. */
export function methodRows(
  label: string,
  rows: MethodRow[],
  onChoose: (factor: string) => void,
): HTMLElement | null {
  if (rows.length < 2) {
    return null;
  }

  return h(
    "div",
    { class: "hp-methods", role: "tablist", "aria-label": label },
    ...rows.map((row) => {
      const tab = h(
        "button",
        {
          type: "button",
          role: "tab",
          class: "hp-method",
          "data-factor": row.factor,
          "aria-selected": String(row.selected),
        },
        h("span", { class: "hp-method__icon" }, icon(row.icon)),
        h(
          "span",
          { class: "hp-method__text" },
          h("span", { class: "hp-method__title" }, row.title),
          h("span", { class: "hp-method__detail" }, row.detail),
        ),
      );

      tab.addEventListener("click", () => onChoose(row.factor));

      return tab;
    }),
  );
}

function copyTo(
  target: () => string,
  labels: { copy: string; copied: string },
  attributes: Attributes,
): HTMLButtonElement {
  const label = h("span", {}, labels.copy);
  const element = h(
    "button",
    { type: "button", ...attributes },
    icon("copy"),
    label,
  );

  element.hidden = typeof navigator === "undefined" || !navigator.clipboard;
  element.addEventListener("click", () => {
    void navigator.clipboard.writeText(target()).then(() => {
      label.textContent = labels.copied;
      element.classList.add("hp-button--done");
      setTimeout(() => {
        label.textContent = labels.copy;
        element.classList.remove("hp-button--done");
      }, 2000);
    });
  });

  return element;
}

/** A value shown in full with a Copy button. */
export function copyBox(
  id: string,
  value: string,
  labels: { copy: string; copied: string },
): HTMLElement {
  return h(
    "div",
    { class: "hp-copy" },
    h("code", { id }, value),
    copyTo(() => value, labels, {}),
  );
}

/** A secondary button that copies `lines`, one to a line. */
export function copyButton(
  lines: string[],
  labels: { copy: string; copied: string },
): HTMLButtonElement {
  return copyTo(() => lines.join("\n"), labels, {
    class: "hp-button hp-button--secondary",
  });
}

/**
 * The recovery codes' file, for the screen that shows them: made the first
 * time its link is pressed, kept while that screen is shown so another
 * press saves the same file, and revoked by `release()` when the form
 * leaves the screen or unmounts. Until the press, nothing that holds a code
 * is in the page; after it, only the file's `blob:` address is.
 */
export class DownloadFile {
  #url: string | undefined;
  #contents: string | undefined;

  /**
   * A secondary button that saves `lines` as `fileName`: the hosted page's
   * link, with the hosted file name, which takes focus and answers Enter.
   * Pressing it points the link at the file, and the link's own download
   * saves it.
   */
  link(lines: string[], fileName: string, label: string): HTMLElement {
    const contents = `${lines.join("\n")}\n`;

    // Other codes on the screen are another file.
    if (this.#contents !== undefined && this.#contents !== contents) {
      this.release();
    }

    const element = h(
      "a",
      {
        class: "hp-button hp-button--secondary",
        href: "#",
        download: fileName,
      },
      icon("download"),
      h("span", {}, label),
    );

    element.addEventListener("click", () => {
      element.href = this.#urlFor(contents);
    });

    return element;
  }

  /** Revoke the file's address, if one was made. Nothing is held after. */
  release(): void {
    if (this.#url !== undefined) {
      URL.revokeObjectURL(this.#url);
    }

    this.#url = undefined;
    this.#contents = undefined;
  }

  #urlFor(contents: string): string {
    if (this.#url === undefined) {
      this.#url = URL.createObjectURL(
        new Blob([contents], { type: "text/plain;charset=utf-8" }),
      );
      this.#contents = contents;
    }

    return this.#url;
  }
}

/** The recovery codes in a grid. */
export function codeGrid(
  id: string,
  label: string,
  codes: string[],
): HTMLElement {
  return h(
    "ol",
    { class: "hp-codes", id, "aria-label": label },
    ...codes.map((code) => h("li", {}, code)),
  );
}

/** A QR code with its accessible name. `svg` is markup the package drew. */
export function qrBlock(svg: string, label: string): HTMLElement {
  return h(
    "div",
    { class: "hp-qr", role: "img", "aria-label": label },
    parsed(svg),
  );
}

/** A spinner and a word, for a button whose request is out. */
export function busyLabel(element: HTMLButtonElement, text: string): void {
  element.setAttribute("aria-busy", "true");
  element.replaceChildren(
    h("span", { class: "hp-spinner", "aria-hidden": "true" }),
    text,
  );
}

/**
 * A link the hosted page draws as an `<a>`, which inside the form moves
 * between screens rather than leaving the page: the same element, so the
 * hosted stylesheet styles it, with `href="#"` so it takes focus and
 * answers Enter, and the navigation it would make prevented.
 */
export function anchor(
  attributes: Attributes,
  onClick: () => void,
  ...children: Child[]
): HTMLAnchorElement {
  const element = h("a", { href: "#", ...attributes }, ...children);

  element.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });

  return element;
}

/** A link that reads as text and moves between screens, as the hosted pages' `<a class="hp-link">`. */
export function textAnchor(
  text: string,
  onClick: () => void,
  options: { back?: boolean; attributes?: Attributes } = {},
): HTMLAnchorElement {
  return anchor(
    { class: "hp-link", ...options.attributes },
    onClick,
    options.back ? icon("back") : null,
    text,
  );
}

/** The link back to the page this one was opened from, above the heading. */
export function backLink(text: string, onClick: () => void): HTMLAnchorElement {
  return anchor({ class: "hp-back" }, onClick, icon("back"), text);
}

/** Read-only label and value rows, such as what an invitation offers. */
export function summary(
  label: string,
  items: { term: string; value: string }[],
): HTMLElement {
  return h(
    "dl",
    { class: "hp-sum", "aria-label": label },
    ...items.map((item) =>
      h("div", {}, h("dt", {}, item.term), h("dd", {}, item.value)),
    ),
  );
}

/**
 * Who is signed in, as a boxed line with the person icon (or `icon`);
 * `ok` marks the right person in the success tone.
 */
export function whoLine(
  text: Child[],
  options: { ok?: boolean; icon?: FormIcon } = {},
): HTMLElement {
  return h(
    "div",
    { class: `hp-who${options.ok ? " hp-who--ok" : ""}` },
    icon(options.icon ?? "user"),
    h("span", {}, ...text),
  );
}

/** A statement the reader agrees to by acting, set apart from the form. */
export function consent(text: string): HTMLElement {
  return h("p", { class: "hp-consent" }, text);
}

/**
 * A sentence with each of `values` in bold where its mark stands: `text` is
 * the words with each value's place marked `%%name%%`, as the hosted pages
 * set an address in bold inside a sentence.
 */
export function withBold(
  text: string,
  values: Record<string, string>,
): Child[] {
  const parts: Child[] = [];
  const pattern = /%%(\w+)%%/g;

  let at = 0;

  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(at, match.index));
    parts.push(h("b", {}, values[match[1] as string] ?? ""));
    at = match.index + match[0].length;
  }

  parts.push(text.slice(at));

  return parts.filter((part) => part !== "");
}

/** A titled set of fields, such as the step-up. */
export function fieldset(legend: string, ...children: Child[]): HTMLElement {
  return h(
    "fieldset",
    { class: "hp-fieldset" },
    h("legend", {}, legend),
    ...children,
  );
}

/** One of several choices, as plain radio buttons in a group. */
export interface RadioChoice {
  value: string;
  text: string;
  checked: boolean;
}

/** Several choices under one name, as a radio group named by `label`. */
export function radioChoices(
  label: string,
  name: string,
  items: RadioChoice[],
  onChange: (value: string) => void,
): HTMLElement {
  return h(
    "div",
    { class: "hp-choices", role: "radiogroup", "aria-label": label },
    ...items.map((item) => {
      const input = h("input", { type: "radio", name, value: item.value });

      input.checked = item.checked;
      input.addEventListener("change", () => onChange(item.value));

      return h("label", { class: "hp-check" }, input, h("span", {}, item.text));
    }),
  );
}

/** A large choice that leads onward. */
export function choice(
  iconName: FormIcon,
  title: string,
  detail: string,
  onClick: () => void,
): HTMLAnchorElement {
  return anchor(
    { class: "hp-choice" },
    onClick,
    h("span", { class: "hp-choice__icon" }, icon(iconName)),
    h(
      "span",
      { class: "hp-choice__text" },
      h("span", { class: "hp-choice__title" }, title),
      h("span", { class: "hp-choice__detail" }, detail),
    ),
    icon("chevron", "hp-choice__chevron"),
  );
}

/** A row in a list, such as a method, a session or a device. */
export interface ListRowOptions {
  title: string;
  detail?: string | undefined;
  /** Badges after the title, such as "This device"; a warning one is amber. */
  badges?: { text: string; tone?: "warning" }[] | undefined;
  /** The row's icon tile: an icon or a provider mark. */
  icon?: Element | undefined;
  /** The row's action: a `rowButton`, a `rowLink` or a `rowMenu`. */
  action?: Node | undefined;
}

export function listRow(options: ListRowOptions): HTMLElement {
  return h(
    "div",
    { class: "hp-row" },
    options.icon ? h("span", { class: "hp-row__icon" }, options.icon) : null,
    h(
      "span",
      { class: "hp-row__text" },
      h(
        "span",
        { class: "hp-row__title" },
        options.title,
        ...(options.badges ?? []).map((badge) =>
          h(
            "span",
            {
              class: `hp-badge${badge.tone ? ` hp-badge--${badge.tone}` : ""}`,
            },
            badge.text,
          ),
        ),
      ),
      options.detail
        ? h("span", { class: "hp-row__detail" }, options.detail)
        : null,
    ),
    options.action,
  );
}

/** A row's one action, a small button at the row's end that opens a screen, drawn as the hosted `<a>`. */
export function rowButton(
  text: string,
  onClick: () => void,
): HTMLAnchorElement {
  return anchor(
    {
      class: "hp-button hp-button--secondary hp-button--small hp-row__button",
    },
    onClick,
    text,
  );
}

/** A quiet text action at a row's end, for one less weighty than a button. */
export function rowLink(text: string, onClick: () => void): HTMLAnchorElement {
  return anchor({ class: "hp-row__link" }, onClick, text);
}

/**
 * A link drawn as a button, as the hosted pages' `linkButton`: an action
 * that leaves the screen, such as Cancel.
 */
export function linkButton(
  text: string,
  onClick: () => void,
  variant: "primary" | "secondary" = "primary",
): HTMLAnchorElement {
  return anchor({ class: `hp-button hp-button--${variant}` }, onClick, text);
}

/**
 * A section's own action, a small button for a list's footer or an empty
 * list's placeholder, drawn as the hosted `<a>`: `danger` for one that ends
 * or removes something.
 */
export function sectionButton(
  text: string,
  onClick: () => void,
  options: {
    variant?: "primary" | "secondary" | "danger";
    icon?: FormIcon;
  } = {},
): HTMLAnchorElement {
  return anchor(
    {
      class: `hp-button hp-button--${options.variant ?? "secondary"} hp-button--small`,
    },
    onClick,
    options.icon ? icon(options.icon) : null,
    text,
  );
}

/** A state pill beside a section's title: on, or off in amber. */
export function stateBadge(text: string, tone: "on" | "off"): HTMLElement {
  return h(
    "span",
    { class: `hp-badge${tone === "off" ? " hp-badge--warning" : ""}` },
    text,
  );
}

/**
 * One item of a `rowMenu`: one that opens a screen, or one that acts at once
 * (`acts`), which the hosted pages post from a form of its own.
 */
export interface RowMenuItem {
  text: string;
  onClick: () => void;
  acts?: boolean;
  danger?: boolean;
}

/** A row's "⋯" menu, opened by a `<details>`; `label` names it ("iPhone actions"). */
export function rowMenu(label: string, items: RowMenuItem[]): HTMLElement {
  return h(
    "details",
    { class: "hp-menu" },
    h(
      "summary",
      { class: "hp-menu__toggle", "aria-label": label },
      icon("more"),
    ),
    h(
      "div",
      { class: "hp-menu__list" },
      ...items.map((item) => {
        const classes = `hp-menu__item${item.danger ? " hp-menu__item--danger" : ""}`;

        if (!item.acts) {
          return anchor({ class: classes }, item.onClick, item.text);
        }

        const element = h(
          "form",
          {},
          h("button", { type: "submit", class: classes }, item.text),
        );

        element.addEventListener("submit", (event) => {
          event.preventDefault();
          item.onClick();
        });

        return element;
      }),
    ),
  );
}

/** One of the tabs between sibling screens. */
export interface PageTab {
  text: string;
  icon: FormIcon;
  current: boolean;
  onClick: () => void;
}

/** Tabs between sibling screens, the current one marked. */
export function pageTabs(label: string, tabs: PageTab[]): HTMLElement {
  return h(
    "nav",
    { class: "hp-tabs", "aria-label": label },
    ...tabs.map((tab) =>
      anchor(
        {
          class: "hp-tab",
          "aria-current": tab.current ? "page" : undefined,
        },
        tab.onClick,
        icon(tab.icon),
        tab.text,
      ),
    ),
  );
}

/** Rows in one bordered list. */
export function rows(...items: Node[]): HTMLElement {
  return h("div", { class: "hp-rows" }, ...items);
}

/** Rows in one bordered list that ends in a footer: a note, and the section's actions. */
export function rowsWithFooter(
  items: Node[],
  footer: { note: Child[]; actions?: Node | null | undefined },
): HTMLElement {
  return h(
    "div",
    { class: "hp-rows" },
    ...items,
    h(
      "div",
      { class: "hp-rows__foot" },
      h("span", { class: "hp-rows__note" }, ...footer.note),
      footer.actions
        ? h("span", { class: "hp-rows__actions" }, footer.actions)
        : null,
    ),
  );
}

/**
 * A footer note's text with each count in it bold: `text` is the words with
 * each count's place marked by `marks`, as the hosted pages draw it.
 */
export function noteWithCounts(
  text: string,
  marks: Record<string, number>,
): Child[] {
  return withBold(
    text,
    Object.fromEntries(
      Object.entries(marks).map(([name, count]) => [name, String(count)]),
    ),
  );
}

/** An empty list's placeholder: an icon, a title, a line, and its action inside. */
export function emptyState(options: {
  icon?: FormIcon;
  title: string;
  detail?: string;
  action?: Node;
}): HTMLElement {
  return h(
    "div",
    { class: "hp-empty" },
    options.icon
      ? h("span", { class: "hp-empty__icon" }, icon(options.icon))
      : null,
    h("p", { class: "hp-empty__title" }, options.title),
    options.detail
      ? h("p", { class: "hp-empty__detail" }, options.detail)
      : null,
    options.action
      ? h("div", { class: "hp-empty__actions" }, options.action)
      : null,
  );
}

/**
 * A titled section of a settings screen: an icon and a title, a line saying
 * what it holds, set in line with the title, and its content.
 */
export function section(
  title: string,
  detail: string | null,
  content: Node,
  options: { icon?: FormIcon; badge?: Node } = {},
): HTMLElement {
  return h(
    "section",
    { class: "hp-section" },
    h(
      "div",
      { class: "hp-section__head" },
      h(
        "div",
        {},
        h(
          "h2",
          {},
          options.icon ? icon(options.icon) : null,
          title,
          options.badge,
        ),
        detail
          ? h(
              "p",
              {
                class: `hp-section__detail${options.icon ? " hp-section__detail--inset" : ""}`,
              },
              detail,
            )
          : null,
      ),
    ),
    content,
  );
}

/** Whether this browser can run a WebAuthn ceremony. */
export function webAuthnAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential === "function"
  );
}

/**
 * Whether this browser can offer passkeys from a field (conditional
 * mediation), as the hosted sign-in page's script asks before it does.
 */
export function conditionalMediationAvailable(): Promise<boolean> {
  if (!webAuthnAvailable()) {
    return Promise.resolve(false);
  }

  const credential = window.PublicKeyCredential as unknown as {
    isConditionalMediationAvailable?: () => Promise<boolean>;
  };

  if (typeof credential.isConditionalMediationAvailable !== "function") {
    return Promise.resolve(false);
  }

  return credential.isConditionalMediationAvailable();
}

/** Hyphenated words, each kept on one line in a heading. */
const HYPHENATED = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu;

/**
 * A heading's text with each hyphenated word kept on one line, as the
 * hosted pages draw it. Balanced wrapping still breaks at a hyphen, which
 * on a narrow card leaves "two-" on one line and "factor" on the next.
 */
export function headingNodes(heading: string): (Node | string)[] {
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
 * What the API takes for `support_url`: an https address or a `mailto:`
 * address, its own pattern (`branding-env-settings.dto.ts`).
 */
const SUPPORT_ADDRESS = /^(https:\/\/\S+|mailto:[^\s@]+@[^\s@]+\.[^\s@]+)$/;

/**
 * What the API takes for `terms_url` and `privacy_url`: an absolute https
 * address (`IsUrl` with `https` as its only protocol, which it reads in any
 * case, and no space, `<` or `>`).
 */
const POLICY_ADDRESS = /^https:\/\/[^\s<>/?#][^\s<>]*$/i;

/**
 * The support, terms and privacy links the branding sets, and the
 * attribution mark while it stays, as the hosted pages' footer draws them.
 * An address outside what the API takes for its field is not drawn.
 * Nothing when there are none.
 */
export function footerLinks(
  branding: Record<string, unknown>,
  get: (key: string) => string,
): HTMLElement | null {
  const items: HTMLElement[] = [];
  const entries: [unknown, string, RegExp][] = [
    [branding["support_url"], "authHosted.shell.needHelp", SUPPORT_ADDRESS],
    [branding["terms_url"], "authHosted.shell.terms", POLICY_ADDRESS],
    [branding["privacy_url"], "authHosted.shell.privacy", POLICY_ADDRESS],
  ];

  for (const [href, key, rule] of entries) {
    if (typeof href === "string" && rule.test(href)) {
      items.push(
        h(
          "a",
          { href, target: "_blank", rel: "noopener noreferrer" },
          get(key),
        ),
      );
    }
  }

  if (branding["attribution"] === true) {
    const label = get("authHosted.shell.attribution");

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

/**
 * Whether `url` may be a logo's `src` or `srcset`: an image the API stores
 * is served at an absolute address on Canopy's own origin, https, or http on
 * this machine when the API runs there (`branding-images.ts`). A relative
 * address is never one, and neither is one with a space or a comma, which
 * would let a `srcset` name a second image.
 */
function isImageAddress(url: string): boolean {
  return isSecureAddress(url) && !/[\s,]/.test(url);
}

/**
 * The logo or the product's name above the heading, as the hosted card
 * draws it. A logo address outside what the API stores is not drawn.
 */
export function brandMark(
  branding: Record<string, unknown>,
): HTMLElement | null {
  const text = (key: string): string | null => {
    const value = branding[key];

    return typeof value === "string" && value !== "" ? value : null;
  };
  const address = (key: string): string | null => {
    const value = text(key);

    return value !== null && isImageAddress(value) ? value : null;
  };
  const logo = branding["hosted_logo"] === "hide" ? null : address("logo_url");
  const productName = text("product_name");
  const shownName =
    branding["hosted_product_name"] === "hide" ? null : productName;
  const image = (src: string, alt: string): HTMLElement => {
    const dark = address("logo_dark_url");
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
  const wordmark = (name: string) => h("span", { class: "hp-wordmark" }, name);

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

/**
 * The stylesheets the forms on this page wear, each added once and removed
 * with the last form that wears it, whichever form that is.
 */
const STYLESHEETS = new Map<
  string,
  { element: HTMLStyleElement; users: number }
>();

/** Add `css` to the page for one more form, or count one more form wearing it. */
export function wearStylesheet(css: string): void {
  const held = STYLESHEETS.get(css);

  if (held) {
    held.users += 1;

    return;
  }

  const element = document.createElement("style");

  element.textContent = css;
  document.head.appendChild(element);
  STYLESHEETS.set(css, { element, users: 1 });
}

/** One form stops wearing `css`; the last one to stop takes it out of the page. */
export function dropStylesheet(css: string): void {
  const held = STYLESHEETS.get(css);

  if (!held) {
    return;
  }

  held.users -= 1;

  if (held.users === 0) {
    held.element.remove();
    STYLESHEETS.delete(css);
  }
}
