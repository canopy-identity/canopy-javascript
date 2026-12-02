import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  inject,
  Input,
  NgZone,
  Output,
  type OnChanges,
  type OnDestroy,
  type SimpleChanges,
} from "@angular/core";
import type { CanopyDirectClient } from "@canopy-io/browser";
import {
  mountSignIn,
  type MountSignInOptions,
  type SignedInStep,
  type SignInFormHandle,
  type SignInScreen,
} from "@canopy-io/browser/sign-in-form";

/** The form on the element now, and the options it was last given in place. */
interface Mounted {
  handle: SignInFormHandle;
  look: string;
  language: string | undefined;
  initialScreen: MountSignInOptions["initialScreen"];
  ready: boolean;
  /** A screen asked for before the first one was drawn, waiting for it. */
  waiting: boolean;
}

/** The inputs a mounted form cannot take where it stands. */
const REMOUNTING = [
  "client",
  "publishableKey",
  "baseUrl",
  "returnUrl",
  "organization",
];

/**
 * Canopy's embedded sign-in form, drawn inside this element through the
 * Direct API by `mountSignIn` from `@canopy-io/browser/sign-in-form`. It
 * mounts once the element is rendered in a browser and unmounts with the
 * component. A new `language` or `initialScreen` is passed to the form where
 * it stands; a new client, publishable key, base URL, `appearance`,
 * `returnUrl` or `organization` mounts it again, as the form's handle cannot
 * change them.
 *
 *   <canopy-sign-in-form [client]="direct" (signedIn)="done($event)" />
 *
 * Renders the empty element on the server and does nothing there.
 */
@Component({
  selector: "canopy-sign-in-form",
  template: "",
  styles: ":host { display: block; }",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanopySignInFormComponent implements OnChanges, OnDestroy {
  readonly #element = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #zone = inject(NgZone);
  #mounted: Mounted | null = null;
  #destroyed = false;

  /**
   * The Direct API client the rest of the app reads the session from.
   * Without one, the form creates its own from `publishableKey` and `baseUrl`.
   */
  @Input() client: CanopyDirectClient | undefined;
  /** The Environment's `web` publishable key, when no `client` is given. */
  @Input() publishableKey: string | undefined;
  /** Where the Direct API is, when no `client` is given. */
  @Input() baseUrl: string | undefined;
  /** The language to show, when the Environment offers it. */
  @Input() language: string | undefined;
  /** Open on signing in (the default) or on signing up. */
  @Input() initialScreen: MountSignInOptions["initialScreen"];
  /** Published `--hp-*` tokens to set on the form's root. */
  @Input() appearance: MountSignInOptions["appearance"];
  /** Where a social or SSO sign-in comes back to. */
  @Input() returnUrl: string | undefined;
  /** Sign straight into this organization (its id), on every way in that takes one. */
  @Input() organization: string | undefined;

  /** Someone signed in. The form does not navigate; the app decides what follows. */
  @Output() readonly signedIn = new EventEmitter<SignedInStep>();
  /** The form moved to another screen. */
  @Output() readonly screenChange = new EventEmitter<SignInScreen>();

  constructor() {
    afterNextRender(() => {
      if (!this.#destroyed) {
        this.#mount();
      }
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    const current = this.#mounted;

    if (!current) {
      return;
    }

    if (
      REMOUNTING.some((name) => changes[name]) ||
      appearanceKey(this.appearance) !== current.look
    ) {
      this.#unmount();
      this.#mount();

      return;
    }

    if (this.language !== current.language) {
      current.language = this.language;
      // Without one, the form follows the browser, as it does when it mounts.
      void current.handle.setLanguage(this.language ?? navigator.language);
    }

    if (this.initialScreen !== current.initialScreen) {
      current.initialScreen = this.initialScreen;
      this.#showScreen(current);
    }
  }

  ngOnDestroy(): void {
    this.#destroyed = true;
    this.#unmount();
  }

  #mount(): void {
    const options: MountSignInOptions = {
      ...(this.client
        ? { client: this.client }
        : { publishableKey: this.publishableKey, baseUrl: this.baseUrl }),
      ...(this.language === undefined ? {} : { language: this.language }),
      ...(this.initialScreen === undefined
        ? {}
        : { initialScreen: this.initialScreen }),
      ...(this.appearance === undefined ? {} : { appearance: this.appearance }),
      ...(this.returnUrl === undefined ? {} : { returnUrl: this.returnUrl }),
      ...(this.organization === undefined
        ? {}
        : { organization: this.organization }),
      // Back in the zone, so an app with zone.js runs change detection; a
      // zoneless app is told by the output's listener.
      onSignedIn: (step) => this.#zone.run(() => this.signedIn.emit(step)),
      onScreenChange: (screen) =>
        this.#zone.run(() => this.screenChange.emit(screen)),
    };
    // The form's requests and listeners are its own: outside the zone, so
    // typing into it does not run the app's change detection.
    const handle = this.#zone.runOutsideAngular(() =>
      mountSignIn(this.#element.nativeElement, options),
    );
    const current: Mounted = {
      handle,
      look: appearanceKey(this.appearance),
      language: this.language,
      initialScreen: this.initialScreen,
      ready: false,
      waiting: false,
    };

    this.#mounted = current;
    void handle.ready.then(() => {
      current.ready = true;
    });
  }

  #showScreen(current: Mounted): void {
    if (current.ready) {
      current.handle.showScreen(current.initialScreen ?? "sign-in");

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
        this.#mounted === current &&
        (shown === "login" || shown === "register")
      ) {
        current.handle.showScreen(current.initialScreen ?? "sign-in");
      }
    });
  }

  #unmount(): void {
    this.#mounted?.handle.unmount();
    this.#mounted = null;
  }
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
