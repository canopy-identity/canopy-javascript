/**
 * The signed-in person's own account through the Direct API: their profile,
 * password, email, sessions, second factors, trusted devices, linked
 * accounts and step-up proof. The shapes are the API's own, field for field,
 * as `GET config` and the organizations list are.
 */
import { pathSegment } from "./api.js";
import type { SignupAnswer, SignupAnswers, SignupField } from "./direct.js";
import { CanopyAuthError } from "./errors.js";
import { SESSION_CHANGED } from "./session-over.js";
import {
  createAttestation,
  type CreationOptionsJSON,
  getAssertion,
  type RequestOptionsJSON,
  type WebAuthnCredentials,
} from "./webauthn.js";

/** The signed-in person's profile, from `GET me`. */
export interface AccountProfile {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  avatar_url: string | null;
  email_verified: boolean;
  has_password: boolean;
  /** The organization's SSO connection manages the address: it cannot be changed here. */
  email_managed_by_sso: boolean;
  /** The name is managed elsewhere: `updateProfile` is refused a name. */
  name_managed: boolean;
  /**
   * The person's answers to the Environment's own sign-up fields they may
   * see, by key. A field with no answer is left out. The fields themselves
   * are the configuration's `signup_fields`.
   */
  profile: SignupAnswers;
  /** Send it back with `updateProfile`, which is refused when someone saved since. */
  version: number;
  created_at: string;
}

/** A proof a step-up can be given with. */
export type StepUpProofKind =
  "webauthn" | "totp" | "recovery_code" | "password" | "email_code";

/** What the person's own account screen may offer, from `GET me/security`. */
export interface AccountSecurity {
  two_step_enabled: boolean;
  recovery_codes_remaining: number;
  can_add_second_factor: boolean;
  second_factor_kinds: ("totp" | "webauthn")[];
  can_add_sign_in_passkey: boolean;
  can_set_password: boolean;
  can_change_password: boolean;
  can_change_email: boolean;
  /** The proofs to offer for a step-up, in the order to offer them; empty when there is none. */
  step_up_proofs: StepUpProofKind[];
  /** The social providers the person may link an account of. */
  linkable_social_providers: { slug: string; kind: string; label: string }[];
}

/** One of the person's sessions. */
export interface AccountSession {
  id: string;
  ip_address: string | null;
  user_agent: string | null;
  /** The session this browser is signed in with. */
  is_current: boolean;
  created_at: string;
  expires_at: string;
}

/** An offset page, as the API names it. */
export interface PageInfo {
  page: number;
  take: number;
  item_count: number;
  page_count: number;
  has_previous_page: boolean;
  has_next_page: boolean;
}

/** One page of the person's sessions. */
export interface AccountSessionsPage {
  items: AccountSession[];
  pagination: PageInfo;
}

/** An enrolled factor: an authenticator app (`totp`) or a passkey or security key (`webauthn`). */
export interface EnrolledFactor {
  id: string;
  type: "totp" | "webauthn";
  label: string;
  enrolled_at: string;
  last_used_at: string | null;
  /** For a passkey, the only domain it answers on; `null` for an authenticator app. */
  webauthn_rp_id: string | null;
  /** True for a second factor, false for a passkey that only signs in. */
  second_factor: boolean;
}

/** An enrolled factor in the person's list. */
export interface AccountFactor extends EnrolledFactor {
  /** The Environment's (or organization's) policy still accepts this factor. */
  allowed: boolean;
  /**
   * Whether it counts as a second factor for this session: listed under
   * two-step verification (`true`) or under how the person signs in
   * (`false`). An enrolled second factor always counts; where MFA is
   * required, every passkey counts too.
   */
  counts_as_second_factor: boolean;
}

/** An authenticator app enrollment begun: show the secret, then `verifyTotpEnrollment`. */
export interface TotpEnrollmentStart {
  enrollment_token: string;
  otpauth_uri: string;
  manual_entry_key: string;
}

