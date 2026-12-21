import {
  PRIVATE_FOLDER_NAME,
  SETTINGS_FILE_NAME,
} from "@instrument-org/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { projectRecords, projectsStore } from "./chat/project-records";
import { readProjects } from "./chat/legacy-projects";
import {
  PROJECT_FILE_NAME,
  PROJECT_ID_FILE_NAME,
  PROJECTS_FOLDER_NAME,
} from "./chat/project-file";
import {
  convertProjectsToProjectFiles,
  moveProjectsToFolder,
} from "./projects-move";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { workspaceLayout } from "./workspace-layout";

let root: string;
/** Where builds before projects were out in the open hid them, `.instrument/topics/`. */
const hiddenDir = () => workspaceLayout(root).topicsDir;
const folder = () => path.join(root, PROJECTS_FOLDER_NAME);
const previous = getWorkspaceConfig();

/** A project as the build before this one wrote it: two files, both hidden. */
async function writeOldProject(
  dir: string,
  name: string,
  { instructions, ...settings }: Record<string, unknown> = {},
): Promise<void> {
  await fs.mkdir(path.join(dir, name, PRIVATE_FOLDER_NAME), {
    recursive: true,
  });
  await fs.writeFile(
    path.join(dir, name, PRIVATE_FOLDER_NAME, SETTINGS_FILE_NAME),
    JSON.stringify({
      createdAt: Date.parse("2026-09-02T14:14:00.921Z"),
      id: `top_${name}`,
      ...settings,
    }),
  );
  if (typeof instructions === "string") {
    await fs.writeFile(
      path.join(dir, name, "instructions.md"),
      `${instructions}\n`,
    );
  }
}

function projectFile(name: string): Promise<string> {
  return fs.readFile(path.join(folder(), name, PROJECT_FILE_NAME), "utf8");
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "projects-move-test-"));
  setWorkspaceConfig({
    ...previous,
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, ".machine")),
  });
});

afterEach(async () => {
  setWorkspaceConfig(previous);
  await fs.rm(root, { force: true, recursive: true });
});

describe("moveProjectsToFolder", () => {
  it("brings the projects out where the person can read them", async () => {
    await writeOldProject(hiddenDir(), "Kitchen");

    const moved = await moveProjectsToFolder(root);

    expect(moved).toEqual({
      count: 1,
      kind: "moved",
      left: 0,
      where: folder(),
    });
    await expect(fs.readdir(hiddenDir())).rejects.toThrow();
  });

  it("brings a hidden project in beside the ones the person already has", async () => {
    await writeOldProject(hiddenDir(), "Kitchen");
    await writeOldProject(folder(), "Theirs");

    const moved = await moveProjectsToFolder(root);

    expect(moved).toEqual({
      count: 1,
      kind: "moved",
      left: 0,
      where: folder(),
    });
    expect((await fs.readdir(folder())).toSorted()).toEqual([
      "Kitchen",
      "Theirs",
    ]);
    await expect(fs.readdir(hiddenDir())).rejects.toThrow();
  });

  it("does nothing for a workspace with no projects hidden away", async () => {
    expect(await moveProjectsToFolder(root)).toEqual({ kind: "none" });

    await fs.mkdir(hiddenDir(), { recursive: true });
    expect(await moveProjectsToFolder(root)).toEqual({ kind: "none" });
  });

  it("finds nothing to move on a second launch", async () => {
    await writeOldProject(hiddenDir(), "Kitchen");
    await moveProjectsToFolder(root);

    expect(await moveProjectsToFolder(root)).toEqual({ kind: "none" });
    expect(await fs.readdir(folder())).toEqual(["Kitchen"]);
  });
});

