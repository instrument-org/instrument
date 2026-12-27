import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { WORKSPACE_LAYOUT_VERSION } from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import childProcess, { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startLiveProcess } from "../../tests/live-process";
import { createHistoryStore } from "../browser-view/history-store";
import { registerAppStoredPaths } from "./app-stored-paths";
import { CURRENT_SETTINGS_VERSION } from "./settings-migration";
import {
  checkFolderPick,
  checkMoveTarget,
  finishPendingMove,
  checkPlace,
  requestWorkspaceMove,
} from "./workspace-move";
import {
  readRegistry,
  readWorkspaceIdentity,
  type ResolvedWorkspace,
  resolveWorkspace,
  registerWorkspaceFolder,
  updateRegistry,
  workspaceMachineDirOf,
  writeWorkspaceIdentity,
  WORKSPACE_FORMAT_VERSION,
} from "@instrument-org/workspace/launch";

const WORKSPACE_ID = "01K0000000000000000000MOVE";

// As the launch does before anything moves.
registerAppStoredPaths();

let root: string;
let userDataDir: string;
let workspace: ResolvedWorkspace;
let picked: string;

/** A settled workspace's identity, as a build that ran every upgrade leaves it. */
function settled(id = WORKSPACE_ID) {
  return {
    color: "gray" as const,
    createdBy: { kind: "person" as const },
    formatVersion: WORKSPACE_FORMAT_VERSION,
    id,
    layoutVersion: WORKSPACE_LAYOUT_VERSION,
    legacyProjectsMigrated: true,
    name: "Default",
    settingsVersion: CURRENT_SETTINGS_VERSION,
  };
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ws-move-")));
  userDataDir = path.join(root, "Application Support", "Instrument");
  ({ workspace } = resolveWorkspace({ pin: undefined, userDataDir }));
  writeWorkspaceIdentity(workspace.path, settled());
  updateRegistry(userDataDir, (registry) => ({
    ...registry,
    workspaces: registry.workspaces.map((entry) => ({
      ...entry,
      workspaceId: WORKSPACE_ID,
    })),
  }));
  const chat = path.join(workspaceLayout(workspace.path).chatsDir, "c1");
  fs.mkdirSync(path.join(chat, "attachments"), { recursive: true });
  fs.writeFileSync(path.join(chat, "attachments", "sent.png"), "png");
  fs.mkdirSync(path.join(workspace.path, "downloads"));
  fs.writeFileSync(path.join(workspace.path, "downloads", "a.zip"), "zip");
  fs.writeFileSync(path.join(workspace.path, ".DS_Store"), "");
  fs.mkdirSync(workspaceMachineDirOf(userDataDir, "default"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(
      workspaceMachineDirOf(userDataDir, "default"),
      "permissions.json",
    ),
    JSON.stringify({
      folders: [
        {
          addedAt: "2026-10-01T00:00:00.000Z",
          level: "allow",
          path: path.join(workspace.path, "downloads"),
        },
      ],
    }),
  );
  picked = path.join(root, "Documents", "Instrument");
  fs.mkdirSync(picked, { recursive: true });
  fs.writeFileSync(path.join(picked, "report.pdf"), "pdf");
});

afterEach(() => {
  fs.rmSync(root, { force: true, recursive: true });
});

/** What's wrong with `target` by where it is, whether or not it is on this computer. */
function placeOf(
  target: string,
  { temporaryDirs }: { temporaryDirs: string[] },
) {
  return checkPlace({
    from: workspace.path,
    id: workspace.id,
    target,
    temporaryDirs,
    userDataDir,
  });
}

function check(target: string, at: ResolvedWorkspace = workspace) {
  return checkMoveTarget({
    target,
    temporaryDirs: [],
    userDataDir,
    workspace: at,
  });
}