/**
 * A factor just enrolled. `recovery_codes` is set when this is the person's
 * first second factor: show the codes once, nothing else returns them.
 */
export interface FactorEnrolled {
  factor: EnrolledFactor;
  recovery_codes: string[] | null;
  recovery_codes_generation: number | null;
}

/** A new set of recovery codes, replacing every earlier one. Show them once. */
export interface RecoveryCodes {
  recovery_codes: string[];
  recovery_codes_generation: number;
}

/** A device that skips the second factor until `expires_at`. */
export interface TrustedDevice {
  id: string;
  environment_id: string;
  label: string | null;
  ip_address: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

/** A social provider account the person signs in with. */
export interface LinkedAccount {
  id: string;
  label: string;
  /** `null` when the provider has been removed. */
  slug: string | null;
  kind: string | null;
  email: string | null;
  linked_at: string;
  last_used_at: string | null;
}

/** An invitation, read by its token, from `POST invite-info`. */
export interface InvitationInfo {
  email: string;
  /** Which form to draw: see `acceptInvitation`. */
  intent: "activate" | "add_to_app" | "grant" | "password_reset";
  organization_name: string | null;
  node_name: string | null;
  role_name: string | null;
  effective_from: string | null;
  effective_to: string | null;
  inviter_name: string | null;
  /** How the invitee may accept: with their `password`, or their signed-in `session`. */
  proof_methods: ("password" | "session")[];
  first_name: string;
  last_name: string;
  app_name: string;
  inviter_email: string | null;
  /**
   * The organization the invitation joins requires single sign-on, which is
   * why `proof_methods` leaves out `password`.
   */
  requires_sso: boolean;
  /**
   * What accepting asks a new person (`intent: "activate"`), in order, as
   * the configuration lists a sign-up's: `email` and `password`, the names
   * where the invitation's Environment asks them, and its own fields the
   * person may see. Both names for an invitation into no Environment.
   * `null` for every other intent, which asks none of them.
   */
  signup_fields: SignupField[] | null;
  /**
   * Whether the person signed in with this client is the invited one, read
   * from the access token sent with the request: present only when someone
   * is signed in and their token holds.
   */
  signed_in_as_invitee?: boolean;
}

/** What accepting an invitation did, for its success screen to say. */
export interface AcceptedInvitation {
  intent: InvitationInfo["intent"];
  /** `null` for an invitation into the Account's directory only, with nowhere to sign in yet. */
  app_name: string | null;
  /** The organization joined; `null` for an invitation into none. */
  organization_name: string | null;
  node_name: string | null;
  /** `null` for a membership with no role. */
  role_name: string | null;
  /** When the role starts to count, as an ISO date. */
  effective_from: string | null;
  /** The person was already a member of the organization. */
  already_member: boolean;
}

/** What a verification link would do if it were spent now. */
export type EmailVerificationLinkState =
  "valid" | "verified" | "invalid" | "expired" | "replaced";

/** What a password reset link would do if it were spent now. */
export type PasswordResetLinkState =
  "valid" | "invalid" | "expired" | "used" | "replaced";

/** When the step-up proof the client now holds stops being accepted. */
export interface StepUpHeld {
  expires_at: string;
}

/**
 * The step-up proof, held in memory with its expiry and nowhere else. When
 * the page's own server holds the session it keeps the proof too, and this
 * holds only its expiry, so the client still knows whether one stands. The
 * expiry is read when a call is made, never on a timer.
 */
export class StepUpProof {
  #held: { token: string | null; expiresAt: number } | undefined;

  /** Hold a proof the API issued; `token` is `null` when the page's server keeps it. */
  hold(token: string | null, expiresAt: string): void {
    this.#held = { token, expiresAt: Date.parse(expiresAt) };
  }

