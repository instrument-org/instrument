import path from "node:path";

import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";

import { readJsonRecord, updateJsonRecord } from "../json-record-file";
import { report } from "../reporter";
import { workspacePlaces } from "../workspace-places";

/**
 * What macOS last allowed the app on this computer, kept past a quit: it
 * answers whether an app may be controlled only while that app runs, so a
 * closed one is told by this. Only a yes is kept, each by its key in
 * `macos.ts`, and it goes once macOS says anything else.
 */
function allowedFile() {
  return path.join(
    workspacePlaces().workspaceMachineDir,
    WORKSPACE_MACHINE_ENTRIES.macosAllowed,
  );
}

/** Whether macOS allowed `key` when it last said. False when the file can't be read. */
export async function macosLastAllowed(key: string): Promise<boolean> {
  const read = await readJsonRecord(allowedFile());
  return read.kind === "read" && keysIn(read.record.allowed).includes(key);
}

/** Records what macOS just said of `key`, after what it said before. */
export function recordMacosAllowed(key: string, isAllowed: boolean): void {
  void updateJsonRecord(allowedFile(), (record) => {
    const allowed = keysIn(record.allowed);
    if (allowed.includes(key) === isAllowed) {
      return undefined;
    }
    return {
      allowed: isAllowed
        ? [...allowed, key]
        : allowed.filter((each) => each !== key),
    };
  }).catch((error: unknown) => {
    report(error);
  });
}

function keysIn(stored: unknown): string[] {
  return Array.isArray(stored)
    ? stored.filter((key) => typeof key === "string")
    : [];
}
