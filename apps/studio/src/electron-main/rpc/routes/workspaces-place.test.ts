import {
  readRegistry,
  readWorkspaceIdentity,
  updateRegistry,
  WORKSPACE_FORMAT_VERSION,
  workspaceMachineDirOf,
  writeWorkspaceIdentity,
} from "@instrument-org/workspace/launch";
import { call, os } from "@orpc/server";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveLaunchWorkspace } from "../../lib/open-workspace";
import * as run from "../../lib/workspace-run";
import { type InitialRPCContext } from "../context";
import * as route from "./workspaces";

const mocks = vi.hoisted(() => ({
  answerSetupByPlacing: vi.fn(),
  answerSetupIn: vi.fn(),
  cloudWaitSince: null as null | number,
  refreshSetupFacts: vi.fn(),
  relaunchApp: vi.fn(({ beforeRestart }: { beforeRestart: () => void }) => {
    beforeRestart();
    return Promise.resolve("relaunching");
  }),
  restartNow: vi.fn(() => true),
  revokeSession: vi.fn(() => Promise.resolve()),
  setupUp: false,
  startWorkspace: vi.fn(() => Promise.resolve()),
  // The sign-ins in each keys folder.
  // The folder a cloud service syncs, or none.
  synced: undefined as string | undefined,
  tokens: {} as Record<string, Record<string, string>>,
  trashAndLocate: vi.fn<(at: string) => Promise<void>>(),
  userDataDir: "",
}));

vi.mock("@/electron-main/rpc/base", () => {
  const base = os
    .$context<InitialRPCContext>()
    .errors({ API_ERROR: {}, NOT_FOUND: {}, UNAUTHORIZED: {} });
  return { base, devOnly: base };
});
vi.mock("@/electron-main/auth/client", () => ({
  revokeSession: mocks.revokeSession,
}));
vi.mock("@/electron-main/lib/electron-logger", () => {
  const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return { logger: { ...logger, scope: () => logger } };
});
vi.mock(
  import("@/electron-main/lib/get-workspace-folder"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    getUserDataDir: () => mocks.userDataDir,
  }),
);
vi.mock("@/electron-main/lib/setup-facts", () => ({
  refreshSetupFacts: mocks.refreshSetupFacts,
}));
vi.mock("@/electron-main/lib/setup-state", () => ({
  answerSetupByPlacing: mocks.answerSetupByPlacing,
  answerSetupIn: mocks.answerSetupIn,
  isSetupUp: () => mocks.setupUp,
  rereadSetupRecord: vi.fn(),
}));
vi.mock(
  import("@/electron-main/lib/workspace-folder-check"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    cloudServiceHere: (at: string) =>
      mocks.synced !== undefined && at.startsWith(mocks.synced)
        ? ("icloud-drive" as const)
        : undefined,
  }),
);
vi.mock("@/electron-main/lib/start-workspace", () => ({
  startWorkspace: mocks.startWorkspace,
}));
vi.mock("@/electron-main/lib/trash-journaled", () => ({
  trashAndLocate: mocks.trashAndLocate,
}));
vi.mock("@/electron-main/lib/relaunch", () => ({
  canRelaunch: () => true,
  relaunchApp: mocks.relaunchApp,
  restartNow: mocks.restartNow,
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  isDeveloperMode: () => false,
}));
vi.mock(
  import("@/electron-main/stores/workspace/state"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    readCloudWaitSince: () => mocks.cloudWaitSince,
    writeCloudWaitSince: (since: null | number) => {
      mocks.cloudWaitSince = since;
    },
  }),
);
vi.mock("@/electron-main/stores/workspace/session", () => ({
  readBearerTokensIn: (keysDir: string) => mocks.tokens[keysDir] ?? {},
}));
vi.mock("@/electron-main/platform-api/base-url", () => ({
  platformApiBaseUrl: () => "https://api.example",
  platformApiOrigin: () => "https://api.example",
}));

const log = { info: () => {}, warn: () => {} };

let root: string;
let home: string;

