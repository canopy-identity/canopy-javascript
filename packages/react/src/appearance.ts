/**
 * The same tokens give the same key, whatever object holds them, so an
 * `appearance` object recreated on every render never mounts a form again.
 */
export function appearanceKey(
  appearance: Record<string, string> | undefined,
): string {
  if (!appearance) {
    return "";
  }

  return JSON.stringify(
    Object.entries(appearance).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}