describe("checkMoveTarget", () => {
  it("takes a folder with the person's own things in it", () => {
    expect(check(picked)).toEqual({ kind: "movable" });
  });

  it("offers to open a folder that already holds a workspace, never to move into it", () => {
    writeWorkspaceIdentity(picked, {
      ...settled("01K00000000000000000OTHER"),
      name: "Lab",
    });
    expect(check(picked)).toEqual({ kind: "workspace", name: "Lab" });
  });

  it.each([
    [
      "one holding a .instrument that is no workspace's",
      () => {
        fs.mkdirSync(path.join(picked, ".instrument"));
        return picked;
      },
      "taken",
    ],
    [
      "one inside the app's data",
      () => path.join(userDataDir, "elsewhere"),
      "own-data",
    ],
    ["one holding the app's data and the workspace", () => root, "around"],
    ["the workspace's own folder", () => workspace.path, "current"],
    ["the home folder", () => os.homedir(), "home"],
    ["one that is not there", () => path.join(root, "nowhere"), "missing"],
    ["a file", () => path.join(picked, "report.pdf"), "missing"],
    ["a path that is not whole", () => "Documents/Instrument", "not-absolute"],
  ])("refuses %s", (_name, target, reason) => {
    const dir = target();
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    if (reason !== "missing" && reason !== "not-absolute") {
      fs.mkdirSync(dir, { recursive: true });
    }
    // The home folder also offers a folder inside, which the test after
    // covers by itself.
    expect(check(dir)).toMatchObject({ kind: "refused", reason });
  });

  const home = (...names: string[]) => path.join(os.homedir(), ...names);
  it.each<{ name: string; target: string; warning: string }>([
    {
      name: "Documents itself",
      target: home("Documents"),
      warning: "personal",
    },
    {
      name: "Desktop itself",
      target: home("Desktop"),
      warning: "personal",
    },
    {
      name: "Downloads itself",
      target: home("Downloads"),
      warning: "personal",
    },
    {
      name: "a hidden folder in the home folder",
      target: home(".instrument-work"),
      warning: "apps-data",
    },
    { name: "the SSH folder", target: home(".ssh"), warning: "sign-ins" },
    {
      name: "a folder inside a sign-in place",
      target: home(".config", "gh", "Instrument"),
      warning: "sign-ins",
    },
    ...(process.platform === "darwin"
      ? [
          {
            name: "iCloud Drive itself",
            target: home("Library", "Mobile Documents", "com~apple~CloudDocs"),
            warning: "personal",
          },
          {
            name: "a startup folder",
            target: home("Library", "LaunchAgents"),
            warning: "sign-ins",
          },
          {
            name: "the photo library",
            target: home("Pictures", "Photos Library.photoslibrary"),
            warning: "apps-data",
          },
        ]
      : []),
  ])("warns of $name and lets it through", ({ target, warning }) => {
    expect(placeOf(target, { temporaryDirs: [] })).toMatchObject({ warning });
  });

  it("refuses the home folder", () => {
    expect(placeOf(os.homedir(), { temporaryDirs: [] })).toEqual({
      refusal: "home",
    });
  });

  it.each(
    process.platform === "darwin"
      ? [
          ["the apps' data", home("Library"), "apps-data"],
          ["the folder of disks", "/Volumes", "drive"],
          ["the folder of home folders", "/Users", "around-home"],
          ["a system folder", "/usr/local/Instrument", "system"],
        ]
      : process.platform === "linux"
        ? [
            ["the apps' data", home(".config"), "apps-data"],
            ["a disk", "/mnt/usb", "drive"],
            ["the folder of home folders", "/home", "around-home"],
            ["a system folder", "/opt/Instrument", "system"],
          ]
        : [["a system folder", "C:\\Windows\\Instrument", "system"]],
  )("warns of %s and lets it through", (_name, target, warning) => {
    expect(placeOf(target, { temporaryDirs: [] })).toEqual({ warning });
  });

  it("carries the warning into the verdict", () => {
    const around = path.join(root, "Application Support");
    expect(check(around, { ...workspace, path: picked })).toEqual({
      kind: "movable",
      warning: "apps-data",
    });
  });

  it("warns of a temporary folder and one inside it, and takes a folder inside Documents", () => {
    const temporary = path.join(root, "tmp");
    fs.mkdirSync(path.join(temporary, "Instrument"), { recursive: true });
    expect(placeOf(temporary, { temporaryDirs: [temporary] })).toEqual({
      warning: "temporary",
    });
    expect(
      placeOf(path.join(temporary, "Instrument"), {
        temporaryDirs: [temporary],
      }),
    ).toEqual({ warning: "temporary" });
    expect(
      placeOf(path.join(os.homedir(), "Documents", "Instrument"), {
        temporaryDirs: [temporary],
      }),
    ).toEqual({});
  });

  it("refuses a folder whose .instrument is a link, even to a workspace's", () => {
    fs.symlinkSync(
      workspaceLayout(workspace.path).dataDir,
      path.join(picked, ".instrument"),
    );
    expect(check(picked)).toEqual({ kind: "refused", reason: "taken" });
  });

  it("refuses a folder inside a picked workspace's own, or holding it", () => {
    const at = { ...workspace, path: picked };
    fs.mkdirSync(path.join(picked, "sub"));
    expect(check(path.join(picked, "sub"), at)).toEqual({
      kind: "refused",
      reason: "inside",
    });
    expect(check(path.join(root, "Documents"), at)).toEqual({
      kind: "refused",
      reason: "around",
    });
  });

  it("refuses a folder holding or inside another workspace this computer knows", () => {
    const other = path.join(root, "Documents", "Other");
    fs.mkdirSync(path.join(other, "inside"), { recursive: true });
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      workspaces: [...registry.workspaces, { id: "other", path: other }],
    }));
    expect(check(path.join(root, "Documents"))).toEqual({
      kind: "refused",
      reason: "other-workspace",
    });
    expect(check(path.join(other, "inside"))).toEqual({
      kind: "refused",
      reason: "other-workspace",
    });
  });

  it("refuses to move a workspace whose upgrades have not finished, or one pinned", () => {
    writeWorkspaceIdentity(workspace.path, {
      ...settled(),
      layoutVersion: WORKSPACE_LAYOUT_VERSION - 1,
    });
    expect(check(picked)).toEqual({ kind: "refused", reason: "unfinished" });
    expect(check(picked, { ...workspace, pinned: true })).toEqual({
      kind: "refused",
      reason: "pinned",
    });
  });
});

describe("checkFolderPick", () => {
  function pick(dir: string, at: ResolvedWorkspace = workspace) {
    return checkFolderPick({
      name: "Instrument",
      picked: dir,
      temporaryDirs: [],
      userDataDir,
      workspace: at,
    });
  }
  const folderIn = (...names: string[]) => {
    const dir = path.join(root, ...names);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };

  it("makes a folder named Instrument inside an empty folder, asking nothing", () => {
    const empty = folderIn("Work");
    fs.writeFileSync(path.join(empty, ".DS_Store"), "");
    expect(pick(empty)).toEqual({
      folder: {
        contents: "new",
        path: path.join(empty, "Instrument"),
        verdict: { kind: "movable" },
      },
    });
  });

  it("offers the folder itself beside a new one when it has other files", () => {
    const notes = folderIn("Notes");
    fs.writeFileSync(path.join(notes, "plan.md"), "plan");
    expect(pick(notes)).toEqual({
      folder: {
        contents: "new",
        path: path.join(notes, "Instrument"),
        verdict: { kind: "movable" },
      },
      itself: { contents: "files", path: notes, verdict: { kind: "movable" } },
    });
  });

  it("uses the Instrument folder already in the pick, saying it has files", () => {
    expect(pick(path.join(root, "Documents"))).toEqual({
      folder: { contents: "files", path: picked, verdict: { kind: "movable" } },
    });
  });

  it("keeps a pick already named Instrument, whatever its case", () => {
    const named = folderIn("Dropbox", "instrument");
    expect(pick(named)).toEqual({
      folder: { contents: "empty", path: named, verdict: { kind: "movable" } },
    });
  });

  it("keeps a pick that is already an Instrument folder, by any name", () => {
    const lab = folderIn("Lab");
    writeWorkspaceIdentity(lab, {
      ...settled("01K00000000000000000OTHER"),
      name: "Lab",
    });
    expect(pick(lab).folder).toMatchObject({
      path: lab,
      verdict: { kind: "workspace", name: "Lab" },
    });
  });

  it("finds an Instrument folder in the pick to open, never one to move into", () => {
    const inside = folderIn("Dropbox", "Instrument");
    writeWorkspaceIdentity(inside, {
      ...settled("01K00000000000000000OTHER"),
      name: "Lab",
    });
    const found = pick(path.join(root, "Dropbox"));
    expect(found.folder.verdict).toEqual({ kind: "workspace", name: "Lab" });
    expect(found.itself).toBeUndefined();
  });

  it("says the folder around the workspace is where it already is", () => {
    expect(
      pick(path.join(root, "Documents"), { ...workspace, path: picked }).folder
        .verdict,
    ).toEqual({ kind: "refused", reason: "current" });
  });

  it("answers a pick that isn't there with the pick itself", () => {
    const gone = path.join(root, "Gone");
    expect(pick(gone)).toEqual({
      folder: {
        contents: "empty",
        path: gone,
        verdict: { kind: "refused", reason: "missing" },
      },
    });
  });
});

