import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { usePlaces } from "../../test/helpers/use-places";
import { settleRecordsCopies } from "../local-records/held-copies";
import { updatePermissionSettings } from "../permissions/rules";
import { DEVICE_B } from "../records/test-records";
import { closeHeldStores } from "../synced-store/held-stores";
import { syncedLine } from "../synced-store/synced-record";
import { workspaceLayout } from "../workspace-layout";
import { findProjectFoldersWith } from "./moved-project-folders";
import {
  markProjectFoldersAdopted,
  projectFoldersFileIn,
  readProjectFolders,
} from "./project-folders-file";
import { projectRecords, projectsStore } from "./project-records";
import { createProject, listProjects } from "./projects";

const dir = withTempDir("moved-project-folders");
const at = (...segments: string[]) => path.join(dir.path, ...segments);

/** Finds a folder by its id as a disk does, by looking through the test's own. */
function pathOfFileId(_folder: string, fileId: string) {
  const found = fs
    .readdirSync(dir.path, { recursive: true, encoding: "utf8" })
    .map((each) => at(each))
    .find(
      (each) =>
        String(
          fs.statSync(each, { bigint: true, throwIfNoEntry: false })?.ino,
        ) === fileId,
    );
  return Promise.resolve(found);
}

beforeEach(() => {
  for (const folder of ["machine", "workspace", "Work", "Archive"]) {
    fs.mkdirSync(at(folder));
  }
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(at("workspace", "chats")),
    outputDir: undefined,
    rootDir: WorkspaceDirSchema.parse(at("workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(at("machine")),
  });
  findProjectFoldersWith(pathOfFileId, { staysAwayMs: 0 });
});
afterEach(async () => {
  findProjectFoldersWith(undefined);
  await settleRecordsCopies();
  await closeHeldStores();
});

/** A project over `Work/Garden` with `Work/Seeds` added, listed once as the app lists it. */
async function garden() {
  fs.mkdirSync(at("Work", "Garden", "Private"), { recursive: true });
  fs.mkdirSync(at("Work", "Seeds"));
  const { id } = await createProject({
    folder: at("Work", "Garden"),
    folders: [{ path: at("Work", "Seeds") }],
    name: "Garden",
  });
  await listProjects();
  return id;
}

/** Another computer's record of a project, its `seq`th, written `when` and arriving now. */
async function arrives(when: Date, id: string, value: object, seq = 0) {
  const theirs = path.join(
    workspaceLayout(at("workspace")).devicesDir,
    DEVICE_B,
  );
  fs.mkdirSync(theirs, { recursive: true });
  fs.appendFileSync(
    path.join(theirs, "projects.jsonl"),
    syncedLine({
      at: when,
      device: DEVICE_B,
      key: id,
      seq,
      t: "set",
      value,
    }),
  );
  await (await projectsStore()).caughtUp();
}

async function foldersNow(id: string) {
  const project = (await listProjects()).find((each) => each.id === id);
  return [
    project?.folder,
    ...(project?.folders ?? []).map((each) => each.path),
  ];
}

it("follows a project's folders through a move, a rename and a rename above them", async () => {
  const id = await garden();

  fs.renameSync(at("Work", "Garden"), at("Archive", "Yard"));
  expect(await foldersNow(id)).toEqual([
    at("Archive", "Yard"),
    at("Work", "Seeds"),
  ]);

  fs.renameSync(at("Archive"), at("Old"));
  fs.renameSync(at("Work"), at("Jobs"));
  expect(await foldersNow(id)).toEqual([
    at("Old", "Yard"),
    at("Jobs", "Seeds"),
  ]);
  expect((await readProjectFolders()).get(id)).toEqual([
    at("Old", "Yard"),
    at("Jobs", "Seeds"),
  ]);
});

it("moves a workspace folder's home with it, which every computer finds it by", async () => {
  const { id } = await createProject({ name: "Trips" });
  await listProjects();

  fs.renameSync(
    at("workspace", "Projects", "Trips"),
    at("workspace", "Projects", "Travel"),
  );

  expect(await foldersNow(id)).toEqual([at("workspace", "Projects", "Travel")]);
  expect(projectRecords(await projectsStore()).get(id)?.home).toBe(
    "Projects/Travel",
  );
});

it("follows the folder of a project another computer made", async () => {
  markProjectFoldersAdopted(at("machine"));
  fs.mkdirSync(at("workspace", "Projects", "Trips"), { recursive: true });
  await arrives(new Date(), "prj_theirs", {
    created: new Date().toISOString(),
    home: "Projects/Trips",
    madeFolder: true,
    name: "Trips",
  });
  expect(await foldersNow("prj_theirs")).toEqual([
    at("workspace", "Projects", "Trips"),
  ]);

  fs.renameSync(
    at("workspace", "Projects", "Trips"),
    at("workspace", "Projects", "Travel"),
  );
  expect(await foldersNow("prj_theirs")).toEqual([
    at("workspace", "Projects", "Travel"),
  ]);
});

it("leaves a project another computer made without its old folder, once that computer points it at one outside the workspace", async () => {
  markProjectFoldersAdopted(at("machine"));
  fs.mkdirSync(at("workspace", "Projects", "Trips"), { recursive: true });
  const record = { created: new Date().toISOString(), name: "Trips" };
  await arrives(new Date(Date.now() - 60_000), "prj_theirs", {
    ...record,
    home: "Projects/Trips",
  });
  expect(await foldersNow("prj_theirs")).toEqual([
    at("workspace", "Projects", "Trips"),
  ]);

  await arrives(
    new Date(),
    "prj_theirs",
    { ...record, hints: { folderName: "Trips" } },
    1,
  );
  expect(await foldersNow("prj_theirs")).toEqual([undefined]);
});

