import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startLiveProcess } from "../../tests/live-process";
import { createHistoryStore } from "../browser-view/history-store";
import { registerAppStoredPaths } from "./app-stored-paths";
import {
  claimUnplacedMachineDir,
  defaultWorkspacePath,
  localRecordsLayout,
  machineDirOwnedBy,
  markWorkspaceOpen,
  openElsewhereBy,
  readRegistry,
  readWorkspaceIdentity,
  registerWorkspaceFolder,
  releaseOpenMark,
  resolveWorkspace,
  settleWorkspace,
  unchosenOutputFolder,
  updateRegistry,
  workspaceMachineDirOf,
  writeWorkspaceIdentity,
} from "@instrument-org/workspace/launch";

let userDataDir: string;

beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "workspaces-"));
});

afterEach(() => {
  fs.rmSync(userDataDir, { force: true, recursive: true });
});

function registerWorkspace(id: string) {
  const dir = path.join(userDataDir, "workspaces", id);
  fs.mkdirSync(dir, { recursive: true });
  updateRegistry(userDataDir, (registry) => ({
    ...registry,
    workspaces: [...registry.workspaces, { id, path: dir }],
  }));
  return dir;
}

describe("resolveWorkspace", () => {
  it("opens the default workspace when there is no registry", () => {
    const { problems, workspace } = resolveWorkspace({
      now: 1,
      pin: undefined,
      userDataDir,
    });
    expect(problems).toEqual([]);
    expect(workspace).toEqual({
      id: "default",
      isDefault: true,
      path: defaultWorkspacePath(userDataDir),
      pinned: false,
    });
    expect(readRegistry(userDataDir)).toEqual({
      active: "default",
      workspaces: [
        {
          id: "default",
          lastOpenedAt: 1,
          path: defaultWorkspacePath(userDataDir),
        },
      ],
    });
  });

  it("opens the default workspace when the registry is not JSON", () => {
    fs.writeFileSync(path.join(userDataDir, "workspaces.json"), "{not json");
    expect(resolveWorkspace({ pin: undefined, userDataDir }).workspace.id).toBe(
      "default",
    );
  });

  it("opens the active workspace", () => {
    const dir = registerWorkspace("byok");
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      active: "byok",
    }));
    expect(resolveWorkspace({ pin: undefined, userDataDir }).workspace).toEqual(
      { id: "byok", isDefault: false, path: dir, pinned: false },
    );
  });

  it("falls back to the default workspace when the active one's folder is gone", () => {
    const dir = registerWorkspace("byok");
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      active: "byok",
    }));
    fs.rmSync(dir, { recursive: true });

    const { problems, workspace } = resolveWorkspace({
      pin: undefined,
      userDataDir,
    });
    expect(workspace.id).toBe("default");
    expect(problems).toHaveLength(1);
    expect(readRegistry(userDataDir).active).toBe("default");
  });

  it("lets a pin by id win over active without moving active", () => {
    registerWorkspace("byok");
    registerWorkspace("chatgpt");
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      active: "byok",
    }));

    const { workspace } = resolveWorkspace({ pin: "chatgpt", userDataDir });
    expect(workspace).toMatchObject({ id: "chatgpt", pinned: true });
    expect(readRegistry(userDataDir).active).toBe("byok");
  });

  it("registers a pinned path nobody registered yet", () => {
    const dir = path.join(userDataDir, "elsewhere", "Clean Room");
    const { workspace } = resolveWorkspace({
      now: 5,
      pin: dir,
      userDataDir,
    });
    expect(workspace).toEqual({
      id: "clean-room",
      isDefault: false,
      path: dir,
      pinned: true,
    });
    expect(fs.existsSync(dir)).toBe(true);
    expect(readRegistry(userDataDir).workspaces).toContainEqual({
      id: "clean-room",
      lastOpenedAt: 5,
      path: dir,
    });
  });

  it("falls back for a pin naming no registered workspace", () => {
    const { problems, workspace } = resolveWorkspace({
      pin: "missing",
      userDataDir,
    });
    expect(workspace).toMatchObject({ id: "default", pinned: false });
    expect(problems).toHaveLength(1);
  });

  it("keeps another writer's entry when it records its own", () => {
    registerWorkspace("byok");
    resolveWorkspace({ pin: undefined, userDataDir });
    expect(
      readRegistry(userDataDir).workspaces.map((entry) => entry.id),
    ).toEqual(["default", "byok"]);
  });
});

