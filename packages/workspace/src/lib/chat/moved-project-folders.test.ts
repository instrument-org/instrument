import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { withTempDir } from "../../test/helpers/temp-dir";
import { usePlaces } from "../../test/helpers/use-places";
import { settleRecordsCopies } from "../local-records/held-copies";
import { updatePermissionSettings } from "../permissions/rules";
import { closeHeldStores } from "../synced-store/held-stores";
import { findProjectFoldersWith } from "./moved-project-folders";
import {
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
