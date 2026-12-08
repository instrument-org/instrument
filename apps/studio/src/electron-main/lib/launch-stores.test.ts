import {
  loadWorkspaceFixture,
  seedWorkspace,
} from "@instrument-org/workspace/fixture-workspaces";
import {
  localRecordsLayout,
  newDeviceId,
} from "@instrument-org/workspace/electron";
import {
  legacyProjectsDir,
  workspaceLayout,
} from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";

import {
  workspaceInAppData,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { resolveLaunchWorkspace, settleMachineFolders } from "./open-workspace";
import { runLaunchUpgrades } from "@/tests/launch-upgrades";

import { beginWorkspaceRun } from "./workspace-run";

/**
 * A launch as the app's: the upgrades that write records into the
 * workspace folder, then the copier, then the steps over the synced stores
 * once it has looked. The main process opens every store on the local copy,
 * never on the workspace folder's `.instrument/devices/`.
 */

const userData = vi.hoisted(() => ({ dir: "" }));
/** Every synced store opened in this process, by its devices folder. */
const opened = vi.hoisted((): { devicesDir: string; domain: string }[] => []);
const failures = vi.hoisted((): unknown[] => []);

vi.mock(
  import("../../../../../packages/workspace/src/lib/synced-store/synced-store"),
  async (original) => {
    const actual = await original();
    return {
      ...actual,
      openSyncedStore: (options) => {
        opened.push({
          devicesDir: options.devicesDir,
          domain: options.domain,
        });
        return actual.openSyncedStore(options);
      },
    };
  },
);
vi.mock("electron", () => ({
  app: {
    getPath: () => userData.dir,
    getVersion: () => "0.0.0-test",
    isPackaged: false,
  },
  shell: { trashItem: (at: string) => fs.promises.rm(at, { recursive: true }) },
}));
vi.mock("./electron-logger", () => {
  const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return { logger: { ...log, scope: () => log } };
});
vi.mock("./capture-server-exception", () => ({
  captureServerException: (error: unknown) => {
    failures.push(error);
  },
}));
vi.mock("@/electron-main/lib/notices", () => ({
  noteChatsLeftBehind: vi.fn(),
}));

const base = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "launch-stores-")),
);
afterAll(() => {
  fs.rmSync(base, { force: true, recursive: true });
});

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

it("opens no synced store on the workspace folder, and the steps over them land in the local copy", async () => {
  const userDataDir = path.join(base, "userdata");
  const home = path.join(base, "home");
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  userData.dir = userDataDir;
  vi.stubEnv("INSTRUMENT_OUTPUT_FOLDER", path.join(base, "output"));
  const log = { info: () => undefined, warn: () => undefined };
  await seedWorkspace({
    fixture: await loadWorkspaceFixture("legacy-tasks"),
    home,
    userDataDir,
  });
  const launch = resolveLaunchWorkspace({
    log,
    packaged: false,
    pin: undefined,
    userDataDir,
  });
  if (launch.kind !== "open") {
    throw new Error(`The seeded workspace did not open: ${launch.kind}`);
  }
  const workspace = settleMachineFolders({
    home,
    log,
    userDataDir,
    workspace: launch.workspace,
  });
  beginWorkspaceRun({ kind: "placed", workspace });
  const rootDir = workspace.path;
  const device = newDeviceId();

  // What earlier builds left for each step that writes a synced store: a
  // 1.x project, a project of a build before 3.0, a memory's front matter,
  // an app's folder, and a chat's folder in `Chats/`.
  write(
    path.join(
      legacyProjectsDir(rootDir),
      "Garden",
      ".instrument",
      "settings.json",
    ),
    JSON.stringify({
      createdAt: "2026-06-26T11:23:50.372Z",
      folders: [],
      id: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
    }),
  );
  write(path.join(legacyProjectsDir(rootDir), "Garden", "AGENTS.md"), "");
  write(
    path.join(rootDir, "Projects", "Kitchen", ".instrument-project"),
    "prj_KITCHEN\n",
  );
  write(
    path.join(rootDir, "Memory", "roofer.md"),
    "---\nupdated: 2026-10-22T09:00:00Z\n---\nYour roofer is Dave.\n",
  );
  write(
    path.join(rootDir, "Apps", "Gmail", "APP.md"),
    "---\nid: gmail\ntype: web\nurl: https://mail.google.com\n---\n",
  );
  write(
    path.join(rootDir, "Chats", "Dishwashers", "CHAT.md"),
    "---\ntitle: Quiet dishwashers\nchat: instrument://chat/2026-10-01-dishwashers\n---\n",
  );
  write(path.join(rootDir, "Chats", "Dishwashers", "notes.txt"), "Bosch\n");

  await runLaunchUpgrades({
    deviceId: device,
    inAppData: workspaceInAppData(),
    rootDir,
  });

  expect(failures).toEqual([]);
  const folderDevices = workspaceLayout(rootDir).devicesDir;
  expect(opened.length).toBeGreaterThan(0);
  expect(
    opened
      .filter(
        ({ devicesDir }) =>
          !path.relative(folderDevices, devicesDir).startsWith(".."),
      )
      .map(({ domain }) => domain),
  ).toEqual([]);
  // Each step wrote this device's file in the local copy, which the copier
  // sent on to the workspace folder.
  const local = path.join(
    localRecordsLayout(workspaceMachineDir()).devicesDir,
    device,
  );
  for (const [file, holds] of [
    ["projects.jsonl", '"home":"Projects/Kitchen"'],
    ["projects.jsonl", '"name":"Garden"'],
    ["memory.jsonl", "roofer.md"],
    ["apps.jsonl", "app/gmail"],
    ["chatfoldermoves.jsonl", "Dishwashers"],
  ] as const) {
    expect(fs.readFileSync(path.join(local, file), "utf8")).toContain(holds);
    expect(
      fs.readFileSync(path.join(folderDevices, device, file), "utf8"),
    ).toContain(holds);
  }
});