describe("the registry on disk", () => {
  it("stores paths inside userData relative to it, so a copy opens its own", () => {
    registerWorkspace("byok");
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      active: "byok",
    }));
    const stored: unknown = JSON.parse(
      fs.readFileSync(path.join(userDataDir, "workspaces.json"), "utf8"),
    );
    expect(stored).toHaveProperty("workspaces", [
      { id: "default", path: "workspace" },
      { id: "byok", path: path.join("workspaces", "byok") },
    ]);

    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "workspaces-copy-"));
    fs.cpSync(userDataDir, copy, { recursive: true });
    try {
      expect(
        resolveWorkspace({ pin: undefined, userDataDir: copy }).workspace.path,
      ).toBe(path.join(copy, "workspaces", "byok"));
    } finally {
      fs.rmSync(copy, { force: true, recursive: true });
    }
  });

  it("drops one damaged entry and keeps the rest of the list", () => {
    registerWorkspace("byok");
    const file = path.join(userDataDir, "workspaces.json");
    const stored = JSON.parse(fs.readFileSync(file, "utf8")) as {
      workspaces: unknown[];
    };
    stored.workspaces.push({ id: "broken", path: "" });
    fs.writeFileSync(file, JSON.stringify(stored));
    expect(
      readRegistry(userDataDir).workspaces.map((entry) => entry.id),
    ).toEqual(["default", "byok"]);
  });

  it("keeps an unreadable registry beside the one it writes", () => {
    fs.writeFileSync(path.join(userDataDir, "workspaces.json"), "{not json");
    resolveWorkspace({ pin: undefined, userDataDir });
    expect(
      fs
        .readdirSync(userDataDir)
        .some((name) => name.startsWith("workspaces.json.unreadable-")),
    ).toBe(true);
  });

  it("opens the default workspace when the registry cannot be written", () => {
    const blocked = path.join(userDataDir, "blocked");
    fs.writeFileSync(blocked, "a file where the userData folder would be");
    const { problems, workspace } = resolveWorkspace({
      pin: undefined,
      userDataDir: blocked,
    });
    expect(workspace.id).toBe("default");
    expect(problems).toHaveLength(1);
  });
});

