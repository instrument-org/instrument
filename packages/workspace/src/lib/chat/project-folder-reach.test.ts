import { okAsync } from "neverthrow";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatReach } from "../permissions/chat-rules";
import { updateJsonRecordSync } from "../json-record-file";
import {
  markedWhereNoSettings,
  moveProjectFolders,
} from "../permissions/move-project-folders";
import { addProjectFoldersSync } from "../permissions/project-folders";
import { runningPlace } from "../synced-store/held-stores";
import { adoptProjectFolders } from "./adopt-project-folders";
import { writeProject } from "./legacy-projects";
import { toTheSecond } from "./project-file";
import { permissionsFileIn } from "../permissions/permissions-file";
import { readPermissionSettings, reachOf } from "../permissions/rules";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  createProject,
  listProjects,
  PROJECT_FILE_NAME,
  projectsDir,
  updateProject,
} from "./projects";

// Which project the chat is filed under, as its session says.
const filed = vi.hoisted(() => ({ project: undefined as string | undefined }));

vi.mock(import("../record-folders"), async (importOriginal) => ({
  ...(await importOriginal()),
  sessionOfChat: () => StoreId.newSessionId(),
}));
vi.mock(import("../chat-reads"), () => ({
  ChatReads: {
    chatSession: () => okAsync({ project: filed.project } as never),
  } as never,
}));

const chatId = ChatIdSchema.parse("chat-project-reach");
let root: string;
let machineDir: string;
let outside: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "project-reach-"));
  machineDir = fs.mkdtempSync(path.join(os.tmpdir(), "project-reach-machine-"));
  // A folder of the person's, outside the workspace and the home folder,
  // which nothing but a grant opens to a change.
  outside = fs.mkdtempSync(path.join(os.tmpdir(), "project-reach-outside-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
  });
  filed.project = undefined;
});

