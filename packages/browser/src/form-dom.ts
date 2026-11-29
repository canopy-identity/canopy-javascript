/**
 * The parts the sign-in form is drawn from, each the same element, classes
 * and accessibility attributes as the hosted pages' own (`hp-*`), so a
 * stylesheet written for the hosted pages styles the form too. Every text is
 * set as text, never as markup; the only markup parsed is this file's own
 * icons, the QR code the package draws, and the customer's own content
 * around the card, which the API serves already cleaned to the markup the
 * hosted pages allow.
 */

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
  canopy: `<svg viewBox="0 0 28 28" fill="none" ${MARK}><circle cx="14" cy="8.5" r="2.6" fill="currentColor"/><circle cx="8.5" cy="19" r="2.2" fill="currentColor" opacity=".85"/><circle cx="19.5" cy="19" r="2.2" fill="currentColor" opacity=".85"/><path d="M14 11v3M14 14H8.5v2.6M14 14h5.5v2.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity=".7"/></svg>`,
} as const;

export type FormIcon = keyof typeof ICONS;

/** The icons that point along the line of text, turned around right to left. */
const DIRECTIONAL: ReadonlySet<FormIcon> = new Set<FormIcon>(["back"]);

export function icon(name: FormIcon): Element {
  const svg = parsed(ICONS[name]);

  if (DIRECTIONAL.has(name)) {
    svg.setAttribute("class", "hp-mirror");
  }

  return svg;
}

/**
 * The customer's own content for a place around the card, as the hosted
 * pages draw it: the cleaned markup the API serves, inserted as markup.
 * Nothing when there is none.
 */
export function customContent(
  place: "notice" | "footer",
  html: unknown,
): HTMLElement | null {
  if (typeof html !== "string" || html === "") {
    return null;
  }

  const element = h("div", { class: `hp-custom hp-custom-${place}` });

  element.innerHTML = html;

  return element;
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
    box,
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
    variant?: "primary" | "secondary";
    type?: "submit" | "button";
    attributes?: Attributes;
  } = {},
): HTMLButtonElement {
  return h(
    "button",
    {
      type: options.type ?? "submit",
      class: `hp-button hp-button--${options.variant ?? "primary"}`,
      ...options.attributes,
    },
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

/** A secondary button that saves `lines` as a text file. */
export function downloadLink(
  lines: string[],
  fileName: string,
  label: string,
): HTMLElement {
  return h(
    "a",
    {
      class: "hp-button hp-button--secondary",
      href: `data:text/plain;charset=utf-8,${encodeURIComponent(`${lines.join("\n")}\n`)}`,
      download: fileName,
    },
    icon("download"),
    h("span", {}, label),
  );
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
