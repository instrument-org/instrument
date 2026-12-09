import {
  instrumentFolderInDocuments,
  instrumentFolderUnchosen,
} from "@instrument-org/workspace/electron";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";

import artwork from "../../../resources/instrument-folder.svg?raw";
import { setFileIcon } from "./mac-native";
import { applyLinuxFolderIcon } from "./output-folder-icon-linux";
import { applyWindowsFolderIcon } from "./output-folder-icon-windows";

const exec = promisify(execFile);
const applied = new Map<string, Promise<void>>();

/**
 * Decorate the output folder only when it is the `Instrument` folder the app
 * names itself, in the home folder or, for an install that has one, the
 * older one in Documents. Custom icons are preserved: any other folder the
 * person picked keeps the look it has.
 */
export async function ensureOutputFolderIcon(
  folderPath: string,
): Promise<void> {
  if (
    !["darwin", "linux", "win32"].includes(process.platform) ||
    ![instrumentFolderUnchosen(), instrumentFolderInDocuments()].includes(
      folderPath,
    )
  ) {
    return;
  }
  // Once per launch: AppKit's icon writer must be called serially, and each
  // Windows attempt spends a PowerShell process. A failure is retried later.
  let attempt = applied.get(folderPath);
  if (!attempt) {
    attempt = applyIcon(folderPath).catch((error: unknown) => {
      applied.delete(folderPath);
      throw error;
    });
    applied.set(folderPath, attempt);
  }
  await attempt;
}

async function applyIcon(folderPath: string): Promise<void> {
  const folder = await fs.lstat(folderPath);
  if (!folder.isDirectory()) return;
  if (process.platform === "win32") return applyWindowsFolderIcon(folderPath);
  if (process.platform === "linux") return applyLinuxFolderIcon(folderPath);
  let finderInfo: Buffer;
  try {
    const { stdout } = await exec(
      "/usr/bin/xattr",
      ["-px", "com.apple.FinderInfo", folderPath],
      { timeout: 5000 },
    );
    finderInfo = Buffer.from(stdout.replaceAll(/\s/g, ""), "hex");
  } catch (error) {
    // Without Documents access the icon cannot be written either; decoration
    // is cosmetic, so a refusal skips it rather than reporting. A read cut
    // off by its timeout is one too: macOS holds it while its Documents
    // prompt waits for an answer.
    if (
      error instanceof Error &&
      (/Operation not permitted|Permission denied/.test(error.message) ||
        ("killed" in error && error.killed === true))
    ) {
      return;
    }
    // A folder without Finder metadata has no custom icon to preserve.
    if (!(error instanceof Error) || !error.message.includes("No such xattr")) {
      throw error;
    }
    finderInfo = Buffer.alloc(0);
  }
  // Finder's kHasCustomIcon flag is bit 10 of the big-endian flags at byte 8.
  if (finderInfo.length >= 10 && (finderInfo.readUInt16BE(8) & 0x04_00) !== 0) {
    return;
  }
  await setFileIcon(folderPath, Buffer.from(artwork));
}