describe("workspace ids", () => {
  const readJsonFile = (file: string): unknown =>
    JSON.parse(fs.readFileSync(file, "utf8"));

  function openDefault(newId: () => string) {
    const { workspace } = resolveWorkspace({ pin: undefined, userDataDir });
    return settleWorkspace({ newId, userDataDir, workspace });
  }

  it("names the machine folder by the local id, and mints the workspace's own id once", () => {
    const machineDir = openDefault(() => "01FIRST");

    expect(machineDir).toBe(workspaceMachineDirOf(userDataDir, "default"));
    expect(readWorkspaceIdentity(defaultWorkspacePath(userDataDir)).id).toBe(
      "01FIRST",
    );
    expect(readRegistry(userDataDir).workspaces).toMatchObject([
      { id: "default", workspaceId: "01FIRST" },
    ]);
    expect(readJsonFile(path.join(machineDir, "owner.json"))).toEqual({
      workspaceId: "01FIRST",
    });

    expect(openDefault(() => "01SECOND")).toBe(machineDir);
    expect(readWorkspaceIdentity(defaultWorkspacePath(userDataDir)).id).toBe(
      "01FIRST",
    );
  });

  it("keeps the id through a boot's registry update", () => {
    openDefault(() => "01FIRST");
    resolveWorkspace({ pin: undefined, userDataDir });
    expect(readRegistry(userDataDir).workspaces).toMatchObject([
      { id: "default", workspaceId: "01FIRST" },
    ]);
  });

  it("takes the id back from the registry when the workspace's own record lost it", () => {
    const machineDir = openDefault(() => "01FIRST");
    const dir = defaultWorkspacePath(userDataDir);
    writeWorkspaceIdentity(dir, {
      ...readWorkspaceIdentity(dir),
      id: undefined,
    });

    expect(openDefault(() => "01OTHER")).toBe(machineDir);
    expect(readWorkspaceIdentity(dir).id).toBe("01FIRST");
  });

  it("never writes over a record it couldn't read", () => {
    openDefault(() => "01FIRST");
    const dir = defaultWorkspacePath(userDataDir);
    writeWorkspaceIdentity(dir, {
      ...readWorkspaceIdentity(dir),
      name: "Mine",
    });
    const file = path.join(workspaceLayout(dir).dataDir, "workspace.json");
    const readFileSync = fs.readFileSync;
    const held = vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
      if (args[0] === file) {
        throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
      }
      return readFileSync(...args);
    });

    expect(() => openDefault(() => "01OTHER")).toThrow("resource busy");
    held.mockRestore();
    expect(readWorkspaceIdentity(dir)).toMatchObject({
      id: "01FIRST",
      name: "Mine",
    });
  });

  it("keeps a damaged record beside the one it writes", () => {
    const dir = defaultWorkspacePath(userDataDir);
    const { dataDir } = workspaceLayout(dir);
    fs.mkdirSync(dataDir, { recursive: true });
    const damaged = '{ "name": "Mine", "formatVersion": 9';
    fs.writeFileSync(path.join(dataDir, "workspace.json"), damaged);
    openDefault(() => "01MINTED");
    const kept = fs
      .readdirSync(dataDir)
      .filter((name) => name.startsWith("workspace.json.unreadable-"));
    expect(
      kept.map((name) => fs.readFileSync(path.join(dataDir, name), "utf8")),
    ).toEqual([damaged]);
    expect(readWorkspaceIdentity(dir).id).toBe("01MINTED");
  });

  it("reads an id that could name a folder elsewhere as none", () => {
    const dir = defaultWorkspacePath(userDataDir);
    fs.mkdirSync(workspaceLayout(dir).dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(workspaceLayout(dir).dataDir, "workspace.json"),
      JSON.stringify({ id: "../../elsewhere", name: "Mine" }),
    );
    expect(readWorkspaceIdentity(dir).id).toBeUndefined();
    openDefault(() => "01MINTED");
    expect(readWorkspaceIdentity(dir)).toMatchObject({
      id: "01MINTED",
      name: "Mine",
    });
  });

  it("keeps a field a newer build wrote when it writes the record back", () => {
    const dir = defaultWorkspacePath(userDataDir);
    fs.mkdirSync(workspaceLayout(dir).dataDir, { recursive: true });
    const file = path.join(workspaceLayout(dir).dataDir, "workspace.json");
    fs.writeFileSync(file, JSON.stringify({ name: "Mine", syncedAs: "x" }));

    openDefault(() => "01MINTED");

    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({
      id: "01MINTED",
      name: "Mine",
      syncedAs: "x",
    });
  });

  it("gives a copy of a registered workspace an id of its own", () => {
    const original = registerWorkspace("original");
    settleWorkspace({
      newId: () => "01ORIGINAL",
      userDataDir,
      workspace: { id: "original", path: original },
    });
    const copy = path.join(userDataDir, "elsewhere", "copy");
    fs.cpSync(original, copy, { recursive: true });
    const { workspace } = resolveWorkspace({ pin: copy, userDataDir });

    const machineDir = settleWorkspace({
      newId: () => "01COPY",
      userDataDir,
      workspace,
    });

    expect(readWorkspaceIdentity(copy).id).toBe("01COPY");
    expect(readWorkspaceIdentity(original).id).toBe("01ORIGINAL");
    expect(machineDir).toBe(workspaceMachineDirOf(userDataDir, "copy"));
  });

  it("keeps the local id and machine folder of a workspace whose folder moved", () => {
    const before = path.join(userDataDir, "elsewhere", "before");
    const first = resolveWorkspace({ pin: before, userDataDir }).workspace;
    const machineDir = settleWorkspace({
      newId: () => "01WANDERER",
      userDataDir,
      workspace: first,
    });
    const after = path.join(userDataDir, "elsewhere", "after");
    fs.renameSync(before, after);

    const second = resolveWorkspace({ pin: after, userDataDir }).workspace;

    expect(second.id).toBe(first.id);
    expect(settleWorkspace({ userDataDir, workspace: second })).toBe(
      machineDir,
    );
    expect(readRegistry(userDataDir).workspaces).toMatchObject([
      { id: "default" },
      { id: first.id, path: after, workspaceId: "01WANDERER" },
    ]);
  });

  it("sets aside a machine folder another workspace left under the same local id", () => {
    const machineDir = openDefault(() => "01GONE");
    fs.writeFileSync(path.join(machineDir, "keys.enc"), "the gone one's");
    // That workspace went, outside the app, and a new one took its place.
    fs.rmSync(defaultWorkspacePath(userDataDir), { recursive: true });
    fs.rmSync(path.join(userDataDir, "workspaces.json"));

    expect(openDefault(() => "01NEW")).toBe(machineDir);

    expect(fs.readdirSync(machineDir)).toEqual(["owner.json"]);
    expect(
      fs.readFileSync(`${machineDir}.01GONE${path.sep}keys.enc`, "utf8"),
    ).toBe("the gone one's");
  });

  describe("when a sync service replaces workspace.json with another computer's", () => {
    const device = "dev_AAAAAAAA";
    const deviceFile = (devicesDir: string) =>
      path.join(devicesDir, device, "device.json");
    const inFolder = () =>
      deviceFile(workspaceLayout(defaultWorkspacePath(userDataDir)).devicesDir);
    /** The device's file as one launch wrote it: no two have the same `seenAt`. */
    const written = (seenAt: string) =>
      JSON.stringify({ name: "Test computer", platform: "win32", seenAt });
    const put = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };

    /** The default workspace used here as 01HERE, then its id replaced with 01THERE. */
    function usedThenReplaced() {
      const machineDir = openDefault(() => "01HERE");
      fs.writeFileSync(path.join(machineDir, "keys.enc"), "mine");
      put(
        path.join(userDataDir, "machine-state.json"),
        JSON.stringify({ deviceId: device }),
      );
      const text = written("2026-01-01T09:00:00.123Z");
      put(deviceFile(localRecordsLayout(machineDir).devicesDir), text);
      put(inFolder(), text);
      const dir = defaultWorkspacePath(userDataDir);
      writeWorkspaceIdentity(dir, {
        ...readWorkspaceIdentity(dir),
        id: "01THERE",
      });
      return machineDir;
    }

    /** Opens the default workspace, and answers what it logged. */
    function openLogged() {
      const lines: string[] = [];
      const { workspace } = resolveWorkspace({ pin: undefined, userDataDir });
      settleWorkspace({
        log: (line) => lines.push(line),
        newId: () => "01COPY",
        userDataDir,
        workspace,
      });
      return lines;
    }

    const machineFolders = () =>
      fs.readdirSync(path.join(userDataDir, "machine")).sort();

    it("keeps the machine folder and gives it the new id, there and back", () => {
      const machineDir = usedThenReplaced();

      expect(openLogged()).toEqual([
        "Workspace default: its id changed from 01HERE to 01THERE; kept its machine folder",
      ]);

      expect(fs.readFileSync(path.join(machineDir, "keys.enc"), "utf8")).toBe(
        "mine",
      );
      expect(readJsonFile(path.join(machineDir, "owner.json"))).toEqual({
        workspaceId: "01THERE",
      });
      expect(readRegistry(userDataDir).workspaces).toMatchObject([
        { id: "default", workspaceId: "01THERE" },
      ]);
      expect(openLogged()).toEqual([]);

      const dir = defaultWorkspacePath(userDataDir);
      writeWorkspaceIdentity(dir, {
        ...readWorkspaceIdentity(dir),
        id: "01HERE",
      });
      expect(openLogged()).toHaveLength(1);
      expect(machineFolders()).toEqual(["default"]);
    });

    it.each([
      [
        "another workspace this install has opened is at the path",
        () => {
          put(inFolder(), written("2026-01-01T09:00:00.124Z"));
        },
        "the workspace folder's device.json is not the one written here",
      ],
      [
        "this install's file is not in the folder yet",
        () => {
          fs.rmSync(path.dirname(inFolder()), { recursive: true });
        },
        "could not be read (Error: ENOENT",
      ],
      [
        "the install has a new device id",
        () => {
          put(
            path.join(userDataDir, "machine-state.json"),
            JSON.stringify({ deviceId: "dev_BBBBBBBB" }),
          );
        },
        "the machine folder has no device.json to compare",
      ],
      [
        "both files are from a build that wrote no time in them",
        () => {
          const text = JSON.stringify({ name: "Test computer" });
          const machineDir = workspaceMachineDirOf(userDataDir, "default");
          put(deviceFile(localRecordsLayout(machineDir).devicesDir), text);
          put(inFolder(), text);
        },
        "the machine folder has no device.json to compare",
      ],
      [
        "the registry was lost",
        () => {
          fs.rmSync(path.join(userDataDir, "workspaces.json"));
        },
        "the registry does not have that id for it",
      ],
      [
        "it is a copy of a workspace still where it was",
        () => {
          const original = registerWorkspace("original");
          settleWorkspace({
            newId: () => "01THERE",
            userDataDir,
            workspace: { id: "original", path: original },
          });
        },
        "it is a copy of another workspace on this computer",
      ],
    ])("sets the machine folder aside when %s", (_when, change, why) => {
      const machineDir = usedThenReplaced();
      change();

      const lines = openLogged();

      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(
        "set its machine folder aside as default.01HERE",
      );
      expect(lines[0]).toContain(why);
      expect(fs.readdirSync(machineDir)).toEqual(["owner.json"]);
      expect(
        fs.readFileSync(path.join(`${machineDir}.01HERE`, "keys.enc"), "utf8"),
      ).toBe("mine");
    });

    it("does not read a file the cloud service keeps by name only", () => {
      usedThenReplaced();
      const file = inFolder();
      const statSync = fs.statSync;
      vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
      vi.spyOn(fs, "statSync").mockImplementation(((
        ...args: Parameters<typeof fs.statSync>
      ) => {
        const stats = statSync(...args);
        return args[0] === file ? Object.assign(stats!, { blocks: 0 }) : stats;
      }) as typeof fs.statSync);
      const read = vi.spyOn(fs, "readFileSync");

      const lines = openLogged();
      const readFiles = read.mock.calls.map(([at]) => at);
      vi.restoreAllMocks();

      expect(lines[0]).toContain("is still in the cloud");
      expect(readFiles).not.toContain(file);
    });
  });

  it("sets aside what an unregistered workspace left when nothing is registered, and says so", () => {
    const machineDir = openDefault(() => "01GONE");
    fs.rmSync(path.join(userDataDir, "workspaces.json"));
    const lines: string[] = [];

    expect(
      claimUnplacedMachineDir(userDataDir, (line) => lines.push(line)),
    ).toBe(machineDir);

    expect(fs.readdirSync(machineDir)).toEqual([]);
    expect(lines).toEqual([
      "Workspace default: set its machine folder aside as default.01GONE, since no workspace is registered yet",
    ]);
  });

  it("keeps a copied application-data folder's machine data its own", () => {
    const machineDir = openDefault(() => "01ORIGINAL");
    fs.writeFileSync(path.join(machineDir, "keys.enc"), "mine");
    const clone = `${userDataDir}-clone`;
    fs.cpSync(userDataDir, clone, { recursive: true });
    try {
      const { workspace } = resolveWorkspace({
        pin: undefined,
        userDataDir: clone,
      });
      const cloned = settleWorkspace({
        newId: () => "01CLONE",
        userDataDir: clone,
        workspace,
      });
      expect(cloned).toBe(workspaceMachineDirOf(clone, "default"));
      expect(fs.readFileSync(path.join(cloned, "keys.enc"), "utf8")).toBe(
        "mine",
      );
      expect(machineDirOwnedBy(clone, workspace)).toBe(cloned);
    } finally {
      fs.rmSync(clone, { force: true, recursive: true });
    }
  });
});

