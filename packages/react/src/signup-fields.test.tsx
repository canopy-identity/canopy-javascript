import { describe, expect, it } from "vitest";

import {
  CanopyAuthError,
  SIGNUP_FIELDS_INVALID,
  signupFieldProblems,
  type CanopyDirectClient,
  type SignInStep,
  type SignupAnswers,
  type SignupField,
  type SignupFieldProblem,
} from "./index.js";

/**
 * What an app writes against the package for a form of its own: each step
 * a sign-in can answer with, by status. The `never` makes the compiler
 * refuse this file the day `SignInStep` gains a status it does not handle.
 */
function nextScreen(step: SignInStep): string {
  switch (step.status) {
    case "signed-in":
      return "home";
    case "mfa-required":
      return "challenge";
    case "mfa-enrollment-required":
      return "enroll";
    case "profile-completion-required":
      return `finish:${step.fields.map((field) => field.key).join(",")}`;
    case "verify-email":
      return "verify";
    default: {
      const unhandled: never = step;

      return unhandled;
    }
  }
}

describe("the sign-up fields, re-exported from @canopy-io/browser", () => {
  it("names the refusal and reads each refused field from it", () => {
    const problems: SignupFieldProblem[] = [
      { key: "company", code: "required" },
    ];
    const refusal = new CanopyAuthError(
      SIGNUP_FIELDS_INVALID,
      undefined,
      400,
      undefined,
      { fields: problems },
    );

    expect(SIGNUP_FIELDS_INVALID).toBe("auth.signup_fields_invalid");
    expect(signupFieldProblems(refusal)).toEqual(problems);
    expect(signupFieldProblems(new CanopyAuthError("other"))).toEqual([]);
  });

  it("types a held sign-in and the call that finishes it", () => {
    const company: SignupField = {
      key: "company",
      type: "short_text",
      required: true,
      label: "Company",
      help_text: null,
      person_can_see: true,
      person_can_edit: true,
      choices: null,
      max_length: null,
      min: null,
      max: null,
      pattern: null,
      pattern_message: null,
    };
    const answers: SignupAnswers = { company: "Acme" };
    const finish = (client: CanopyDirectClient, completionToken: string) =>
      client.completeProfile({ completionToken, profile: answers });

    expect(
      nextScreen({
        status: "profile-completion-required",
        completionToken: "completion-1",
        fields: [company],
        expiresAt: "2030-01-01T00:00:00Z",
        identity: {
          id: "identity-1",
          email: "ada@acme.test",
          first_name: "Ada",
          last_name: "Lovelace",
        },
        recoveryCodes: null,
      }),
    ).toBe("finish:company");
    expect(typeof finish).toBe("function");
  });
});