  /** Whether a proof stands at `now`; one past its expiry is dropped. */
  holds(now: number): boolean {
    if (this.#held && now < this.#held.expiresAt) {
      return true;
    }

    this.#held = undefined;

    return false;
  }

  /** The proof to send while it stands at `now`, if this side holds it. */
  current(now: number): string | undefined {
    return this.holds(now) ? (this.#held?.token ?? undefined) : undefined;
  }

  clear(): void {
    this.#held = undefined;
  }
}

/** A call to one of the signed-in person's own routes. */
export interface SelfRequest {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: Record<string, unknown>;
  /** The API reads `x-mfa-step-up-token` on this route: attach the proof held. */
  stepUp?: boolean;
  ifMatch?: string;
  /** The route sets or clears a cookie on the API's host. */
  cookie?: boolean;
}

/** What a call answered: the envelope's `data`, and the whole body for a collection. */
export interface SelfAnswer {
  data: unknown;
  body: unknown;
}

export interface AccountDeps {
  /** A call as the signed-in person. */
  self: (route: string, request: SelfRequest) => Promise<SelfAnswer>;
  /** A call anyone may make, keyed by a token from an email rather than a session. */
  open: (route: string, body: Record<string, unknown>) => Promise<SelfAnswer>;
  webAuthn: () => WebAuthnCredentials;
  stepUp: StepUpProof;
  /** The page's own server holds the session, and the step-up proof with it. */
  serverHeld: boolean;
  /**
   * Which session a request is made in: the same value while it lasts, a
   * new one once it ends or names another person, `null` with none.
   */
  session: () => string | null;
  /**
   * A step-up was answered after its session ended or changed hands, so
   * its proof is not held. Where the page's server holds proofs, it is
   * asked to drop the one it may have kept.
   */
  staleStepUp: () => void;
}

/**
 * The account calls whose request and answer stand alone. Each sends one
 * request, two for a WebAuthn ceremony (its options, then its answer), and
 * holds nothing but the step-up proof.
 */
export class AccountCalls {
  readonly #deps: AccountDeps;

  constructor(deps: AccountDeps) {
    this.#deps = deps;
  }

  async getProfile(): Promise<AccountProfile> {
    const { data } = await this.#deps.self("me", { method: "GET" });

    return data as AccountProfile;
  }

  async updateProfile(update: {
    firstName?: string;
    lastName?: string;
    profile?: Record<string, SignupAnswer | null>;
    version: number;
  }): Promise<AccountProfile> {
    const { data } = await this.#deps.self("me", {
      method: "PATCH",
      body: {
        first_name: update.firstName,
        last_name: update.lastName,
        profile: update.profile,
      },
      ifMatch: String(update.version),
    });

    return data as AccountProfile;
  }

  async getSecurity(): Promise<AccountSecurity> {
    const { data } = await this.#deps.self("me/security", { method: "GET" });

    return data as AccountSecurity;
  }

