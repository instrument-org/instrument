import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import { updateJsonRecord } from "../json-record-file";
import { setAsideDamagedRecords } from "./damaged-records";

const root = withTempDir("damaged-records");
const dirs = () => ({
  userDataDir: root.path,
  workspaceMachineDir: path.join(root.path, "machine"),
});
const inMachine = (name: string) => path.join(dirs().workspaceMachineDir, name);

beforeEach(async () => {
  vi.spyOn(console, "error").mockReturnValue();
  await fs.mkdir(path.join(dirs().workspaceMachineDir, "keys"), {
    recursive: true,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("lets a file a power cut left with no JSON in it be saved to again, and keeps what was in it", async () => {
  const files = [
    inMachine(WORKSPACE_MACHINE_ENTRIES.agentState),
    inMachine(path.join("keys", "app-connections.json")),
    path.join(root.path, "model-cache.json"),
  ];
  for (const file of files) {
    await fs.writeFile(file, '{"cut": "sho');
  }

  await setAsideDamagedRecords(dirs());

  for (const file of files) {
    await updateJsonRecord(file, () => ({ saved: true }));
    const beside = await fs.readdir(path.dirname(file));
    const aside = beside.find((name) =>
      name.startsWith(`${path.basename(file)}.unreadable-`),
    );
    expect(
      await fs.readFile(path.join(path.dirname(file), aside ?? ""), "utf8"),
    ).toBe('{"cut": "sho');
  }
});

it("leaves a file that can't be opened, one that reads, and the folder rules", async () => {
  // A folder in its place, which no read gets past.
  await fs.mkdir(inMachine(WORKSPACE_MACHINE_ENTRIES.agentState));
  await fs.writeFile(inMachine(WORKSPACE_MACHINE_ENTRIES.videoJobs), "{}");
  await fs.writeFile(inMachine(WORKSPACE_MACHINE_ENTRIES.permissions), "{");
  const before = await fs.readdir(dirs().workspaceMachineDir);

  await setAsideDamagedRecords(dirs());

  expect(await fs.readdir(dirs().workspaceMachineDir)).toEqual(before);
});
