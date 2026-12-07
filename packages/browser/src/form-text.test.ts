import { describe, expect, it } from "vitest";

import type { CustomSignupField, SignupField } from "./direct.js";
import {
  interpolate,
  localizeSignupFields,
  signupProblemText,
  signupRangeText,
  Words,
} from "./form-text.js";

const DAYS = "Trust this device for {days, plural, =1 {# day} other {# days}}";

describe("interpolate", () => {
  it("fills a name", () => {
    expect(interpolate("Welcome to {{name}}", { name: "Acme" })).toBe(
      "Welcome to Acme",
    );
  });

  it("picks the exact plural case, then the other one", () => {
    expect(interpolate(DAYS, { days: 1 })).toBe("Trust this device for 1 day");
    expect(interpolate(DAYS, { days: 30 })).toBe(
      "Trust this device for 30 days",
    );
  });

  it("leaves a placeholder with no value as written", () => {
    expect(interpolate(DAYS, {})).toBe(DAYS);
    expect(interpolate("{{name}}", {})).toBe("{{name}}");
  });

  it("refuses an unclosed plural in linear time", () => {
    const hostile = `{days,plural,${"z".repeat(50_000)}`;
    const started = performance.now();

    expect(interpolate(hostile, { days: 2 })).toBe(hostile);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

function words(texts: Record<string, string>, language = "en"): Words {
  return new Words({ language, direction: "ltr", texts, refusals: {} });
}

const SEATS: CustomSignupField = {
  key: "seats",
  type: "number",
  label: "Seats",
  required: true,
  help_text: "How many?",
  max_length: null,
  min: 1,
  max: 5000,
  pattern: null,
  pattern_message: null,
  choices: null,
  person_can_see: true,
  person_can_edit: true,
};

describe("sign-up fields' words", () => {
  it("reads a field's wording in the form's language, keeping its own where none is served", () => {
    const team: SignupField = {
      ...SEATS,
      key: "team",
      type: "dropdown",
      label: "Team",
      min: null,
      max: null,
      choices: [
        { value: "ops", label: "Operations" },
        { value: "eng", label: "Engineering" },
      ],
    };
    const [seats, choice] = localizeSignupFields(
      [SEATS, team],
      words({
        "signupFields.seats.label": "Places",
        "signupFields.team.choices.eng": "Ingénierie",
      }),
    );

    expect(seats).toMatchObject({ label: "Places", help_text: "How many?" });
    expect(choice).toMatchObject({
      label: "Team",
      choices: [
        { value: "ops", label: "Operations" },
        { value: "eng", label: "Ingénierie" },
      ],
    });
  });

  it("words each refusal as the hosted pages do, with numbers as the language writes them", () => {
    const tx = words(
      {
        "authHosted.fields.numberBetween": "Between {{min}} and {{max}}",
        "authHosted.fields.tooLong": "Up to {{max}}",
        "authHosted.fields.firstNameRequired": "Enter your first name",
      },
      "de",
    );

    expect(
      signupProblemText(tx, SEATS, {
        key: "seats",
        code: "too_high",
        max: 5000,
      }),
    ).toBe("Between 1 and 5.000");
    expect(
      signupProblemText(
        tx,
        { ...SEATS, type: "short_text", min: null, max: null },
        { key: "seats", code: "too_long", max_length: 1200 },
      ),
    ).toBe("Up to 1.200");
    expect(
      signupProblemText(
        tx,
        { key: "first_name", type: "built_in", required: true },
        { key: "first_name", code: "required" },
      ),
    ).toBe("Enter your first name");
    expect(
      signupProblemText(
        tx,
        { ...SEATS, type: "short_text", pattern_message: "Use ACME-0000" },
        { key: "seats", code: "pattern" },
      ),
    ).toBe("Use ACME-0000");
  });

  it("states a number field's range", () => {
    const tx = words({
      "authHosted.fields.rangeBetween": "{{min}} to {{max}}",
      "authHosted.fields.rangeMin": "At least {{min}}",
    });

    expect(signupRangeText(tx, SEATS)).toBe("1 to 5,000");
    expect(signupRangeText(tx, { ...SEATS, max: null })).toBe("At least 1");
    expect(signupRangeText(tx, { ...SEATS, min: null, max: null })).toBe(
      undefined,
    );
  });
});
