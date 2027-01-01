import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import { call, os, ORPCError } from "@orpc/server";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { fileJournal, identityOf } from "@/electron-main/lib/file-journal";
import { watchFileId } from "@/electron-main/lib/open-file-moves";

import { MAX_WHOLE_READ_BYTES } from "@/electron-main/lib/whole-read-limit";
import { COPIED_VERSION_PREFIX } from "@/shared/copied-versions";
import { LINKS_FILES } from "@/tests/file-links";

import { type InitialRPCContext } from "../context";
import { files, finishPlacingLeftovers } from "./files";

// The workspace's projects, which a test sets, what the next read of them
// fails with where set, and its wait for the deleted chats' work.
const listed = vi.hoisted(() => ({
  deletedChatsStopped: vi.fn(() => Promise.resolve()),
  endsUnder: undefined as Error | undefined,
  projects: [] as {
    created: Date;
    folder?: string;
    id: string;
    name: string;
    retired?: true;
  }[],
}));

// The system clipboard as what was last written to it and what it holds:
// one item, by its formats. `pasteboard` is the Mac module's list of the
// files on it, undefined where there is no module.
const clipboardState = vi.hoisted(() => ({
  holds: {} as Record<string, string>,
  pasteboard: undefined as string[] | undefined,
  temp: "",
  text: "",
  written: [] as Record<string, string>[],
}));
vi.mock("electron", () => ({
  ClipboardItem: class {
    constructor(formats: Record<string, string>) {
      clipboardState.written.push(formats);
    }
  },
  clipboard: {
    read: () =>
      Promise.resolve([
        {
          getType: (type: string) =>
            Promise.resolve(new Blob([clipboardState.holds[type] ?? ""])),
          types: Object.keys(clipboardState.holds),
        },
      ]),
    write: () => Promise.resolve(),
    writeText: async (text: string) => {
      clipboardState.text = text;
    },
  },
  app: { getPath: () => clipboardState.temp },
  shell: {},
}));
vi.mock("@/electron-main/rpc/base", () => ({ base: os }));
// What the app keeps by path and carries along with a move, here nothing: only
// the tab each move says to leave is noted.
const exceptTabs = vi.hoisted(() => [] as (string | undefined)[]);
vi.mock("@/electron-main/lib/follow-move", () => ({
  followMove: (_: unknown, { exceptTab }: { exceptTab?: string }) => {
    exceptTabs.push(exceptTab);
  },
}));
// The permissions' own following, noting each move once the host has answered,
// a turn after it was asked.
const permissions = vi.hoisted(() => ({
  followed: [] as { from: string; to: string }[],
  // Whether the host is stuck, so that it never answers.
  isHeld: false,
}));
vi.mock("@/electron-main/lib/permission-moves", () => ({
  followInPermissions: async (moves: { from: string; to: string }[]) => {
    if (permissions.isHeld) {
      await new Promise(() => undefined);
    }
    await new Promise((resolve) => setImmediate(resolve));
    permissions.followed.push(...moves);
  },
}));
// The record of what placing leaves under its own names, kept in memory.
vi.mock("@/electron-main/stores/machine/state", () => {
  const kept = new Map<string, unknown>();
  return {
    getMachineState: () => ({
      get: (key: string) => kept.get(key),
      set: (key: string, value: unknown) => kept.set(key, value),
    }),
  };
});
// A Finder alias resolves through the Mac module; here every alias leads to
// whatever `aliasTargets` names for it.
const aliasTargets = new Map<string, string>();
// Whether the Mac's own Trash call refuses, as it does in iCloud Drive, and
// what NSWorkspace and Finder do after it, which a test sets.
const movedFile = vi.hoisted(() => ({ now: undefined as string | undefined }));
const mac = vi.hoisted(() => ({
  finder: vi.fn<(at: string) => Promise<string>>(),
  recycle: vi.fn<(at: string) => Promise<null>>(),
  refusesTrash: false,
}));
vi.mock(import("@/electron-main/lib/finder-trash"), async (importOriginal) => ({
  ...(await importOriginal()),
  trashWithFinder: mac.finder,
}));
vi.mock("@/electron-main/lib/mac-native", () => {
  class TrashNoPermissionError extends Error {}
  return {
    caseSensitivity: () => Promise.resolve(undefined),
    finderEntries: () => Promise.resolve([]),
    renameExclusive: () => Promise.resolve(false),
    pasteboardFiles: () => Promise.resolve(clipboardState.pasteboard),
    pathOfFileId: () => Promise.resolve(movedFile.now),
    TrashNoPermissionError,
    recycleItem: mac.recycle,
    trashItem: () =>
      mac.refusesTrash
        ? Promise.reject(new TrashNoPermissionError("no permission"))
        : Promise.resolve(undefined),
    resolveAlias: (filePath: string) =>
      Promise.resolve(aliasTargets.get(filePath)),
  };
});
// The app's own data, which `refused-files.ts` rules on, stood in for by
// whatever folders `closedFolders` names.
const closedFolders: string[] = [];
const isClosed = (filePath: string) =>
  closedFolders.some(
    (folder) =>
      filePath === folder || filePath.startsWith(`${folder}${path.sep}`),
  );
vi.mock("@/electron-main/lib/refused-files", () => ({
  isRefusedByName: (filePath: string) => isClosed(filePath),
  isRefusedFile: (filePath: string) => Promise.resolve(isClosed(filePath)),
}));

// What Defender's log says kept the app out of a folder, which a test sets.
const protection = vi.hoisted(() => ({
  block: undefined as undefined | { folder: string; programs: string[] },
  // Each list of programs Windows was asked to let through.
  letThrough: [] as string[][],
}));
vi.mock("@instrument-org/workspace/permissions", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@instrument-org/workspace/permissions")
    >();
  return {
    ...real,
    allowThroughProtection: (programs: readonly string[]) => {
      protection.letThrough.push([...programs]);
      return Promise.resolve("allowed" as const);
    },
    confirmedBlock: () => Promise.resolve(protection.block),
    // The app's install folder, as a Windows install has it.
    isOurProgram: (
      program: string,
      where: Parameters<typeof real.isOurProgram>[1],
    ) =>
      real.isOurProgram(program, {
        ...where,
        installDir: String.raw`C:\Users\windows-user\AppData\Local\Instrument\current`,
      }),
  };
});
vi.mock(
  import("@/electron-main/lib/workspace-host-client"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    hostClient: () =>
      ({
        internal: {
          activity: {
            recordAction: ({ action }: { action: unknown }) => {
              recorded.push(action);
              return Promise.resolve();
            },
          },
          chats: {
            deletedChatsStopped: listed.deletedChatsStopped,
            listProjects: () => {
              const { endsUnder } = listed;
              listed.endsUnder = undefined;
              return endsUnder
                ? Promise.reject(endsUnder)
                : Promise.resolve(listed.projects);
            },
          },
        },
        // A test double: these routes ask the host for nothing else.
      }) as never,
  }),
);

