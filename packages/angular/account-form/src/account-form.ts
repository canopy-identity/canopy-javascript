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
  mountAccount,
  type AccountFormHandle,
  type AccountScreen,
  type AccountSessionEnded,
  type MountAccountOptions,
} from "@canopy-io/browser/account-form";

/** The form on the element now, and the options it was last given in place. */
interface Mounted {
  handle: AccountFormHandle;
  look: string;
  language: string | undefined;
  initialScreen: MountAccountOptions["initialScreen"];
  ready: boolean;
  /** A screen asked for before the first one was drawn, waiting for it. */
  waiting: boolean;
}

/** The inputs a mounted form cannot take where it stands. */
const REMOUNTING = ["client", "publishableKey", "baseUrl", "returnUrl"];

/**
 * Canopy's embedded account form, drawn inside this element through the
 * Direct API by `mountAccount` from `@canopy-io/browser/account-form`, for
 * the person signed in with the client. It mounts once the element is
 * rendered in a browser and unmounts with the component. A new `language`
 * or `initialScreen` is passed to the form where it stands; a new client,
 * publishable key, base URL, `appearance` or `returnUrl` mounts it again,
 * as the form's handle cannot change them.
 *
 *   <canopy-account-form [client]="direct" (sessionEnded)="gone($event)" />
 *
 * With no session, or once it ends, the form says so, emits `sessionEnded`
 * and dispatches `canopy-account:session-ended`, which bubbles out of this
 * element; the app decides where the person goes.
 *
 * Renders the empty element on the server and does nothing there.
 */
@Component({
  selector: "canopy-account-form",
  template: "",
  styles: ":host { display: block; }",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanopyAccountFormComponent implements OnChanges, OnDestroy {
  readonly #element = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #zone = inject(NgZone);
  #mounted: Mounted | null = null;
  #destroyed = false;

  /**
   * The Direct API client the person is signed in with. Without one, the
   * form creates its own from `publishableKey` and `baseUrl`.
   */
  @Input() client: CanopyDirectClient | undefined;
  /** The Environment's `web` publishable key, when no `client` is given. */
  @Input() publishableKey: string | undefined;
  /** Where the Direct API is, when no `client` is given. */
  @Input() baseUrl: string | undefined;
  /** The language to show, when the Environment offers it. */
  @Input() language: string | undefined;
  /** Open on the security settings (the default) or on the profile. */
  @Input() initialScreen: MountAccountOptions["initialScreen"];
  /** Published `--hp-*` tokens to set on the form's root. */
  @Input() appearance: MountAccountOptions["appearance"];
  /** Where linking a social account comes back to. */
  @Input() returnUrl: string | undefined;

  /**
   * There is no session, or it ended while the form was open. The form
   * does not navigate; the app decides what follows.
   */
  @Output() readonly sessionEnded = new EventEmitter<AccountSessionEnded>();
  /** The form moved to another screen. */
  @Output() readonly screenChange = new EventEmitter<AccountScreen>();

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
    const options: MountAccountOptions = {
      ...(this.client
        ? { client: this.client }
        : { publishableKey: this.publishableKey, baseUrl: this.baseUrl }),
      ...(this.language === undefined ? {} : { language: this.language }),
      ...(this.initialScreen === undefined
        ? {}
        : { initialScreen: this.initialScreen }),
      ...(this.appearance === undefined ? {} : { appearance: this.appearance }),
      ...(this.returnUrl === undefined ? {} : { returnUrl: this.returnUrl }),
      // Back in the zone, so an app with zone.js runs change detection; a
      // zoneless app is told by the output's listener.
      onSessionEnded: (ended) =>
        this.#zone.run(() => this.sessionEnded.emit(ended)),
      onScreenChange: (screen) =>
        this.#zone.run(() => this.screenChange.emit(screen)),
    };
    // The form's requests and listeners are its own: outside the zone, so
    // typing into it does not run the app's change detection.
    const handle = this.#zone.runOutsideAngular(() =>
      mountAccount(this.#element.nativeElement, options),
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
      current.handle.showScreen(current.initialScreen ?? "security");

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
        this.#mounted === current &&
        (shown === "security" || shown === "profile") &&
        shown !== wanted
      ) {
        current.handle.showScreen(wanted);
      }
    });
  }

  #unmount(): void {
    this.#mounted?.handle.unmount();
    this.#mounted = null;
  }
}

/**
 * The same tokens give the same key, whatever object holds them. Each entry
 * point is built on its own and may import only from published paths, so
 * this copy is the sign-in form component's own.
 */
function appearanceKey(appearance: MountAccountOptions["appearance"]): string {
  if (!appearance) {
    return "";
  }

  return JSON.stringify(
    Object.entries(appearance).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}
