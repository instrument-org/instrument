import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";

import { type RunPlaces, storesOf } from "./snapshot";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

/** A run's device folder holding an activity log of these lines. */
function runWithActivity(lines: readonly string[]): RunPlaces {
  const devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "same-behavior-"));
  made.push(devicesDir);
  const activity = path.join(devicesDir, "dev_A", "activity");
  fs.mkdirSync(activity, { recursive: true });
  fs.writeFileSync(
    path.join(activity, "2026-12.jsonl"),
    `${lines.join("\n")}\n`,
  );
  return {
    chatsDirs: [],
    deviceId: "dev_A",
    devicesDirs: [devicesDir],
    masks: {
      deviceId: "dev_A",
      places: [{ path: devicesDir, token: "<devices>" }],
    },
    workFoldersDir: devicesDir,
  };
}

it("reads the activity log the same whichever of two sessions' requests ended first", () => {
  // Two runs mint their own ids; the task's request ends first in the second.
  const request = (id: string, session: string, purpose: string) =>
    JSON.stringify({ id, purpose, session });
  const first = storesOf(
    runWithActivity([
      request(
        "01KCZ1T9V0V1C4Q4S2F3D3W7XA",
        "ses_01KCZ1T9V0V1C4Q4S2F3D3W7XB",
        "chat",
      ),
      request(
        "01KCZ1T9V0V1C4Q4S2F3D3W7XC",
        "ses_01KCZ1T9V0V1C4Q4S2F3D3W7XD",
        "task",
      ),
    ]),
  );
  const second = storesOf(
    runWithActivity([
      request(
        "01KCZ2T9V0V1C4Q4S2F3D3W7XE",
        "ses_01KCZ2T9V0V1C4Q4S2F3D3W7XF",
        "task",
      ),
      request(
        "01KCZ2T9V0V1C4Q4S2F3D3W7XG",
        "ses_01KCZ2T9V0V1C4Q4S2F3D3W7XH",
        "chat",
      ),
    ]),
  );
  expect(second.logs).toEqual(first.logs);
});
