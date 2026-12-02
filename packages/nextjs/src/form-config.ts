import type { DirectIdentity } from "@canopy-io/browser";

/**
 * What `signInFormProps()` and `accountFormProps()` read on the server for
 * the embedded forms: the values the browser may see, and nothing else.
 */
export interface EmbeddedFormConfig {
  /** The Environment's `web` publishable key. Not a secret. */
  publishableKey: string;
  /** Canopy's origin, where the browser reads the form's configuration, words and CSS. */
  canopyOrigin: string;
  /** The proxy's direct route, where the form's calls go. */
  directPath: string;
  /**
   * Who the session cookie names as signed in, read on the server: the
   * identity's id, email and name, so the form opens knowing who it is
   * for. Never a token. `null` when nobody is.
   */
  identity: DirectIdentity | null;
}
