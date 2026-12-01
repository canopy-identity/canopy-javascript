import type { DirectAuthText } from "./direct.js";
// Through the main entry, as `sign-in-form.ts` explains.
import { CanopyAuthError } from "./index.js";

/**
 * The words the sign-in form shows, read from the Environment's text by the
 * hosted pages' own keys, with their placeholders filled the way the hosted
 * pages fill them: `{{name}}` and the plural form `{days, plural, =1 {# day}
 * other {# days}}`.
 */

/** The only words the form carries itself: for when the Environment's could not be read. */
export const FALLBACK_WORDS = {
  language: "en",
  message: "The sign-in form couldn't load.",
  /** The account form's, the hosted pages' own English for anything that went wrong. */
  accountMessage: "Something went wrong. Please try again.",
  retry: "Try again",
} as const;

/** A message for the form's alert slot, with the bold title some carry. */
export interface FormMessage {
  tone: "error" | "success" | "warning";
  text: string;
  title?: string;
}

type Vars = Record<string, string | number>;

function plurals(text: string, vars: Vars): string {
  return text.replace(
    // One character or one braced case at a time: a repeat inside the repeat
    // would let a crafted string take exponential time to refuse.
    /\{(\w+),\s*plural,\s*((?:[^{}]|\{[^{}]*\})*)\}/g,
    (match, name: string, cases: string) => {
      if (!(name in vars)) {
        return match;
      }

      const count = Number(vars[name]);
      const exact = new RegExp(`=${count}\\s*\\{([^{}]*)\\}`).exec(cases);

      if (exact) {
        return (exact[1] as string).replace(/#/g, String(count));
      }

      const other = /other\s*\{([^{}]*)\}/.exec(cases);

      return other ? (other[1] as string).replace(/#/g, String(count)) : match;
    },
  );
}

/** `text` with `vars` filled in; a placeholder with no value is left as written. */
export function interpolate(text: string, vars: Vars): string {
  return plurals(text, vars).replace(/\{\{(\w+)}}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

/** The words in one language, read by key. */
export class Words {
  constructor(readonly text: DirectAuthText) {}

  /** The text for `key`, or the key itself when there is none, as the hosted pages show it. */
  get(key: string, vars?: Vars): string {
    const value = this.text.texts[key];

    if (value === undefined) {
      return key;
    }

    if (!vars || Object.keys(vars).length === 0) {
      return value;
    }

    return interpolate(value, vars);
  }

  /** The text for `key`, or for `fallback` when the Environment's text has no `key`. */
  getOr(key: string, fallback: string, vars?: Vars): string {
    return key in this.text.texts
      ? this.get(key, vars)
      : this.get(fallback, vars);
  }

  /**
   * What the form says when a request is refused: the sentence for the
   * refusal's code, the generic one for a code it has none for or for a
   * request that got no answer, and how long to wait when it was refused
   * for asking too often.
   */
  refusal(error: unknown): FormMessage {
    if (error instanceof CanopyAuthError && error.status === 429) {
      return {
        tone: "error",
        title: this.get("authHosted.errors.tooManyAttempts.title"),
        text: this.get("authHosted.errors.tooManyAttempts.body", {
          minutes: Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60)),
        }),
      };
    }

    const code = error instanceof CanopyAuthError ? error.code : undefined;
    const sentence = code ? this.text.refusals[code] : undefined;

    return {
      tone: "error",
      text: sentence ?? this.get("authHosted.common.genericError"),
    };
  }
}

/** The language a subtag list asks for, matched to what the Environment offers. */
function offered(
  wanted: string,
  languages: readonly string[],
): string | undefined {
  const lower = wanted.toLowerCase();
  const exact = languages.find((language) => language.toLowerCase() === lower);

  if (exact) {
    return exact;
  }

  const base = lower.split("-")[0];

  return languages.find((language) => language.toLowerCase() === base);
}

/**
 * The language to show: the one asked for when the Environment offers it,
 * else the browser's first that it offers, else its default.
 */
export function chooseLanguage(
  requested: string | undefined,
  languages: readonly string[],
  defaultLanguage: string,
  browser: readonly string[] = typeof navigator === "undefined"
    ? []
    : navigator.languages,
): string {
  for (const wanted of [requested, ...browser]) {
    const found = wanted ? offered(wanted, languages) : undefined;

    if (found) {
      return found;
    }
  }

  return defaultLanguage;
}
