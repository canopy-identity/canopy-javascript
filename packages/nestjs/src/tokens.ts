/**
 * Injection tokens.
 *
 * These are strings rather than classes because esbuild does not emit
 * `design:paramtypes`, so nothing here can be injected by constructor type
 * alone — every dependency is named with an explicit `@Inject`.
 */

/** The resolved `CanopyModuleOptions`. */
export const CANOPY_OPTIONS = "CANOPY_OPTIONS";

/** The configured `Canopy` client. */
export const CANOPY_CLIENT = "CANOPY_CLIENT";

/**
 * The configured `LocalAuthorizer`.
 *
 * Shared deliberately: it holds one copy of the hierarchy for the whole
 * process, so a second instance would double both the memory and the traffic
 * it exists to avoid.
 */
export const CANOPY_AUTHORIZER = "CANOPY_AUTHORIZER";

/** The configured `TokenVerifier`, shared so its key cache is shared too. */
export const CANOPY_TOKEN_VERIFIER = "CANOPY_TOKEN_VERIFIER";

/** Metadata key holding what `@RequirePermission` recorded on a handler. */
export const CANOPY_PERMISSION = "CANOPY_PERMISSION";

/**
 * Metadata key `@AllowServiceTokens()` writes: a route or controller that
 * admits a machine client's `service` token beside the types the verifier
 * already accepts.
 */
export const CANOPY_ALLOW_SERVICE_TOKENS = "CANOPY_ALLOW_SERVICE_TOKENS";

/**
 * Metadata key `@AllowAgentTokens()` writes: a route or controller that
 * admits an AI agent's own `agent` token beside the types the verifier
 * already accepts.
 */
export const CANOPY_ALLOW_AGENT_TOKENS = "CANOPY_ALLOW_AGENT_TOKENS";

/**
 * Metadata key `@AllowDelegatedTokens()` writes: a route or controller that
 * admits a `delegated` token, an AI agent acting for a person.
 */
export const CANOPY_ALLOW_DELEGATED_TOKENS = "CANOPY_ALLOW_DELEGATED_TOKENS";
