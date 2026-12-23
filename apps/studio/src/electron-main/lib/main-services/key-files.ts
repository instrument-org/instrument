import fs from "node:fs/promises";
import path from "node:path";

import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceKeysDir } from "@/electron-main/lib/get-workspace-folder";
import {
  canSaveKeys,
  decodeKeyFile,
  encodeKeyFile,
  KEY_STORE_NAMES,
  keyFileName,
  setAsideUndecodable,
} from "@/electron-main/lib/key-file";
import {
  type KeyFileName,
  type KeyFileRead,
  type ModelsService,
} from "@instrument-org/workspace/workspace-host-protocol";

/** The key files the host keeps, each by the name its store gives it in the keys folder. */
const FILES = {
  "chatgpt-account": KEY_STORE_NAMES.chatgptAccount,
  "grok-account": KEY_STORE_NAMES.grokAccount,
  providers: KEY_STORE_NAMES.providerConfigs,
} as const satisfies Record<KeyFileName, string>;

function fileOf(name: KeyFileName): string {
  return path.join(workspaceKeysDir(), keyFileName(FILES[name]));
}

/**
 * The key files the host reads and writes whole, sealed here with this
 * computer's keyring as main's own stores are (`key-file.ts`), so builds
 * that kept them in main read the same files. What a file holds is never
 * logged.
 */
export const keyFiles: NonNullable<ModelsService["keyFiles"]> = {
  canSave: () => Promise.resolve(canSaveKeys()),
  read: async (name): Promise<KeyFileRead> => {
    let text: string;
    try {
      text = await fs.readFile(fileOf(name), "utf8");
    } catch (error) {
      // Any other failure (busy, no permission) is still the keys a launch
      // wrote, so it fails the read, and nothing writes over the file.
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return { kind: "none" };
      }
      throw error;
    }
    if (text === "") {
      return { kind: "none" };
    }
    try {
      return { json: decodeKeyFile(text), kind: "read" };
    } catch (error) {
      logger.error(
        `Can't unseal the key file ${FILES[name]}, so what it holds reads as gone until it is saved again. A key file sealed by another build of the app, or before this computer's keyring was reset, can't be unsealed here.`,
        error,
      );
      return { kind: "unreadable" };
    }
  },
  /**
   * Seals `json` and writes it whole in place of the file. Without a
   * keyring the file is left as it is, so a file sealed on a launch that had
   * one is still whole on the next. A file this launch can't unseal is kept
   * beside it first (`setAsideUndecodable`).
   */
  write: async (name, json) => {
    const sealed = encodeKeyFile(json);
    if (sealed === undefined) {
      logger.error("Encryption is not available");
      return { saved: false };
    }
    const file = fileOf(name);
    setAsideUndecodable(file, logger);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid.toString()}.tmp`;
    await fs.writeFile(temporary, sealed, { mode: 0o600 });
    await fs.rename(temporary, file);
    return { saved: true };
  },
};
