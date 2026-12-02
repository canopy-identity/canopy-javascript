import type { DirectIdentity } from "@canopy-io/browser";
import { cookies } from "next/headers";

import type { AccountFormConfig } from "./account-form";
import {
  canopyOrigin,
  CanopyConfigError,
  directKeys,
  environmentId,
  resolveConfig,
  type CanopyNextOptions,
} from "./config";
import type { EmbeddedFormConfig } from "./form-config";
import { decodeClaims } from "./oidc";
import { readSession, type StoredSession } from "./session";
import type { SignInFormConfig } from "./sign-in-form";

/**
 * What `<SignInForm>` needs from the server, for a server component to hand
 * it: `<SignInForm {...await signInFormProps()} returnTo="/dashboard" />`.
 * Only the publishable key, Canopy's origin, the direct route's path, and
 * who the session cookie names as signed in, so an invitation knows who is
 * reading it; the secret API key, the cookie secret and every token stay
 * here.
 */
export async function signInFormProps(
  options?: CanopyNextOptions,
): Promise<SignInFormConfig> {
  return (await formConfigOf(options)).form;
}

/**
 * What `<AccountForm>` needs from the server, as `signInFormProps()` gives
 * the sign-in form: `<AccountForm {...await accountFormProps()} />`. The
 * form opens for the person the session cookie names, with no request to
 * find out; without one it says the session has ended.
 *
 * The form serves a session the embedded sign-in form opened. It throws
 * `CanopyConfigError` for one Hosted Login opened: a security key or
 * passkey added through the form is bound to this app's domain, which the
 * hosted pages' challenge cannot use, so that person's account is managed
 * on Canopy's hosted security page, and the app links there instead.
 */
export async function accountFormProps(
  options?: CanopyNextOptions,
): Promise<AccountFormConfig> {
  const { session, form } = await formConfigOf(options);

  if (session?.via === "oidc") {
    throw new CanopyConfigError(
      `The embedded account form serves a session the embedded sign-in form opened, and this one was opened through Hosted Login: link a Hosted Login session to Canopy's hosted security page instead of rendering <AccountForm>.`,
    );
  }

  return form;
}

/** The forms' configuration, with the session it was read from. */
async function formConfigOf(options: CanopyNextOptions | undefined): Promise<{
  session: StoredSession | null;
  form: EmbeddedFormConfig;
}> {
  const config = resolveConfig(options);

  // Fails here, on the page, rather than at the first call, when the
  // direct route could not serve the form.
  environmentId(config);

  const { publishableKey } = directKeys(config);
  const session = await readSession(await cookies(), config);

  return {
    session,
    form: {
      publishableKey,
      canopyOrigin: canopyOrigin(config),
      directPath: config.routes.direct,
      identity: identityOf(session),
    },
  };
}

/**
 * Who a session is for, as the Direct API names a person: from what the
 * Direct API said at sign-in, or a Hosted Login session's ID token (for the
 * sign-in form, whose invitation screen asks who is signed in whichever way
 * they signed in). Read from the sealed cookie, as the proxy keeps it;
 * nothing is sent.
 */
function identityOf(session: StoredSession | null): DirectIdentity | null {
  if (!session) {
    return null;
  }

  if (session.via === "direct") {
    const { id, email, first_name, last_name } = session.who;

    return { id, email, first_name, last_name };
  }

  const token = decodeClaims(session.at) ?? {};
  const named = (session.it ? decodeClaims(session.it) : null) ?? {};
  const id = token["sub"];
  const email = named["email"];

  // The form names who is signed in by their address: without one it is
  // told nobody is, and the proxy still sends the session with an
  // invitation's read.
  if (typeof id !== "string" || id === "" || typeof email !== "string") {
    return null;
  }

  return {
    id,
    email,
    first_name: text(named["given_name"]),
    last_name: text(named["family_name"]),
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