describe("registerWorkspaceFolder", () => {
  const identity = (id: string) => ({
    color: "gray" as const,
    createdBy: { kind: "person" as const },
    formatVersion: 1,
    id,
    name: "Lab",
    settingsVersion: 2,
  });

  it("answers nothing for a folder holding no workspace", () => {
    const dir = path.join(userDataDir, "elsewhere", "Empty");
    fs.mkdirSync(dir, { recursive: true });
    expect(registerWorkspaceFolder({ dir, userDataDir })).toBeUndefined();
  });

  it("answers nothing for a folder whose .instrument is a link to a workspace's", () => {
    const real = path.join(userDataDir, "elsewhere", "Lab");
    writeWorkspaceIdentity(real, identity("01K000000000000000000000LAB"));
    const dir = path.join(userDataDir, "elsewhere", "Linked");
    fs.mkdirSync(dir, { recursive: true });
    fs.symlinkSync(
      path.join(real, ".instrument"),
      path.join(dir, ".instrument"),
    );

    expect(registerWorkspaceFolder({ dir, userDataDir })).toBeUndefined();
    expect(
      readRegistry(userDataDir).workspaces.map((entry) => entry.id),
    ).toEqual(["default"]);
  });

  it("adds a new workspace without opening it", () => {
    const dir = path.join(userDataDir, "elsewhere", "Lab");
    writeWorkspaceIdentity(dir, identity("01K000000000000000000000LAB"));
    expect(registerWorkspaceFolder({ dir, userDataDir })).toEqual({
      id: "lab",
    });
    expect(registerWorkspaceFolder({ dir, userDataDir })).toEqual({
      id: "lab",
    });
    expect(readRegistry(userDataDir)).toMatchObject({
      workspaces: [{ id: "default" }, { id: "lab", path: dir }],
    });
    expect(readRegistry(userDataDir).active).toBeUndefined();
  });

  it("points a workspace whose folder is gone at where it was found, and writes its stored paths there", () => {
    const gone = path.join(userDataDir, "elsewhere", "Old");
    const found = path.join(userDataDir, "elsewhere", "Found");
    fs.mkdirSync(path.join(found, "Notes"), { recursive: true });
    fs.mkdirSync(workspaceMachineDirOf(userDataDir, "old"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(workspaceMachineDirOf(userDataDir, "old"), "permissions.json"),
      JSON.stringify({
        folders: [
          {
            addedAt: "2026-10-01T00:00:00.000Z",
            level: "allow",
            path: path.join(gone, "Notes"),
          },
        ],
      }),
    );
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      workspaces: [
        ...registry.workspaces,
        { id: "old", path: gone, workspaceId: "01K000000000000000000000OLD" },
      ],
    }));
    writeWorkspaceIdentity(found, identity("01K000000000000000000000OLD"));

    expect(registerWorkspaceFolder({ dir: found, userDataDir })).toEqual({
      id: "old",
    });
    expect(
      readRegistry(userDataDir).workspaces.find((entry) => entry.id === "old")
        ?.path,
    ).toBe(found);
    // Every path the app stored into the folder that is gone now says where
    // the folder it was found at is (`rewriteStoredPaths`).
    expect(
      JSON.parse(
        fs.readFileSync(
          path.join(
            workspaceMachineDirOf(userDataDir, "old"),
            "permissions.json",
          ),
          "utf8",
        ),
      ),
    ).toMatchObject({ folders: [{ path: path.join(found, "Notes") }] });
  });

  it("writes the Files tabs and recent files of a workspace moved by hand where it was found", () => {
    registerAppStoredPaths();
    const gone = path.join(userDataDir, "elsewhere", "Old");
    const found = path.join(userDataDir, "elsewhere", "Found");
    fs.mkdirSync(path.join(found, "Notes"), { recursive: true });
    const machineDir = workspaceMachineDirOf(userDataDir, "old");
    const windowDir = path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.window);
    fs.mkdirSync(windowDir, { recursive: true });
    fs.writeFileSync(
      path.join(windowDir, "layout.json"),
      JSON.stringify({
        "window-tabs.v9": {
          tabs: [
            {
              href: `/files?path=&root=${encodeURIComponent(path.join(gone, "Notes"))}`,
            },
          ],
        },
      }),
    );
    const historyFile = path.join(
      machineDir,
      WORKSPACE_MACHINE_ENTRIES.browser,
      "history.db",
    );
    const history = createHistoryStore(historyFile);
    history.addFileOpen({
      at: 1,
      path: path.join(gone, "Notes", "a.md"),
      via: "tab",
    });
    history.close();
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      workspaces: [
        ...registry.workspaces,
        { id: "old", path: gone, workspaceId: "01K000000000000000000000OLD" },
      ],
    }));
    writeWorkspaceIdentity(found, identity("01K000000000000000000000OLD"));

    registerWorkspaceFolder({ dir: found, userDataDir });

    expect(
      fs.readFileSync(path.join(windowDir, "layout.json"), "utf8"),
    ).toContain(encodeURIComponent(path.join(found, "Notes")));
    const after = createHistoryStore(historyFile);
    const recents = after.openedFiles(10).map((file) => file.path);
    after.close();
    expect(recents).toEqual([path.join(found, "Notes", "a.md")]);
  });
});

