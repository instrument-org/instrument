import { APP_NAME_SLUG } from "@instrument-org/shared";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";

import { removeStaleInstallScripts } from "./stale-install-scripts";

it("removes the scripts an update left, and nothing beside them", () => {
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "stale-install-scripts-"),
  );
  onTestFinished(() => {
    fs.rmSync(userDataDir, { recursive: true });
  });
  const script = path.join(userDataDir, `${APP_NAME_SLUG}-install-4321.sh`);
  for (const file of [
    script,
    path.join(userDataDir, "notes.sh"),
    path.join(userDataDir, `${APP_NAME_SLUG}-install-4321.log`),
  ]) {
    fs.writeFileSync(file, "");
  }

  expect(removeStaleInstallScripts(userDataDir)).toEqual([script]);
  expect(fs.readdirSync(userDataDir).toSorted()).toEqual(
    [`${APP_NAME_SLUG}-install-4321.log`, "notes.sh"].toSorted(),
  );
});