  async changePassword(change: {
    currentPassword: string;
    newPassword: string;
  }): Promise<void> {
    await this.#deps.self("change-password", {
      method: "POST",
      body: {
        current_password: change.currentPassword,
        new_password: change.newPassword,
      },
      stepUp: true,
    });
  }

  async setPassword(newPassword: string): Promise<void> {
    await this.#deps.self("set-password", {
      method: "POST",
      body: { new_password: newPassword },
      stepUp: true,
    });
  }

  async requestEmailChange(change: {
    newEmail: string;
    currentPassword?: string;
    language?: string;
  }): Promise<void> {
    await this.#deps.self("change-email", {
      method: "POST",
      body: {
        new_email: change.newEmail,
        current_password: change.currentPassword,
        language: change.language,
      },
      stepUp: true,
    });
  }

  async confirmEmailChange(code: string): Promise<void> {
    await this.#deps.self("change-email/confirm", {
      method: "POST",
      body: { code },
    });
  }

  async listSessions(
    options: { page?: number; take?: number } = {},
  ): Promise<AccountSessionsPage> {
    const { body } = await this.#deps.self("sessions", {
      method: "GET",
      query: {
        page: options.page === undefined ? undefined : String(options.page),
        take: options.take === undefined ? undefined : String(options.take),
      },
    });

    return body as AccountSessionsPage;
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.#deps.self(`sessions/${pathSegment(sessionId, "sessionId")}`, {
      method: "DELETE",
    });
  }

  async revokeOtherSessions(): Promise<{ revoked_count: number }> {
    const { data } = await this.#deps.self("sessions/revoke-others", {
      method: "POST",
      body: {},
    });

    return data as { revoked_count: number };
  }

  async listMfaFactors(): Promise<AccountFactor[]> {
    const { body } = await this.#deps.self("mfa/factors", { method: "GET" });

    return (body as { items: AccountFactor[] }).items;
  }

  async startTotpEnrollment(): Promise<TotpEnrollmentStart> {
    const { data } = await this.#deps.self("mfa/totp/enroll/start", {
      method: "POST",
      body: {},
      stepUp: true,
    });

    return data as TotpEnrollmentStart;
  }

  async verifyTotpEnrollment(enrollment: {
    enrollmentToken: string;
    code: string;
    label: string;
    language?: string;
  }): Promise<FactorEnrolled> {
    const { data } = await this.#deps.self("mfa/totp/enroll/verify", {
      method: "POST",
      body: {
        enrollment_token: enrollment.enrollmentToken,
        code: enrollment.code,
        label: enrollment.label,
        language: enrollment.language,
      },
    });

    return data as FactorEnrolled;
  }

  /** A security key or passkey, as a second factor or to sign in with. */
  async addWebAuthn(
    use: "second_factor" | "sign_in",
    options: { label: string; language?: string },
  ): Promise<FactorEnrolled> {
    const { data } = await this.#deps.self("mfa/webauthn/enroll/options", {
      method: "POST",
      body: { use },
      stepUp: true,
    });
    const { enrollment_token, options: creation } = data as {
      enrollment_token: string;
      options: CreationOptionsJSON;
    };
    const response = await createAttestation(this.#deps.webAuthn(), creation);
    const verified = await this.#deps.self("mfa/webauthn/enroll/verify", {
      method: "POST",
      body: {
        enrollment_token,
        response,
        label: options.label,
        language: options.language,
      },
    });

    return verified.data as FactorEnrolled;
  }

  async removeMfaFactor(
    factorId: string,
    options: { language?: string },
  ): Promise<void> {
    await this.#deps.self(`mfa/factors/${pathSegment(factorId, "factorId")}`, {
      method: "DELETE",
      // A body only when there is something to say: a bare DELETE stays bare.
      ...(options.language ? { body: { language: options.language } } : {}),
      stepUp: true,
    });
  }

  async regenerateRecoveryCodes(options: {
    language?: string;
  }): Promise<RecoveryCodes> {
    const { data } = await this.#deps.self("mfa/recovery-codes/regenerate", {
      method: "POST",
      body: { language: options.language },
      stepUp: true,
    });

    return data as RecoveryCodes;
  }

  async listTrustedDevices(): Promise<TrustedDevice[]> {
    const { body } = await this.#deps.self("mfa/trusted-devices", {
      method: "GET",
    });

    return (body as { items: TrustedDevice[] }).items;
  }

  async revokeTrustedDevice(deviceId: string): Promise<void> {
    await this.#deps.self(
      `mfa/trusted-devices/${pathSegment(deviceId, "deviceId")}`,
      { method: "DELETE" },
    );
  }

  async revokeAllTrustedDevices(): Promise<void> {
    // The API clears this browser's own trusted-device cookie in the answer,
    // which only a call sent with credentials can do.
    await this.#deps.self("mfa/trusted-devices", {
      method: "DELETE",
      cookie: true,
    });
  }

  /** A step-up with a code or the password, on `POST mfa/step-up`. */
  async stepUp(
    factor: "totp" | "recovery_code" | "email_code" | "password",
    secret: string,
  ): Promise<StepUpHeld> {
    const session = this.#deps.session();
    const { data } = await this.#deps.self("mfa/step-up", {
      method: "POST",
      body:
        factor === "password"
          ? { factor, password: secret }
          : { factor, code: secret },
    });

    return this.#held(data, session);
  }

  async sendStepUpEmailCode(options: { language?: string }): Promise<void> {
    await this.#deps.self("mfa/step-up/email", {
      method: "POST",
      body: { language: options.language },
    });
  }

  async stepUpWithPasskey(): Promise<StepUpHeld> {
    const session = this.#deps.session();
    const { data } = await this.#deps.self("mfa/step-up/webauthn/options", {
      method: "POST",
      body: {},
    });
    const { transit_token, options } = data as {
      transit_token: string;
      options: RequestOptionsJSON;
    };
    const response = await getAssertion(this.#deps.webAuthn(), options);
    const verified = await this.#deps.self("mfa/step-up/webauthn/verify", {
      method: "POST",
      body: { transit_token, response },
    });

    return this.#held(verified.data, session);
  }

  async listLinkedAccounts(): Promise<LinkedAccount[]> {
    const { body } = await this.#deps.self("social-links", { method: "GET" });

    return (body as { items: LinkedAccount[] }).items;
  }

  /**
   * Finish a link whose provider answer came back with `linkCode`: Canopy
   * writes it only for the signed-in person who started it. The code is
   * spent by this call whatever it answers.
   */
  async completeSocialLink(linkCode: string): Promise<LinkedAccount> {
    const { data } = await this.#deps.self("social-links/complete", {
      method: "POST",
      body: { link_code: linkCode },
    });

    return data as LinkedAccount;
  }

  async unlinkSocialAccount(
    linkId: string,
    options: { currentPassword?: string },
  ): Promise<void> {
    await this.#deps.self(`social-links/${pathSegment(linkId, "linkId")}`, {
      method: "DELETE",
      body: { current_password: options.currentPassword },
      stepUp: true,
    });
  }

  async checkEmailVerificationLink(
    token: string,
  ): Promise<EmailVerificationLinkState> {
    const { data } = await this.#deps.open("verify-email/check", { token });

    return (data as { state: EmailVerificationLinkState }).state;
  }

  async checkPasswordResetLink(token: string): Promise<PasswordResetLinkState> {
    const { data } = await this.#deps.open("reset-password/check", { token });

    return (data as { state: PasswordResetLinkState }).state;
  }

  /**
   * Hold the proof a step-up answered with; an answer without one holds
   * nothing. When the page's server holds the session it keeps the proof
   * and answers with its expiry alone, which is all this holds: a proof
   * that reached the page means that server is passing on what it should
   * keep. A proof answered after the session it was asked in (`session`)
   * ended or became another person's is not held: it would otherwise
   * stand for whoever is signed in next.
   */
  #held(data: unknown, session: string | null): StepUpHeld {
    const answer = data as { step_up_token?: string; expires_at: string };

    if (session === null || this.#deps.session() !== session) {
      this.#deps.staleStepUp();

      throw new CanopyAuthError(
        SESSION_CHANGED,
        "The session the step-up was given in ended before it was answered: its proof is not held.",
      );
    }

    if (this.#deps.serverHeld) {
      if (answer.step_up_token !== undefined) {
        throw new CanopyAuthError(
          "server_error",
          "The step-up answer carried its proof, which the page's server should keep.",
        );
      }

      this.#deps.stepUp.hold(null, answer.expires_at);
    } else if (answer.step_up_token) {
      this.#deps.stepUp.hold(answer.step_up_token, answer.expires_at);
    }

    return { expires_at: answer.expires_at };
  }
}
