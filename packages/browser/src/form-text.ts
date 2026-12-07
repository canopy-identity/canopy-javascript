import type {
  CustomSignupField,
  DirectAuthText,
  SignupField,
  SignupFieldProblem,
} from "./direct.js";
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

/**
 * A list of sign-up fields as the form's language reads it: each field of
 * the Environment's own with the wording its text holds for that language
 * (`signupFields.<key>.*`), and the field's own where it holds none.
 */
export function localizeSignupFields(
  fields: readonly SignupField[],
  words: Words,
): SignupField[] {
  const own = (key: string, fallback: string): string =>
    words.text.texts[key] ?? fallback;

  return fields.map((field) => {
    if (field.type === "built_in") {
      return { ...field };
    }

    const prefix = `signupFields.${field.key}`;

    return {
      ...field,
      label: own(`${prefix}.label`, field.label),
      help_text:
        field.help_text === null
          ? null
          : own(`${prefix}.helpText`, field.help_text),
      pattern_message:
        field.pattern_message === null
          ? null
          : own(`${prefix}.patternMessage`, field.pattern_message),
      choices:
        field.choices?.map((choice) => ({
          value: choice.value,
          label: own(`${prefix}.choices.${choice.value}`, choice.label),
        })) ?? null,
    };
  });
}

/** Numbers as `language` writes them: 5,000 or 5.000 or 5 000. */
export function numberFormat(language: string): (value: number) => string {
  try {
    const format = new Intl.NumberFormat(language, {
      maximumFractionDigits: 20,
    });

    return (value) => format.format(value);
  } catch {
    return (value) => String(value);
  }
}

/**
 * What a refused field says beside it, in the form's own words, as the
 * hosted pages word each refusal code. A pattern the customer wrote a
 * sentence for says theirs.
 */
export function signupProblemText(
  words: Words,
  field: SignupField,
  problem: SignupFieldProblem,
): string {
  const tx = (key: string, vars?: Vars): string =>
    words.get(`authHosted.fields.${key}`, vars);
  const number = numberFormat(words.text.language);
  const custom = field.type === "built_in" ? null : field;

  switch (problem.code) {
    case "required":
      if (field.key === "first_name") {
        return tx("firstNameRequired");
      }

      if (field.key === "last_name") {
        return tx("lastNameRequired");
      }

      if (custom?.type === "dropdown") {
        return tx("requiredChoice");
      }

      return custom?.type === "checkbox" ? tx("requiredCheck") : tx("required");
    case "too_long":
      return tx("tooLong", {
        max: number(problem.max_length ?? custom?.max_length ?? 0),
      });
    case "not_a_number":
      return tx("notANumber");
    case "too_low":
    case "too_high":
      if (custom && custom.min !== null && custom.max !== null) {
        return tx("numberBetween", {
          min: number(custom.min),
          max: number(custom.max),
        });
      }

      return problem.code === "too_low"
        ? tx("numberMin", { min: number(problem.min ?? custom?.min ?? 0) })
        : tx("numberMax", { max: number(problem.max ?? custom?.max ?? 0) });
    case "not_a_choice":
      return tx("notAChoice");
    case "not_one_line":
      return tx("oneLine");
    case "pattern":
      return custom?.pattern_message ?? tx("format");
    default:
      return tx("format");
  }
}

/** The line under a number field that states its range, where it has one. */
export function signupRangeText(
  words: Words,
  field: CustomSignupField,
): string | undefined {
  const number = numberFormat(words.text.language);

  if (field.min !== null && field.max !== null) {
    return words.get("authHosted.fields.rangeBetween", {
      min: number(field.min),
      max: number(field.max),
    });
  }

  if (field.min !== null) {
    return words.get("authHosted.fields.rangeMin", { min: number(field.min) });
  }

  if (field.max !== null) {
    return words.get("authHosted.fields.rangeMax", { max: number(field.max) });
  }

  return undefined;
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
