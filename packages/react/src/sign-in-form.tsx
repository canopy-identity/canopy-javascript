import type { CanopyDirectClient } from "@canopy-io/browser";
import {
  mountSignIn,
  type MountSignInOptions,
  type SignInFormHandle,
} from "@canopy-io/browser/sign-in-form";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

type FormOptions = Omit<
  MountSignInOptions,
  "client" | "publishableKey" | "baseUrl"
>;

/**
 * The form's options, with the Direct API client the rest of the app reads
 * the session from, or the publishable key and base URL to create one from.
 */
export type SignInFormProps = FormOptions & {
  className?: string;
  style?: CSSProperties;
  id?: string;
  /** Shown inside the element until the form has drawn its first screen. */
  fallback?: ReactNode;
} & (
    | { client: CanopyDirectClient; publishableKey?: never; baseUrl?: never }
    | { client?: never; publishableKey: string; baseUrl: string }
  );

/** The form on the element now, and the options it was last given in place. */
interface Mounted {
  handle: SignInFormHandle;
  language: string | undefined;
  initialScreen: FormOptions["initialScreen"];
  ready: boolean;
  /** A screen asked for before the first one was drawn, waiting for it. */
  waiting: boolean;
}

/**
 * Canopy's embedded sign-in form, drawn inside one `<div>` through the Direct
 * API by `mountSignIn` from `@canopy-io/browser/sign-in-form`. It mounts once
 * the element is in the page and unmounts with the component. A new
 * `language` or `initialScreen` is passed to the form where it stands; a new
 * client, publishable key, base URL, `appearance`, `returnUrl` or
 * `organization` mounts it again, as the form's handle cannot change them.
 *
 * Renders the empty element (with the fallback) on the server and does
 * nothing there: the form mounts in an effect.
 */
export function SignInForm(props: SignInFormProps): ReactNode {
  const {
    client,
    publishableKey,
    baseUrl,
    language,
    initialScreen,
    appearance,
    returnUrl,
    organization,
    className,
    style,
    id,
    fallback = null,
  } = props;
  const element = useRef<HTMLDivElement>(null);
  const mounted = useRef<Mounted | null>(null);
  // Read when the form mounts and when it calls back, so a callback or an
  // appearance object recreated on every render is never a reason to mount
  // again.
  const latest = useRef(props);
  const [drawn, setDrawn] = useState(false);
  const look = appearanceKey(appearance);

  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const target = element.current;

    if (!target) {
      return;
    }

    const now = latest.current;
    const handle = mountSignIn(target, {
      ...(client ? { client } : { publishableKey, baseUrl }),
      ...(now.language === undefined ? {} : { language: now.language }),
      ...(now.initialScreen === undefined
        ? {}
        : { initialScreen: now.initialScreen }),
      ...(now.appearance === undefined ? {} : { appearance: now.appearance }),
      ...(returnUrl === undefined ? {} : { returnUrl }),
      ...(organization === undefined ? {} : { organization }),
      onSignedIn: (step) => latest.current.onSignedIn?.(step),
      onScreenChange: (screen) => latest.current.onScreenChange?.(screen),
    });
    const current: Mounted = {
      handle,
      language: now.language,
      initialScreen: now.initialScreen,
      ready: false,
      waiting: false,
    };

    mounted.current = current;
    void handle.ready.then(() => {
      current.ready = true;

      if (mounted.current === current) {
        setDrawn(true);
      }
    });

    return () => {
      // StrictMode mounts, unmounts and mounts again: each mount takes its
      // form with it, so one form is left.
      mounted.current = null;
      handle.unmount();
      setDrawn(false);
    };
  }, [client, publishableKey, baseUrl, look, returnUrl, organization]);

  useEffect(() => {
    const current = mounted.current;

    if (!current || language === current.language) {
      return;
    }

    current.language = language;
    // Without one, the form follows the browser, as it does when it mounts.
    void current.handle.setLanguage(language ?? navigator.language);
  }, [language]);

  useEffect(() => {
    const current = mounted.current;

    if (!current || initialScreen === current.initialScreen) {
      return;
    }

    current.initialScreen = initialScreen;

    if (current.ready) {
      current.handle.showScreen(initialScreen ?? "sign-in");

      return;
    }

    if (current.waiting) {
      return;
    }

    // Before the first screen is drawn, only an opening screen gives way: a
    // social return or an emailed link the page was opened by is kept.
    current.waiting = true;
    void current.handle.ready.then(() => {
      const shown = current.handle.screen;

      current.waiting = false;

      if (
        mounted.current === current &&
        (shown === "login" || shown === "register")
      ) {
        current.handle.showScreen(current.initialScreen ?? "sign-in");
      }
    });
  }, [initialScreen]);

  return (
    <div ref={element} className={className} style={style} id={id}>
      {drawn ? null : fallback}
    </div>
  );
}

/** The same tokens give the same key, whatever object holds them. */
function appearanceKey(appearance: MountSignInOptions["appearance"]): string {
  if (!appearance) {
    return "";
  }

  return JSON.stringify(
    Object.entries(appearance).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}
