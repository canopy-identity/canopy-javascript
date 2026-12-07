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

import type { CustomSignupField, SignupField } from "./direct.js";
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
  chevronDown: `<svg ${STROKE}><path d="M5.5 8l4.5 4.5L14.5 8"/></svg>`,
  signOut: `<svg ${STROKE}><path d="M8 3.5H5a1.5 1.5 0 00-1.5 1.5v10A1.5 1.5 0 005 16.5h3M12.5 13.5L16 10l-3.5-3.5M16 10H8"/></svg>`,
  link: `<svg ${STROKE}><path d="M8.5 11.5a3.2 3.2 0 004.6 0l2.6-2.6a3.2 3.2 0 00-4.6-4.6l-1 1M11.5 8.5a3.2 3.2 0 00-4.6 0l-2.6 2.6a3.2 3.2 0 004.6 4.6l1-1"/></svg>`,
  user: `<svg ${STROKE}><circle cx="10" cy="7" r="3.2"/><path d="M3.8 17c.6-3 3.2-4.8 6.2-4.8s5.6 1.8 6.2 4.8"/></svg>`,
  shield: `<svg ${STROKE}><path d="M10 2.8l6 2.3v4.4c0 3.8-2.6 6.4-6 7.7-3.4-1.3-6-3.9-6-7.7V5.1z"/><path d="M7.3 10l1.9 1.9 3.6-3.8"/></svg>`,
  laptop: `<svg ${STROKE}><rect x="4" y="4.5" width="12" height="8.5" rx="1.5"/><path d="M2.5 15.5h15"/></svg>`,
  more: `<svg viewBox="0 0 20 20" fill="currentColor" ${MARK}><circle cx="5" cy="10" r="1.5"/><circle cx="10" cy="10" r="1.5"/><circle cx="15" cy="10" r="1.5"/></svg>`,
  plus: `<svg ${STROKE}><path d="M10 4.5v11M4.5 10h11"/></svg>`,
  shieldOff: `<svg ${STROKE}><path d="M10 2.8l6 2.3v4.4c0 3.8-2.6 6.4-6 7.7-3.4-1.3-6-3.9-6-7.7V5.1z"/><path d="M8 8l4 4M12 8l-4 4"/></svg>`,
  codes: `<svg ${STROKE}><rect x="3" y="4" width="14" height="12" rx="2"/><path d="M6.5 8h7M6.5 12h4"/></svg>`,
  question: `<svg ${STROKE}><circle cx="10" cy="10" r="7.6"/><path d="M7.9 7.8a2.2 2.2 0 014.2.9c0 1.5-2.1 1.8-2.1 3M10 14.1v.1"/></svg>`,
  sso: `<svg ${STROKE}><rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="M6.5 7.5h3M6.5 10.5h7M6.5 13.5h5"/></svg>`,
  tick: `<svg ${STROKE}><path d="M4.8 10.4l3.4 3.4 7-7.4"/></svg>`,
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
  /** What the form sends it under; a field without one is shown, never sent. */
  name?: string | undefined;
  label: string;
  type?: "text" | "email" | "password";
  value?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  optional?: string | undefined;
  readonly?: boolean | undefined;
  autocomplete?: string | undefined;
  inputmode?: "numeric" | "decimal" | "text" | undefined;
  placeholder?: string | undefined;
  maxlength?: number | undefined;
  mono?: boolean | undefined;
  after?: string | undefined;
  under?: Node | undefined;
  reveal?: { show: string; hide: string } | undefined;
  /**
   * The most characters the field takes: the line stating the limit, which
   * gives way to a live count once the field is drawn, as the hosted pages'
   * script shows it.
   */
  count?: { max: number; limit: string } | undefined;
  /**
   * A field the person may see and not change: the line saying who may,
   * under the field with the lock before it.
   */
  locked?: string | undefined;
  extra?: Attributes | undefined;
}

/** A field and the input in it, for the form to read and focus. */
export interface Field {
  element: HTMLElement;
  input: HTMLInputElement;
}