beforeEach(() => {
  mocks.setupUp = false;
  mocks.cloudWaitSince = null;
  mocks.synced = undefined;
  root = fs.mkdtempSync(path.join(tmpdir(), "workspaces-place-"));
  mocks.userDataDir = path.join(root, "userData");
  home = path.join(root, "home");
  fs.mkdirSync(mocks.userDataDir);
  fs.mkdirSync(path.join(home, "Documents"), { recursive: true });
  // A first launch, as setup-environment leaves it. Beginning a run replaces
  // the one the test before left.
  const launched = resolveLaunchWorkspace({
    log,
    pin: undefined,
    userDataDir: mocks.userDataDir,
  });
  if (launched.kind !== "unplaced") {
    throw new Error("Expected a launch with no workspace");
  }
  run.beginWorkspaceRun(launched);
});

afterEach(() => {
  fs.rmSync(root, { force: true, recursive: true });
  vi.clearAllMocks();
});

const context = {} as InitialRPCContext;

function place(input: {
  create?: boolean;
  openAnyway?: boolean;
  path: string;
  waits?: boolean;
}) {
  return call(route.workspaces.place, input, { context });
}

describe("workspaces.place", () => {
  it("makes the folder, places the workspace in it, and starts it once", async () => {
    const dir = path.join(home, "Documents", "Instrument");

    expect(await place({ create: true, path: dir })).toEqual({
      kind: "placed",
    });

    expect(run.getWorkspaceRun().kind !== "unplaced").toBe(true);
    expect(run.getResolvedWorkspace()).toMatchObject({
      id: "default",
      path: dir,
    });
    expect(readWorkspaceIdentity(dir).name).toBe("Instrument");
    expect(readRegistry(mocks.userDataDir)).toMatchObject({
      active: "default",
      workspaces: [{ id: "default", path: dir }],
    });
    expect(mocks.startWorkspace).toHaveBeenCalledOnce();
    expect(mocks.answerSetupByPlacing).toHaveBeenCalledOnce();
    expect(mocks.refreshSetupFacts).toHaveBeenCalled();
  });

  it("takes a folder it made away again when it can't keep the workspace there", async () => {
    // Inside the app's own data, where no workspace the person picks can be.
    const dir = path.join(mocks.userDataDir, "Mine");

    expect(await place({ create: true, path: dir })).toMatchObject({
      kind: "refused",
      reason: "own-data",
    });

    expect(fs.existsSync(dir)).toBe(false);
    expect(run.getWorkspaceRun().kind !== "unplaced").toBe(false);
    expect(fs.existsSync(path.join(mocks.userDataDir, "workspaces.json"))).toBe(
      false,
    );
    expect(mocks.startWorkspace).not.toHaveBeenCalled();
    expect(mocks.answerSetupByPlacing).not.toHaveBeenCalled();
  });

  it("answers a missing folder it wasn't asked to make", async () => {
    expect(
      await place({ path: path.join(home, "Documents", "Not there") }),
    ).toMatchObject({ kind: "refused", reason: "missing" });
    expect(run.getWorkspaceRun().kind !== "unplaced").toBe(false);
  });

  // Placing writes the record again from what it read, so one that won't
  // read would be written over with defaults.
  it("leaves a folder whose record is there but won't read as it is", async () => {
    const dir = path.join(home, "Documents", "Instrument");
    const record = path.join(dir, ".instrument", "workspace.json");
    // A record that is a folder fails to read with a code no folder explains.
    fs.mkdirSync(record, { recursive: true });

    expect(await place({ path: dir })).toEqual({
      kind: "unreachable",
      reason: "unreadable",
    });
    expect(fs.statSync(record).isDirectory()).toBe(true);
    expect(run.getWorkspaceRun().kind).toBe("unplaced");
    expect(mocks.startWorkspace).not.toHaveBeenCalled();
  });
});

