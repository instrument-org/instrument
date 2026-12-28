import {
  loadWorkspaceFixture,
  seedWorkspace,
} from "@instrument-org/workspace/fixture-workspaces";
import {
  newDeviceId,
  projectFoldersAdopted,
  WORKSPACE_LAYOUT_VERSION,
} from "@instrument-org/workspace/electron";
import { hostRunInThisProcess } from "@instrument-org/workspace/host-run-in-this-process";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { captureServerException } from "./capture-server-exception";
import {
  workspaceInAppData,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { layoutMarksService } from "./main-services/layout-marks";
import { resolveLaunchWorkspace, settleMachineFolders } from "./open-workspace";
import { readQuitReasons } from "./quit-reasons";
import { noteChatsLeftBehind } from "@/electron-main/lib/notices";
import {
  launchStoreUpgrades,
  launchUpgrades,
  leaveUpgradesToNextLaunch,
} from "./upgrade-workspace";
import {
  upgradeWorkspace,
  upgradeWorkspaceStores,
} from "@instrument-org/workspace/upgrade";
import {
  againOnNextRun,
  bindHostRun,
  expectHostRuns,
  noteHostStarted,
  stopHost,
  withheldChats,
  withholdChatsFromNextRuns,
} from "./workspace-host-client";
import { runLaunchUpgrades } from "@/tests/launch-upgrades";

import { beginWorkspaceRun } from "./workspace-run";
import {
  readWorkspaceIdentity,
  writeWorkspaceIdentity,
} from "@instrument-org/workspace/launch";

/**
 * The launch's steps over every chat, once a launch before has finished them
 * for the whole workspace: later launches read no chat's folder for them.
 */

const userData = vi.hoisted(() => ({ dir: "" }));
/** Whether a quit is approved, and what runs as each timed step starts. */
const boot = vi.hoisted(() => ({
  beforeStep: undefined as ((name: string) => void) | undefined,
  quitUnderWay: false,
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => userData.dir,
    getVersion: () => "0.0.0-test",
    isPackaged: false,
  },
}));
vi.mock("./electron-logger", () => {
  const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return {
    createScopedLogger: () => log,
    logger: { ...log, scope: () => log },
  };
});
vi.mock("@/electron-main/lib/notices", () => ({
  noteChatsLeftBehind: vi.fn(),
}));
vi.mock("@/electron-main/lib/quit", () => ({
  isQuitUnderWay: () => boot.quitUnderWay,
}));
vi.mock("./capture-server-exception", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./capture-server-exception")>()),
  captureServerException: vi.fn(),
}));
vi.mock("./boot-timing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./boot-timing")>();
  return {
    ...actual,
    timeBootStep: <T>(name: string, run: () => Promise<T> | T) => {
      boot.beforeStep?.(name);
      return actual.timeBootStep(name, run);
    },
  };
});

const base = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "upgrade-workspace-")),
);
afterAll(() => {
  fs.rmSync(base, { force: true, recursive: true });
});

const DEVICE = newDeviceId();
let rootDir = "";
let chatDir = "";

