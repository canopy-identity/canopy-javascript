import { CanopyAuthError } from "./errors.js";
import { base64UrlEncode, base64UrlToBytes } from "./pkce.js";

/**
 * The WebAuthn ceremonies a Direct API sign-in runs in the browser. Canopy
 * sends the options as JSON, with every binary value in URL-safe base64, and
 * takes the answer back the same way; the browser's API wants and returns
 * `ArrayBuffer`s. This file converts between the two and calls
 * `navigator.credentials`, and draws nothing.
 */

/** What the client calls: `navigator.credentials`, or a stand-in in tests. */
export type WebAuthnCredentials = Pick<CredentialsContainer, "get" | "create">;

interface CredentialDescriptorJSON {
  id: string;
  type: "public-key";
  transports?: string[];
}

/** A passkey or second-factor request, as Canopy sends it. */
export interface RequestOptionsJSON {
  challenge: string;
  timeout?: number;
  rpId?: string;
  allowCredentials?: CredentialDescriptorJSON[];
  userVerification?: UserVerificationRequirement;
  extensions?: Record<string, unknown>;
  hints?: string[];
}

/** A new security key's registration, as Canopy sends it. */
export interface CreationOptionsJSON {
  rp: { id?: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: { alg: number; type: "public-key" }[];
  timeout?: number;
  excludeCredentials?: CredentialDescriptorJSON[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
  extensions?: Record<string, unknown>;
  hints?: string[];
}

/** The signed assertion, in the shape Canopy verifies. */
export interface AuthenticationResponseJSON {
  id: string;
  rawId: string;
  type: "public-key";
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string;
  };
  clientExtensionResults: AuthenticationExtensionsClientOutputs;
  authenticatorAttachment?: string;
}

/** The new credential, in the shape Canopy verifies. */
export interface RegistrationResponseJSON {
  id: string;
  rawId: string;
  type: "public-key";
  response: {
    clientDataJSON: string;
    attestationObject: string;
    transports?: string[];
    publicKeyAlgorithm?: number;
    publicKey?: string;
    authenticatorData?: string;
  };
  clientExtensionResults: AuthenticationExtensionsClientOutputs;
  authenticatorAttachment?: string;
}

/**
 * How a passkey request is offered: `conditional` offers the passkeys from
 * a field whose `autocomplete` names `webauthn` rather than in a prompt,
 * and `signal` cancels a request still waiting.
 */
export interface AssertionRequest {
  conditional?: boolean;
  signal?: AbortSignal;
}

/** Ask the browser to sign Canopy's challenge with a passkey it holds. */
export async function getAssertion(
  credentials: WebAuthnCredentials,
  options: RequestOptionsJSON,
  request: AssertionRequest = {},
): Promise<AuthenticationResponseJSON> {
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: base64UrlToBytes(options.challenge),
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.rpId !== undefined ? { rpId: options.rpId } : {}),
    ...(options.userVerification !== undefined
      ? { userVerification: options.userVerification }
      : {}),
    ...(options.extensions !== undefined
      ? {
          extensions: options.extensions,
        }
      : {}),
    // A request offered from a field names no credential: the browser
    // lists every passkey it holds for the site.
    ...(request.conditional
      ? { allowCredentials: [] }
      : options.allowCredentials !== undefined
        ? { allowCredentials: options.allowCredentials.map(descriptorOf) }
        : {}),
  };
  const credential = (await ceremony(() =>
    credentials.get({
      publicKey,
      ...(request.conditional ? { mediation: "conditional" as const } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
    }),
  )) as PublicKeyCredential;
  const response = credential.response as AuthenticatorAssertionResponse;

  return {
    id: credential.id,
    rawId: encode(credential.rawId),
    type: "public-key",
    response: {
      clientDataJSON: encode(response.clientDataJSON),
      authenticatorData: encode(response.authenticatorData),
      signature: encode(response.signature),
      ...(response.userHandle
        ? { userHandle: encode(response.userHandle) }
        : {}),
    },
    clientExtensionResults: credential.getClientExtensionResults(),
    ...attachmentOf(credential),
  };
}