describe("workspaces.place in a folder a cloud service is still bringing", () => {
  /** A folder in the synced one with `files` in it. */
  function arriving(...files: string[]) {
    mocks.synced = path.join(home, "iCloudDrive");
    const dir = path.join(mocks.synced, "Instrument");
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), "");
    }
    return dir;
  }
  const reachLost = () =>
    call(route.workspaces.reachLost, undefined, { context });
  /** The service the lists say they wait for. */
  const cloudWait = async () => {
    const answers = await call(route.workspaces.live.cloudWait, undefined, {
      context,
    });
    const first = await answers.next();
    await answers.return?.(undefined);
    return first.value;
  };
  const listing = (dir: string) =>
    fs.readdirSync(dir, { recursive: true }).map(String).toSorted();

  it("waits with nothing written in it, and opens it once its record is here", async () => {
    const dir = arriving(path.join("Memory", "likes-tea.md"));
    const before = listing(dir);
    const written = vi.spyOn(fs, "writeFileSync");

    // Continue again asks again.
    expect(await place({ path: dir })).toEqual({ kind: "syncing" });
    expect(await place({ path: dir })).toEqual({ kind: "syncing" });
    expect(await reachLost()).toEqual({
      isFolderHere: true,
      kind: "lost",
      reason: "syncing",
    });
    expect(listing(dir)).toEqual(before);
    // Not even the check that a folder can be written to.
    expect(written).not.toHaveBeenCalled();
    written.mockRestore();
    expect(run.getWorkspaceRun()).toMatchObject({
      kind: "unplaced",
      lost: { path: dir, reason: "syncing" },
    });
    expect(mocks.startWorkspace).not.toHaveBeenCalled();

    writeWorkspaceIdentity(dir, {
      ...readWorkspaceIdentity(dir),
      formatVersion: WORKSPACE_FORMAT_VERSION,
      id: "01OTHERMAC",
      settingsVersion: 2,
    });
    expect(await reachLost()).toEqual({ kind: "ready" });
    expect(await place({ path: dir })).toEqual({ kind: "placed" });
    expect(readWorkspaceIdentity(dir).id).toBe("01OTHERMAC");
    expect(await cloudWait()).toBe("icloud-drive");
  });

  it.each([
    ["two of the app's folders", ["Projects/Trip/a.md", "Skills/b/SKILL.md"]],
    ["chats without their record", [".instrument/chats/one/log.jsonl"]],
  ])("waits for %s, and opens it anyway when asked", async (_what, files) => {
    const dir = arriving(...files);
    expect(await place({ path: dir })).toEqual({ kind: "syncing" });
    expect(await place({ openAnyway: true, path: dir })).toEqual({
      kind: "placed",
    });
    expect(readWorkspaceIdentity(dir).id).toBeDefined();
    expect(await cloudWait()).toBe("icloud-drive");
    // Here, so the copier waits for neither.
    expect(listing(path.join(dir, ".instrument"))).toEqual(
      expect.arrayContaining(["chats", "devices"]),
    );
  });

  it.each([
    ["one of the app's folders", ["Projects/Trip/a.md"]],
    ["folders with nothing of anyone's", ["Memory/.DS_Store", "Files/a.md"]],
  ])("makes a workspace beside %s", async (_what, files) => {
    expect(await place({ path: arriving(...files) })).toEqual({
      kind: "placed",
    });
    expect(await cloudWait()).toBeNull();
  });

  it("may have one arrive only where a service syncs and none is", async () => {
    const mayArrive = (at: string) =>
      call(route.workspaces.mayArrive, { path: at }, { context });
    const dir = arriving();
    expect(await mayArrive(dir)).toBe("icloud-drive");
    expect(
      await mayArrive(path.join(home, "Documents", "Instrument")),
    ).toBeNull();
    writeWorkspaceIdentity(dir, readWorkspaceIdentity(dir));
    expect(await mayArrive(dir)).toBeNull();
  });

  it("waits for another computer's with nothing of it here, making no folder, until told to make one", async () => {
    const dir = arriving();
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    expect(await place({ path: dir, waits: true })).toEqual({
      kind: "syncing",
    });
    expect(fs.existsSync(dir)).toBe(false);
    expect(run.getWorkspaceRun()).toMatchObject({
      lost: { isFromOtherComputer: true, path: dir, reason: "syncing" },
    });
    expect(await reachLost()).toEqual({
      isFolderHere: false,
      kind: "lost",
      reason: "syncing",
    });

    expect(await place({ create: true, path: dir })).toEqual({
      kind: "placed",
    });
    expect(readWorkspaceIdentity(dir).id).toBeDefined();
  });

  it("makes a workspace in a folder nothing syncs, whatever is in it", async () => {
    const dir = arriving("Memory/likes-tea.md");
    mocks.synced = undefined;
    expect(await place({ path: dir })).toEqual({ kind: "placed" });
  });

  it("calls a pick around it, or it under another name, the Instrument folder it will be", async () => {
    const dir = arriving("Memory/likes-tea.md");
    const checkPick = (at: string) =>
      call(route.workspaces.checkPick, { path: at }, { context });
    const isWorkspace = { verdict: { kind: "workspace" } };
    expect(await checkPick(path.dirname(dir))).toMatchObject({
      folder: { path: dir, ...isWorkspace },
    });
    const renamed = path.join(path.dirname(dir), "Work");
    fs.renameSync(dir, renamed);
    expect(await checkPick(renamed)).toMatchObject({
      folder: { path: renamed, ...isWorkspace },
    });
  });
});