// What the routes record of what the person did, as the host is sent it.
const recorded = vi.hoisted(() => [] as unknown[]);
// Each folder moved away while the host kept its watches in it closed.
const closedWatches = vi.hoisted(() => [] as string[]);
vi.mock("@/electron-main/lib/host-watches-closed", async () => {
  const { existsSync } = await import("node:fs");
  return {
    withHostWatchesClosed: async <T>(folder: string, act: () => Promise<T>) => {
      const wasThere = existsSync(folder);
      const answer = await act();
      if (wasThere && !existsSync(folder)) {
        closedWatches.push(folder);
      }
      return answer;
    },
  };
});

// The app's runtime folder, as a Windows install has it.
vi.mock("@/electron-main/lib/runtime-dir", () => ({
  getRuntimeDir: () => String.raw`C:\Users\windows-user\.instrument\runtime`,
}));

// The home folder, a folder of the test's own, so a refusal that failed
// would change that one and never the developer's.
const fakeHome = vi.hoisted(() => ({ path: "/nowhere/home" }));
vi.mock("node:os", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:os")>();
  const homedir = () => fakeHome.path;
  return { ...real, default: { ...real, homedir }, homedir };
});

// The folder iCloud Drive syncs, which a test sets.
const synced = vi.hoisted(() => ({ folder: "/nowhere/synced" }));
vi.mock(import("@/electron-main/lib/dataless"), async (importOriginal) => {
  const real = await importOriginal();
  const { filePresence } =
    await import("@instrument-org/workspace/workspace-files");
  return {
    ...real,
    presenceOf: (file: string) =>
      filePresence(file, {
        cloudServiceOf: (at) =>
          at.startsWith(synced.folder) ? "icloud-drive" : undefined,
        isDataless: () => false,
      }),
  };
});

// The wait for a file kept by name only, which a test stands in for once.
const downloadToRead = vi.hoisted(() =>
  vi.fn<(file: string) => Promise<boolean>>(() => Promise.resolve(false)),
);
vi.mock(import("@/electron-main/lib/cloud-download"), async (load) => ({
  ...(await load()),
  downloadToRead,
}));

// The folder the workspace is kept in, which a test sets.
const workspace = vi.hoisted(() => ({ folder: "/nowhere/workspace" }));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => workspace.folder,
}));

// Neither route reads its context, and the base it is built on is mocked
// out, so an empty one stands in for the window's.
const options = { context: {} as InitialRPCContext };

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "files-route-"));
  clipboardState.temp = path.join(dir, "temp");
});
afterEach(async () => {
  closedFolders.length = 0;
  closedWatches.length = 0;
  mac.finder.mockReset();
  mac.recycle.mockReset();
  mac.refusesTrash = false;
  workspace.folder = "/nowhere/workspace";
  synced.folder = "/nowhere/synced";
  fakeHome.path = "/nowhere/home";
  protection.block = undefined;
  protection.letThrough.length = 0;
  listed.projects = [];
  permissions.followed.length = 0;
  recorded.length = 0;
  permissions.isHeld = false;
  await fs.rm(dir, { force: true, recursive: true });
});

it("calls a linked file missing only where no cloud service may still bring it, when asked to", async () => {
  synced.folder = path.join(dir, "iCloud");
  const here = path.join(dir, "here.md");
  await fs.writeFile(here, "");
  const paths = [
    here,
    path.join(dir, "gone.md"),
    path.join(synced.folder, "coming.md"),
  ];

  expect(
    await call(files.missing, { onItsWayIsThere: true, paths }, options),
  ).toEqual({ missing: [path.join(dir, "gone.md")] });
  // Asked whether something is there now, one on its way is not.
  expect(await call(files.missing, { paths }, options)).toEqual({
    missing: [path.join(dir, "gone.md"), path.join(synced.folder, "coming.md")],
  });
});

it("answers a rename, a move and the undo of each once the permissions have followed", async () => {
  const real = await fs.realpath(dir);
  const taxes = path.join(real, "Taxes");
  const renamed = path.join(real, "Old taxes");
  const into = path.join(real, "Papers");
  const moved = path.join(into, "Old taxes");
  await fs.mkdir(taxes);
  await fs.mkdir(into);

  await call(files.rename, { name: "Old taxes", path: taxes }, options);
  expect(permissions.followed.at(-1)).toEqual({ from: taxes, to: renamed });
  await call(files.moveInto, { folder: into, paths: [renamed] }, options);
  expect(permissions.followed.at(-1)).toEqual({ from: renamed, to: moved });
  await call(files.undo, undefined, options);
  expect(permissions.followed.at(-1)).toEqual({ from: moved, to: renamed });
  await call(files.undo, undefined, options);
  expect(permissions.followed.at(-1)).toEqual({ from: renamed, to: taxes });
});

it("says whether what was renamed, and what an undo renamed back or restored, is a folder", async () => {
  const taxes = path.join(dir, "Taxes");
  const renamed = path.join(dir, "Old taxes");
  const notes = path.join(dir, "notes.txt");
  await fs.mkdir(taxes);
  await fs.writeFile(notes, "");

  expect(
    await call(files.rename, { name: "Old taxes", path: taxes }, options),
  ).toEqual({ isFolder: true, path: renamed });
  expect(
    await call(files.rename, { name: "list.txt", path: notes }, options),
  ).toMatchObject({ isFolder: false });
  await call(files.undo, undefined, options);
  await call(files.undo, undefined, options);
  // Trashed, and back at its place by an undo that finds it in the Trash.
  const trashed = path.join(dir, "Trash", "Taxes");
  await fs.mkdir(path.dirname(trashed));
  const identity = await identityOf(taxes);
  await fs.rename(taxes, trashed);
  fileJournal.record({
    from: taxes,
    identity: identity!,
    kind: "trash",
    trashed,
  });
  await call(files.undo, undefined, options);

  expect(recorded).toEqual([
    {
      from: path.join(dir, "list.txt"),
      isFolder: false,
      kind: "rename",
      to: notes,
    },
    { from: renamed, isFolder: true, kind: "rename", to: taxes },
    { isFolder: true, kind: "put-back", paths: [taxes] },
  ]);
});

