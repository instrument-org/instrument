import { safeStorage } from "electron";

/** How Chromium marks what it encrypts on Linux with no keyring: with a key every copy of Chromium has. */
const LINUX_NO_KEYRING = "v10";

/**
 * Whether this computer has a key of its own to encrypt with, asking for it
 * the first time, which may have a Mac ask the person. Found by encrypting:
 * `isAsyncEncryptionAvailable` answers true for a Mac's keychain refused and
 * for a Linux desktop with no keyring, where the first can't encrypt and the
 * second does with a key anyone can read. False before the app is ready.
 */
export async function hasKeyring(): Promise<boolean> {
  try {
    const encrypted = await safeStorage.encryptStringAsync("keyring");
    return !(
      process.platform === "linux" &&
      encrypted.subarray(0, LINUX_NO_KEYRING.length).toString() ===
        LINUX_NO_KEYRING
    );
  } catch {
    return false;
  }
}