/** The ids a field's lines take, and the `aria-describedby` that names them. */
function describedBy(
  id: string,
  lines: {
    hint?: unknown;
    error?: unknown;
    after?: unknown;
    count?: unknown;
    locked?: unknown;
  },
): {
  hint: string | null;
  error: string | null;
  after: string | null;
  limit: string | null;
  locked: string | null;
  all: string | undefined;
} {
  const hint = lines.hint ? `${id}-hint` : null;
  const error = lines.error ? `${id}-error` : null;
  const after = lines.after ? `${id}-after` : null;
  const limit = lines.count ? `${id}-limit` : null;
  const locked = lines.locked ? `${id}-locked` : null;

  return {
    hint,
    error,
    after,
    limit,
    locked,
    all:
      [hint, error, after, limit, locked].filter(Boolean).join(" ") ||
      undefined,
  };
}

/** A field's label, with the word that marks it optional. */
function fieldLabel(id: string, label: string, optional?: string): HTMLElement {
  return h(
    "label",
    { for: id },
    label,
    optional ? " " : null,
    optional ? h("span", { class: "hp-optional" }, optional) : null,
  );
}

/** The line under a field saying what is wrong with it. */
function fieldError(
  id: string | null,
  text: string | undefined,
): HTMLElement | null {
  return id
    ? h(
        "p",
        { class: "hp-field-error", id },
        icon("error"),
        h("span", {}, text ?? ""),
      )
    : null;
}

/** The line under a field the person may not change, saying who may. */
function lockedLine(
  id: string | null,
  text: string | undefined,
): HTMLElement | null {
  return id
    ? h(
        "p",
        { class: "hp-hint hp-locked", id },
        icon("lock"),
        h("span", {}, text ?? ""),
      )
    : null;
}

/**
 * The count of a control's characters against its limit, as the hosted
 * pages' script keeps it: always under a box of several lines, and inside a
 * one-line field while it is being typed in or is nearly full. The line that
 * states the limit gives way to it.
 */
function counter(
  control: HTMLInputElement | HTMLTextAreaElement,
  max: number,
  limit: HTMLElement,
): HTMLElement {
  const count = h("span", {
    class: "hp-count",
    "data-hp-count": control.id,
    "data-hp-max": String(max),
    "aria-hidden": "true",
  });
  const always = control instanceof HTMLTextAreaElement;
  const show = (): void => {
    const length = control.value.length;

    count.textContent = `${length}/${max}`;
    count.classList.toggle("hp-count--over", length > max);
    count.hidden = !(
      always ||
      document.activeElement === control ||
      length > max * 0.8
    );
  };

  limit.hidden = true;

  for (const name of ["input", "focus", "blur"]) {
    control.addEventListener(name, show);
  }

  show();

  return count;
}

/** A labelled input with its hint, error and anything under it. */
export function field(options: FieldOptions): Field {
  const ids = describedBy(options.id, options);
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
    "aria-describedby": ids.all,
    ...options.extra,
  });

  input.value = options.value ?? "";

  const box = h("div", { class: classes }, input);

  if (options.reveal) {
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

  const limit = ids.limit
    ? h(
        "p",
        { class: "hp-hint", id: ids.limit, "data-hp-limit": true },
        options.count?.limit ?? "",
      )
    : null;

  if (limit && options.count) {
    box.insertBefore(
      counter(input, options.count.max, limit),
      input.nextSibling,
    );
  }

  const element = h(
    "div",
    { class: "hp-field" },
    fieldLabel(options.id, options.label, options.optional),
    ids.hint
      ? h("p", { class: "hp-hint", id: ids.hint }, options.hint ?? "")
      : null,
    box,
    fieldError(ids.error, options.error),
    ids.after
      ? h("p", { class: "hp-hint", id: ids.after }, options.after ?? "")
      : null,
    limit,
    lockedLine(ids.locked, options.locked),
    options.under ? h("div", { class: "hp-under" }, options.under) : null,
  );

  return { element, input };
}

