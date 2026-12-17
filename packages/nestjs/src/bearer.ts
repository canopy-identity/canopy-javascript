/**
 * The token out of an `Authorization: Bearer …` header.
 *
 * Returns null rather than throwing so the caller owns the message. The scheme
 * is matched case-insensitively because RFC 7235 says it is case-insensitive,
 * and clients do send `bearer`.
 */
export function readBearerToken(
  header: string | string[] | undefined,
): string | null {
  const value = Array.isArray(header) ? header[0] : header;

  if (typeof value !== "string") {
    return null;
  }

  // Split by hand rather than with `/^bearer\s+(.+)$/i`: the header is the
  // caller's to write, and that pattern backtracks on a long run of spaces.
  const trimmed = value.trim();
  const scheme = trimmed.slice(0, 6);
  const separator = trimmed.charAt(6);

  if (scheme.toLowerCase() !== "bearer" || !/\s/.test(separator)) {
    return null;
  }

  const token = trimmed.slice(7).trim();

  return token.length > 0 ? token : null;
}

/**
 * The payload of a JWT, decoded and not verified, or null for anything that
 * is not a JWT with a JSON object for a payload (an opaque token, say).
 *
 * Never a basis for allowing anything: the signature is not checked.
 */
export function unverifiedClaims(
  token: string,
): Record<string, unknown> | null {
  const parts = token.split(".");

  if (parts.length !== 3 || !parts[1]) {
    return null;
  }

  try {
    const payload: unknown = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    );

    return typeof payload === "object" &&
      payload !== null &&
      !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
