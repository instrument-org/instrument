import { call } from "@orpc/server";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { thisDevice } from "../../lib/chat/asks";
import {
  localDevicesDir,
  settleRecordsCopies,
} from "../../lib/local-records/held-copies";
import { recordAction } from "../../lib/actions/log";
import { DEVICE_B } from "../../lib/records/test-records";
import { appSettings } from "../../lib/setting-changes";
import { saveSetting } from "../../lib/settings/settings-store";
import { loadSuggestNextMessage } from "../../lib/settings/suggest-next-message";
import { closeHeldStores, heldStore } from "../../lib/synced-store/held-stores";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { workspacePlaces } from "../../lib/workspace-places";
import { writesSettled } from "../../lib/writes-under-way";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type WorkspaceRPCContext } from "../base";
import { settings } from "./settings";
import { createMockServices } from "../../test/helpers/mock-services";

vi.mock(import("../../lib/actions/log"), async (importOriginal) => ({
  ...(await importOriginal()),
  recordAction: vi.fn(() => true),
}));

const NAME = "suggest-next-message";
const previous = getWorkspaceConfig();
const root = withTempDir("settings-routes");

/** Has the workspace start, as a new run of its host does. */
let start: () => Promise<void>;
let controller: AbortController;
let stop: () => void;
const context = (): WorkspaceRPCContext => ({
  hasStarted: true,
  services: createMockServices(),
  workspaceConfig: getWorkspaceConfig(),
  // These routes never read the workspace.
  workspaceRef: undefined as never,
});

beforeEach(async () => {
  vi.mocked(recordAction).mockClear();
  const machineDir = path.join(root.path, "machine");
  setWorkspaceConfig({
    ...previous,
    appSettings: undefined,
    rootDir: WorkspaceDirSchema.parse(root.path),
    workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
  });
  controller = new AbortController();
  start = async () => {
    const setting = await loadSuggestNextMessage(machineDir);
    stop = () => {
      setting.stop();
    };
    await setting.settle();
  };
  await start();
});

afterEach(async () => {
  controller.abort();
  stop();
  await writesSettled();
  await closeHeldStores();
  setWorkspaceConfig(previous);
});

const follow = () =>
  call(settings.live.suggestNextMessage, undefined, {
    context: context(),
    signal: controller.signal,
  });

it("tells a window of a choice made here or on another computer, one time each", async () => {
  const live = await follow();
  expect((await live.next()).value).toBe(true);

  await call(
    settings.setSuggestNextMessage,
    { enabled: false },
    { context: context() },
  );
  expect((await live.next()).value).toBe(false);

  await settleRecordsCopies();
  const there = await heldStore("settings", {
    device: DEVICE_B,
    rootDir: root.path,
  });
  await there.look();
  expect(there.get(NAME)).toEqual({ on: false });
  await saveSetting(there, NAME, { on: true });
  await (await heldStore("settings")).look();
  expect((await live.next()).value).toBe(true);
});

it("records the person's press, and has the choice at the next start", async () => {
  await call(
    settings.setSuggestNextMessage,
    { enabled: false },
    { context: context() },
  );
  await writesSettled();
  await closeHeldStores();
  await start();

  const live = await follow();
  expect((await live.next()).value).toBe(false);
  expect(recordAction).toHaveBeenCalledExactlyOnceWith({
    kind: "setting",
    name: "Suggest a next message",
    value: "Off",
  });
});

it("says a choice that did not save was not saved, and records no press", async () => {
  // A folder where the store's file goes fails its write.
  const { deviceId, workspaceMachineDir } = workspacePlaces();
  const file = path.join(
    localDevicesDir(workspaceMachineDir),
    deviceId,
    "settings.jsonl",
  );
  fs.rmSync(file, { force: true });
  fs.mkdirSync(file, { recursive: true });

  await expect(
    call(
      settings.setSuggestNextMessage,
      { enabled: false },
      { context: context() },
    ),
  ).rejects.toMatchObject({
    code: "STORAGE_ERROR",
    message: "The setting was not saved",
  });
  expect(recordAction).not.toHaveBeenCalled();
});

it("is listed and set by a chat with no app behind the workspace, and undone from its card", async () => {
  await appSettings().set(NAME, "Off");
  const device = thisDevice();
  const now = () =>
    call(settings.values, { device, ids: [NAME] }, { context: context() });
  expect(await now()).toEqual({ [NAME]: "off" });
  await expect(appSettings().set(NAME, "sometimes")).rejects.toThrow(
    'suggest-next-message takes on, off, not "sometimes".',
  );

  const outcome = await call(
    settings.undoChanges,
    {
      changes: [
        {
          after: { label: "Off", value: "off" },
          before: { label: "On", value: "on" },
          id: NAME,
          title: "Suggest a next message",
        },
      ],
      device,
    },
    { context: context() },
  );
  expect(outcome).toEqual({ skipped: 0, undone: 1 });
  expect(await now()).toEqual({ [NAME]: "on" });
});

it("is undone from another computer's card, unless changed since or beside a setting of that computer's", async () => {
  const change = {
    after: { label: "Off", value: "off" },
    before: { label: "On", value: "on" },
    id: NAME,
    title: "Suggest a next message",
  };
  const theme = { ...change, id: "theme", title: "Theme" };
  const undo = (changes: (typeof change)[]) =>
    call(
      settings.undoChanges,
      { changes, device: DEVICE_B },
      { context: context() },
    );
  const valuesFor = (ids: string[]) =>
    call(settings.values, { device: DEVICE_B, ids }, { context: context() });
  const there = await heldStore("settings", {
    device: DEVICE_B,
    rootDir: root.path,
  });
  await saveSetting(there, NAME, { on: false });
  await (await heldStore("settings")).look();

  expect(await undo([change, theme])).toEqual({ skipped: 2, undone: 0 });
  expect(await valuesFor([NAME, "theme"])).toBeNull();
  expect(await valuesFor([NAME])).toEqual({ [NAME]: "off" });

  expect(await undo([change])).toEqual({ skipped: 0, undone: 1 });
  await settleRecordsCopies();
  await there.look();
  expect(there.get(NAME)).toEqual({ on: true });

  expect(await undo([change])).toEqual({ skipped: 1, undone: 0 });
});