/** A labelled box for several lines of text, as the hosted pages' `textArea`. */
export function textArea(options: {
  id: string;
  name?: string | undefined;
  label: string;
  value?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  optional?: string | undefined;
  count?: { max: number; limit: string } | undefined;
  readonly?: boolean | undefined;
  locked?: string | undefined;
  extra?: Attributes | undefined;
}): { element: HTMLElement; input: HTMLTextAreaElement } {
  const ids = describedBy(options.id, options);
  const input = h("textarea", {
    id: options.id,
    name: options.name,
    rows: "4",
    readonly: options.readonly,
    required: !options.optional && !options.readonly,
    "aria-invalid": options.error ? "true" : undefined,
    "aria-describedby": ids.all,
    ...options.extra,
  });

  input.value = options.value ?? "";

  const classes = [
    "hp-input hp-input--area",
    options.error && "hp-input--error",
    options.readonly && "hp-input--readonly",
  ]
    .filter(Boolean)
    .join(" ");
  const limit = ids.limit
    ? h(
        "p",
        { class: "hp-hint", id: ids.limit, "data-hp-limit": true },
        options.count?.limit ?? "",
      )
    : null;
  const element = h(
    "div",
    { class: "hp-field" },
    fieldLabel(options.id, options.label, options.optional),
    ids.hint
      ? h("p", { class: "hp-hint", id: ids.hint }, options.hint ?? "")
      : null,
    h("div", { class: classes }, input),
    fieldError(ids.error, options.error),
    limit && options.count
      ? h(
          "div",
          { class: "hp-count-row" },
          counter(input, options.count.max, limit),
        )
      : null,
    limit,
    lockedLine(ids.locked, options.locked),
  );

  return { element, input };
}

/** A labelled dropdown: the browser's own list in the field's box, as the hosted pages' `selectField`. */
export function selectField(options: {
  id: string;
  name: string;
  label: string;
  value?: string | undefined;
  /** What the box reads before anything is chosen. */
  placeholder: string;
  choices: readonly { value: string; label: string }[];
  hint?: string | undefined;
  error?: string | undefined;
  optional?: string | undefined;
  extra?: Attributes | undefined;
}): { element: HTMLElement; input: HTMLSelectElement } {
  const ids = describedBy(options.id, options);
  const input = h(
    "select",
    {
      id: options.id,
      name: options.name,
      required: !options.optional,
      "aria-invalid": options.error ? "true" : undefined,
      "aria-describedby": ids.all,
      ...options.extra,
    },
    h("option", { value: "" }, options.placeholder),
    ...options.choices.map((choice) =>
      h("option", { value: choice.value }, choice.label),
    ),
  );

  input.value = options.choices.some((choice) => choice.value === options.value)
    ? (options.value as string)
    : "";

  const element = h(
    "div",
    { class: "hp-field" },
    fieldLabel(options.id, options.label, options.optional),
    ids.hint
      ? h("p", { class: "hp-hint", id: ids.hint }, options.hint ?? "")
      : null,
    h(
      "div",
      {
        class: `hp-input hp-input--select${options.error ? " hp-input--error" : ""}`,
      },
      input,
      icon("chevronDown", "hp-input__chevron"),
    ),
    fieldError(ids.error, options.error),
  );

  return { element, input };
}

/** Two fields side by side where the form is wide enough, stacked where not. */
export function pair(first: Node, second: Node): HTMLElement {
  return h("div", { class: "hp-pair" }, first, second);
}

/** `[words](https://address)`, as a checkbox's label writes a link. */
const LABEL_LINK = /\[([^[\]]+)\]\(([^()\s]+)\)/g;

/**
 * A checkbox's label as runs of words, where some lead somewhere: each
 * `[words](address)` whose address is an `https` one is a link, and any
 * other is left as the words it was written with.
 */
export function labelParts(
  label: string,
): { text: string; href: string | null }[] {
  const parts: { text: string; href: string | null }[] = [];

  let from = 0;

  for (const match of label.matchAll(LABEL_LINK)) {
    const [written, words, address] = match as unknown as [
      string,
      string,
      string,
    ];

    if (!isHttpsAddress(address)) {
      continue;
    }

    if (match.index > from) {
      parts.push({ text: label.slice(from, match.index), href: null });
    }

    parts.push({ text: words, href: address });
    from = match.index + written.length;
  }

  if (from < label.length) {
    parts.push({ text: label.slice(from), href: null });
  }

  return parts;
}

/** A checkbox's label as words alone, for wherever it is named rather than drawn. */
export function labelText(label: string): string {
  return labelParts(label)
    .map((part) => part.text)
    .join("");
}