describe("workspaces.place after a start that failed", () => {
  it("starts the placed workspace again rather than placing it twice", async () => {
    const dir = path.join(home, "Documents", "Instrument");
    mocks.startWorkspace.mockRejectedValueOnce(new Error("no actor"));
    await expect(place({ create: true, path: dir })).rejects.toThrow(
      "no actor",
    );
    expect(await place({ path: dir })).toEqual({ kind: "placed" });
    expect(mocks.startWorkspace).toHaveBeenCalledTimes(2);
    expect(run.getResolvedWorkspace()).toMatchObject({ path: dir });
  });

  // A lost folder's Continue asks for its record first, then places it.
  it("answers a lost folder's Continue as ready, so place starts it again", async () => {
    const dir = path.join(home, "Documents", "Instrument");
    mocks.startWorkspace.mockRejectedValueOnce(new Error("no actor"));
    await expect(place({ create: true, path: dir })).rejects.toThrow(
      "no actor",
    );
    expect(
      await call(route.workspaces.reachLost, undefined, { context }),
    ).toEqual({ kind: "ready" });
  });
});

describe("workspaces.open, from Settings", () => {
  /** A placed default workspace at `dir`, running. */
  async function placedAt(dir: string) {
    expect(await place({ create: true, path: dir })).toEqual({
      kind: "placed",
    });
  }

  function open(dir: string) {
    return call(route.workspaces.open, { path: dir }, { context });
  }

  it("opens another Instrument folder under a local id of its own, with one restart, leaving both", async () => {
    const mine = path.join(home, "Documents", "Instrument");
    await placedAt(mine);
    const other = path.join(home, "Other");
    writeWorkspaceIdentity(other, {
      ...readWorkspaceIdentity(other),
      formatVersion: WORKSPACE_FORMAT_VERSION,
      id: "01OTHER",
      settingsVersion: 2,
    });

    expect(await open(other)).toEqual({ outcome: "relaunching" });
    expect(readRegistry(mocks.userDataDir)).toMatchObject({
      active: "other",
      workspaces: [
        { id: "default", path: mine },
        { id: "other", path: other },
      ],
    });
    expect(readWorkspaceIdentity(mine).id).toBeDefined();
    expect(mocks.answerSetupIn).not.toHaveBeenCalled();
    // What another computer put in it may still be arriving, for the launch
    // that opens it.
    expect(
      JSON.parse(
        fs.readFileSync(
          path.join(
            workspaceMachineDirOf(mocks.userDataDir, "other"),
            "state.json",
          ),
          "utf8",
        ),
      ),
    ).toEqual({ cloudWaitSince: expect.any(Number) });
  });

  it("re-points the same workspace found where it moved, keeping its local id", async () => {
    const lab = path.join(home, "Lab");
    writeWorkspaceIdentity(lab, {
      ...readWorkspaceIdentity(lab),
      formatVersion: WORKSPACE_FORMAT_VERSION,
      id: "01LAB",
      settingsVersion: 2,
    });
    updateRegistry(mocks.userDataDir, (registry) => ({
      ...registry,
      workspaces: [
        ...registry.workspaces,
        { id: "lab", path: lab, workspaceId: "01LAB" },
      ],
    }));
    await placedAt(path.join(home, "Documents", "Instrument"));
    const moved = path.join(home, "Lab moved");
    fs.renameSync(lab, moved);

    expect(await open(moved)).toEqual({ outcome: "relaunching" });
    expect(readRegistry(mocks.userDataDir)).toMatchObject({
      active: "lab",
    });
    expect(
      readRegistry(mocks.userDataDir).workspaces.find(
        (entry) => entry.id === "lab",
      ),
    ).toMatchObject({ path: moved, workspaceId: "01LAB" });
  });

  it("answers setup's folder step in the workspace it opens from setup", async () => {
    await placedAt(path.join(home, "Documents", "Instrument"));
    const other = path.join(home, "Other");
    writeWorkspaceIdentity(other, readWorkspaceIdentity(other));
    mocks.setupUp = true;
    expect(await open(other)).toEqual({ outcome: "relaunching" });
    expect(mocks.answerSetupIn).toHaveBeenCalledWith(
      workspaceMachineDirOf(mocks.userDataDir, "other"),
    );
  });

  it("answers a folder holding no Instrument folder", async () => {
    await placedAt(path.join(home, "Documents", "Instrument"));
    const plain = path.join(home, "Plain");
    fs.mkdirSync(plain);
    expect(await open(plain)).toEqual({ outcome: "not-a-workspace" });
  });
});