afterEach(() => {
  for (const dir of [root, machineDir, outside]) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

/** Writes a `folders:` key into a project's file, as the agent could. */
function listInProjectFile(name: string, folder: string) {
  fs.writeFileSync(
    path.join(projectsDir(), name, PROJECT_FILE_NAME),
    `---\nfolders:\n  - path: ${folder}\n---\n${projectFileText(name)}`,
  );
}

/** A project's `AGENTS.md`, empty where it has none. */
function projectFileText(name: string): string {
  try {
    return fs.readFileSync(
      path.join(projectsDir(), name, PROJECT_FILE_NAME),
      "utf8",
    );
  } catch {
    return "";
  }
}

/** Leaves the permission settings a build before this one kept on this computer. */
function ranHereBefore() {
  fs.writeFileSync(permissionsFileIn(machineDir), "{}\n");
}

/** Whether the chat reaches `folder`, and what its rules say to a change in it. */
async function reachOfChat(folder: string) {
  const { folders, rules } = await chatReach(chatId);
  return {
    reached: Object.keys(folders).includes(folder),
    write: reachOf(rules, path.join(folder, "notes.md"), "write").level,
  };
}

describe("a project's folders", () => {
  it("are reached from this computer's permission settings", async () => {
    const project = await createProject({ name: "Taxes" });
    filed.project = project.id;

    await updateProject(project.id, { folders: [{ path: outside }] });

    expect(await reachOfChat(outside)).toEqual({
      reached: true,
      write: "allow",
    });
    expect(projectFileText("Taxes")).not.toContain(outside);
    expect((await listProjects())[0]?.folders).toEqual([{ path: outside }]);
  });

  it("are never widened by a `folders:` key written into the project's file", async () => {
    const project = await createProject({ name: "Taxes" });
    filed.project = project.id;
    await moveProjectFolders({ machineDir });

    listInProjectFile("Taxes", outside);

    expect(await reachOfChat(outside)).toEqual({
      reached: false,
      write: "ask",
    });
    // Nor by the launch after, which has moved what the file listed once.
    expect(await moveProjectFolders({ machineDir })).toEqual({
      moved: 0,
    });
    expect(await reachOfChat(outside)).toEqual({
      reached: false,
      write: "ask",
    });
  });

  // A computer a build that called projects topics already moved them on,
  // marked as that build marked it.
  it("are never widened after an upgrade from a build that marked the move as topics", async () => {
    const project = await createProject({ name: "Taxes" });
    filed.project = project.id;
    fs.writeFileSync(
      permissionsFileIn(machineDir),
      JSON.stringify({ topicFoldersMoved: true, topics: {} }),
    );
    listInProjectFile("Taxes", outside);

    expect(await moveProjectFolders({ machineDir })).toEqual({
      moved: 0,
    });
    expect(await reachOfChat(outside)).toEqual({
      reached: false,
      write: "ask",
    });
  });

  // A launch on a computer new to the workspace carries a chat's grants and
  // a 1.x project's folders into the settings before the project files are
  // read, and settings made at that launch are not ones a build before left.
  it("are never widened by settings a step of the same launch wrote first", async () => {
    const project = await createProject({ name: "Taxes" });
    filed.project = project.id;
    listInProjectFile("Taxes", outside);

    expect(markedWhereNoSettings(machineDir)).toBe(true);
    updateJsonRecordSync(permissionsFileIn(machineDir), () => ({ chats: {} }));

    expect(await moveProjectFolders({ machineDir })).toEqual({
      moved: 0,
    });
    expect(await reachOfChat(outside)).toEqual({
      reached: false,
      write: "ask",
    });
  });
});

describe("moveProjectFolders", () => {
  it("takes what a project's file listed onto this computer once, and out of the file", async () => {
    const project = await writeProject({
      created: toTheSecond(new Date()),
      id: "prj_TAXES",
      name: "Taxes",
    });
    filed.project = project.id;
    listInProjectFile("Taxes", outside);
    ranHereBefore();

    expect(await moveProjectFolders({ machineDir })).toEqual({
      moved: 1,
    });

    expect((await readPermissionSettings()).projects).toEqual({
      [project.id]: {
        folders: [{ addedAt: expect.any(Date), path: outside }],
      },
    });
    // Nothing else was in it, so the file goes with the key.
    expect(
      fs.existsSync(path.join(projectsDir(), "Taxes", PROJECT_FILE_NAME)),
    ).toBe(false);
    // Reached once the launch after it adopts the project.
    await adoptProjectFolders({ machineDir, place: runningPlace() });
    expect(await reachOfChat(outside)).toEqual({
      reached: true,
      write: "allow",
    });
  });

  it("keeps what this computer already granted, with the file's after it", async () => {
    const project = await writeProject({
      created: toTheSecond(new Date()),
      id: "prj_TAXES",
      name: "Taxes",
    });
    const held = fs.mkdtempSync(path.join(outside, "held-"));
    addProjectFoldersSync({ machineDir, paths: [held], projectId: project.id });
    listInProjectFile("Taxes", outside);

    await moveProjectFolders({ machineDir });

    expect(
      (await readPermissionSettings()).projects[project.id]?.folders.map(
        (folder) => folder.path,
      ),
    ).toEqual([held, outside]);
  });

  it("takes in nothing on a computer opening the workspace for the first time", async () => {
    const project = await createProject({ name: "Taxes" });
    filed.project = project.id;
    listInProjectFile("Taxes", outside);

    expect(await moveProjectFolders({ machineDir })).toEqual({
      moved: 0,
    });

    expect((await readPermissionSettings()).projects).toEqual({});
    expect(await reachOfChat(outside)).toEqual({
      reached: false,
      write: "ask",
    });
    // The file is left for the computer that granted it, and no launch of
    // this one reads it after.
    expect(projectFileText("Taxes")).toContain(outside);
    expect(await moveProjectFolders({ machineDir })).toEqual({
      moved: 0,
    });
    expect(await reachOfChat(outside)).toEqual({
      reached: false,
      write: "ask",
    });
  });
});