it.runIf(process.platform === "darwin")(
  "says a Mac package renamed is a file, as Files lists it",
  async () => {
    const app = path.join(dir, "Timer.app");
    await fs.mkdir(app);
    expect(
      await call(files.rename, { name: "Clock.app", path: app }, options),
    ).toEqual({ isFolder: false, path: path.join(dir, "Clock.app") });
    await call(files.undo, undefined, options);
    expect(recorded).toMatchObject([{ isFolder: false, to: app }]);
  },
);

it("leaves the Files tab a rename or move was made in to follow it itself, and moves every tab on undo", async () => {
  const taxes = path.join(dir, "Taxes");
  const renamed = path.join(dir, "Old taxes");
  const into = path.join(dir, "Papers");
  await fs.mkdir(taxes);
  await fs.mkdir(into);
  exceptTabs.length = 0;

  await call(
    files.rename,
    { name: "Old taxes", path: taxes, tab: "tab_files" },
    options,
  );
  await call(
    files.moveInto,
    { folder: into, paths: [renamed], tab: "tab_files" },
    options,
  );
  await call(files.undo, undefined, options);
  await call(files.undo, undefined, options);

  expect(exceptTabs).toEqual(["tab_files", "tab_files", undefined, undefined]);
});

it.each([
  {
    act: (from: string) =>
      call(files.rename, { name: "Old taxes", path: from }, options),
    does: "rename",
  },
  {
    act: (from: string, into: string) =>
      call(files.moveInto, { folder: into, paths: [from] }, options),
    does: "move",
  },
])(
  "undoes a $does while the permissions are still being followed",
  async ({ act }) => {
    const real = await fs.realpath(dir);
    const taxes = path.join(real, "Taxes");
    const into = path.join(real, "Papers");
    await fs.mkdir(taxes);
    await fs.mkdir(into);
    const latest = () => fileJournal.latest()?.id;
    const before = latest();

    permissions.isHeld = true;
    void act(taxes, into);
    await vi.waitFor(() => {
      expect(latest()).not.toBe(before);
    });
    permissions.isHeld = false;
    await call(files.undo, undefined, options);

    expect((await fs.readdir(real)).toSorted()).toEqual(["Papers", "Taxes"]);
    expect(await fs.readdir(into)).toEqual([]);
  },
);

it("has the host keep its watches in a folder closed for each way of moving it", async () => {
  const { shell } = await import("electron");
  // oxlint-disable-next-line no-restricted-properties -- the stand-in for it
  shell.trashItem = (at: string) => fs.rm(at, { recursive: true });
  const real = await fs.realpath(dir);
  const site = path.join(real, "Site");
  const renamed = path.join(real, "Old site");
  const into = path.join(real, "Papers");
  const moved = path.join(into, "Old site");
  await fs.mkdir(site);
  await fs.mkdir(into);

  await call(files.rename, { name: "Old site", path: site }, options);
  await call(files.moveInto, { folder: into, paths: [renamed] }, options);
  await call(files.undo, undefined, options);
  await call(files.undo, undefined, options);
  await call(files.trash, { path: site }, options);

  expect(closedWatches).toEqual([site, renamed, moved, renamed, site]);
  // Drops the delete, which this Trash can't restore, from the journal the tests share.
  await expect(call(files.undo, undefined, options)).rejects.toThrow();
});

it("neither reads nor writes the app's own data", async () => {
  const keys = path.join(dir, "keys");
  const file = path.join(keys, "session.json");
  await fs.mkdir(keys);
  await fs.writeFile(file, "secret");
  closedFolders.push(keys);

  await expect(call(files.read, { path: file }, options)).rejects.toMatchObject(
    { code: "FORBIDDEN" },
  );
  await expect(
    call(files.write, { content: "replaced", path: file }, options),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await fs.readFile(file, "utf8")).toBe("secret");
});

it("leaves the home folder and the workspace's folder where they are", async () => {
  const home = path.join(dir, "Users", "mac-user");
  fakeHome.path = home;
  await fs.mkdir(path.join(home, "Documents"), { recursive: true });
  // The home folder's Documents reached through a link to the folder above it.
  await fs.symlink(path.join(dir, "Users"), path.join(dir, "disk"), "junction");
  const linked = path.join(dir, "disk", "mac-user", "Documents");
  const around = path.join(dir, "projects");
  workspace.folder = path.join(around, "Instrument");
  await fs.mkdir(workspace.folder, { recursive: true });
  const into = path.join(dir, "elsewhere");
  await fs.mkdir(into);

  // Each made only when the one before it is refused, so a refusal that
  // failed leaves the rest unsent.
  for (const attempt of [
    () => call(files.rename, { name: "Gone", path: home }, options),
    () => call(files.duplicate, { path: home }, options),
    () => call(files.trash, { path: `${home}/Desktop/../Documents/` }, options),
    () => call(files.rename, { name: "Gone", path: linked }, options),
    () =>
      call(
        files.copyInto,
        {
          folder: path.join(dir, "disk", "mac-user"),
          paths: [path.join(dir, "elsewhere", "Documents")],
          resolutions: {
            [path.join(dir, "elsewhere", "Documents")]: "replace",
          },
        },
        options,
      ),
    () => call(files.rename, { name: "Moved", path: around }, options),
    () => call(files.moveInto, { folder: into, paths: [around] }, options),
    () => call(files.trash, { path: workspace.folder }, options),
  ]) {
    await expect(attempt()).rejects.toMatchObject({ code: "PROTECTED" });
  }
  expect((await fs.readdir(dir)).toSorted()).toEqual([
    "Users",
    "disk",
    "elsewhere",
    "projects",
  ]);
  expect(await fs.readdir(home)).toEqual(["Documents"]);
  expect(await fs.readdir(around)).toEqual(["Instrument"]);
});

