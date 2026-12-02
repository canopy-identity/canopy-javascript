import { createCanopyDirectClient } from "@canopy-io/browser";
import type {
  MountSignInOptions,
  SignedInStep,
  SignInScreen,
} from "@canopy-io/browser/sign-in-form";
import { SignInForm as EmbeddedSignInForm } from "@canopy-io/react/sign-in-form";
import { useRouter } from "next/navigation";
import { useMemo, type ReactNode } from "react";

import type { EmbeddedFormConfig } from "./form-config";
import { safeReturnTo } from "./return-to";

/**
 * What `signInFormProps()` reads from the server's configuration and
 * session for `<SignInForm>`: the values the browser may see, and nothing
 * else.
 */
export type SignInFormConfig = EmbeddedFormConfig;

export interface SignInFormProps extends SignInFormConfig {
  /** A path on this site to go to after a sign-in. Anything else is `/`. */
  returnTo?: string;
  language?: string;
  initialScreen?: "sign-in" | "sign-up";
  /**
   * Sign straight into this organization (its id), on every way in that
   * takes one. The proxy passes it on with each sign-in. A new one mounts
   * the form again.
   */
  organization?: string;
  /** Published `--hp-*` tokens set on the form's root. */
  appearance?: NonNullable<MountSignInOptions["appearance"]>;
  /**
   * Where a social or SSO sign-in comes back to: one of the Environment's
   * redirect URLs. Default: this page, without its query.
   */
  returnUrl?: string;
  /** Called after a sign-in in place of going to `returnTo`. */
  onSignedIn?: (step: SignedInStep) => void;
  /** The form moved to another screen. */
  onScreenChange?: (screen: SignInScreen) => void;
  /** Shown until the form has drawn its first screen. */
  fallback?: ReactNode;
  className?: string;
}

/**
 * Canopy's sign-in and sign-up form, drawn in this page, signing in through
 * the proxy's direct route. The proxy keeps the session in the encrypted
 * cookie, so no token reaches the browser, and server components render
 * signed in once the form has finished: it then goes to `returnTo` and
 * refreshes the route, unless `onSignedIn` is given. Pass it
 * `signInFormProps()` from a server component: the form then knows who is
 * already signed in, which an invitation asks, and can sign them out.
 *
 * The form mounts once, after the page is in the browser; rendering again
 * with the same keys and the same person sends nothing.
 */
export function SignInForm({
  publishableKey,
  canopyOrigin,
  directPath,
  identity,
  returnTo,
  onSignedIn,
  ...form
}: SignInFormProps): ReactNode {
  const router = useRouter();
  const person = identity?.id ?? null;
  const client = useMemo(() => {
    // The form posts the person's password here, so it is never another
    // site.
    if (safeReturnTo(directPath) !== directPath) {
      throw new TypeError(
        `SignInForm's directPath must be a path on this site, as signInFormProps() gives it; "${directPath}" is not one.`,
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
  const destination = safeReturnTo(returnTo);

  return (
    <EmbeddedSignInForm
      {...form}
      client={client}
      onSignedIn={(step) => {
        if (onSignedIn) {
          onSignedIn(step);

          return;
        }

        router.replace(destination);
        router.refresh();
      }}
    />
  );
}
