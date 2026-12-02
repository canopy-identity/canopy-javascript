import type { CanopyDirectClient } from "@canopy-io/browser";
import {
  mountAccount,
  type AccountFormHandle,
  type MountAccountOptions,
} from "@canopy-io/browser/account-form";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { appearanceKey } from "./appearance.js";

type FormOptions = Omit<
  MountAccountOptions,
  "client" | "publishableKey" | "baseUrl"
>;

/**
 * The form's options, with the Direct API client the person is signed in
 * with, or the publishable key and base URL to create one from.
 */
export type AccountFormProps = FormOptions & {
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
  handle: AccountFormHandle;
  language: string | undefined;
  initialScreen: FormOptions["initialScreen"];
  ready: boolean;
  /** A screen asked for before the first one was drawn, waiting for it. */
  waiting: boolean;
}

/**
 * Canopy's embedded account form, drawn inside one `<div>` through the
 * Direct API by `mountAccount` from `@canopy-io/browser/account-form`, for
 * the person signed in with the client. It mounts once the element is in
 * the page and unmounts with the component. A new `language` or
 * `initialScreen` is passed to the form where it stands; a new client,
 * publishable key, base URL, `appearance` or `returnUrl` mounts it again,
 * as the form's handle cannot change them.
 *
 * With no session, or once it ends, the form says so, calls
 * `onSessionEnded` and dispatches `canopy-account:session-ended`, which
 * bubbles out of this element; the app decides where the person goes.
 *
 * Renders the empty element (with the fallback) on the server and does
 * nothing there: the form mounts in an effect.
 */
export function AccountForm(props: AccountFormProps): ReactNode {
  const {
    client,
    publishableKey,
    baseUrl,
    language,
    initialScreen,
    appearance,
    returnUrl,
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
    const handle = mountAccount(target, {
      ...(client ? { client } : { publishableKey, baseUrl }),
      ...(now.language === undefined ? {} : { language: now.language }),
      ...(now.initialScreen === undefined
        ? {}
        : { initialScreen: now.initialScreen }),
      ...(now.appearance === undefined ? {} : { appearance: now.appearance }),
      ...(returnUrl === undefined ? {} : { returnUrl }),
      onSessionEnded: (ended) => latest.current.onSessionEnded?.(ended),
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
  }, [client, publishableKey, baseUrl, look, returnUrl]);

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
      current.handle.showScreen(initialScreen ?? "security");

      return;
    }

    if (current.waiting) {
      return;
    }

    // Before the first screen is drawn, only an opening screen gives way: a
    // social account link the page was opened by keeps its answer.
    current.waiting = true;
    void current.handle.ready.then(() => {
      const shown = current.handle.screen;
      const wanted = current.initialScreen ?? "security";

      current.waiting = false;

      if (
        mounted.current === current &&
        (shown === "security" || shown === "profile") &&
        shown !== wanted
      ) {
        current.handle.showScreen(wanted);
      }
    });
  }, [initialScreen]);

  return (
    <div ref={element} className={className} style={style} id={id}>
      {drawn ? null : fallback}
    </div>
  );
}