describe("convertProjectsToProjectFiles", () => {
  it("makes a record and an AGENTS.md of the two files, and takes the old ones away", async () => {
    await writeOldProject(folder(), "Kitchen", {
      about: "Kitchen plans and appliances",
      color: "amber",
      emoji: "🍳",
      folders: [{ path: "/Users/someone/Kitchen plans" }],
      instructions: "The standing instructions.",
      projectId: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
    });

    const converted = await convertProjectsToProjectFiles();

    expect(converted).toEqual({
      done: ["converted Kitchen to its record"],
      left: [],
    });
    expect(await projectFile("Kitchen")).toMatchInlineSnapshot(`
      "---
      folders:
        - path: /Users/someone/Kitchen plans
      ---

      The standing instructions.
      "
    `);
    expect(projectRecords(await projectsStore()).get("top_Kitchen")).toEqual({
      about: "Kitchen plans and appliances",
      color: "amber",
      created: "2026-09-02T14:14:00Z",
      emoji: "🍳",
      legacyId: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
    });
    expect(await fs.readdir(path.join(folder(), "Kitchen"))).toEqual([
      PROJECT_ID_FILE_NAME,
      PROJECT_FILE_NAME,
    ]);
    // And the project reads back as the one the two files held, its folders a
    // key this build carries for the launch that grants them on this
    // computer (`moveProjectFolders`) and otherwise does not read.
    expect(await readProjects()).toEqual([
      {
        about: "Kitchen plans and appliances",
        color: "amber",
        created: new Date("2026-09-02T14:14:00.000Z"),
        emoji: "🍳",
        id: "top_Kitchen",
        instructions: "The standing instructions.",
        legacyId: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
        name: "Kitchen",
        others: { folders: [{ path: "/Users/someone/Kitchen plans" }] },
      },
    ]);
  });

  it("keeps a retired project retired, and a settings key it does not know", async () => {
    await writeOldProject(folder(), "Trips", {
      retired: true,
      sortsAfter: "Kitchen",
    });

    await convertProjectsToProjectFiles();

    expect(
      projectRecords(await projectsStore()).get("top_Trips")?.retired,
    ).toBe(true);
    expect(await projectFile("Trips")).toBe("---\nsortsAfter: Kitchen\n---\n");
  });

  it("leaves a project that already has its file alone", async () => {
    await writeOldProject(folder(), "Kitchen", {
      instructions: "The old ones.",
    });
    await convertProjectsToProjectFiles();
    const written = await projectFile("Kitchen");
    // The person edits the file the conversion wrote.
    await fs.writeFile(
      path.join(folder(), "Kitchen", PROJECT_FILE_NAME),
      written.replace("The old ones.", "What I actually want."),
    );
    // And an old settings file turns up again beside it, from a sync.
    await writeOldProject(folder(), "Kitchen", {
      instructions: "The old ones.",
    });

    const converted = await convertProjectsToProjectFiles();

    expect(converted).toEqual({ done: [], left: [] });
    expect(await projectFile("Kitchen")).toContain("What I actually want.");
    expect((await readProjects())[0]?.instructions).toBe(
      "What I actually want.",
    );
  });

  it("finds nothing to convert on a second launch", async () => {
    await writeOldProject(folder(), "Kitchen");
    expect((await convertProjectsToProjectFiles()).done).toHaveLength(1);

    expect(await convertProjectsToProjectFiles()).toEqual({
      done: [],
      left: [],
    });
  });

  it("leaves a folder of the person's that was never a project", async () => {
    await fs.mkdir(path.join(folder(), "Scratch"), { recursive: true });
    await fs.writeFile(path.join(folder(), "Scratch", "notes.md"), "mine");

    expect(await convertProjectsToProjectFiles()).toEqual({
      done: [],
      left: [],
    });
    expect(await fs.readdir(path.join(folder(), "Scratch"))).toEqual([
      "notes.md",
    ]);
  });

  it("leaves the old files where they are when the settings name no project", async () => {
    await writeOldProject(folder(), "Kitchen", { id: 7 });

    const converted = await convertProjectsToProjectFiles();

    expect(converted.done).toEqual([]);
    expect(converted.left).toEqual([
      {
        reason: "Error: settings.json names no project",
        where: path.join(folder(), "Kitchen"),
      },
    ]);
    expect(
      await fs.readdir(path.join(folder(), "Kitchen", PRIVATE_FOLDER_NAME)),
    ).toEqual([SETTINGS_FILE_NAME]);
  });

  // Read as empty, the project would be written with no instructions and the
  // file that could not be read then deleted.
  it("leaves a project whose instructions are there and cannot be read", async () => {
    await writeOldProject(folder(), "Kitchen");
    // Reading a folder fails as a file that will not read does.
    await fs.mkdir(path.join(folder(), "Kitchen", "instructions.md"));

    const converted = await convertProjectsToProjectFiles();

    expect(converted.done).toEqual([]);
    expect(converted.left).toMatchObject([
      { where: path.join(folder(), "Kitchen") },
    ]);
    expect(
      (await fs.readdir(path.join(folder(), "Kitchen"))).toSorted(),
    ).toEqual([PRIVATE_FOLDER_NAME, "instructions.md"]);
  });

  it("does nothing for a workspace with no Projects folder", async () => {
    expect(await convertProjectsToProjectFiles()).toEqual({
      done: [],
      left: [],
    });
  });
});