it("keeps the name another computer gave a project, whose folder's rename arrived here before the record of it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { id } = await createProject({ name: "Trips" });
  await listProjects();
  const store = await projectsStore();
  const record = projectRecords(store).get(id);

  vi.advanceTimersByTime(1000);
  const renamedAt = new Date();
  vi.advanceTimersByTime(1000);
  fs.renameSync(
    at("workspace", "Projects", "Trips"),
    at("workspace", "Projects", "Travel"),
  );
  expect(await foldersNow(id)).toEqual([at("workspace", "Projects", "Travel")]);

  await arrives(renamedAt, id, {
    ...record,
    home: "Projects/Travel",
    name: "Travel",
  });
  expect(projectRecords(store).get(id)).toMatchObject({
    home: "Projects/Travel",
    name: "Travel",
  });
});

it("takes no other folder for a deleted one, by a number its disk gave out again", async () => {
  const id = await garden();
  const file = projectFoldersFileIn(at("machine"));
  fs.rmSync(at("Work", "Garden"), { recursive: true });
  const other = fs.statSync(at("Archive"), { bigint: true });
  const anHourBefore = other.birthtimeNs - 3_600_000_000_000n;
  fs.writeFileSync(
    file,
    fs
      .readFileSync(file, "utf8")
      .replaceAll(/("fileId": ?)"\d+"/g, `$1"${other.ino}"`)
      .replaceAll(/("created": ?)"\d+"/g, `$1"${anHourBefore}"`),
  );

  expect((await foldersNow(id))[0]).toBe(at("Work", "Garden"));
});

it("follows a folder whose creation time iCloud wrote back a few nanoseconds off", async () => {
  const id = await garden();
  const file = projectFoldersFileIn(at("machine"));
  fs.writeFileSync(
    file,
    fs
      .readFileSync(file, "utf8")
      .replaceAll(
        /("created": ?)"(\d+)"/g,
        (_all, key: string, ns: string) => `${key}"${BigInt(ns) - 20n}"`,
      ),
  );

  fs.renameSync(at("Work", "Garden"), at("Archive", "Garden"));

  expect((await foldersNow(id))[0]).toBe(at("Archive", "Garden"));
});

it("stays on a path with a new folder in it, and follows that one from then on", async () => {
  const id = await garden();
  fs.renameSync(at("Work", "Garden"), at("Archive", "Backup"));
  fs.mkdirSync(at("Work", "Garden"));
  expect((await foldersNow(id))[0]).toBe(at("Work", "Garden"));

  fs.renameSync(at("Work", "Garden"), at("Work", "Yard"));

  expect((await foldersNow(id))[0]).toBe(at("Work", "Yard"));
});

it.each([
  ["into a folder that is Not allowed", ["Archive"], "never"],
  [
    "that has something in it that asks first",
    ["Work", "Garden", "Private"],
    "ask",
  ],
] as const)("leaves a folder moved %s", async (_what, closed, level) => {
  const id = await garden();
  await updatePermissionSettings((settings) => ({
    ...settings,
    folders: [
      {
        addedAt: new Date(),
        level,
        path: AbsolutePathSchema.parse(at(...closed)),
      },
    ],
  }));

  fs.renameSync(at("Work", "Garden"), at("Archive", "Garden"));

  expect((await foldersNow(id))[0]).toBe(at("Work", "Garden"));
});

/** Holds every look at `folder` until the function it answers is called, as a network drive whose server is gone does. */
function holdStat(folder: string) {
  const { stat } = fs.promises;
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const spy = vi.spyOn(fs.promises, "stat").mockImplementation((async (
    ...args: Parameters<typeof stat>
  ) => {
    if (args[0] === folder) {
      await held;
    }
    return stat(...args);
    // Passes on whichever overload it was called as.
  }) as typeof stat);
  onTestFinished(() => {
    answer();
    spy.mockRestore();
  });
  return {
    answer,
    looks: () => spy.mock.calls.filter(([each]) => each === folder).length,
  };
}

it("lists the projects while a folder's disk does not answer, and follows the folder once it does", async () => {
  const id = await garden();
  fs.mkdirSync(at("Work", "Shed"));
  const shed = await createProject({
    folder: at("Work", "Shed"),
    name: "Shed",
  });
  await listProjects();
  findProjectFoldersWith(pathOfFileId, { answerMs: 50, staysAwayMs: 0 });
  const disk = holdStat(at("Work", "Garden"));

  fs.renameSync(at("Work", "Garden"), at("Archive", "Yard"));
  fs.renameSync(at("Work", "Shed"), at("Archive", "Shed"));

  expect(await foldersNow(shed.id)).toEqual([at("Archive", "Shed")]);
  expect((await foldersNow(id))[0]).toBe(at("Work", "Garden"));
  expect(disk.looks()).toBe(1);

  disk.answer();
  // Read from the file: a list would look again and find the move itself.
  await vi.waitFor(async () => {
    expect((await readProjectFolders()).get(id)?.[0]).toBe(
      at("Archive", "Yard"),
    );
  });
});

it("reads no instructions from a folder whose disk is not answering", async () => {
  const id = await garden();
  const listed = async () =>
    (await listProjects()).find((each) => each.id === id);
  fs.writeFileSync(at("Work", "Garden", "AGENTS.md"), "Water at dusk.");
  findProjectFoldersWith(pathOfFileId, { answerMs: 50, staysAwayMs: 0 });
  const disk = holdStat(at("Work", "Garden"));

  expect(await listed()).toMatchObject({ instructionsNotRead: true });

  disk.answer();
  await vi.waitFor(async () => {
    expect((await listed())?.instructions).toBe("Water at dusk.");
  });
});
