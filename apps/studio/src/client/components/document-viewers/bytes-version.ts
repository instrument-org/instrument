/**
 * The version of a file's bytes as the main process names it
 * (`bytesVersionOf` in the files routes): the first 16 hex digits of their
 * SHA-1.
 */
export async function bytesVersion(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-1", bytes.slice());
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  )
    .join("")
    .slice(0, 16);
}
