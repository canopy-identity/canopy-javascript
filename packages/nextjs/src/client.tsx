import {
  createCanopyDirectClient,
  type MountSignInOptions,
  type SignedInStep,
} from "@canopy-io/browser";
import { SignInForm as EmbeddedSignInForm } from "@canopy-io/react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { safeReturnTo } from "./return-to";

/**
 * What a client component may know about the session: who is signed in and
 * the organization, handed down from the server. It holds no token, and
 * nothing here sends a request.
 */
export interface CanopyClientSession {
  isSignedIn: boolean;
  userId: string | null;
  user: {
    sub: string;
    name?: string;
    email?: string;
    picture?: string;
  } | null;
  organization: {
    orgId: string | null;
    orgRoles: string[];
    orgScope: "all" | null;
  };
}

const SIGNED_OUT: CanopyClientSession = {
  isSignedIn: false,
  userId: null,
  user: null,
  organization: { orgId: null, orgRoles: [], orgScope: null },
};

const SessionContext = createContext<CanopyClientSession>(SIGNED_OUT);

/**
 * Puts the session `clientSession()` read on the server where client
 * components can reach it. Render it in the root layout:
 * `<CanopySessionProvider session={clientSession(await auth())}>`.
 */
export function CanopySessionProvider({
  session,
  children,
}: {
  session: CanopyClientSession;
  children?: ReactNode;
}): ReactNode {
  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

/** The session, in a client component. */
export function useCanopySession(): CanopyClientSession {
  return useContext(SessionContext);
}

/**
 * What `signInFormProps()` reads from the server's configuration for
 * `<SignInForm>`: the three values the browser may see, and nothing else.
 */
export interface SignInFormConfig {
  /** The Environment's `web` publishable key. Not a secret. */
  publishableKey: string;
  /** Canopy's origin, where the browser reads the form's configuration, words and CSS. */
  canopyOrigin: string;
  /** The proxy's direct route, where the form's sign-in calls go. */
  directPath: string;
}

export interface SignInFormProps extends SignInFormConfig {
  /** A path on this site to go to after a sign-in. Anything else is `/`. */
  returnTo?: string;
  language?: string;
  initialScreen?: "sign-in" | "sign-up";
  /** Published `--hp-*` tokens set on the form's root. */
  appearance?: NonNullable<MountSignInOptions["appearance"]>;
  /** Called after a sign-in in place of going to `returnTo`. */
  onSignedIn?: (step: SignedInStep) => void;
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
 * `signInFormProps()` from a server component.
 *
 * The form mounts once, after the page is in the browser; rendering again
 * with the same keys sends nothing.
 */
export function SignInForm({
  publishableKey,
  canopyOrigin,
  directPath,
  returnTo,
  onSignedIn,
  ...form
}: SignInFormProps): ReactNode {
  const router = useRouter();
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
    });
  }, [publishableKey, directPath, canopyOrigin]);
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