beforeAll(async () => {
  const userDataDir = path.join(base, "userdata");
  const home = `${userDataDir}-home`;
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  userData.dir = userDataDir;
  vi.stubEnv("INSTRUMENT_TEST_COPY", userDataDir);
  const log = { info: () => undefined, warn: () => undefined };
  await seedWorkspace({
    fixture: await loadWorkspaceFixture("documents"),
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
  const opened = settleMachineFolders({
    home,
    log,
    userDataDir,
    workspace: launch.workspace,
  });
  beginWorkspaceRun({ kind: "placed", workspace: opened });
  rootDir = opened.path;
  chatDir = path.join(
    workspaceLayout(rootDir).chatsDir,
    "red-and-blue-squares",
  );
  // A project as a build before 3.0 left it.
  fs.mkdirSync(path.join(rootDir, "Projects", "Kitchen"), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, "Projects", "Kitchen", ".instrument-project"),
    "prj_KITCHEN\n",
  );
});

const upgrade = () =>
  runLaunchUpgrades({
    deviceId: DEVICE,
    inAppData: workspaceInAppData(),
    rootDir,
  });

/** The projects store's lines as this device wrote them. */
const projectLines = () => {
  const file = path.join(
    workspaceLayout(rootDir).devicesDir,
    DEVICE,
    "projects.jsonl",
  );
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};

it("adopts the projects an earlier build kept in Projects/, taking their id files away", async () => {
  await upgrade();

  expect(projectFoldersAdopted(workspaceMachineDir())).toBe(true);
  expect(fs.readdirSync(path.join(rootDir, "Projects", "Kitchen"))).toEqual([]);
  expect(projectLines()).toContain('"home":"Projects/Kitchen"');
});

it("makes no project of a folder put in Projects/ after", async () => {
  const scratch = path.join(rootDir, "Projects", "Scratch");
  fs.mkdirSync(scratch);
  const before = projectLines();

  await upgrade();

  expect(fs.readdirSync(scratch)).toEqual([]);
  expect(projectLines()).toBe(before);
});

it("marks the workspace once every chat is on its records and has no settings.json", async () => {
  await upgrade();

  expect(readWorkspaceIdentity(rootDir)).toMatchObject({
    chatRecordsConverted: true,
    chatSettingsConverted: true,
  });
});

it("keeps the marks of how far the layout upgrade brought the workspace", async () => {
  const {
    layoutVersion: _,
    legacyProjectsMigrated: __,
    ...identity
  } = readWorkspaceIdentity(rootDir);
  writeWorkspaceIdentity(rootDir, identity);

  await upgrade();

  expect(readWorkspaceIdentity(rootDir)).toMatchObject({
    layoutVersion: WORKSPACE_LAYOUT_VERSION,
    legacyProjectsMigrated: true,
  });
});

it("writes the Files tabs a window is left on where the layout upgrade moved their folder", async () => {
  // A chat's folder where a build before kept the chats, at the top level,
  // and a window left on it. Nothing in this process registered Studio's
  // stores, as nothing in the host's does.
  const legacy = path.join(rootDir, "chats", "quiet-dishwashers");
  fs.mkdirSync(legacy, { recursive: true });
  const windowDir = path.join(workspaceMachineDir(), "window");
  fs.mkdirSync(windowDir, { recursive: true });
  fs.writeFileSync(
    path.join(windowDir, "layout.json"),
    JSON.stringify({
      "window-tabs.v9": {
        tabs: [{ href: `/files?path=&root=${encodeURIComponent(legacy)}` }],
      },
    }),
  );
  const { layoutVersion: _, ...identity } = readWorkspaceIdentity(rootDir);
  writeWorkspaceIdentity(rootDir, identity);

  await upgrade();

  expect(
    JSON.parse(fs.readFileSync(path.join(windowDir, "layout.json"), "utf8")),
  ).toEqual({
    "window-tabs.v9": {
      tabs: [
        {
          href: `/files?path=&root=${encodeURIComponent(path.join(workspaceLayout(rootDir).chatsDir, "quiet-dishwashers"))}`,
        },
      ],
    },
  });
});

it("reads no chat's folder for them on a launch after", async () => {
  const settings = path.join(chatDir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ modelURI: "openai/gpt" }));

  await upgrade();

  expect(fs.existsSync(settings)).toBe(true);

  // Without the mark, the launch carries the file and marks the workspace
  // again.
  const { chatSettingsConverted: _, ...identity } =
    readWorkspaceIdentity(rootDir);
  writeWorkspaceIdentity(rootDir, identity);

  await upgrade();

  expect(fs.existsSync(settings)).toBe(false);
  expect(readWorkspaceIdentity(rootDir).chatSettingsConverted).toBe(true);
});

/** `client`, its procedure at `procedure` answering with `answer`. */
function answeringAt(
  client: HostClient,
  procedure: string,
  answer: () => Promise<never>,
): HostClient {
  const wrap = <T extends object>(node: T, at: string[]): T =>
    new Proxy(node, {
      apply: (target, self, args) =>
        at.join(".") === procedure
          ? answer()
          : // `as`: oRPC's client answers every name along a path with a function.
            Reflect.apply(
              target as (...args: unknown[]) => unknown,
              self,
              args,
            ),
      get: (target, key) => {
        const child: unknown = Reflect.get(target, key);
        return typeof child === "function" && typeof key === "string"
          ? wrap(child, [...at, key])
          : child;
      },
    });
  return wrap(client, []);
}

