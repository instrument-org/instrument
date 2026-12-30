import fs from "node:fs/promises";
import path from "node:path";

import { localRecordsLayout } from "./local-layout";

/**
 * Every account a computer's `apps.jsonl` has named an app with, in its setup
 * or by its sign-in, replaced or removed since included, from the local copy
 * in `machineDir`. For taking names out of a report, so it reads the lines
 * without the store: a file that can't be read, or a line cut short, names
 * none.
 */
export async function appAccountsOfDevices(
  machineDir: string,
): Promise<string[]> {
  const { devicesDir } = localRecordsLayout(machineDir);
  const accounts = new Set<string>();
  const devices = await fs
    .readdir(devicesDir)
    // oxlint-disable-next-line studio/no-read-error-as-missing -- best effort for a report, and nothing writes it back
    .catch(() => []);
  for (const device of devices) {
    const text = await fs
      .readFile(path.join(devicesDir, device, "apps.jsonl"), "utf8")
      // oxlint-disable-next-line studio/no-read-error-as-missing -- best effort for a report, and nothing writes it back
      .catch(() => "");
    for (const line of text.split("\n")) {
      try {
        JSON.parse(line, (key, value: unknown) => {
          if (key === "account" && typeof value === "string") {
            accounts.add(value);
          }
          return value;
        });
      } catch {
        // Blank, or still being written.
      }
    }
  }
  return [...accounts];
}