it("leaves the workspace's key folders and records where they are, and what is in them editable", async () => {
  const real = path.join(dir, "Instrument");
  for (const folder of [
    "Projects/Travel",
    "Memory",
    ".instrument",
    "Work/Skills",
  ]) {
    await fs.mkdir(path.join(real, folder), { recursive: true });
  }
  // The workspace named through a link, and Memory reached through it.
  await fs.symlink(real, path.join(dir, "linked"), "junction");
  workspace.folder = path.join(dir, "linked");
  const elsewhere = path.join(dir, "elsewhere");
  await fs.mkdir(elsewhere);

  const refusal = (attempt: Promise<unknown>) =>
    attempt.then(
      () => "done",
      (error: unknown) =>
        error instanceof ORPCError
          ? `${String(error.code)}: ${error.message}`
          : String(error),
    );
  expect(
    await Promise.all([
      refusal(
        call(
          files.rename,
          { name: "Subjects", path: path.join(real, "Memory") },
          options,
        ),
      ),
      refusal(
        call(
          files.trash,
          { path: path.join(dir, "linked", "Memory") },
          options,
        ),
      ),
      refusal(
        call(
          files.duplicate,
          { path: path.join(real, ".instrument") },
          options,
        ),
      ),
      refusal(
        call(
          files.moveInto,
          { folder: elsewhere, paths: [path.join(real, "Memory")] },
          options,
        ),
      ),
    ]),
  ).toMatchInlineSnapshot(`
    [
      "PROTECTED: Instrument saves your memories in this folder, so you can’t rename or delete it.",
      "PROTECTED: Instrument saves your memories in this folder, so you can’t rename or delete it.",
      "PROTECTED: Instrument saves its own data in this folder, so you can’t rename or delete it.",
      "PROTECTED: Instrument saves your memories in this folder, so you can’t rename or delete it.",
    ]
  `);
  expect((await fs.readdir(real)).toSorted()).toEqual([
    ".instrument",
    "Memory",
    "Projects",
    "Work",
  ]);

  // Inside a key folder, and a key folder's name deeper down, are the person's.
  await call(
    files.rename,
    { name: "Trips", path: path.join(real, "Projects", "Travel") },
    options,
  );
  await call(
    files.rename,
    { name: "Tools", path: path.join(real, "Work", "Skills") },
    options,
  );
  expect(await fs.readdir(path.join(real, "Projects"))).toEqual(["Trips"]);
  expect(await fs.readdir(path.join(real, "Work"))).toEqual(["Tools"]);
  // Taken back, so the journal the tests share is as this one found it.
  await call(files.undo, undefined, options);
  await call(files.undo, undefined, options);
});

it("lets the person rename the workspace's Projects/ like any folder of theirs", async () => {
  workspace.folder = path.join(dir, "Instrument");
  await fs.mkdir(path.join(workspace.folder, "Projects", "Garden"), {
    recursive: true,
  });

  await call(
    files.rename,
    { name: "Old projects", path: path.join(workspace.folder, "Projects") },
    options,
  );

  expect(await fs.readdir(workspace.folder)).toEqual(["Old projects"]);
  // Taken back, so the journal the tests share is as this one found it.
  await call(files.undo, undefined, options);
  expect(await fs.readdir(workspace.folder)).toEqual(["Projects"]);
});

it("leaves a folder renamed into a key folder's name there when asked to undo", async () => {
  workspace.folder = path.join(dir, "Instrument");
  const old = path.join(workspace.folder, "Old");
  await fs.mkdir(old, { recursive: true });
  const { path: renamed } = await call(
    files.rename,
    { name: "Memory", path: old },
    options,
  );
  await expect(call(files.undo, undefined, options)).rejects.toMatchObject({
    code: "CANNOT_UNDO",
    data: { paths: [renamed] },
    message:
      "Instrument saves your memories in this folder, so you can’t rename or delete it.",
  });
  expect(await fs.readdir(workspace.folder)).toEqual(["Memory"]);
  expect(renamed).toBe(path.join(workspace.folder, "Memory"));
  // Its entry is gone, so the next ⌘Z does not meet it again.
  await expect(call(files.undo, undefined, options)).rejects.toMatchObject({
    code: "NOTHING_TO_UNDO",
  });
});

it("reads a file that is not there as not found", async () => {
  await expect(
    call(files.read, { path: path.join(dir, "gone.md") }, options),
  ).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
});

it("refuses a file too large to read whole, before reading it", async () => {
  const file = path.join(dir, "huge.log");
  await fs.writeFile(file, "start\n");
  // Sparse, so the test writes almost nothing.
  await fs.truncate(file, MAX_WHOLE_READ_BYTES + 1);
  // Only its outcome, so a failure never prints what it read.
  const outcome = await call(files.read, { path: file }, options).then(
    () => "read",
    (error: unknown) => (error instanceof ORPCError ? error.code : error),
  );
  expect(outcome).toBe("TOO_LARGE");
});

it("lets only one of two writers holding the same version write", async () => {
  const file = path.join(dir, "doc.txt");
  await fs.writeFile(file, "base");
  const { version } = await call(files.read, { path: file }, options);

  const results = await Promise.all(
    ["first edit", "second edit"].map((content) =>
      call(files.write, { baseVersion: version, content, path: file }, options),
    ),
  );

  // Either may win; the loser gets the winner's text back to merge.
  const won = results.findIndex((r) => r.ok);
  const lost = results[1 - won];
  const winner = ["first edit", "second edit"][won];
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(lost).toMatchObject({ content: winner, ok: false });
  expect(await fs.readFile(file, "utf8")).toBe(winner);
});

it("writes an edit to a file moved since it was opened where the file is now, unless that is the app's own data", async () => {
  const opened = path.join(dir, "opened.md");
  const moved = path.join(await fs.realpath(dir), "moved.md");
  await fs.writeFile(opened, "text");
  const { version } = await call(files.read, { path: opened }, options);
  await watchFileId(opened);
  await fs.rename(opened, moved);
  movedFile.now = moved;
  const save = () =>
    call(
      files.write,
      { baseVersion: version, content: "typed", path: opened },
      options,
    );
  closedFolders.push(moved);
  await expect(save()).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await call(files.movedTo, { path: opened }, options)).toBeNull();
  closedFolders.length = 0;
  expect(await call(files.movedTo, { path: opened }, options)).toBe(moved);
  expect(await save()).toMatchObject({ ok: true });
  expect(await fs.readFile(moved, "utf8")).toBe("typed");
  // The save put a new file there, which the tab still on the old path follows.
  expect(await call(files.movedTo, { path: opened }, options)).toBe(moved);
  await expect(fs.stat(opened)).rejects.toMatchObject({ code: "ENOENT" });
});

it("writes a binary edit only over the version it read", async () => {
  const file = path.join(dir, "budget.xlsx");
  await fs.writeFile(file, Buffer.from([1, 2, 3]));
  const version = await call(files.bytesVersion, { path: file }, options);
  await fs.writeFile(file, Buffer.from([1, 2, 4]));

  const refused = await call(
    files.writeBytes,
    { baseVersion: version, data: new Blob([new Uint8Array([9])]), path: file },
    options,
  );
  expect(refused).toEqual({
    ok: false,
    version: await call(files.bytesVersion, { path: file }, options),
  });
  expect([...(await fs.readFile(file))]).toEqual([1, 2, 4]);

  const written = await call(
    files.writeBytes,
    {
      baseVersion: refused.version,
      data: new Blob([new Uint8Array([9])]),
      path: file,
    },
    options,
  );
  expect(written.ok).toBe(true);
  expect([...(await fs.readFile(file))]).toEqual([9]);
});