/** `client`, the path of each procedure called through it noted in `asked`. */
function notingCalls(client: HostClient, asked: string[]): HostClient {
  const wrap = <T extends object>(node: T, at: string[]): T =>
    new Proxy(node, {
      apply: (target, self, args) => {
        asked.push(at.join("."));
        // `as`: oRPC's client answers every name along a path with a function.
        return Reflect.apply(
          target as (...args: unknown[]) => unknown,
          self,
          args,
        );
      },
      get: (target, key) => {
        const child: unknown = Reflect.get(target, key);
        return typeof child === "function" && typeof key === "string"
          ? wrap(child, [...at, key])
          : child;
      },
    });
  return wrap(client, []);
}

it("makes the upgrades again on the next run where the host ended under converting the chats", async () => {
  // A launch before this one that never put every chat on its records.
  const {
    chatRecordsConverted: _,
    chatSettingsConverted: __,
    ...identity
  } = readWorkspaceIdentity(rootDir);
  writeWorkspaceIdentity(rootDir, identity);
  const run = () =>
    hostRunInThisProcess({ layoutMarks: layoutMarksService() }, (error) => {
      throw error;
    });
  const first = run();
  let next: ReturnType<typeof run> | undefined;
  // The host crashes under the conversion, and the supervisor links the
  // next run.
  const crash = () => {
    first.close();
    next = run();
    void bindHostRun({
      client: next.client,
      closed: next.closed,
      run: 2001,
      // `as`: the upgrades read none of main's state.
      state: {} as never,
    });
    return Promise.reject(new LinkClosedError());
  };
  await bindHostRun({
    client: answeringAt(
      first.client,
      "internal.control.bootMigrations.convertWorkspaceChats",
      crash,
    ),
    closed: first.closed,
    run: 2000,
    // `as`: the upgrades read none of main's state.
    state: {} as never,
  });
  vi.mocked(captureServerException).mockClear();
  try {
    await againOnNextRun(() =>
      upgradeWorkspace({
        ...launchUpgrades(DEVICE, rootDir, () => undefined),
        inAppData: workspaceInAppData(),
      }),
    );
  } finally {
    first.close();
    next?.close();
  }

  expect(captureServerException).not.toHaveBeenCalled();
  expect(readWorkspaceIdentity(rootDir)).toMatchObject({
    chatRecordsConverted: true,
    chatSettingsConverted: true,
  });
});

it("names the folder's update to a quit only while a step with work runs", async () => {
  /** Whether a quit asked as each timed step starts names the update. */
  const named = new Map<string, boolean>();
  boot.beforeStep = (name) => {
    void readQuitReasons({ byPerson: true }, () => undefined).then(
      (reasons) => {
        named.set(
          name,
          reasons.some((reason) => reason.kind === "updating"),
        );
      },
    );
  };
  try {
    await upgrade();
    // A launch after, whose steps only look and find their work done.
    expect([...named.values()]).not.toContain(true);
    expect(named.size).toBeGreaterThan(0);

    named.clear();
    fs.writeFileSync(
      path.join(chatDir, "settings.json"),
      JSON.stringify({ modelURI: "openai/gpt" }),
    );
    const { chatSettingsConverted: _, ...identity } =
      readWorkspaceIdentity(rootDir);
    writeWorkspaceIdentity(rootDir, identity);

    await upgrade();
  } finally {
    boot.beforeStep = undefined;
  }

  expect(named.get("upgrade.convertChatSettings")).toBe(true);
  expect(named.get("upgrade.moveDraftsIn")).toBe(false);
});