describe("a registry lock another process made", () => {
  const lockFile = () => path.join(userDataDir, "workspaces.json.lock");

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("takes over one whose process has ended without waiting for it to age", () => {
    fs.writeFileSync(lockFile(), "999999");
    updateRegistry(userDataDir, (registry) => {
      // This process's own while it writes.
      expect(fs.readFileSync(lockFile(), "utf8")).toBe(process.pid.toString());
      return registry;
    });
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  it("waits out a running copy of the app, however old its lock", () => {
    const other = startLiveProcess();
    try {
      fs.writeFileSync(lockFile(), other.pid.toString());
      const old = new Date(Date.now() - 60_000);
      fs.utimesSync(lockFile(), old, old);
      let clock = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => (clock += 100));
      // The other one finishes past what an unmade lock is waited for.
      const finishesAt = clock + 5000;
      const wait = vi.spyOn(Atomics, "wait").mockImplementation(() => {
        if (clock > finishesAt) {
          fs.rmSync(lockFile(), { force: true });
        }
        return "timed-out";
      });
      updateRegistry(userDataDir, (registry) => {
        expect(clock).toBeGreaterThan(finishesAt);
        expect(fs.readFileSync(lockFile(), "utf8")).toBe(
          process.pid.toString(),
        );
        return registry;
      });
      expect(wait).toHaveBeenCalled();
    } finally {
      other.stop();
    }
  });
});

// A folder's mode keeps nothing from root, and means nothing on Windows.
describe.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "the registry lock",
  () => {
    afterEach(() => {
      vi.restoreAllMocks();
      fs.chmodSync(userDataDir, 0o755);
    });

    it("stops trying for a lock it can't make once the wait is over", () => {
      fs.chmodSync(userDataDir, 0o555);
      let clock = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
      const write = fs.writeFileSync.bind(fs);
      let tries = 0;
      vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
        // Lets a loop that never stops out, so it fails here and not by
        // holding the run.
        if (String(file).endsWith(".lock") && ++tries === 5000) {
          fs.chmodSync(userDataDir, 0o755);
        }
        write(file, ...rest);
      });

      try {
        updateRegistry(userDataDir, (registry) => registry);
      } catch {
        // The registry can't be written there either.
      }

      expect(tries).toBeLessThan(10);
    });
  },
);

