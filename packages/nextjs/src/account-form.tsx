import { createCanopyDirectClient } from "@canopy-io/browser";
import type {
  AccountScreen,
  AccountSessionEnded,
  MountAccountOptions,
} from "@canopy-io/browser/account-form";
import { AccountForm as EmbeddedAccountForm } from "@canopy-io/react/account-form";
import { useMemo, type ReactNode } from "react";

import type { EmbeddedFormConfig } from "./form-config";
import { safeReturnTo } from "./return-to";

/**
 * What `accountFormProps()` reads from the server's configuration and
 * session for `<AccountForm>`: the values the browser may see, and nothing
 * else.
 */
export type AccountFormConfig = EmbeddedFormConfig;

export interface AccountFormProps extends AccountFormConfig {
  language?: string;
  /** Open on the security settings (the default) or on the profile. */
  initialScreen?: "security" | "profile";
  /** Published `--hp-*` tokens set on the form's root. */
  appearance?: NonNullable<MountAccountOptions["appearance"]>;
  /**
   * Where linking a social account comes back to: one of the Environment's
   * redirect URLs. Default: this page, without its query.
   */
  returnUrl?: string;
  /**
   * There is no session, or it ended while the form was open (signed out
   * everywhere included: the proxy has then cleared the session cookie).
   * The form says so and does not navigate; the app decides where to send
   * the person.
   */
  onSessionEnded?: (ended: AccountSessionEnded) => void;
  /** The form moved to another screen. */
  onScreenChange?: (screen: AccountScreen) => void;
  /** Shown until the form has drawn its first screen. */
  fallback?: ReactNode;
  className?: string;
}

/**
 * Canopy's account form, drawn in this page for the person the session
 * cookie names, through the proxy's direct route. The proxy adds the
 * session's access token to each call and keeps the step-up proof, so no
 * token reaches the browser. Pass it `accountFormProps()` from a server
 * component.
 *
 * The form mounts once, after the page is in the browser; rendering again
 * with the same keys and the same person sends nothing.
 */
export function AccountForm({
  publishableKey,
  canopyOrigin,
  directPath,
  identity,
  ...form
}: AccountFormProps): ReactNode {
  const person = identity?.id ?? null;
  const client = useMemo(() => {
    // Every account call goes here with the session's cookie, so it is
    // never another site.
    if (safeReturnTo(directPath) !== directPath) {
      throw new TypeError(
        `AccountForm's directPath must be a path on this site, as accountFormProps() gives it; "${directPath}" is not one.`,
      );
    }

    return createCanopyDirectClient({
      publishableKey,
      baseUrl: directPath,
      publicBaseUrl: canopyOrigin,
      session: "server",
      identity,
    });
    // Keyed by who it is for, not the identity object: another person is
    // another client, and the same person renamed is not.
  }, [publishableKey, directPath, canopyOrigin, person]);

  return <EmbeddedAccountForm {...form} client={client} />;
}
