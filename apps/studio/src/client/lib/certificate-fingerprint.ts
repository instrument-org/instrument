/** Chromium's `sha256/<base64>` fingerprint as the colon-free hex pairs a certificate viewer shows. */
export function fingerprintHex(fingerprint: string): string {
  const base64 = fingerprint.replace(/^sha256\//, "");
  try {
    return Array.from(
      Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
    )
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join(" ")
      .toUpperCase();
  } catch {
    return fingerprint;
  }
}