describe("open marks", () => {
  // The machine folder a workspace is marked open in.
  const markDir = () => workspaceMachineDirOf(userDataDir, "default");

  it("leaves a live process's mark alone", () => {
    const other = startLiveProcess();
    try {
      fs.mkdirSync(markDir(), { recursive: true });
      const mark = path.join(markDir(), "open.pid");
      fs.writeFileSync(mark, other.pid.toString());
      markWorkspaceOpen(markDir());
      expect(fs.readFileSync(mark, "utf8")).toBe(other.pid.toString());
    } finally {
      other.stop();
    }
  });

  it("reports no other process for this one's own mark, or after release", () => {
    markWorkspaceOpen(markDir());
    expect(openElsewhereBy(markDir())).toBeNull();
    releaseOpenMark(markDir());
    expect(fs.existsSync(path.join(markDir(), "open.pid"))).toBe(false);
  });

  it("treats a pid that is not running as closed", () => {
    fs.mkdirSync(markDir(), { recursive: true });
    fs.writeFileSync(path.join(markDir(), "open.pid"), "999999");
    expect(openElsewhereBy(markDir())).toBeNull();
  });

  it("reports a live process holding the workspace", () => {
    const other = startLiveProcess();
    try {
      fs.mkdirSync(markDir(), { recursive: true });
      fs.writeFileSync(path.join(markDir(), "open.pid"), other.pid.toString());
      expect(openElsewhereBy(markDir())).toBe(other.pid);
    } finally {
      other.stop();
    }
  });

  describe("a live process at the marked pid", () => {
    let child: ChildProcess | undefined;

    afterEach(() => {
      child?.kill();
      child = undefined;
    });

    // This test's own program stands in for the app's.
    it.each([
      {
        args: ["-e", "setTimeout(() => {}, 30_000)"],
        command: process.execPath,
        holds: true,
        label: "this app's program",
      },
      {
        ...(process.platform === "win32"
          ? { args: ["-n", "30", "127.0.0.1"], command: "ping" }
          : { args: ["30"], command: "sleep" }),
        holds: false,
        label: "another program, given the pid after the app's process ended",
      },
    ])("running $label", ({ args, command, holds }) => {
      child = spawn(command, args, { stdio: "ignore" });
      const pid = child.pid;
      if (pid === undefined) {
        throw new Error(`could not start ${command}`);
      }
      fs.mkdirSync(markDir(), { recursive: true });
      fs.writeFileSync(path.join(markDir(), "open.pid"), pid.toString());

      expect(openElsewhereBy(markDir())).toBe(holds ? pid : null);
    });
  });
});