function isHttpsAddress(address: string): boolean {
  try {
    return new URL(address).protocol === "https:";
  } catch {
    return false;
  }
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

export interface StepIndicatorOptions {
  /** Every step's name, in order, already in the form's language. */
  labels: readonly string[];
  /** The step the reader is on, counted from 1. */
  current: number;
  /** The count the end side shows ("Step 2 of 3"). */
  count: string;
  /** What a screen reader calls the indicator ("Progress"). */
  label: string;
  /** A finished step's name as a screen reader hears it ("Sign in, done"). */
  done: (label: string) => string;
}

/**
 * Where the reader is in a run of steps, as the hosted pages draw it: the
 * count on the end side (the start side, where the hosted pages put Back,
 * is empty: the form offers no step to go back to), a bar of one segment
 * per step (done, current, to come), and the names under it, done ones
 * ticked. The bar is the list a screen reader reads, so the names under it
 * are hidden from one rather than read twice.
 */
export function stepIndicator(options: StepIndicatorOptions): HTMLElement {
  const current = Math.min(Math.max(options.current, 1), options.labels.length);
  const state = (index: number): "done" | "current" | null => {
    if (index < current - 1) {
      return "done";
    }

    return index === current - 1 ? "current" : null;
  };
  const segments = options.labels.map((label, index) => {
    const at = state(index);

    return h(
      "li",
      {
        class: `hp-progress__segment${at ? ` hp-progress__segment--${at}` : ""}`,
        "aria-current": at === "current" ? "step" : null,
      },
      h(
        "span",
        { class: "hp-progress__sr" },
        at === "done" ? options.done(label) : label,
      ),
    );
  });
  const names = options.labels.map((label, index) => {
    const at = state(index);

    return h(
      "span",
      {
        class: `hp-progress__label${at ? ` hp-progress__label--${at}` : ""}`,
      },
      at === "done" ? icon("tick") : null,
      label,
    );
  });

  return h(
    "nav",
    { class: "hp-progress", "aria-label": options.label },
    h(
      "div",
      { class: "hp-progress__top" },
      h("span"),
      h("span", { class: "hp-progress__count" }, options.count),
    ),
    h("ol", { class: "hp-progress__bar" }, ...segments),
    h("p", { class: "hp-progress__labels", "aria-hidden": "true" }, ...names),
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
    /** What the form sends it under; a box without one is shown, never sent. */
    name?: string | undefined;
    checked?: boolean;
    error?: string | undefined;
    /** A line under the label. */
    hint?: string | undefined;
    /** The word that says the box may be left unticked, after its label. */
    optional?: string | undefined;
    required?: boolean | undefined;
    /**
     * Draw `[words](https://address)` in the label as a link that opens in a
     * new tab, so following one never loses what was typed.
     */
    links?: boolean | undefined;
    /** Shown as it stands and not changed: a disabled box. */
    disabled?: boolean | undefined;
    /** The line saying who may change a box the person may not. */
    locked?: string | undefined;
    extra?: Attributes | undefined;
  },
): { element: HTMLElement; input: HTMLInputElement } {
  const ids = describedBy(options.id, options);
  const input = h("input", {
    type: "checkbox",
    id: options.id,
    name: options.name,
    value: "true",
    required: options.required && !options.disabled,
    disabled: options.disabled,
    "aria-invalid": options.error ? "true" : undefined,
    "aria-describedby": ids.all,
    ...options.extra,
  });
  const words = options.links
    ? labelParts(label).map((part) =>
        part.href
          ? h(
              "a",
              {
                href: part.href,
                target: "_blank",
                rel: "noopener noreferrer",
              },
              part.text,
            )
          : part.text,
      )
    : [label];

  input.checked = options.checked === true;

  const element = h(
    "div",
    { class: `hp-check-wrap${options.error ? " hp-check-wrap--error" : ""}` },
    h(
      "label",
      { class: "hp-check" },
      input,
      h(
        "span",
        {},
        ...words,
        options.optional ? " " : null,
        options.optional
          ? h("span", { class: "hp-optional" }, options.optional)
          : null,
      ),
    ),
    ids.hint
      ? h(
          "p",
          { class: "hp-hint hp-check__hint", id: ids.hint },
          options.hint ?? "",
        )
      : null,
    fieldError(ids.error, options.error),
    lockedLine(ids.locked, options.locked),
  );

  return { element, input };
}

/** One refused field, as the list of a form's errors names it. */
export interface ErrorSummaryItem {
  text: string;
  /** The control the link moves to. */
  control: HTMLElement;
}

/**
 * The list of a form's refused fields, above it when more than one is: a
 * link to each, which moves to its field. Takes focus when drawn after a
 * refusal, as the hosted pages' script puts the reader on it.
 */
export function errorSummary(
  title: string,
  items: ErrorSummaryItem[],
): HTMLElement {
  return h(
    "div",
    {
      class: "hp-alert hp-alert--error hp-errors",
      role: "alert",
      tabindex: "-1",
      "data-hp-errors": true,
    },
    icon("error"),
    h(
      "div",
      {},
      h("p", { class: "hp-alert-title" }, title),
      h(
        "ul",
        {},
        ...items.map((item) =>
          h(
            "li",
            {},
            anchor(
              { href: `#${item.control.id}` },
              () => item.control.focus(),
              item.text,
            ),
          ),
        ),
      ),
    ),
  );
}

/** What a save bar was drawn after: nothing yet, a save, or a refused save. */
export type SaveBarState = "clean" | "saved" | "refused";

/**
 * The foot of a form that saves several fields at once, as the hosted
 * pages' `saveBar` and their script draw it: a line saying where the changes
 * stand, and Discard and Save. It counts the controls in `form` whose value
 * differs from the one saved (`data-hp-saved` on each) and says how many;
 * Discard and Save show only while something is changed, or while a refused
 * save is still on screen. The line is a polite live region.
 */
export function saveBar(
  form: HTMLFormElement,
  options: {
    state: SaveBarState;
    /** What the line says as drawn. */
    note: string;
    /** What it says once the changes made are undone. */
    clean: string;
    /** What it says for one changed field, for two, and so on. */
    unsaved: (count: number) => string;
    save: string;
    discard: string;
    onDiscard: () => void;
  },
): { element: HTMLElement; save: HTMLButtonElement } {
  const words = h("span", {}, options.note);
  const mark =
    options.state === "saved"
      ? icon("success")
      : options.state === "refused"
        ? icon("error")
        : null;
  const note = h(
    "p",
    { class: "hp-save-bar__note", role: "status" },
    mark,
    words,
  );
  const discard = button(options.discard, {
    type: "button",
    variant: "secondary",
    small: true,
    attributes: { "data-hp-discard": true },
  });
  const save = button(options.save, { small: true });
  const element = h(
    "div",
    {
      class: `hp-save-bar hp-save-bar--${options.state}`,
      "data-hp-save-bar": true,
    },
    note,
    h("span", { class: "hp-save-bar__actions" }, discard, save),
  );
  const changed = (): number =>
    Array.from(
      form.querySelectorAll<HTMLInputElement>("[data-hp-saved]"),
    ).filter((control) => {
      const value =
        control.type === "checkbox" ? String(control.checked) : control.value;

      return value !== control.getAttribute("data-hp-saved");
    }).length;
  const show = (next: SaveBarState | "unsaved", text: string): void => {
    element.className = `hp-save-bar hp-save-bar--${next}`;

    if (next !== "saved" && next !== "refused") {
      note.querySelector("svg")?.remove();
    }

    discard.hidden = next === "clean" || next === "saved";
    save.hidden = discard.hidden;

    if (words.textContent !== text) {
      words.textContent = text;
    }
  };
  const update = (): void => {
    const count = changed();

    if (count > 0) {
      show("unsaved", options.unsaved(count));
    } else {
      show("clean", options.clean);
    }
  };

  discard.hidden = options.state !== "refused";
  save.hidden = discard.hidden;

  // A form drawn again with changes still in it (kept from a save refused
  // for a field it does not draw) says so, and offers Save, from the start.
  if (options.state === "clean" && changed() > 0) {
    update();
  }

  discard.addEventListener("click", options.onDiscard);
  form.addEventListener("input", update);
  form.addEventListener("change", update);
  form.addEventListener("submit", () => {
    element.classList.add("hp-save-bar--saving");
  });

  return { element, save };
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

/** What a person has typed or saved for the fields a form asks, as the controls hold it. */
export interface SignupFieldValues {
  first_name?: string | undefined;
  last_name?: string | undefined;
  /** By key: text, a choice's value, a number as typed, a ticked box as `"true"`. */
  profile?: Readonly<Record<string, string>> | undefined;
}

export interface SignupFieldsDrawing {
  /** The list the form asks, in order, already in the form's language. */
  fields: readonly SignupField[];
  /** The id a field's control takes, from its key. */
  id: (key: string) => string;
  values: SignupFieldValues;
  /** What each refused field says beside it, by key. */
  errors: ReadonlyMap<string, string>;
  /** What the form calls the two names. */
  nameLabels: { first_name: string; last_name: string };
  /** The form's own words the controls need. */
  words: {
    optional: string;
    choose: string;
    limit: (max: number) => string;
    range: (field: CustomSignupField) => string | undefined;
  };
  /** The page's own email and password, drawn where the list places them. */
  email?: (() => Node | null) | undefined;
  password?: (() => Node | null) | undefined;
  /**
   * On a form that changes answers already given: what is saved, which each
   * control carries (`data-hp-saved`) for the save bar to count against.
   */
  saved?: SignupFieldValues | undefined;
  /**
   * On a form that changes answers already given, the line under a field the
   * person may see and not change: it is drawn read-only, sent under no name.
   */
  locked?: string | undefined;
  /** The longest name the form takes, where a save would refuse past it. */
  nameMaxLength?: number | undefined;
  /** Called as the person changes a control, with its name and value. */
  onValue?: ((name: string, value: string) => void) | undefined;
  /** The title of the list of refused fields drawn when more than one is. */
  summaryTitle: string;
}

/** The fields a form asks, drawn, and each one's control by key. */
export interface DrawnSignupFields {
  nodes: Node[];
  controls: Map<string, HTMLElement>;
  /** The list of refused fields, when more than one is; it goes first in the form. */
  summary: HTMLElement | null;
  /** Each refused field, in the list's order, as the list of them names it. */
  refused: ErrorSummaryItem[];
}

/** The name a form sends a field of the Environment's own under. */
export function answerName(key: string): string {
  return `profile[${key}]`;
}

/**
 * The fields a form asks, as the hosted pages' `renderSignupFields` draws
 * them: the names where the list holds them, the Environment's own fields
 * the person may see, and the page's own email and password where the list
 * places them, in the list's order; the two names share a row where one
 * follows the other. Each refused field carries its error.
 */
export function signupFieldControls(
  drawing: SignupFieldsDrawing,
): DrawnSignupFields {
  const controls = new Map<string, HTMLElement>();
  const drawn: { key: string; node: Node }[] = [];
  const refused: ErrorSummaryItem[] = [];
  const { words } = drawing;
  const typed = drawing.values.profile ?? {};
  const savedAttribute = (value: string | undefined): Attributes =>
    drawing.saved ? { "data-hp-saved": value ?? "" } : {};
  const follow = (
    control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  ): void => {
    const report = (): void => {
      drawing.onValue?.(
        control.name,
        control instanceof HTMLInputElement && control.type === "checkbox"
          ? String(control.checked)
          : control.value,
      );
    };

    control.addEventListener("input", report);
    control.addEventListener("change", report);
  };

  for (const asked of drawing.fields) {
    if (asked.key === "email" || asked.key === "password") {
      const node = drawing[asked.key]?.() ?? null;

      if (node) {
        drawn.push({ key: asked.key, node });
      }

      continue;
    }

    if (asked.type === "built_in") {
      const key = asked.key;
      const made = field({
        id: drawing.id(key),
        name: key,
        label: drawing.nameLabels[key],
        value: drawing.values[key],
        optional: asked.required ? undefined : words.optional,
        autocomplete: key === "first_name" ? "given-name" : "family-name",
        error: drawing.errors.get(key),
        maxlength: drawing.nameMaxLength,
        extra: savedAttribute(drawing.saved?.[key]),
      });

      follow(made.input);
      controls.set(key, made.input);
      drawn.push({ key, node: made.element });

      if (drawing.errors.has(key)) {
        refused.push({ text: drawing.nameLabels[key], control: made.input });
      }

      continue;
    }

    if (!asked.person_can_see) {
      continue;
    }

    const made =
      drawing.locked !== undefined && !asked.person_can_edit
        ? lockedControl(asked, drawing, typed[asked.key] ?? "")
        : ownControl(
            asked,
            drawing,
            typed[asked.key] ?? "",
            // A box is saved ticked or not, as its control reads.
            savedAttribute(
              asked.type === "checkbox"
                ? String(drawing.saved?.profile?.[asked.key] === "true")
                : drawing.saved?.profile?.[asked.key],
            ),
          );

    if (made.input.name) {
      follow(made.input);
    }

    controls.set(asked.key, made.input);
    drawn.push({ key: asked.key, node: made.element });

    if (drawing.errors.has(asked.key)) {
      refused.push({
        text: asked.type === "checkbox" ? labelText(asked.label) : asked.label,
        control: made.input,
      });
    }
  }

  const nodes: Node[] = [];
  const names = new Set(["first_name", "last_name"]);

  for (let index = 0; index < drawn.length; index++) {
    const current = drawn[index] as { key: string; node: Node };
    const next = drawn[index + 1];

    if (names.has(current.key) && next && names.has(next.key)) {
      nodes.push(pair(current.node, next.node));
      index++;

      continue;
    }

    nodes.push(current.node);
  }

  return {
    nodes,
    controls,
    summary:
      refused.length > 1 ? errorSummary(drawing.summaryTitle, refused) : null,
    refused,
  };
}

/** One field of the Environment's own, as the control its type takes. */
function ownControl(
  asked: CustomSignupField,
  drawing: SignupFieldsDrawing,
  value: string,
  extra: Attributes,
): {
  element: HTMLElement;
  input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
} {
  const { words } = drawing;
  const id = drawing.id(asked.key);
  const name = answerName(asked.key);
  const hint = asked.help_text ?? undefined;
  const optional = asked.required ? undefined : words.optional;
  const error = drawing.errors.get(asked.key);

  if (asked.type === "checkbox") {
    return checkbox(asked.label, {
      id,
      name,
      checked: value === "true",
      required: asked.required,
      links: true,
      hint,
      optional,
      error,
      extra,
    });
  }

  if (asked.type === "dropdown") {
    return selectField({
      id,
      name,
      label: asked.label,
      value,
      placeholder: words.choose,
      choices: asked.choices ?? [],
      hint,
      optional,
      error,
      extra,
    });
  }

  const count =
    asked.max_length === null
      ? undefined
      : { max: asked.max_length, limit: words.limit(asked.max_length) };

  if (asked.type === "long_text") {
    return textArea({
      id,
      name,
      label: asked.label,
      value,
      hint,
      optional,
      error,
      count,
      extra,
    });
  }

  if (asked.type === "number") {
    return field({
      id,
      name,
      label: asked.label,
      value,
      hint,
      optional,
      error,
      inputmode: "decimal",
      extra,
      // The range is what the error says, so it is not said twice.
      after: error ? undefined : words.range(asked),
    });
  }

  return field({
    id,
    name,
    label: asked.label,
    value,
    hint,
    optional,
    error,
    count,
    extra,
  });
}

/**
 * A field the person may see and not change: its answer read-only, sent
 * under no name, with the line saying who may change it. A choice shows as
 * the words it is offered under.
 */
function lockedControl(
  asked: CustomSignupField,
  drawing: SignupFieldsDrawing,
  value: string,
): {
  element: HTMLElement;
  input: HTMLInputElement | HTMLTextAreaElement;
} {
  const id = drawing.id(asked.key);
  const hint = asked.help_text ?? undefined;
  const locked = drawing.locked;

  if (asked.type === "checkbox") {
    return checkbox(asked.label, {
      id,
      checked: value === "true",
      links: true,
      hint,
      disabled: true,
      locked,
    });
  }

  if (asked.type === "long_text") {
    return textArea({
      id,
      label: asked.label,
      value,
      hint,
      readonly: true,
      locked,
    });
  }

  return field({
    id,
    label: asked.label,
    value:
      asked.type === "dropdown"
        ? (asked.choices?.find((choice) => choice.value === value)?.label ??
          value)
        : value,
    hint,
    readonly: true,
    locked,
  });
}

/**
 * The answers a form holds for the Environment's own fields the person may
 * see, as the API takes them: a box as ticked or not, text trimmed, a
 * number where the text reads as one (and otherwise the text, for the API
 * to refuse with the field named), and nothing for text left empty.
 */
export function signupAnswersOf(
  fields: readonly SignupField[],
  form: HTMLFormElement,
): Record<string, string | number | boolean> {
  const answers: Record<string, string | number | boolean> = {};

  for (const asked of fields) {
    if (asked.type === "built_in" || !asked.person_can_see) {
      continue;
    }

    const control = form.elements.namedItem(answerName(asked.key));

    if (!(
      control instanceof HTMLInputElement ||
      control instanceof HTMLTextAreaElement ||
      control instanceof HTMLSelectElement
    )) {
      continue;
    }

    if (asked.type === "checkbox") {
      answers[asked.key] = (control as HTMLInputElement).checked;

      continue;
    }

    const text = control.value.trim();

    if (text === "") {
      continue;
    }

    answers[asked.key] =
      asked.type === "number" && /^-?\d+(\.\d+)?$/.test(text)
        ? Number(text)
        : text.replace(/\r\n/g, "\n");
  }

  return answers;
}
