import { decodeJwtPayload } from "./id-token.js";
import type { PermissionClaims } from "./permissions.js";

/**
 * The claims of the current access token, read for display and gating only:
 * the browser cannot check the token's signature, and your API must verify
 * every token it receives (`@canopy-io/node`).
 */
export interface AccessTokenClaims extends PermissionClaims {
  sub: string;
  iss: string;
  exp: number;
  /** With the `permissions` scope. */
  permissions?: string[];
  permissions_overflow?: boolean;
  /** When the session is inside an organization. */
  org_id?: string;
  org_roles?: string[];
  /** With the `permissions` scope, inside an organization: what the person holds there. */
  org_permissions?: string[];
  org_permissions_overflow?: boolean;
  [claim: string]: unknown;
}

/**
 * The access token's claims, or null when it is not a JWT this client can
 * read. Read for gating only, so a token it cannot read is not an error:
 * checks are then asked of the API.
 */
export function accessClaimsOf(token: string): AccessTokenClaims | null {
  try {
    return decodeJwtPayload(token) as AccessTokenClaims;
  } catch {
    return null;
  }
}