describe("finishPendingMove", () => {
  const machineDir = () => workspaceMachineDirOf(userDataDir, "default");
  const registryFile = () => path.join(userDataDir, "workspaces.json");
  /** The process `holdOpen` marks the workspace open in. */
  let holder: undefined | ReturnType<typeof startLiveProcess>;

  afterEach(() => {
    holder?.stop();
    holder = undefined;
  });

  function finish() {
    return finishPendingMove({
      temporaryDirs: [],
      userDataDir,
      workspace,
    });
  }

  // A folder picked before the 1.x and beta upgrades finished, which the
  // onboarding step can record while they are still running. They run only
  // while the workspace is in the app's own data, so the move waits for them
  // rather than taking the workspace out of their reach.
  it("waits for a launch to finish the upgrades before it moves", () => {
    const from = workspace.path;
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    writeWorkspaceIdentity(from, {
      ...settled(),
      layoutVersion: WORKSPACE_LAYOUT_VERSION - 1,
    });

    const { done, workspace: stayed } = finish();

    expect(stayed.path).toBe(from);
    expect(fs.existsSync(workspaceLayout(from).dataDir)).toBe(true);
    expect(fs.existsSync(workspaceLayout(picked).dataDir)).toBe(false);
    expect(done).toEqual([
      expect.stringContaining("until a launch has finished bringing"),
    ]);
    // The pick is still recorded, so the launch after the upgrades makes it.
    expect(readRegistry(userDataDir).workspaces[0]?.pendingMove).toMatchObject({
      to: picked,
    });

    writeWorkspaceIdentity(from, settled());

    expect(finish().workspace.path).toBe(picked);
  });

  it("moves the records and the person's files, and the entry follows", () => {
    const from = workspace.path;
    requestWorkspaceMove({ target: picked, userDataDir, workspace });

    const { workspace: moved } = finish();

    expect(moved.path).toBe(picked);
    expect(fs.existsSync(from)).toBe(false);
    expect(fs.readdirSync(picked).toSorted()).toEqual([
      ".instrument",
      "downloads",
      "report.pdf",
    ]);
    expect(
      fs.readFileSync(
        path.join(
          workspaceLayout(picked).chatsDir,
          "c1",
          "attachments",
          "sent.png",
        ),
        "utf8",
      ),
    ).toBe("png");
    expect(readWorkspaceIdentity(picked).id).toBe(WORKSPACE_ID);
    const [entry] = readRegistry(userDataDir).workspaces;
    expect(entry).toMatchObject({ id: "default", path: picked });
    expect(entry?.pendingMove).toBeUndefined();
    // Every path the app stored into the old folder now says where it is.
    expect(
      JSON.parse(
        fs.readFileSync(path.join(machineDir(), "permissions.json"), "utf8"),
      ),
    ).toMatchObject({ folders: [{ path: path.join(picked, "downloads") }] });
    // The next launch opens it there, and has nothing to move.
    const again = resolveWorkspace({ pin: undefined, userDataDir });
    expect(again.workspace.path).toBe(picked);
    expect(
      finishPendingMove({
        temporaryDirs: [],
        userDataDir,
        workspace: again.workspace,
      }),
    ).toEqual({ done: [], workspace: again.workspace });
  });

  const windowDir = () =>
    path.join(machineDir(), WORKSPACE_MACHINE_ENTRIES.window);
  const historyFile = () =>
    path.join(machineDir(), WORKSPACE_MACHINE_ENTRIES.browser, "history.db");

  it("writes the window's tabs, a draft's context and the recent files where the folder went", () => {
    const inside = path.join(workspace.path, "downloads");
    // A Files tab the window was left on.
    fs.mkdirSync(windowDir(), { recursive: true });
    fs.writeFileSync(
      path.join(windowDir(), "layout.json"),
      JSON.stringify({
        "window-tabs.v9": {
          tabs: [{ href: `/files?path=&root=${encodeURIComponent(inside)}` }],
        },
      }),
    );
    // A draft carrying a file from the folder.
    fs.mkdirSync(
      path.join(workspace.path, ".instrument", "drafts", "2026-10-16"),
      {
        recursive: true,
      },
    );
    fs.writeFileSync(
      path.join(
        workspace.path,
        ".instrument",
        "drafts",
        "2026-10-16",
        "DRAFT.md",
      ),
      [
        "---",
        'id: "d1"',
        "created: 2026-10-16T00:00:00Z",
        "updated: 2026-10-16T00:00:00Z",
        "context:",
        `  - ${JSON.stringify(path.join(inside, "a.zip"))}`,
        "---",
        "",
        "Have a look at this.\n",
      ].join("\n"),
    );
    // And a file they opened lately.
    const history = createHistoryStore(historyFile());
    history.addFileOpen({
      at: 1,
      path: path.join(inside, "a.zip"),
      via: "tab",
    });
    history.close();
    requestWorkspaceMove({ target: picked, userDataDir, workspace });

    finish();

    const moved = path.join(picked, "downloads");
    // The tab reopens on the folder where it is now.
    expect(
      fs.readFileSync(path.join(windowDir(), "layout.json"), "utf8"),
    ).toContain(encodeURIComponent(moved));
    // The draft still names the file it was given.
    expect(
      fs.readFileSync(
        path.join(picked, ".instrument", "drafts", "2026-10-16", "DRAFT.md"),
        "utf8",
      ),
    ).toContain(JSON.stringify(path.join(moved, "a.zip")));
    // And the recents row still opens it.
    const after = createHistoryStore(historyFile());
    const recents = after.openedFiles(10).map((file) => file.path);
    after.close();
    expect(recents).toEqual([path.join(moved, "a.zip")]);
  });

  it("tidies the old folder after a launch that stopped once the entry moved", () => {
    const from = workspace.path;
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    fs.renameSync(
      workspaceLayout(from).dataDir,
      workspaceLayout(picked).dataDir,
    );
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      workspaces: registry.workspaces.map((entry) => ({
        ...entry,
        path: picked,
      })),
    }));

    const { workspace: moved } = finishPendingMove({
      temporaryDirs: [],
      userDataDir,
      workspace: { ...workspace, path: picked },
    });

    expect(moved.path).toBe(picked);
    expect(fs.existsSync(from)).toBe(false);
    expect(fs.existsSync(path.join(picked, "downloads", "a.zip"))).toBe(true);
    expect(
      readRegistry(userDataDir).workspaces[0]?.pendingMove,
    ).toBeUndefined();
  });

  it.each([
    [
      "another workspace's records",
      () => {
        writeWorkspaceIdentity(picked, settled("01K00000000000000000OTHER"));
      },
    ],
    [
      "a copy of this workspace the move did not make (synced from elsewhere, say)",
      () => {
        fs.cpSync(
          workspaceLayout(workspace.path).dataDir,
          workspaceLayout(picked).dataDir,
          { recursive: true },
        );
        fs.rmSync(path.join(workspaceLayout(picked).chatsDir, "c1"), {
          recursive: true,
        });
      },
    ],
  ])(
    "leaves everything where it was when the folder holds %s",
    (_name, plant) => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      plant();
      const target = listing(workspaceLayout(picked).dataDir);

      const { done, workspace: kept } = finish();

      expect(kept.path).toBe(workspace.path);
      expect(done.join("\n")).toContain("this move did not put there");
      expect(readWorkspaceIdentity(workspace.path).id).toBe(WORKSPACE_ID);
      expect(
        fs.existsSync(
          path.join(
            workspaceLayout(workspace.path).chatsDir,
            "c1",
            "attachments",
            "sent.png",
          ),
        ),
      ).toBe(true);
      expect(listing(workspaceLayout(picked).dataDir)).toEqual(target);
      expect(readRegistry(userDataDir).workspaces[0]).toMatchObject({
        path: workspace.path,
      });
      expect(
        readRegistry(userDataDir).workspaces[0]?.pendingMove,
      ).toBeUndefined();
    },
  );

  it.each([
    [
      "a .instrument linked to the original",
      () => {
        fs.symlinkSync(
          workspaceLayout(workspace.path).dataDir,
          workspaceLayout(picked).dataDir,
        );
      },
      "this move did not put there",
    ],
    [
      "the folder replaced by a link into the app's data",
      () => {
        fs.rmSync(picked, { recursive: true });
        const inside = path.join(userDataDir, "inside");
        fs.mkdirSync(inside);
        fs.symlinkSync(inside, picked);
      },
      "refuses now (own-data)",
    ],
    [
      "the folder replaced by a link to the workspace's own",
      () => {
        fs.rmSync(picked, { recursive: true });
        fs.symlinkSync(workspace.path, picked);
      },
      "refuses now (current)",
    ],
  ])(
    "checks the folder again when it moves, and leaves everything for %s",
    (_name, change, why) => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      change();

      const { done, workspace: kept } = finish();

      expect(kept.path).toBe(workspace.path);
      expect(done.join("\n")).toContain(why);
      expect(
        fs.readFileSync(
          path.join(
            workspaceLayout(workspace.path).chatsDir,
            "c1",
            "attachments",
            "sent.png",
          ),
          "utf8",
        ),
      ).toBe("png");
      expect(readRegistry(userDataDir).workspaces[0]).toMatchObject({
        path: workspace.path,
      });
      expect(
        readRegistry(userDataDir).workspaces[0]?.pendingMove,
      ).toBeUndefined();
    },
  );

  it("waits for a folder that is not there when it moves", () => {
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    fs.rmSync(picked, { recursive: true });

    const { done, workspace: kept } = finish();

    expect(kept.path).toBe(workspace.path);
    expect(done.join("\n")).toContain("not a folder now");
    expect(fs.existsSync(picked)).toBe(false);
    expect(readRegistry(userDataDir).workspaces[0]?.pendingMove).toEqual({
      from: workspace.path,
      to: picked,
    });
  });

  describe("with the old folder on a disk that comes and goes", () => {
    let disk: string;
    let from: string;

    beforeEach(() => {
      disk = path.join(root, "disk");
      from = path.join(disk, "Instrument");
      fs.mkdirSync(disk);
      fs.renameSync(workspace.path, from);
      updateRegistry(userDataDir, (registry) => ({
        ...registry,
        workspaces: registry.workspaces.map((entry) => ({
          ...entry,
          path: from,
        })),
      }));
      requestMove(picked);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const opened = () =>
      resolveWorkspace({ pin: undefined, userDataDir }).workspace;
    const requestMove = (target: string) => {
      requestWorkspaceMove({ target, userDataDir, workspace: opened() });
    };
    const launch = () =>
      finishPendingMove({
        temporaryDirs: [],
        userDataDir,
        workspace: opened(),
      });
    const unplug = () => {
      fs.renameSync(disk, `${disk} away`);
    };
    const plugIn = () => {
      fs.renameSync(`${disk} away`, disk);
    };
    const pendingMove = () =>
      readRegistry(userDataDir).workspaces[0]?.pendingMove;

    /** A launch whose disk drops once the records are at the target. */
    const launchLosingTheDisk = () => {
      failWhen("renameSync", (entry) => entry === path.join(from, "downloads"));
      launch();
      vi.restoreAllMocks();
      unplug();
    };

    /** A launch that copies the records across volumes and then fails `at` a rename. */
    const launchFailingAt = (at: (from: string, to: string) => boolean) => {
      failWhen(
        "renameSync",
        (entry, to) =>
          entry === workspaceLayout(from).dataDir &&
          to === workspaceLayout(picked).dataDir,
        "EXDEV",
      );
      failWhen("renameSync", at);
      launch();
      vi.restoreAllMocks();
      unplug();
    };

    it("waits for the disk, however many launches it is away, then moves the rest", () => {
      launchLosingTheDisk();

      for (let n = 1; n <= 4; n++) {
        const { done, workspace: at } = launch();
        expect(at.path).toBe(picked);
        expect(done.join("\n")).toContain("the next launch tries again");
      }
      plugIn();
      launch();

      expect(fs.existsSync(path.join(picked, "downloads", "a.zip"))).toBe(true);
      expect(fs.existsSync(from)).toBe(false);
      expect(pendingMove()).toBeUndefined();
    });

    it("leaves records still whole on the disk, which may have been used elsewhere meanwhile", () => {
      launchFailingAt((_entry, to) => to.includes(".instrument.moved-"));
      launch();
      plugIn();
      const elsewhere = path.join(workspaceLayout(from).chatsDir, "c2");
      fs.mkdirSync(elsewhere);
      launch();

      expect(fs.existsSync(elsewhere)).toBe(true);
      expect(fs.existsSync(path.join(picked, "downloads", "a.zip"))).toBe(true);
      expect(pendingMove()).toBeUndefined();
    });

    it("moves the rest to the folder picked next, when one is picked during the wait", () => {
      const third = path.join(root, "Desktop", "Instrument");
      fs.mkdirSync(third, { recursive: true });
      launchLosingTheDisk();
      launch();

      requestMove(third);
      expect(launch().workspace.path).toBe(third);
      launch();
      plugIn();
      launch();

      expect(fs.readdirSync(third).toSorted()).toEqual([
        ".instrument",
        "downloads",
        "report.pdf",
      ]);
      expect(fs.existsSync(from)).toBe(false);
      expect(pendingMove()).toBeUndefined();
    });

    describe("and the workspace's folder moved by hand while it is away", () => {
      let found: string;

      beforeEach(() => {
        found = path.join(root, "Desktop", "Instrument");
        fs.mkdirSync(path.dirname(found));
      });

      const pickMoved = () => {
        fs.renameSync(picked, found);
        expect(
          registerWorkspaceFolder({ dir: found, userDataDir }),
        ).toMatchObject({ id: "default" });
      };

      it("moves the rest to the folder it was found in", () => {
        launchLosingTheDisk();
        launch();
        pickMoved();
        launch();
        plugIn();
        launch();

        expect(fs.existsSync(path.join(found, "downloads", "a.zip"))).toBe(
          true,
        );
        expect(fs.existsSync(from)).toBe(false);
        expect(pendingMove()).toBeUndefined();
      });

      it("keeps the records left on the disk, whole or set aside, and opens the ones picked", () => {
        launchFailingAt((_entry, to) => to.includes(".instrument.moved-"));
        pickMoved();
        fs.mkdirSync(path.join(workspaceLayout(found).chatsDir, "c2"));
        plugIn();
        const aside = `${workspaceLayout(from).dataDir}.moved-1-1`;
        fs.mkdirSync(aside);
        // A folder made again where the first move went.
        fs.mkdirSync(picked);
        const { workspace: at } = launch();

        expect(at.path).toBe(found);
        expect(
          fs.readdirSync(workspaceLayout(found).chatsDir).toSorted(),
        ).toEqual(["c1", "c2"]);
        expect(
          fs.existsSync(path.join(workspaceLayout(from).chatsDir, "c1")),
        ).toBe(true);
        expect(fs.existsSync(aside)).toBe(true);
        expect(fs.existsSync(path.join(found, "downloads", "a.zip"))).toBe(
          true,
        );
        expect(pendingMove()).toBeUndefined();
      });

      it("drops a move whose folders are neither the one the workspace is in", () => {
        launchFailingAt((_entry, to) => to.includes(".instrument.moved-"));
        fs.renameSync(picked, found);
        // As a build that kept the move as it was wrote it.
        updateRegistry(userDataDir, (registry) => ({
          ...registry,
          workspaces: registry.workspaces.map((entry) => ({
            ...entry,
            path: found,
          })),
        }));
        plugIn();
        fs.mkdirSync(picked);

        expect(launch().workspace.path).toBe(found);
        expect(pendingMove()).toBeUndefined();
        expect(fs.readdirSync(picked)).toEqual([]);
        expect(fs.readdirSync(from)).toContain(".instrument");
      });
    });

    it("moves on from the target when the disk drops before the entry names it", () => {
      const third = path.join(root, "Desktop", "Instrument");
      fs.mkdirSync(third, { recursive: true });
      launchFailingAt((entry, to) => to === registryFile() && commits(entry));
      expect(launch().workspace.path).toBe(picked);

      requestMove(third);

      expect(launch().workspace.path).toBe(third);
      expect(
        fs.existsSync(path.join(workspaceLayout(third).chatsDir, "c1")),
      ).toBe(true);
    });

    it("has nothing left to wait for once the workspace moves back to the disk", () => {
      launchLosingTheDisk();
      launch();
      plugIn();

      requestMove(from);

      expect(launch().workspace.path).toBe(from);
      expect(pendingMove()).toBeUndefined();
      expect(fs.readdirSync(from)).toEqual(
        expect.arrayContaining([".instrument", "downloads", "report.pdf"]),
      );
    });
  });

  // The folder that holds a Windows drive is the drive itself.
  it.skipIf(process.platform === "win32")(
    "waits for a disk that was the old folder itself",
    () => {
      const from = path.join(
        process.platform === "darwin" ? "/Volumes" : "/mnt",
        path.basename(root),
      );
      updateRegistry(userDataDir, (registry) => ({
        ...registry,
        workspaces: registry.workspaces.map((entry) => ({
          ...entry,
          path: picked,
          pendingMove: { from, to: picked },
        })),
      }));

      finishPendingMove({
        temporaryDirs: [],
        userDataDir,
        workspace: { ...workspace, path: picked },
      });

      expect(
        readRegistry(userDataDir).workspaces[0]?.pendingMove,
      ).toMatchObject({ from, to: picked });
    },
  );

  it("never sets aside records the target reaches as its own", () => {
    const from = workspace.path;
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    // The entry already names the target, which became a link to the
    // original folder before the launch that finishes the move.
    updateRegistry(userDataDir, (registry) => ({
      ...registry,
      workspaces: registry.workspaces.map((entry) => ({
        ...entry,
        path: picked,
      })),
    }));
    fs.rmSync(picked, { recursive: true });
    fs.symlinkSync(from, picked);

    const { done } = finishPendingMove({
      temporaryDirs: [],
      userDataDir,
      workspace: { ...workspace, path: picked },
    });

    expect(done.join("\n")).toContain("which is the target's own records");
    expect(readWorkspaceIdentity(from).id).toBe(WORKSPACE_ID);
    expect(fs.readdirSync(from).some((name) => name.includes(".moved-"))).toBe(
      false,
    );
  });

  it("waits for another process holding the workspace, touching nothing", () => {
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    holdOpen();

    const { workspace: kept } = finish();

    expect(kept.path).toBe(workspace.path);
    expect(fs.existsSync(workspaceLayout(picked).dataDir)).toBe(false);
    expect(readWorkspaceIdentity(workspace.path).id).toBe(WORKSPACE_ID);
    expect(readRegistry(userDataDir).workspaces[0]?.pendingMove).toEqual({
      from: workspace.path,
      to: picked,
    });
  });

  it("opens the whole copy a launch cut short made while another process holds the workspace, deleting nothing", () => {
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    crossVolumes();
    failWhen(
      "renameSync",
      (from, to) => to === registryFile() && commits(from),
    );
    finish();
    vi.restoreAllMocks();
    holdOpen();

    const { workspace: opened } = finish();

    expect(opened.path).toBe(picked);
    expect(readWorkspaceIdentity(workspace.path).id).toBe(WORKSPACE_ID);
    expect(readWorkspaceIdentity(picked).id).toBe(WORKSPACE_ID);
    expect(readRegistry(userDataDir).workspaces[0]?.path).toBe(workspace.path);
  });

  it("leaves the person's files where they are while another process holds the workspace, once the records are at the target", () => {
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    const downloads = path.join(workspace.path, "downloads");
    failWhen("renameSync", (from) => from === downloads);
    finish();
    vi.restoreAllMocks();
    holdOpen();

    const { workspace: opened } = finish();

    expect(opened.path).toBe(picked);
    expect(fs.existsSync(downloads)).toBe(true);
    expect(readRegistry(userDataDir).workspaces[0]?.pendingMove).toBeDefined();
  });

  it("writes the stored path of what moved when something after it could not", () => {
    const later = path.join(workspace.path, "later.txt");
    write(later, "later");
    requestWorkspaceMove({ target: picked, userDataDir, workspace });
    failWhen("renameSync", (from) => from === later);

    const { workspace: opened } = finish();
    vi.restoreAllMocks();

    expect(opened.path).toBe(picked);
    expect(
      JSON.parse(
        fs.readFileSync(path.join(machineDir(), "permissions.json"), "utf8"),
      ),
    ).toMatchObject({ folders: [{ path: path.join(picked, "downloads") }] });
  });

  it("deletes an aside of the person's files that an earlier try left, and never moves it", () => {
    write(
      path.join(workspace.path, "downloads.moved-4242-1700000000000", "a.txt"),
      "copied already",
    );
    requestWorkspaceMove({ target: picked, userDataDir, workspace });

    finish();

    expect(fs.readdirSync(picked).toSorted()).toEqual([
      ".instrument",
      "downloads",
      "report.pdf",
    ]);
    expect(fs.existsSync(workspace.path)).toBe(false);
  });

  describe("two launches at once", () => {
    const lockFile = () =>
      path.join(machineDir(), WORKSPACE_MACHINE_ENTRIES.moveLock);

    it("opens where another launch moved the workspace after this one resolved it", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      const stale = resolveWorkspace({ pin: undefined, userDataDir }).workspace;
      finish();

      const { done, workspace: opened } = finishPendingMove({
        temporaryDirs: [],
        userDataDir,
        workspace: stale,
      });

      expect(done).toEqual([]);
      expect(opened.path).toBe(picked);
    });

    it("makes the move without a lock that is there and can't be read", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      // A folder where the lock goes: there, never a live launch's, and
      // nothing a launch can read or take over.
      fs.mkdirSync(lockFile(), { recursive: true });
      const link = fs.linkSync.bind(fs);
      let tries = 0;
      const linked = vi.spyOn(fs, "linkSync").mockImplementation((from, to) => {
        // Lets a loop that never stops out, so it fails here and not by
        // holding the run.
        if (++tries === 5000) {
          fs.rmSync(lockFile(), { force: true, recursive: true });
        }
        link(from, to);
      });

      try {
        const { workspace: opened } = finish();
        expect(opened.path).toBe(picked);
        expect(tries).toBeLessThan(10);
      } finally {
        linked.mockRestore();
      }
    });

    it("waits for the launch making the move, then opens where it went", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      fs.mkdirSync(machineDir(), { recursive: true });
      // Another launch of this program holds the lock while it moves the
      // records and points the entry at the target, then lets go: a moment
      // after it sees this launch try for the lock (the pid file a launch
      // stages beside it), so this launch finds it held and waits; after two
      // seconds at most, should the watch miss that file.
      const other = spawn(
        process.execPath,
        [
          "-e",
          `
          const fs = require("node:fs");
          const path = require("node:path");
          const [lock, registry, from, to, waiter] = process.argv.slice(1);
          const tried = path.basename(lock) + "." + waiter;
          const watcher = fs.watch(path.dirname(lock), (_event, name) => {
            if (name === tried) setTimeout(release, 50);
          });
          const timer = setTimeout(release, 2000);
          // Named and then moved into place, the way a launch takes the lock,
          // so this launch never finds it there with no pid in it.
          fs.writeFileSync(lock + ".staged", String(process.pid));
          fs.renameSync(lock + ".staged", lock);
          let released = false;
          function release() {
            if (released) return;
            released = true;
            watcher.close();
            clearTimeout(timer);
            fs.renameSync(from + "/.instrument", to + "/.instrument");
            const value = JSON.parse(fs.readFileSync(registry, "utf8"));
            for (const entry of value.workspaces) {
              if (entry.id === "default") {
                entry.path = to;
                delete entry.pendingMove;
              }
            }
            fs.writeFileSync(registry, JSON.stringify(value));
            fs.rmSync(lock);
          }
          `,
          lockFile(),
          registryFile(),
          workspace.path,
          picked,
          process.pid.toString(),
        ],
        { stdio: "ignore" },
      );
      const exited = new Promise((resolve) => other.once("exit", resolve));
      waitFor(() => fs.existsSync(lockFile()));

      const { done, workspace: opened } = finish();

      expect(done).toEqual([]);
      expect(opened.path).toBe(picked);
      expect(readWorkspaceIdentity(picked).id).toBe(WORKSPACE_ID);
      return exited;
    });

    it("takes over a lock a launch left when it ended", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      fs.mkdirSync(machineDir(), { recursive: true });
      const ended = spawnSync(process.execPath, ["-e", ""]).pid;
      fs.writeFileSync(lockFile(), String(ended));

      const { workspace: moved } = finish();

      expect(moved.path).toBe(picked);
      expect(fs.existsSync(lockFile())).toBe(false);
    });

    it("marks the workspace open before it lets another launch in", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });

      finish();

      expect(
        fs.readFileSync(
          path.join(machineDir(), WORKSPACE_MACHINE_ENTRIES.openMark),
          "utf8",
        ),
      ).toBe(process.pid.toString());
    });
  });

  describe("cut short or failing at any step", () => {
    /** The records every launch must find whole, with what each holds. */
    let records: Map<string, string>;

    beforeEach(() => {
      records = new Map([
        ["chats/c1/attachments/sent.png", "png"],
        ["chats/c1/chat.db", "c1"],
        ["chats/c2/chat.db", "c2"],
        ["skills/mine/SKILL.md", "mine"],
        ["memory/likes.md", "tea"],
      ]);
      for (const [file, contents] of records) {
        write(
          path.join(workspaceLayout(workspace.path).dataDir, file),
          contents,
        );
      }
    });

    /** A launch: resolve, finish the move, check what it opens, and work in it. */
    function launch(n: number) {
      const resolved = resolveWorkspace({ pin: undefined, userDataDir });
      const result = finishPendingMove({
        temporaryDirs: [],
        userDataDir,
        workspace: resolved.workspace,
      });
      const opened = result.workspace.path;
      const dataDir = workspaceLayout(opened).dataDir;
      expect([workspace.path, picked]).toContain(opened);
      expect(fs.lstatSync(dataDir).isDirectory()).toBe(true);
      for (const [file, contents] of records) {
        expect(
          fs.readFileSync(path.join(dataDir, file), "utf8"),
          `${file} in what launch ${n.toString()} opened`,
        ).toBe(contents);
      }
      // What the person does in this launch lands in the copy it opened.
      const file = `chats/n${n.toString()}/chat.db`;
      write(path.join(dataDir, file), `launch ${n.toString()}`);
      records.set(file, `launch ${n.toString()}`);
      return { done: result.done, opened };
    }

    const original = () => workspaceLayout(workspace.path).dataDir;
    const isAside = (entry: string) => entry.includes(".instrument.moved-");

    it.each<{
      fault: () => void;
      launches: number;
      name: string;
      volumes: "across" | "one";
    }>([
      {
        fault: () => {
          failWhen("copy", (from) => from === original(), "part-way");
        },
        launches: 1,
        name: "the copy stops part-way",
        volumes: "across",
      },
      {
        fault: () => {
          failWhen(
            "renameSync",
            (from, to) => to === registryFile() && marks(from),
          );
        },
        launches: 1,
        name: "the copy's mark cannot be recorded",
        volumes: "across",
      },
      {
        fault: () => {
          failWhen(
            "renameSync",
            (from, to) =>
              from.includes(".instrument.partial-") &&
              to === workspaceLayout(picked).dataDir,
          );
        },
        launches: 1,
        name: "the whole copy cannot be renamed into place",
        volumes: "across",
      },
      {
        fault: () => {
          failWhen(
            "renameSync",
            (from, to) =>
              from === original() && to === workspaceLayout(picked).dataDir,
          );
        },
        launches: 1,
        name: "the records cannot be renamed to the target",
        volumes: "one",
      },
      ...(["one", "across"] as const).map((volumes) => ({
        fault: () => {
          failWhen(
            "renameSync",
            (from, to) => to === registryFile() && commits(from),
          );
        },
        launches: 1,
        name: "the entry cannot be pointed at the target",
        volumes,
      })),
      {
        fault: () => {
          failWhen(
            "renameSync",
            (from, to) => from === original() && isAside(to),
          );
        },
        launches: 2,
        name: "the original cannot be renamed aside",
        volumes: "across",
      },
      {
        fault: () => {
          failWhen("rmSync", (entry) => isAside(entry), "part-way");
        },
        launches: 2,
        name: "the original's delete stops part-way",
        volumes: "across",
      },
      ...(["one", "across"] as const).map((volumes) => ({
        fault: () => {
          failWhen(
            "renameSync",
            (from) => from === path.join(workspace.path, "downloads"),
          );
        },
        launches: 1,
        name: "the person's files cannot be moved",
        volumes,
      })),
      {
        fault: () => {
          failWhen("readdirSync", (dir) => dir === workspace.path);
        },
        launches: 1,
        name: "the old folder cannot be listed",
        volumes: "one",
      },
      {
        fault: () => {
          failWhen("renameSync", (_from, to) =>
            to.endsWith("permissions.json"),
          );
        },
        launches: 1,
        name: "the stored paths cannot be written",
        volumes: "across",
      },
      {
        fault: () => {
          failWhen(
            "renameSync",
            (from, to) => to === registryFile() && clears(from),
          );
        },
        launches: 1,
        name: "the pending move cannot be cleared",
        volumes: "across",
      },
    ])(
      "never opens a partial copy or loses a file when $name ($volumes volume)",
      ({ fault, launches, volumes }) => {
        requestWorkspaceMove({ target: picked, userDataDir, workspace });
        const opened: string[] = [];
        for (let n = 1; n <= launches + 2; n++) {
          vi.restoreAllMocks();
          if (volumes === "across") {
            crossVolumes();
          }
          if (n <= launches) {
            fault();
          }
          const { done, opened: at } = launch(n);
          opened.push(at);
          // The fault happened, and the launch said so.
          expect(done.join("\n").includes("injected")).toBe(n <= launches);
        }
        vi.restoreAllMocks();

        // Once a launch opened the target, none went back to the original.
        expect(opened.slice(opened.indexOf(picked))).not.toContain(
          workspace.path,
        );
        expect(opened.at(-1)).toBe(picked);
        const [entry] = readRegistry(userDataDir).workspaces;
        expect(entry?.path).toBe(picked);
        expect(entry?.pendingMove).toBeUndefined();
        expect(fs.existsSync(workspace.path)).toBe(false);
        expect(fs.readdirSync(picked).toSorted()).toEqual([
          ".instrument",
          "downloads",
          "report.pdf",
        ]);
      },
    );

    // A copy that ends the whole process (a native crash) throws nothing the
    // launch can catch: what it leaves is the registry as it was mid-copy.
    it("gives the move up after two launches ended partway through the copy", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      let midCopy: string | undefined;
      const dieInTheCopy = () => {
        crossVolumes();
        failWhen("copy", (from) => {
          if (from !== original()) {
            return false;
          }
          midCopy = fs.readFileSync(registryFile(), "utf8");
          return true;
        });
      };
      for (const n of [1, 2]) {
        dieInTheCopy();
        launch(n);
        vi.restoreAllMocks();
        fs.writeFileSync(registryFile(), midCopy ?? "");
        midCopy = undefined;
      }
      crossVolumes();

      const { done, opened } = launch(3);

      expect(opened).toBe(workspace.path);
      expect(done.join("\n")).toContain("gave up the move");
      expect(
        readRegistry(userDataDir).workspaces[0]?.pendingMove,
      ).toBeUndefined();
      expect(
        fs.readdirSync(picked).filter((name) => name.startsWith(".instrument")),
      ).toEqual([]);
    });

    it("takes the move up again after a copy error the launch lived through", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      for (const n of [1, 2]) {
        crossVolumes();
        failWhen("copy", (from) => from === original());
        launch(n);
        vi.restoreAllMocks();
      }
      crossVolumes();

      expect(launch(3).opened).toBe(picked);
    });

    it("gives the move up after three launches whose copy failed, and leaves no partial copy", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      for (const n of [1, 2, 3]) {
        crossVolumes();
        failWhen("copy", (from) => from === original(), "part-way");
        launch(n);
        vi.restoreAllMocks();
      }
      crossVolumes();

      const { done, opened } = launch(4);

      expect(opened).toBe(workspace.path);
      expect(done.join("\n")).toContain("gave up the move");
      expect(
        readRegistry(userDataDir).workspaces[0]?.pendingMove,
      ).toBeUndefined();
      expect(
        fs.readdirSync(picked).filter((name) => name.startsWith(".instrument")),
      ).toEqual([]);
      expect(fs.readdirSync(workspace.path)).toEqual(
        expect.arrayContaining([".instrument", "downloads"]),
      );
    });

    it("gives up moving the person's files after three launches that could not, with the records at the target", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      const downloads = path.join(workspace.path, "downloads");
      for (const n of [1, 2, 3]) {
        crossVolumes();
        failWhen("renameSync", (from) => from === downloads);
        launch(n);
        vi.restoreAllMocks();
      }
      expect(fs.readdirSync(workspace.path).filter(isAside)).toHaveLength(1);
      crossVolumes();
      failWhen("renameSync", (from) => from === downloads);

      const { done, opened } = launch(4);

      expect(opened).toBe(picked);
      expect(done.join("\n")).toContain("gave up moving the rest");
      const [entry] = readRegistry(userDataDir).workspaces;
      expect(entry?.path).toBe(picked);
      expect(entry?.pendingMove).toBeUndefined();
      expect(fs.existsSync(downloads)).toBe(true);
      expect(fs.existsSync(workspaceLayout(picked).dataDir)).toBe(true);
      // The original's records, set aside once the copy was whole, are gone.
      expect(fs.readdirSync(workspace.path).filter(isAside)).toEqual([]);
      vi.restoreAllMocks();
    });

    it("keeps the move pending while the original's aside cannot be deleted, and never reads it", () => {
      requestWorkspaceMove({ target: picked, userDataDir, workspace });
      crossVolumes();
      failWhen("rmSync", (entry) => isAside(entry), "part-way");

      const { done } = launch(1);

      expect(done.join("\n")).toContain("the next launch tries again");
      expect(
        readRegistry(userDataDir).workspaces[0]?.pendingMove,
      ).toMatchObject({
        leftAside: true,
      });
      expect(fs.readdirSync(workspace.path).filter(isAside)).toHaveLength(1);
      // The old folder is not swept again on the launch that retries.
      write(path.join(workspace.path, "later.txt"), "later");
      vi.restoreAllMocks();

      launch(2);

      expect(fs.readdirSync(workspace.path)).toEqual(["later.txt"]);
      expect(fs.existsSync(path.join(picked, "later.txt"))).toBe(false);
      expect(
        readRegistry(userDataDir).workspaces[0]?.pendingMove,
      ).toBeUndefined();
    });
  });

  /** As if the workspace and the picked folder were on two volumes. */
  function crossVolumes() {
    failWhen(
      "renameSync",
      (from, to) =>
        from === workspaceLayout(workspace.path).dataDir &&
        to === workspaceLayout(picked).dataDir,
      "EXDEV",
    );
  }

  /** The default workspace's entry as a registry write from `temporary` leaves it. */
  function written(temporary: string) {
    const registry = JSON.parse(fs.readFileSync(temporary, "utf8")) as {
      workspaces: {
        path: string;
        pendingMove?: { copyMark?: string };
      }[];
    };
    return registry.workspaces[0];
  }

  /** Whether the registry write from `temporary` points the entry at the target. */
  function commits(temporary: string) {
    return (
      written(temporary)?.path === picked &&
      readRegistry(userDataDir).workspaces[0]?.path !== picked
    );
  }

  /** Whether the registry write from `temporary` records the copy's mark. */
  function marks(temporary: string) {
    return (
      written(temporary)?.pendingMove?.copyMark !== undefined &&
      readRegistry(userDataDir).workspaces[0]?.pendingMove?.copyMark ===
        undefined
    );
  }

  /** Whether the registry write from `temporary` drops the pending move. */
  function clears(temporary: string) {
    return (
      written(temporary)?.pendingMove === undefined &&
      readRegistry(userDataDir).workspaces[0]?.pendingMove !== undefined
    );
  }

  /** Mark the workspace open in a live process of this program. */
  function holdOpen() {
    holder ??= startLiveProcess();
    fs.mkdirSync(machineDir(), { recursive: true });
    fs.writeFileSync(
      path.join(machineDir(), WORKSPACE_MACHINE_ENTRIES.openMark),
      holder.pid.toString(),
    );
  }
});