/** Ask the browser to create a credential for Canopy's registration. */
export async function createAttestation(
  credentials: WebAuthnCredentials,
  options: CreationOptionsJSON,
): Promise<RegistrationResponseJSON> {
  const publicKey: PublicKeyCredentialCreationOptions = {
    rp: options.rp,
    user: {
      id: base64UrlToBytes(options.user.id),
      name: options.user.name,
      displayName: options.user.displayName,
    },
    challenge: base64UrlToBytes(options.challenge),
    pubKeyCredParams: options.pubKeyCredParams,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.excludeCredentials !== undefined
      ? { excludeCredentials: options.excludeCredentials.map(descriptorOf) }
      : {}),
    ...(options.authenticatorSelection !== undefined
      ? { authenticatorSelection: options.authenticatorSelection }
      : {}),
    ...(options.attestation !== undefined
      ? { attestation: options.attestation }
      : {}),
    ...(options.extensions !== undefined
      ? {
          extensions: options.extensions,
        }
      : {}),
  };
  const credential = (await ceremony(() =>
    credentials.create({ publicKey }),
  )) as PublicKeyCredential;
  const response = credential.response as AuthenticatorAttestationResponse;
  // Older browsers lack these accessors; Canopy reads the same values from
  // the attestation object when they are absent.
  const transports =
    typeof response.getTransports === "function"
      ? response.getTransports()
      : undefined;
  const algorithm =
    typeof response.getPublicKeyAlgorithm === "function"
      ? response.getPublicKeyAlgorithm()
      : undefined;
  const key =
    typeof response.getPublicKey === "function"
      ? response.getPublicKey()
      : null;
  const authenticatorData =
    typeof response.getAuthenticatorData === "function"
      ? response.getAuthenticatorData()
      : undefined;

  return {
    id: credential.id,
    rawId: encode(credential.rawId),
    type: "public-key",
    response: {
      clientDataJSON: encode(response.clientDataJSON),
      attestationObject: encode(response.attestationObject),
      ...(transports !== undefined ? { transports } : {}),
      ...(algorithm !== undefined ? { publicKeyAlgorithm: algorithm } : {}),
      ...(key ? { publicKey: encode(key) } : {}),
      ...(authenticatorData !== undefined
        ? { authenticatorData: encode(authenticatorData) }
        : {}),
    },
    clientExtensionResults: credential.getClientExtensionResults(),
    ...attachmentOf(credential),
  };
}

/**
 * Run the browser's prompt. The person closing it, or the browser refusing
 * it, is `passkey_cancelled`, which a form answers by offering the prompt
 * again; anything else the browser throws is `passkey_failed`.
 */
async function ceremony(
  run: () => Promise<Credential | null>,
): Promise<Credential> {
  let credential: Credential | null;

  try {
    credential = await run();
  } catch (caught) {
    const name = (caught as { name?: unknown } | null)?.name;

    throw new CanopyAuthError(
      name === "NotAllowedError" || name === "AbortError"
        ? "passkey_cancelled"
        : "passkey_failed",
      String((caught as { message?: unknown } | null)?.message ?? caught),
    );
  }

  if (!credential) {
    throw new CanopyAuthError(
      "passkey_cancelled",
      "The browser returned no credential.",
    );
  }

  return credential;
}

function descriptorOf(
  descriptor: CredentialDescriptorJSON,
): PublicKeyCredentialDescriptor {
  return {
    id: base64UrlToBytes(descriptor.id),
    type: descriptor.type,
    ...(descriptor.transports !== undefined
      ? { transports: descriptor.transports as AuthenticatorTransport[] }
      : {}),
  };
}

function attachmentOf(credential: PublicKeyCredential): {
  authenticatorAttachment?: string;
} {
  return credential.authenticatorAttachment
    ? { authenticatorAttachment: credential.authenticatorAttachment }
    : {};
}

function encode(buffer: ArrayBuffer): string {
  return base64UrlEncode(new Uint8Array(buffer));
}
