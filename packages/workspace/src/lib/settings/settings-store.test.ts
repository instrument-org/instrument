import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { settleRecordsCopies } from "../local-records/held-copies";
import { DEVICE_B } from "../records/test-records";
import { closeHeldStores, heldStore } from "../synced-store/held-stores";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";
import { workspaceLayout } from "../workspace-layout";
import { saveSetting, settingIn, settingsStore } from "./settings-store";

const previous = getWorkspaceConfig();
const root = withTempDir("settings-store");

beforeEach(() => {
  setWorkspaceConfig({
    ...previous,
    rootDir: WorkspaceDirSchema.parse(root.path),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(root.path, "machine"),
    ),
  });
});

afterEach(async () => {
  await closeHeldStores();
  setWorkspaceConfig(previous);
});

const NAME = "suggest-next-message";
const elsewhere = () =>
  heldStore("settings", { device: DEVICE_B, rootDir: root.path });

it("has one value for every computer, the newest choice, in a file per device", async () => {
  const here = await settingsStore();
  const there = await elsewhere();
  expect(settingIn(here, NAME)).toBe("unset");

  await saveSetting(here, NAME, { on: false });
  await settleRecordsCopies();
  await there.look();
  expect(settingIn(there, NAME)).toEqual({ on: false });

  await saveSetting(there, NAME, { on: true });
  await here.look();
  expect(settingIn(here, NAME)).toEqual({ on: true });

  const { devicesDir } = workspaceLayout(root.path);
  for (const device of [workspacePlaces().deviceId, DEVICE_B]) {
    const lines = await fs.readFile(
      path.join(devicesDir, device, "settings.jsonl"),
      "utf8",
    );
    expect(lines.trim().split("\n")).toHaveLength(1);
  }
});

it("never outranks a choice with one made before it", async () => {
  const here = await settingsStore();
  await saveSetting(here, NAME, { on: true });
  await saveSetting(here, NAME, { on: false }, { at: 0 });
  expect(settingIn(here, NAME)).toEqual({ on: true });
});

it("tells a value it cannot read from none, and keeps a newer build's fields", async () => {
  const there = await elsewhere();
  await there.apply([{ key: NAME, t: "set", value: { on: "sometimes" } }]);
  const here = await settingsStore();
  await here.look();
  expect(settingIn(here, NAME)).toBe("unreadable");

  await there.apply([
    { key: NAME, t: "set", value: { on: true, since: "a newer build" } },
  ]);
  await here.look();
  expect(settingIn(here, NAME)).toEqual({ on: true });
  await saveSetting(here, NAME, { on: false });
  expect(here.get(NAME)).toEqual({ on: false, since: "a newer build" });
});