describe("resolveWorkspace after a move", () => {
  it("keeps a picked folder it cannot reach rather than opening another", () => {
    const gone = path.join(root, "Volumes", "Unplugged", "Instrument");
    updateRegistry(userDataDir, (registry) => ({
      active: "default",
      workspaces: registry.workspaces.map((entry) => ({
        ...entry,
        path: gone,
      })),
    }));
    expect(
      resolveWorkspace({ pin: undefined, userDataDir }).workspace,
    ).toMatchObject({
      id: "default",
      path: gone,
    });
  });
});

function write(file: string, contents = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

/** Every file under a folder, sorted. */
function listing(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .toSorted();
}

/**
 * `copy` is the copy across volumes: ditto on macOS, and elsewhere a file at a
 * time (`copyTreeSync`), so a fault there is one on any file inside it.
 */
type FaultyMethod = "copy" | "readdirSync" | "renameSync" | "rmSync";

/** How an injected fault fails: as a move across volumes, part of the way, or outright. */
type Failure = "EXDEV" | "part-way" | "refused";

const real = {
  copyFileSync: fs.copyFileSync,
  execFileSync: childProcess.execFileSync,
  readdirSync: fs.readdirSync,
  renameSync: fs.renameSync,
  rmSync: fs.rmSync,
};
let faults: {
  failure: Failure;
  method: FaultyMethod;
  when: (from: string, to: string) => boolean;
}[] = [];

/**
 * Make the next calls of `method` that `when` picks fail, until
 * `vi.restoreAllMocks`. `part-way` copies or deletes a little first.
 */
function failWhen(
  method: FaultyMethod,
  when: (from: string, to: string) => boolean,
  failure: Failure = "refused",
) {
  if (!vi.isMockFunction(method === "copy" ? fs.copyFileSync : fs[method])) {
    faults = faults.filter((fault) => fault.method !== method);
    spyOn(method);
  }
  faults.push({ failure, method, when });
}

function spyOn(method: FaultyMethod) {
  const fault = (from: string, to = "") =>
    faults.find(
      (candidate) => candidate.method === method && candidate.when(from, to),
    )?.failure;
  const injected = (failure: Failure) =>
    Object.assign(new Error(`injected ${failure}`), {
      code: failure === "EXDEV" ? "EXDEV" : "EIO",
    });
  switch (method) {
    case "copy": {
      vi.spyOn(childProcess, "execFileSync").mockImplementation(
        (file, args, options) => {
          const [from = "", to = ""] = args ?? [];
          const failure = fault(from, to);
          const copied = real.execFileSync(file, args, options);
          if (failure === undefined) {
            return copied;
          }
          // ditto copies whole or not at all, so part of the way is the
          // copy with all but its first few files gone.
          for (const extra of listing(to).slice(4)) {
            fs.unlinkSync(path.join(to, extra));
          }
          throw injected(failure);
        },
      );
      let copied = 0;
      vi.spyOn(fs, "copyFileSync").mockImplementation((from, to, mode) => {
        let failure: Failure | undefined;
        for (
          let [a, b] = [String(from), String(to)];
          failure === undefined && a !== path.dirname(a);
          [a, b] = [path.dirname(a), path.dirname(b)]
        ) {
          failure = fault(a, b);
        }
        if (failure !== undefined && ++copied > 4) {
          throw injected(failure);
        }
        real.copyFileSync(from, to, mode);
      });
      break;
    }
    case "readdirSync": {
      // `as`: a wrapper has one signature, and the listing has an overload for
      // each shape it answers.
      const list = ((dir: string, options: { withFileTypes: true }) => {
        const failure = fault(dir);
        if (failure !== undefined) {
          throw injected(failure);
        }
        return real.readdirSync(dir, options);
      }) as typeof fs.readdirSync;
      vi.spyOn(fs, "readdirSync").mockImplementation(list);
      break;
    }
    case "renameSync": {
      vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        const failure = fault(String(from), String(to));
        if (failure !== undefined) {
          throw injected(failure);
        }
        real.renameSync(from, to);
      });
      break;
    }
    case "rmSync": {
      vi.spyOn(fs, "rmSync").mockImplementation((entry, options) => {
        const failure = fault(String(entry));
        if (failure === undefined) {
          real.rmSync(entry, options);
          return;
        }
        const [first] = listing(String(entry));
        if (first !== undefined) {
          fs.unlinkSync(path.join(String(entry), first));
        }
        throw injected(failure);
      });
      break;
    }
  }
}

/** Wait, blocking, until `ready` answers true, for up to five seconds. */
function waitFor(ready: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!ready()) {
    if (Date.now() > deadline) {
      throw new Error("timed out");
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}
