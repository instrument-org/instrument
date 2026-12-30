import fs from "node:fs/promises";
import path from "node:path";

import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceKeysDir } from "@/electron-main/lib/get-workspace-folder";
import {
  canSaveKeys,
  KEY_STORE_NAMES,
  keyFileName,
  readKeyFileText,
  seal,
} from "@/electron-main/lib/key-file";
import {
  type KeyFileName,
  type KeyFileRead,
  type ModelsService,
} from "@instrument-org/workspace/workspace-host-protocol";
import { renameWhenAllowed } from "@instrument-org/workspace/drafts";
import { copyUnreadable } from "@instrument-org/workspace/launch";

/** The key files the host keeps, each by the name its store gives it in the keys folder. */
const FILES = {
  "app-credentials": KEY_STORE_NAMES.appCredentials,
  "app-oauth": KEY_STORE_NAMES.appOAuth,
  "chatgpt-account": KEY_STORE_NAMES.chatgptAccount,
  "grok-account": KEY_STORE_NAMES.grokAccount,
  providers: KEY_STORE_NAMES.providerConfigs,
} as const satisfies Record<KeyFileName, string>;

function fileOf(name: KeyFileName): string {
  return path.join(workspaceKeysDir(), keyFileName(FILES[name]));
}

/** The file's text, or undefined where there is no file or an empty one. */
async function textOf(name: KeyFileName): Promise<string | undefined> {
  try {
    const text = await fs.readFile(fileOf(name), "utf8");
    return text === "" ? undefined : text;
  } catch (error) {
    // Any other failure (busy, no permission) is still the keys a launch
    // wrote, so it fails the read, and nothing writes over the file.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

async function readKeyFile(name: KeyFileName): Promise<KeyFileRead> {
  const text = await textOf(name);
  if (text === undefined) {
    return { kind: "none" };
  }
  try {
    return { json: await readKeyFileText(text), kind: "read" };
  } catch (error) {
    logger.error(
      `Can't unseal the key file ${FILES[name]}, so what it holds reads as gone until it is saved again. A key file sealed by another build of the app, or before this computer's keyring was reset, can't be unsealed here.`,
      error,
    );
    return { kind: "unreadable" };
  }
}

/**
 * Seals `json` and writes it whole in place of the file. Without a
 * keyring the file is left as it is, so a file sealed on a launch that had
 * one is still whole on the next. A file this launch can't unseal is kept
 * beside it first (`copyUnreadable`), and stays where it can't be. One
 * another program holds open, as a virus scanner does for a moment on Windows,
 * is tried for again until it lets go (`renameWhenAllowed`).
 */
async function writeKeyFile(
  name: KeyFileName,
  json: string,
): Promise<{ saved: boolean }> {
  const sealed = await seal(json);
  if (sealed === undefined) {
    logger.error("Encryption is not available");
    return { saved: false };
  }
  const file = fileOf(name);
  const held = await textOf(name);
  const isReadable =
    held === undefined ||
    (await readKeyFileText(held)
      .then((text) => {
        JSON.parse(text);
        return true;
      })
      .catch(() => false));
  if (!isReadable) {
    logger.error(
      `Kept a key file that can't be unsealed as ${String(copyUnreadable(file))}`,
    );
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid.toString()}.tmp`;
  try {
    await fs.writeFile(temporary, sealed, { flush: true, mode: 0o600 });
    await renameWhenAllowed(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
  return { saved: true };
}

/** The last read or write asked of each file, which the next one waits for. */
const lastOf = new Map<KeyFileName, Promise<unknown>>();

/**
 * Runs `work` once everything asked of the file before it has ended, so two
 * saves land in the order they were asked and never share a temporary file.
 */
function inTurn<T>(name: KeyFileName, work: () => Promise<T>): Promise<T> {
  const turn = (lastOf.get(name) ?? Promise.resolve()).then(work, work);
  lastOf.set(name, turn);
  return turn;
}

/**
 * The key files the host reads and writes whole, sealed here with this
 * computer's keyring as main's own stores are (`key-file.ts`), so builds
 * that kept them in main read the same files. What a file holds is never
 * logged.
 */
export const keyFiles: NonNullable<ModelsService["keyFiles"]> = {
  canSave: () => Promise.resolve(canSaveKeys()),
  read: (name) => inTurn(name, () => readKeyFile(name)),
  write: (name, json) => inTurn(name, () => writeKeyFile(name, json)),
};