it("withholds from the runs after the chats still on their databases where two runs ended under converting them", async () => {
  // A chat a build before 3.0 left in its database alone.
  const onDatabase = path.join(
    workspaceLayout(rootDir).chatsDir,
    "chat_ONDATABASE",
  );
  fs.mkdirSync(onDatabase);
  fs.writeFileSync(path.join(onDatabase, "chat.db"), "");
  const {
    chatRecordsConverted: _,
    chatSettingsConverted: __,
    ...identity
  } = readWorkspaceIdentity(rootDir);
  writeWorkspaceIdentity(rootDir, identity);
  const run = () =>
    hostRunInThisProcess({ layoutMarks: layoutMarksService() }, (error) => {
      throw error;
    });
  const runs: ReturnType<typeof run>[] = [];
  /** Binds a run whose conversion crashes it, the supervisor linking the next. */
  const bindCrashing = (at: number): Promise<void> => {
    const host = run();
    runs.push(host);
    return bindHostRun({
      client: answeringAt(
        host.client,
        "internal.control.bootMigrations.convertWorkspaceChats",
        () => {
          host.close();
          void bindCrashing(at + 1);
          return Promise.reject(new LinkClosedError());
        },
      ),
      closed: host.closed,
      run: at,
      // `as`: the upgrades read none of main's state.
      state: {} as never,
    });
  };
  await bindCrashing(3000);
  try {
    await expect(
      againOnNextRun(() =>
        upgradeWorkspace({
          ...launchUpgrades(DEVICE, rootDir, () => undefined),
          inAppData: workspaceInAppData(),
        }),
      ),
    ).rejects.toThrow();
    await leaveUpgradesToNextLaunch({ deviceId: DEVICE, rootDir });

    expect(withheldChats()).toEqual(["chat_ONDATABASE"]);
    expect(noteChatsLeftBehind).toHaveBeenLastCalledWith(1);
  } finally {
    for (const host of runs) {
      host.close();
    }
    fs.rmSync(onDatabase, { force: true, recursive: true });
    withholdChatsFromNextRuns([]);
  }
});

// Last: it stops the host for good, as a quit's exit does.
it("runs no step after a quit approved during the upgrades, and reports none", async () => {
  // A draft a build before kept at the top level, which a step after the
  // quit would move in.
  const draft = path.join(rootDir, "Drafts", "2026-10-14", "DRAFT.md");
  fs.mkdirSync(path.dirname(draft), { recursive: true });
  fs.writeFileSync(
    draft,
    "---\nid: d1\ncreated: 2026-10-14T18:22:04Z\nupdated: 2026-10-14T18:22:04Z\n---\nFind a quiet dishwasher.\n",
  );
  const host = hostRunInThisProcess(
    { layoutMarks: layoutMarksService() },
    (error) => {
      throw error;
    },
  );
  await bindHostRun({
    client: host.client,
    closed: host.closed,
    run: 1000,
    // `as`: the upgrades read none of main's state.
    state: {} as never,
  });
  vi.mocked(captureServerException).mockClear();
  // Quit Anyway as the memories start moving: the quit's teardown stops the
  // host under the step, and its exit stops main reaching one.
  boot.beforeStep = (name) => {
    if (name === "upgrade.moveMemory") {
      boot.quitUnderWay = true;
      host.close();
      stopHost();
    }
  };
  try {
    await upgradeWorkspace({
      ...launchUpgrades(DEVICE, rootDir, () => undefined),
      inAppData: workspaceInAppData(),
    });
  } finally {
    boot.beforeStep = undefined;
    boot.quitUnderWay = false;
    expectHostRuns();
  }

  expect(captureServerException).not.toHaveBeenCalled();
  expect(fs.existsSync(draft)).toBe(true);
});

it("makes the steps over the synced stores on a run only once it has started, its copier installed", async () => {
  const host = hostRunInThisProcess(
    { layoutMarks: layoutMarksService() },
    (error) => {
      throw error;
    },
  );
  /** The procedures the run was asked for, by path. */
  const asked: string[] = [];
  await bindHostRun({
    client: notingCalls(host.client, asked),
    closed: host.closed,
    run: 3000,
    // `as`: the upgrades read none of main's state.
    state: {} as never,
  });
  try {
    const upgraded = upgradeWorkspaceStores({
      ...launchStoreUpgrades(DEVICE, rootDir),
      records: { lookedOnce: () => Promise.resolve() },
    });
    // Linked, and not yet started: its start has yet to install the copier.
    await new Promise(setImmediate);
    expect(asked.filter((at) => at.includes("bootMigrations"))).toEqual([]);

    noteHostStarted(3000);
    await upgraded;

    expect(asked).toContain(
      "internal.control.bootMigrations.restoreProjectNames",
    );
  } finally {
    host.close();
  }
});