it("reads, versions and writes over a file only in iCloud once it has downloaded", async () => {
  const file = path.join(dir, "plan.md");
  const evict = async () => {
    await fs.writeFile(file, "");
    downloadToRead.mockImplementationOnce(async () => {
      await fs.writeFile(file, "the plan");
      return true;
    });
  };
  await evict();
  const read = await call(files.read, { path: file }, options);
  expect(read.content).toBe("the plan");

  const version = await call(files.bytesVersion, { path: file }, options);
  await evict();
  expect(await call(files.bytesVersion, { path: file }, options)).toBe(version);

  await evict();
  const written = await call(
    files.write,
    { baseVersion: read.version, content: "the new plan", path: file },
    options,
  );
  expect(written.ok).toBe(true);
});

// "café" in Windows-1252: the é is one byte, 0xE9, which is not UTF-8.
const LATIN_1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]);

it("reads a Windows-1252 file as its text, not saveable, and refuses to write over it", async () => {
  const file = path.join(dir, "notes.md");
  await fs.writeFile(file, LATIN_1);
  const read = await call(files.read, { path: file }, options);
  expect(read).toMatchObject({ content: "café", saveable: false });

  await expect(
    call(
      files.write,
      { baseVersion: read.version, content: "café!", path: file },
      options,
    ),
  ).rejects.toMatchObject({ code: "UNSAVEABLE_ENCODING" });
  await expect(
    call(files.write, { content: "replaced", path: file }, options),
  ).rejects.toMatchObject({ code: "UNSAVEABLE_ENCODING" });
  expect(await fs.readFile(file)).toEqual(LATIN_1);
});

it("reads a UTF-16 file as its text and writes it back in UTF-16", async () => {
  const file = path.join(dir, "notes.txt");
  // "café" in UTF-16LE, after its byte-order mark.
  await fs.writeFile(file, Buffer.from("fffe630061006600e900", "hex"));
  const read = await call(files.read, { path: file }, options);
  expect(read).toMatchObject({ content: "\uFEFFcafé", saveable: true });

  const written = await call(
    files.write,
    { baseVersion: read.version, content: "\uFEFFcafé!", path: file },
    options,
  );
  expect(written.ok).toBe(true);
  expect((await fs.readFile(file)).toString("hex")).toBe(
    "fffe630061006600e9002100",
  );
});

it("keeps a UTF-8 file's byte-order mark in what it reads", async () => {
  const file = path.join(dir, "bom.txt");
  await fs.writeFile(file, "\uFEFFhello");
  const read = await call(files.read, { path: file }, options);
  expect(read).toMatchObject({ content: "\uFEFFhello", saveable: true });
  const written = await call(
    files.write,
    { baseVersion: read.version, content: "\uFEFFhello!", path: file },
    options,
  );
  expect(written.ok).toBe(true);
});

it("creates a file that is not there yet", async () => {
  const file = path.join(dir, "new.md");
  const written = await call(
    files.write,
    { content: "new", path: file },
    options,
  );
  expect(written.ok).toBe(true);
  expect(await fs.readFile(file, "utf8")).toBe("new");
});

// An alias is followed the way a symbolic link is, so a text editor opened
// on one reads and writes the file it leads to, not the bookmark.
it("reads and writes the file a Finder alias leads to", async () => {
  const target = path.join(dir, "notes.md");
  const alias = path.join(dir, "notes.md alias");
  await fs.writeFile(target, "# notes");
  await fs.writeFile(alias, "book\0\0\0\0mark");
  aliasTargets.set(alias, target);

  const read = await call(files.read, { path: alias }, options);
  expect(read).toMatchObject({ content: "# notes", saveable: true });
  await call(
    files.write,
    { baseVersion: read.version, content: "# notes!", path: alias },
    options,
  );

  expect(await fs.readFile(target, "utf8")).toBe("# notes!");
  expect(await fs.readFile(alias, "utf8")).toBe("book\0\0\0\0mark");
});

// The toast that offered an Undo has to go once its entry is taken back by
// any route, ⌘Z included, so the undo says which entry it was.
it("names the journal entry an undo took back", async () => {
  const made = await call(files.newFolder, { parent: dir }, options);

  const undone = await call(files.undo, undefined, options);

  expect(undone).toMatchObject({
    journalId: expect.any(String),
    kind: "new-folder",
  });
  await expect(fs.stat(made.path)).rejects.toThrow();
  await expect(
    call(files.undo, { journalId: undone.journalId }, options),
  ).rejects.toThrow("There is nothing to undo");
});

/** Journals a move of `notes.txt` in `dir` to the Trash, landing wherever `trashed` puts it. */
async function journalTrash(
  trashed: (notes: string) => Promise<null | string>,
) {
  const notes = path.join(dir, "notes.txt");
  await fs.writeFile(notes, "notes");
  const identity = await identityOf(notes);
  if (!identity) throw new Error("notes.txt is not there");
  fileJournal.record({
    from: notes,
    identity,
    kind: "trash",
    trashed: await trashed(notes),
  });
  return notes;
}

// Without Full Disk Access a Mac never lets the app find what it trashed, so
// the move can never be undone here: it says where to look once, and the
// next undo takes back the action before it.
it("drops a move to the Trash it can never put back once it has said why", async () => {
  const made = await call(files.newFolder, { parent: dir }, options);
  const trashed = await journalTrash(async (notes) => {
    await fs.rm(notes);
    return null;
  });

  await expect(call(files.undo, undefined, options)).rejects.toMatchObject({
    data: { paths: [trashed] },
    message: expect.stringContaining("Instrument couldn’t find “notes.txt”."),
  });
  expect(await call(files.undo, undefined, options)).toMatchObject({
    kind: "new-folder",
  });
  await expect(fs.stat(made.path)).rejects.toThrow();
});

it("passes over a move to the Trash put back by hand to the action before it", async () => {
  const made = await call(files.newFolder, { parent: dir }, options);
  const notes = await journalTrash(async () =>
    path.join(dir, "trash", "notes.txt"),
  );

  expect(await call(files.undo, undefined, options)).toMatchObject({
    kind: "new-folder",
  });
  await expect(fs.stat(made.path)).rejects.toThrow();
  expect(await fs.readFile(notes, "utf8")).toBe("notes");
  await expect(call(files.undo, undefined, options)).rejects.toThrow(
    "There is nothing to undo",
  );
});

