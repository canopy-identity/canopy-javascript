import type { SignInFormConfig } from "./sign-in-form";
import {
  canopyOrigin,
  directKeys,
  environmentId,
  resolveConfig,
  type CanopyNextOptions,
} from "./config";

/**
 * What `<SignInForm>` needs from the server, for a server component to hand
 * it: `<SignInForm {...signInFormProps()} returnTo="/dashboard" />`. Only the
 * publishable key, Canopy's origin and the direct route's path; the secret
 * API key and the cookie secret are never among them.
 */
export function signInFormProps(options?: CanopyNextOptions): SignInFormConfig {
  const config = resolveConfig(options);

  // Fails here, on the page, rather than at the first sign-in, when the
  // direct route could not serve the form.
  environmentId(config);

  return {
    publishableKey: directKeys(config).publishableKey,
    canopyOrigin: canopyOrigin(config),
    directPath: config.routes.direct,
  };
}