describe("workspaces.remove", () => {
  it("ends the workspace's session only once the Trash has taken its folder", async () => {
    await place({
      create: true,
      path: path.join(home, "Documents", "Instrument"),
    });
    const { createWorkspace, keysDirOf } =
      await import("../../lib/workspace-management");
    const made = createWorkspace({
      color: "blue",
      copySignInsFrom: null,
      developerMode: false,
      name: "Lab",
      userDataDir: mocks.userDataDir,
    });
    mocks.tokens = {
      [String(keysDirOf(mocks.userDataDir, made))]: {
        "https://api.example": "token",
      },
    };
    const { shell } = await import("electron");
    // oxlint-disable-next-line no-restricted-properties -- the stand-in for it
    shell.trashItem = (at) => fs.promises.rm(at, { recursive: true });
    const remove = () =>
      call(route.workspaces.remove, { path: made.path }, { context });
    const ids = () =>
      readRegistry(mocks.userDataDir).workspaces.map((entry) => entry.id);

    mocks.trashAndLocate.mockRejectedValueOnce(new Error("refused"));
    await expect(remove()).rejects.toThrow("refused");
    expect(mocks.revokeSession).not.toHaveBeenCalled();
    expect(ids()).toEqual(["default", made.id]);

    mocks.trashAndLocate.mockImplementation((at) =>
      fs.promises.rm(at, { recursive: true }),
    );
    await remove();
    expect(mocks.revokeSession).toHaveBeenCalledExactlyOnceWith(
      "token",
      "https://api.example",
    );
    expect(ids()).toEqual(["default"]);
  });

  it("takes a workspace whose .instrument folder is gone off the list", async () => {
    expect(
      await place({
        create: true,
        path: path.join(home, "Documents", "Instrument"),
      }),
    ).toEqual({ kind: "placed" });
    const other = path.join(home, "Other");
    writeWorkspaceIdentity(other, {
      ...readWorkspaceIdentity(other),
      formatVersion: WORKSPACE_FORMAT_VERSION,
      id: "01OTHER",
      settingsVersion: 2,
    });
    await call(route.workspaces.open, { path: other }, { context });
    fs.rmSync(path.join(other, ".instrument"), { recursive: true });
    // As the Trash does, which refuses a path that is not there.
    mocks.trashAndLocate.mockImplementation((at) =>
      fs.promises.rm(at, { recursive: true }),
    );

    await call(route.workspaces.remove, { path: other }, { context });

    expect(
      readRegistry(mocks.userDataDir).workspaces.map(({ id }) => id),
    ).toEqual(["default"]);
  });
});

describe("workspaces.checkPick", () => {
  it("reads a picked folder's record off the main thread, waiting for a download rather than holding the window up", async () => {
    // An Instrument folder another Mac made, whose record is still downloading.
    const dir = path.join(home, "Instrument");
    const record = path.join(dir, ".instrument", "workspace.json");
    fs.mkdirSync(path.dirname(record), { recursive: true });
    fs.writeFileSync(record, JSON.stringify({ name: "Instrument" }));
    const readFile = fs.promises.readFile.bind(fs.promises);
    let download: () => void = () => undefined;
    const downloaded = new Promise<void>((resolve) => {
      download = resolve;
    });
    vi.spyOn(fs.promises, "readFile").mockImplementation(
      async (file, options) => {
        if (file === record) {
          await downloaded;
        }
        return readFile(file, options);
      },
    );
    const readFileSync = vi.spyOn(fs, "readFileSync");

    const checked = call(
      route.workspaces.checkPick,
      { path: dir },
      { context },
    );
    await new Promise((resolve) => setImmediate(resolve));
    // A read on the main thread would have taken the record already.
    expect(readFileSync.mock.calls.some(([file]) => file === record)).toBe(
      false,
    );
    download();
    expect((await checked).folder).toMatchObject({
      path: dir,
      verdict: { kind: "workspace" },
    });
    vi.restoreAllMocks();
  });
});