it("keeps a move to the Trash whose name is taken until the way is clear", async () => {
  await fs.mkdir(path.join(dir, "trash"));
  const notes = await journalTrash(async (from) => {
    const trashed = path.join(dir, "trash", "notes.txt");
    await fs.rename(from, trashed);
    await fs.writeFile(from, "someone else's");
    return trashed;
  });

  for (const attempt of [1, 2]) {
    await expect(
      call(files.undo, undefined, options),
      `attempt ${attempt}`,
    ).rejects.toThrow("Something named “notes.txt” is already there.");
  }
  await fs.rm(notes);
  expect(await call(files.undo, undefined, options)).toMatchObject({
    kind: "trash",
    path: notes,
  });
  expect(await fs.readFile(notes, "utf8")).toBe("notes");
});

it("links a picture below the folder in place and copies one from elsewhere beside it", async () => {
  const folder = path.join(dir, "notes");
  await fs.mkdir(path.join(folder, "shots"), { recursive: true });
  const inside = path.join(folder, "shots", "a.png");
  const outside = path.join(dir, "a.png");
  await fs.writeFile(inside, "inside");
  await fs.writeFile(outside, "outside");
  await fs.writeFile(path.join(folder, "a.png"), "taken");

  const linked = await call(files.addFile, { folder, from: inside }, options);
  const copied = await call(files.addFile, { folder, from: outside }, options);
  const pasted = await call(
    files.addFile,
    { content: Buffer.from("bytes").toString("base64"), folder, name: "a.png" },
    options,
  );

  expect(
    [linked, copied, pasted].map((result) =>
      path.relative(dir, result.path).split(path.sep).join("/"),
    ),
  ).toEqual(["notes/shots/a.png", "notes/a 2.png", "notes/a 3.png"]);
  expect(await fs.readFile(copied.path, "utf8")).toBe("outside");
  expect(await fs.readFile(pasted.path, "utf8")).toBe("bytes");
});

it("copies files to the clipboard with their names as text beside them", async () => {
  clipboardState.written.length = 0;
  const notes = path.join(dir, "notes.txt");
  const pics = path.join(dir, "pics");
  await fs.writeFile(notes, "");
  await fs.mkdir(pics);
  await call(files.copyToClipboard, { paths: [notes, pics] }, options);

  const [formats] = clipboardState.written;
  expect(formats?.["text/plain"]).toBe("notes.txt\npics");
  expect(
    Object.keys(formats ?? {}).filter((type) => type !== "text/plain"),
  ).toEqual(
    expect.arrayContaining([
      process.platform === "darwin"
        ? 'electron application/osclipboard;format="NSFilenamesPboardType"'
        : "text/uri-list",
    ]),
  );
});

it("takes a selection of thousands of files to copy, cut or move at once", async () => {
  const { from, into } = await placeFixture();
  const paths = Array.from({ length: 1500 }, () => path.join(from, "pics"));

  await call(files.copyToClipboard, { paths }, options);
  await call(files.clashes, { folder: into, op: "move", paths }, options);
  await expect(
    call(files.moveInto, { folder: path.join(from, "pics"), paths }, options),
  ).rejects.toMatchObject({ code: "CANNOT_PLACE" });
});

it("copies a file kept under another name by its own, leaving the last one copied", async () => {
  clipboardState.written.length = 0;
  const temp = path.join(dir, "temp");
  const abandoned = path.join(temp, `${COPIED_VERSION_PREFIX}abandoned`);
  await fs.mkdir(abandoned, { recursive: true });
  const daysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  await fs.utimes(abandoned, daysAgo, daysAgo);
  for (const version of ["v2.txt", "v3.txt"]) {
    const kept = path.join(dir, version);
    await fs.writeFile(kept, version);
    await call(
      files.copyToClipboard,
      { name: "plan.txt", paths: [kept] },
      options,
    );
  }
  expect(
    clipboardState.written.map((formats) => formats["text/plain"]),
  ).toEqual(["plan.txt", "plan.txt"]);
  const contents = await Promise.all(
    (await fs.readdir(temp)).map((folder) =>
      fs.readFile(path.join(temp, folder, "plan.txt"), "utf8"),
    ),
  );
  expect(contents.toSorted()).toEqual(["v2.txt", "v3.txt"]);
  await expect(fs.stat(abandoned)).rejects.toThrow("ENOENT");
});