describe("where finished work goes while the workspace is the app's own", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "unchosen-home-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(home, { force: true, recursive: true });
  });

  const inHome = (...names: string[]) => path.join(home, ...names);

  /** What startup settles on a first launch, before anything asks. */
  function plantWorkspace() {
    writeWorkspaceIdentity(defaultWorkspacePath(userDataDir), {
      color: "gray",
      createdBy: { kind: "person" },
      formatVersion: 1,
      name: "Instrument",
      settingsVersion: 2,
    });
  }

  /** What a person leaves behind by using the app: a chat. */
  function plantChat() {
    plantWorkspace();
    fs.mkdirSync(
      path.join(
        workspaceLayout(defaultWorkspacePath(userDataDir)).chatsDir,
        "2026-10-17-a-chat",
      ),
      { recursive: true },
    );
  }

  it("names the Instrument folder in the home folder", () => {
    expect(unchosenOutputFolder(userDataDir)).toBe(inHome("Instrument"));
  });

  // A first launch has no workspace of its own yet, so nothing has been
  // through what macOS asks about Documents, and nothing here looks there.
  it("leaves a first launch's Documents alone, whatever is in it", () => {
    fs.mkdirSync(inHome("Documents", "Instrument"), { recursive: true });

    expect(unchosenOutputFolder(userDataDir)).toBe(inHome("Instrument"));
  });

  // Startup settles the workspace's identity before anything asks where
  // finished work goes, so the identity cannot stand for a computer that has
  // used the app: a first launch has one too.
  it("leaves Documents alone for a workspace startup has only just settled", () => {
    fs.mkdirSync(inHome("Documents", "Instrument"), { recursive: true });
    plantWorkspace();

    expect(unchosenOutputFolder(userDataDir)).toBe(inHome("Instrument"));
  });

  it("keeps the older folder in Documents where a computer has used the app", () => {
    fs.mkdirSync(inHome("Documents", "Instrument"), { recursive: true });
    plantChat();

    expect(unchosenOutputFolder(userDataDir)).toBe(
      inHome("Documents", "Instrument"),
    );
  });

  // The first launch after 1.x asks before the layout migration has made
  // its tasks into chats.
  it("keeps the older folder in Documents where 1.x left a task", () => {
    fs.mkdirSync(inHome("Documents", "Instrument"), { recursive: true });
    plantWorkspace();
    const privateDir = path.join(
      defaultWorkspacePath(userDataDir),
      "tasks",
      "a-task",
      ".instrument",
    );
    fs.mkdirSync(privateDir, { recursive: true });
    fs.writeFileSync(path.join(privateDir, "task.db"), "");

    expect(unchosenOutputFolder(userDataDir)).toBe(
      inHome("Documents", "Instrument"),
    );
  });

  it("leaves the installed app's folder in Documents to it", () => {
    fs.mkdirSync(inHome("Documents", "Instrument"), { recursive: true });
    plantChat();

    expect(unchosenOutputFolder(userDataDir, { kind: "development" })).toBe(
      inHome("Instrument"),
    );
  });

  it("names the home folder for a computer that never made that folder", () => {
    plantChat();

    expect(unchosenOutputFolder(userDataDir)).toBe(inHome("Instrument"));
  });
});

describe("the machine folder's name", () => {
  it("is where a workspace's machine folder is", () => {
    expect(workspaceMachineDirOf(userDataDir, "default")).toBe(
      path.join(userDataDir, "machine", "default"),
    );
  });
});
