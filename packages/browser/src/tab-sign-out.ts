/** The one message the app's tabs pass: who signed out. Never a token. */
const SIGNED_OUT = "canopy.signed-out";

interface SignedOutMessage {
  type: typeof SIGNED_OUT;
  sub: string;
}

/**
 * Tells the app's other tabs that the person signed out in this one, and
 * hears them say it, over a `BroadcastChannel` named for the client.
 *
 * The channel is open only while this tab holds a session and the page is
 * shown: it is closed on `pagehide`, so it never keeps a page out of the
 * back/forward cache (or a process alive), and opened again on `pageshow`.
 * A page restored from that cache may have missed a sign-out while it was
 * away, so `restored` is called to check the session the way the client
 * already can. Where there is no `BroadcastChannel`, or no page to listen
 * on, nothing is sent or heard.
 */
export class TabSignOut {
  readonly #name: string;
  readonly #signedOut: (sub: string) => void;
  readonly #restored: () => void;

  #channel: BroadcastChannel | undefined;
  /** A session is held, so the channel should be open while the page is shown. */
  #held = false;
  #hidden = false;
  #listening = false;

  constructor(
    name: string,
    signedOut: (sub: string) => void,
    restored: () => void,
  ) {
    this.#name = name;
    this.#signedOut = signedOut;
    this.#restored = restored;
  }

  /** This tab holds a session: hear the other tabs. */
  open(): void {
    if (!available()) {
      return;
    }

    this.#held = true;
    this.#listen();

    if (!this.#hidden) {
      this.#connect();
    }
  }

  /** This tab holds no session: there is nothing to hear. */
  close(): void {
    this.#held = false;
    this.#disconnect();
  }

  /** Tell the other tabs that `sub` signed out here. */
  announce(sub: string): void {
    const message: SignedOutMessage = { type: SIGNED_OUT, sub };

    this.#channel?.postMessage(message);
  }

  #connect(): void {
    if (this.#channel) {
      return;
    }

    const channel = new BroadcastChannel(this.#name);

    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as Partial<SignedOutMessage> | null;

      if (data?.type === SIGNED_OUT && typeof data.sub === "string") {
        this.#signedOut(data.sub);
      }
    };
    // Node holds its process open while a channel is; a page has no such
    // method, and needs none.
    (channel as { unref?: () => void }).unref?.();
    this.#channel = channel;
  }

  #disconnect(): void {
    this.#channel?.close();
    this.#channel = undefined;
  }

  #listen(): void {
    if (this.#listening) {
      return;
    }

    this.#listening = true;
    addEventListener("pagehide", () => {
      this.#hidden = true;
      this.#disconnect();
    });
    addEventListener("pageshow", (event) => {
      this.#hidden = false;

      if (!this.#held) {
        return;
      }

      this.#connect();

      if (event.persisted) {
        this.#restored();
      }
    });
  }
}

function available(): boolean {
  return (
    typeof BroadcastChannel === "function" &&
    typeof addEventListener === "function"
  );
}