it("copies an older version of a file whose name starts with a dot", async () => {
  await fs.mkdir(clipboardState.temp);
  clipboardState.written.length = 0;
  const kept = path.join(dir, "v1");
  await fs.writeFile(kept, "dist");
  const copyAs = (name: string) =>
    call(files.copyToClipboard, { name, paths: [kept] }, options);
  await copyAs(".gitignore");
  expect(clipboardState.written[0]?.["text/plain"]).toBe(".gitignore");
  for (const name of [".", "..", "../v2", "./v2"]) {
    await expect(copyAs(name)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  }
});

it("leaves the clipboard as it was for a file that has gone", async () => {
  clipboardState.written.length = 0;
  await expect(
    call(
      files.copyToClipboard,
      { paths: [path.join(dir, "gone.txt")] },
      options,
    ),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(clipboardState.written).toEqual([]);
});

it("copies the text of a file in the encoding it is in, once it has downloaded", async () => {
  const file = path.join(dir, "plan.md");
  await fs.writeFile(file, "");
  downloadToRead.mockImplementationOnce(async () => {
    await fs.writeFile(file, Buffer.from("\uFEFFthe plan: café", "utf16le"));
    return true;
  });
  await call(files.copyText, { path: file }, options);
  expect(clipboardState.text).toBe("the plan: café");
});

it("refuses the text of a file that has none", async () => {
  const file = path.join(dir, "odd.txt");
  await fs.writeFile(file, Buffer.from([0, 1, 2, 3, 0, 255]));
  await expect(
    call(files.copyText, { path: file }, options),
  ).rejects.toMatchObject({ code: "NOT_TEXT" });
});

it.each([
  ["the Mac's files", ["/a.txt"], { "text/plain": "a.txt" }, true],
  ["text alone, on the Mac", [], { "text/plain": "a.txt" }, false],
  [
    "a URI list beside text, elsewhere",
    undefined,
    { "text/plain": "a.txt", "text/uri-list": "file:///a.txt" },
    true,
  ],
  ["text alone, elsewhere", undefined, { "text/plain": "a.txt" }, false],
] as const)(
  "offers Paste for %s",
  async (_case, pasteboard, holds, hasFiles) => {
    clipboardState.pasteboard = pasteboard ? [...pasteboard] : undefined;
    clipboardState.holds = holds;
    expect(await call(files.clipboardHasFiles, undefined, options)).toEqual({
      hasFiles,
    });
  },
);

// Placing things into a folder is planned and carried out by
// `finder-placing`, whose own tests cover every case and every failure;
// these cover the routes over it, with no Trash involved.

/** A folder `from` holding `notes.txt` and `pics/a.jpg`, and an empty folder `into` beside it. */
async function placeFixture() {
  const from = path.join(dir, "from");
  const into = path.join(dir, "into");
  await fs.mkdir(path.join(from, "pics"), { recursive: true });
  await fs.mkdir(into);
  await fs.writeFile(path.join(from, "notes.txt"), "notes");
  await fs.writeFile(path.join(from, "pics", "a.jpg"), "a");
  return {
    from,
    into,
    sources: [path.join(from, "notes.txt"), path.join(from, "pics")],
  };
}

it("finds the names a drop would land on, but not one going back into its own folder", async () => {
  const { from, into, sources } = await placeFixture();
  await fs.mkdir(path.join(into, "pics"));

  const { clashes } = await call(
    files.clashes,
    { folder: into, op: "move", paths: sources },
    options,
  );
  expect(
    clashes.map((clash) => [
      clash.name,
      clash.kind,
      clash.with.by,
      clash.with.kind,
    ]),
  ).toEqual([["pics", "folder", "entry", "folder"]]);
  // Both, as the dialog shows them: a folder with its date and no size.
  const there = path.join(await fs.realpath(into), "pics");
  expect(clashes[0]).toMatchObject({
    modifiedAt: (await fs.stat(path.join(from, "pics"))).mtimeMs,
    with: { modifiedAt: (await fs.stat(there)).mtimeMs, path: there },
  });
  expect(clashes[0]?.size ?? clashes[0]?.with.size).toBeUndefined();
  await fs.writeFile(path.join(into, "notes.txt"), "other notes");
  const [file] = (
    await call(
      files.clashes,
      { folder: into, op: "move", paths: sources },
      options,
    )
  ).clashes;
  expect([file?.size, file?.with.size]).toEqual([5, 11]);
  expect(
    await call(
      files.clashes,
      { folder: from, op: "copy", paths: sources },
      options,
    ),
  ).toEqual({ clashes: [] });
});

it("copies in, keeping both where answered, and one undo takes all of it back", async () => {
  const { shell } = await import("electron");
  // oxlint-disable-next-line no-restricted-properties -- the stand-in for it
  shell.trashItem = (at: string) => fs.rm(at, { recursive: true });
  const { into, sources } = await placeFixture();
  await fs.writeFile(path.join(into, "notes.txt"), "already here");
  const [notes] = sources;
  if (!notes) throw new Error("no sources");

  const copied = await call(
    files.copyInto,
    { folder: into, paths: sources, resolutions: { [notes]: "keepBoth" } },
    options,
  );

  expect(copied.placed.map((each) => path.basename(each.path))).toEqual([
    "notes 2.txt",
    "pics",
  ]);
  expect(await call(files.undo, undefined, options)).toMatchObject({
    kind: "copy",
  });
  expect(await fs.readdir(into)).toEqual(["notes.txt"]);
});

it("undoes a copy the Mac's own Trash call refuses through Finder, and leaves Finder out at launch", async () => {
  const { into, sources } = await placeFixture();
  mac.refusesTrash = true;
  mac.recycle.mockRejectedValue(new Error("refused"));
  mac.finder.mockRejectedValue(new Error("not allowed"));
  await call(files.copyInto, { folder: into, paths: sources }, options);

  await call(files.undo, undefined, options);
  // Finder was asked for each copy, and refused: both wait set aside.
  expect(mac.finder).toHaveBeenCalledTimes(sources.length);
  expect(await fs.readdir(into)).toHaveLength(sources.length);

  mac.finder.mockClear();
  mac.recycle.mockClear();
  await finishPlacingLeftovers();
  expect(mac.recycle).toHaveBeenCalledTimes(sources.length);
  expect(mac.finder).not.toHaveBeenCalled();

  mac.recycle.mockImplementation(async (at) => {
    await fs.rm(at, { recursive: true });
    return null;
  });
  await finishPlacingLeftovers();
  expect(await fs.readdir(into)).toEqual([]);
});

it("refuses a clash it has no answer for, touching nothing", async () => {
  const { into, sources } = await placeFixture();
  await fs.writeFile(path.join(into, "notes.txt"), "already here");

  await expect(
    call(files.copyInto, { folder: into, paths: sources }, options),
  ).rejects.toMatchObject({ code: "CANNOT_PLACE" });
  expect(await fs.readdir(into)).toEqual(["notes.txt"]);
});

it("moves the Finder's own rows on one disk, and one undo puts them back", async () => {
  const { from, into, sources } = await placeFixture();

  await call(files.moveInto, { folder: into, paths: sources }, options);
  expect(await fs.readdir(from)).toEqual([]);

  expect(await call(files.undo, undefined, options)).toMatchObject({
    kind: "move",
    path: sources[0],
  });
  expect((await fs.readdir(from)).toSorted()).toEqual(["notes.txt", "pics"]);
  expect(await fs.readdir(into)).toEqual([]);
});

it("undoes a move and a rename of a file saved in the app since, keeping the edit", async () => {
  const { from, into, sources } = await placeFixture();
  await call(files.moveInto, { folder: into, paths: sources }, options);
  const { path: plan } = await call(
    files.rename,
    { name: "plan.txt", path: path.join(into, "notes.txt") },
    options,
  );
  const { version } = await call(files.read, { path: plan }, options);
  await call(
    files.write,
    { baseVersion: version, content: "edited", path: plan },
    options,
  );

  expect(await call(files.undo, undefined, options)).toMatchObject({
    kind: "rename",
  });
  expect(await call(files.undo, undefined, options)).toMatchObject({
    kind: "move",
  });
  expect(await fs.readdir(into)).toEqual([]);
  expect(await fs.readFile(path.join(from, "notes.txt"), "utf8")).toBe(
    "edited",
  );
});

it("refuses to undo a copy of a file saved in the app since", async () => {
  const { into, sources } = await placeFixture();
  await call(files.copyInto, { folder: into, paths: sources }, options);
  const copy = path.join(into, "notes.txt");
  const { version } = await call(files.read, { path: copy }, options);
  await call(
    files.write,
    { baseVersion: version, content: "edited", path: copy },
    options,
  );

  await expect(call(files.undo, undefined, options)).rejects.toThrow(
    "has been moved or replaced since it was copied",
  );
  expect(await fs.readFile(copy, "utf8")).toBe("edited");
});

it("refuses to undo a move once something it moved has changed, and puts nothing back", async () => {
  const { from, into, sources } = await placeFixture();
  await call(files.moveInto, { folder: into, paths: sources }, options);
  await fs.rename(path.join(into, "pics"), path.join(into, "photos"));

  await expect(call(files.undo, undefined, options)).rejects.toThrow(
    "“pics” has been moved or replaced since it was moved.",
  );
  expect(await fs.readdir(from)).toEqual([]);
});

it("leaves a row dropped on its own folder where it is, and refuses a folder into itself", async () => {
  const { from, sources } = await placeFixture();

  expect(
    await call(files.moveInto, { folder: from, paths: sources }, options),
  ).toEqual({
    failure: null,
    journalId: null,
    placed: [],
    protection: null,
    skipped: [],
    trashed: [],
  });
  await expect(
    call(
      files.moveInto,
      { folder: path.join(from, "pics"), paths: [path.join(from, "pics")] },
      options,
    ),
  ).rejects.toMatchObject({ code: "CANNOT_PLACE" });
});

it.each([
  ["Windows' ransomware protection blocked it", true],
  ["it failed for any other reason", false],
])(
  "says a write failed because %s only when Defender's log names the block",
  async (_name, blocked) => {
    // Under a file, so making the folder fails however the disk is set up.
    const file = path.join(dir, "file.txt");
    await fs.writeFile(file, "");
    const block = {
      folder: path.join(dir, "Documents"),
      programs: [path.join(dir, "Instrument.exe")],
    };
    protection.block = blocked ? block : undefined;

    await expect(
      call(files.newFolder, { parent: file }, options),
    ).rejects.toMatchObject(
      blocked
        ? { code: "WINDOWS_PROTECTION", data: block }
        : { code: "CANNOT_WRITE" },
    );
  },
);

it("moves a project's folder to the Trash only where Delete Project may, judged again whatever was offered", async () => {
  const home = path.join(dir, "home");
  fakeHome.path = home;
  workspace.folder = path.join(dir, "Instrument");
  const garden = path.join(dir, "Garden");
  const shared = path.join(dir, "Shared");
  for (const folder of [home, workspace.folder, garden, shared]) {
    await fs.mkdir(folder, { recursive: true });
  }
  listed.projects = [
    { folder: garden, id: "garden" },
    { folder: shared, id: "shared" },
    { folder: shared, id: "also-shared" },
    { folder: home, id: "home" },
    { folder: workspace.folder, id: "workspace" },
    { folder: path.join(dir, "Gone"), id: "gone" },
    { id: "elsewhere" },
  ].map((project) => ({ ...project, created: new Date(0), name: project.id }));
  const trashed: string[] = [];
  const { shell } = await import("electron");
  // oxlint-disable-next-line no-restricted-properties -- the stand-in for it
  shell.trashItem = async (at: string) => {
    trashed.push(at);
    await fs.rm(at, { recursive: true });
  };
  const toTrash = (projectId: string) =>
    call(files.projectFolderToTrash, { projectId }, options);

  expect(await toTrash("garden")).toEqual({ folder: garden });
  // The host's run ending under the read has it made again in the next.
  listed.endsUnder = new LinkClosedError();
  expect(await toTrash("garden")).toEqual({ folder: garden });
  for (const refused of ["shared", "home", "workspace", "gone", "elsewhere"]) {
    expect(await toTrash(refused)).toBeNull();
    await expect(
      call(files.trashProjectFolder, { projectId: refused }, options),
    ).rejects.toMatchObject({ code: "PROTECTED" });
  }
  expect(trashed).toEqual([]);

  // Not while a chat just deleted with the project may be at work in it, asked
  // again of the next run where the host's ends under the wait.
  let stopped = () => {};
  listed.deletedChatsStopped
    .mockClear()
    .mockRejectedValueOnce(new LinkClosedError())
    .mockReturnValueOnce(
      new Promise<void>((resolve) => {
        stopped = resolve;
      }),
    );
  const trashing = call(
    files.trashProjectFolder,
    { projectId: "garden" },
    options,
  );
  await vi.waitFor(() => {
    expect(listed.deletedChatsStopped).toHaveBeenCalledTimes(2);
  });
  await new Promise(setImmediate);
  expect(trashed).toEqual([]);
  stopped();
  await trashing;
  expect(trashed).toEqual([garden]);
  expect(await fs.stat(garden).catch(() => null)).toBeNull();
  expect(await fs.stat(shared).then((stats) => stats.isDirectory())).toBe(true);
});

it("lets only the app's own programs through Windows' ransomware protection", async () => {
  const real = process.platform;
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const python = String.raw`C:\Users\windows-user\.instrument\runtime\python\python.exe`;
    await call(
      files.allowThroughProtection,
      {
        programs: [
          python,
          String.raw`C:\Users\windows-user\Downloads\other.exe`,
        ],
      },
      options,
    );
    expect(protection.letThrough).toEqual([[python, process.execPath]]);
  } finally {
    Object.defineProperty(process, "platform", { value: real });
  }
});

it.skipIf(!LINKS_FILES)(
  "duplicates a folder with its relative links leading into the copy",
  async () => {
    const folder = path.join(dir, "Garden");
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, "plan.md"), "plan");
    await fs.symlink("plan.md", path.join(folder, "latest.md"));

    const copy = await call(files.duplicate, { path: folder }, options);

    expect(await fs.readlink(path.join(copy.path, "latest.md"))).toBe(
      "plan.md",
    );
  },
);

