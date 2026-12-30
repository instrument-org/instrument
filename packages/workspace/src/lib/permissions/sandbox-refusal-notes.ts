import { statSync } from "node:fs";
import path from "node:path";

import {
  PREFERENCE_WRITE,
  type SeatbeltRefusal,
} from "../native-sandbox/seatbelt-refusals";
import { type ChatId } from "../../schemas/chat-id";
import { type Asker } from "../chat/asks";
import { appRefusal, SYSTEM_SETTINGS } from "./apps";
import { type Rules } from "./rules";
import { ruleRefusal } from "./rules-fs";

/** The most refused paths one call's notes name. */
const MAX_NOTED = 3;

/**
 * The notes for what a call's programs were refused, as the shell's own
 * commands get them: what to ask for, or why no card can open it. Only reads
 * of a file's contents or a folder's listing and writes: a refused look at a
 * path's metadata is how a program checks whether something is there, which
 * it gets past on its own. Each path once, the first few named and the rest
 * counted.
 */
export function seatbeltRefusalNotes(
  refused: readonly SeatbeltRefusal[],
  rules: Rules,
  spell: (hostPath: string) => string,
): string[] {
  const notes = new Map<string, string>();
  for (const { operation, path: hostPath } of refused) {
    const write = operation.startsWith("file-write");
    // Node's look for a package.json above a script has a note of its own
    // (`packageScopeNote`), which says to get past it rather than ask.
    if (
      (!write && operation !== "file-read-data") ||
      notes.has(hostPath) ||
      path.basename(hostPath) === "package.json"
    ) {
      continue;
    }
    const op = write ? "write" : isDirectory(hostPath) ? "list" : "read";
    const note = ruleRefusal({ hostPath, op, rules, spell });
    if (note !== undefined) {
      notes.set(hostPath, note);
    }
  }
  const all = [...notes.values()];
  const more = all.length - MAX_NOTED;
  return more > 0
    ? [
        ...all.slice(0, MAX_NOTED),
        `The sandbox refused ${more} more ${more === 1 ? "path" : "paths"} as well.`,
      ]
    : all;
}

/**
 * The note for a program refused a change to a preference, which is how a
 * command changes the Mac's settings: the app to ask for. Undefined where
 * none was refused.
 */
export async function preferenceRefusalNote(
  refused: readonly SeatbeltRefusal[],
  chatId: ChatId,
  asker: Asker | undefined,
): Promise<string | undefined> {
  if (!refused.some(({ operation }) => operation === PREFERENCE_WRITE)) {
    return undefined;
  }
  const refusal = await appRefusal(chatId, SYSTEM_SETTINGS, asker);
  return refusal && `This Mac's settings were not changed: ${refusal}`;
}

/**
 * An absolute path in a program's output: after the start of a line, a
 * space, a quote, a bracket or `=`, up to a space, a quote or a bracket. A
 * path with a space in it is cut there, and so is not found on disk.
 */
const NAMED_PATH = /(?<=^|[\s'"`(=[])\/[^\s'"`()[\]]+/gm;

/** Words a line refusing a path has, as the system and Node spell them. */
const REFUSED_LINE = /not permitted|permission denied|EPERM|EACCES/i;

/**
 * The files and folders a failed program's output names, as refusals to
 * check against the rules. The system log can drop the sandbox's reports
 * when it is busy, and a program that names what it could not open ("Could
 * not read file: <path>") still gets its note. Only paths on disk, and each
 * one as a read. A program file is named that way only on a line saying it
 * was refused: elsewhere it is a program that ran, as in Node's
 * `Command failed: <node> a.js`.
 */
export function pathsNamedIn(output: string): SeatbeltRefusal[] {
  const named = new Set<string>();
  for (const line of output.split("\n")) {
    for (const [match] of line.matchAll(NAMED_PATH)) {
      const trimmed = match.replace(/[.,;:]+$/, "");
      if (
        trimmed.length > 1 &&
        exists(trimmed) &&
        (!isProgramFile(trimmed) || REFUSED_LINE.test(line))
      ) {
        named.add(trimmed);
      }
    }
  }
  return [...named].map((hostPath) => ({
    operation: "file-read-data",
    path: hostPath,
  }));
}

function exists(hostPath: string): boolean {
  try {
    statSync(hostPath);
    return true;
  } catch {
    return false;
  }
}

function isProgramFile(hostPath: string): boolean {
  try {
    const stats = statSync(hostPath);
    return stats.isFile() && (stats.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function isDirectory(hostPath: string): boolean {
  try {
    return statSync(hostPath).isDirectory();
  } catch {
    return false;
  }
}