it.runIf(process.platform === "darwin")(
  "saves over a file with its Finder tags, comment and creation date, and no other attribute",
  async () => {
    const file = path.join(dir, "notes.md");
    await fs.writeFile(file, "old");
    const xattr = (...args: string[]) =>
      execFileSync("/usr/bin/xattr", args, { encoding: "utf8" });
    const kept = {
      "com.apple.FinderInfo": `${"00".repeat(9)}0C${"00".repeat(22)}`,
      "com.apple.metadata:_kMDItemUserTags": "62706C6973743030A0",
      "com.apple.metadata:kMDItemFinderComment": "62706C697374303051",
    };
    for (const [name, value] of Object.entries(kept)) {
      xattr("-wx", name, value, file);
    }
    xattr("-w", "com.apple.quarantine", "0081;0;Test;", file);
    const made = new Date("2020-01-02T03:04:05.000Z");
    await fs.utimes(file, made, made);
    await fs.chmod(file, 0o444);

    await call(files.write, { content: "new", path: file }, options);

    expect(await fs.readFile(file, "utf8")).toBe("new");
    for (const [name, value] of Object.entries(kept)) {
      expect(xattr("-px", name, file).replaceAll(/\s/g, "")).toBe(value);
    }
    expect(xattr(file)).not.toContain("com.apple.quarantine");
    const stats = await fs.stat(file);
    expect(stats.birthtime).toEqual(made);
    expect(stats.mtimeMs).toBeGreaterThan(made.getTime() + 1000);
    expect(stats.mode & 0o777).toBe(0o444);
  },
);
