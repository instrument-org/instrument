import {
  PRIVATE_FOLDER_NAME,
  SETTINGS_FILE_NAME,
} from "@instrument-org/shared";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { projectRecords, projectsStore } from "./chat/project-records";
import { readProjects, writeProject } from "./chat/legacy-projects";
import {
  PROJECT_FILE_NAME,
  PROJECT_ID_FILE_NAME,
  PROJECTS_FOLDER_NAME,
} from "./chat/project-file";
import { folderProjectId } from "./chat/projects";
import {
  convertProjectsToProjectFiles,
  moveProjectsToFolder,
  moveTopicsToProjects,
  moveProjectFrontMatterToStore,
} from "./projects-move";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { runningPlace } from "./synced-store/held-stores";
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

describe("moveTopicsToProjects", () => {
  async function writeTopic(name: string, text: string) {
    await fs.mkdir(path.join(root, "Topics", name), { recursive: true });
    await fs.writeFile(path.join(root, "Topics", name, "TOPIC.md"), text);
  }

  it("moves into a lowercase projects folder on a disk that doesn't tell the two apart", async () => {
    await writeTopic("Kitchen", "---\nid: top_1\n---\n\nInduction only.\n");
    await fs.mkdir(path.join(root, "projects", "Garden"), { recursive: true });
    const caseInsensitive = await fs
      .lstat(path.join(root, "PROJECTS"))
      .then(() => true)
      .catch(() => false);

    const moved = await moveTopicsToProjects(root);

    expect(moved.done).toContain(
      caseInsensitive
        ? "moved Topics/Kitchen to Projects/"
        : "moved Topics/ to Projects/",
    );
  });

  it("renames Topics to Projects, each TOPIC.md becoming the project's AGENTS.md", async () => {
    await writeTopic("Kitchen", "---\nid: top_1\n---\n\nInduction only.\n");
    await fs.writeFile(path.join(root, "Topics", "Kitchen", "plan.pdf"), "");

    const moved = await moveTopicsToProjects(root);

    expect(moved).toEqual({
      done: [
        "moved Topics/ to Projects/",
        "renamed Kitchen/TOPIC.md to AGENTS.md",
      ],
      left: [],
    });
    expect(await fs.readdir(root)).toEqual([PROJECTS_FOLDER_NAME]);
    expect(
      (await fs.readdir(path.join(folder(), "Kitchen"))).toSorted(),
    ).toEqual([PROJECT_FILE_NAME, "plan.pdf"]);
    expect(await readProjects()).toMatchObject([
      { id: "top_1", instructions: "Induction only.", name: "Kitchen" },
    ]);
    expect(await moveTopicsToProjects(root)).toEqual({ done: [], left: [] });
  });

  it("moves topics in beside projects already there, leaving one whose name is taken", async () => {
    await writeTopic("Kitchen", "---\nid: top_1\n---\n");
    await writeTopic("Trips", "---\nid: top_2\n---\n");
    await fs.mkdir(path.join(folder(), "Trips"), { recursive: true });

    const moved = await moveTopicsToProjects(root);

    expect(moved.left).toEqual([
      {
        reason: "Projects/ already has a Trips",
        where: path.join(root, "Topics", "Trips"),
      },
    ]);
    expect((await fs.readdir(folder())).toSorted()).toEqual([
      "Kitchen",
      "Trips",
    ]);
    expect(await fs.readdir(path.join(root, "Topics"))).toEqual(["Trips"]);
    expect(await fs.readdir(path.join(folder(), "Kitchen"))).toEqual([
      PROJECT_FILE_NAME,
    ]);
  });

  it("takes Topics away once only what the system left in it remains", async () => {
    await writeTopic("Kitchen", "---\nid: top_1\n---\n");
    await fs.writeFile(path.join(root, "Topics", ".DS_Store"), "");
    await fs.mkdir(folder(), { recursive: true });
    await fs.writeFile(path.join(folder(), ".DS_Store"), "");

    expect(await moveTopicsToProjects(root)).toEqual({
      done: [
        "moved Topics/Kitchen to Projects/",
        "renamed Kitchen/TOPIC.md to AGENTS.md",
      ],
      left: [],
    });
    expect(await fs.readdir(root)).toEqual([PROJECTS_FOLDER_NAME]);
    expect(await moveTopicsToProjects(root)).toEqual({ done: [], left: [] });
  });

  it("keeps Topics while a hidden entry of the person's is in it", async () => {
    await writeTopic("Kitchen", "---\nid: top_1\n---\n");
    await fs.mkdir(path.join(root, "Topics", ".git"));
    await fs.mkdir(folder(), { recursive: true });

    await moveTopicsToProjects(root);
    expect(await fs.readdir(path.join(root, "Topics"))).toEqual([".git"]);
  });

  it("does nothing for a workspace with no Topics folder", async () => {
    expect(await moveTopicsToProjects(root)).toEqual({ done: [], left: [] });
  });
});

describe("moveProjectFrontMatterToStore", () => {
  async function writeFile(name: string, text: string, at?: Date) {
    await fs.mkdir(path.join(folder(), name), { recursive: true });
    const file = path.join(folder(), name, PROJECT_FILE_NAME);
    await fs.writeFile(file, text);
    if (at) {
      await fs.utimes(file, at, at);
    }
  }

  it("takes an earlier build's front matter into the store, leaving the person's words", async () => {
    await writeFile(
      "Kitchen",
      "---\nid: prj_kitchen\nemoji: 🍳\ncolor: amber\nabout: Plans\ncreated: 2026-09-02T09:14:00Z\nretired: true\nprojectId: prj_old\nsortsAfter: Trips\n---\n\nInduction only.\n",
    );
    await writeFile(
      "Trips",
      "---\nid: prj_trips\ncreated: 2026-09-03T09:14:00Z\n---\n",
    );
    await writeFile("Garden", "Water on Sundays.\n");

    const settled = await moveProjectFrontMatterToStore(runningPlace());

    expect(settled).toMatchInlineSnapshot(`
      {
        "done": [
          "took Trips's front matter into its record, and removed its empty AGENTS.md",
          "took Kitchen's front matter into its record",
        ],
        "left": [],
      }
    `);
    expect(await projectFile("Kitchen")).toMatchInlineSnapshot(`
      "---
      sortsAfter: Trips
      ---

      Induction only.
      "
    `);
    expect(await projectFile("Garden")).toBe("Water on Sundays.\n");
    expect(await fs.readdir(path.join(folder(), "Trips"))).toEqual([
      PROJECT_ID_FILE_NAME,
    ]);
    const records = Object.fromEntries(projectRecords(await projectsStore()));
    expect(records).toHaveProperty(folderProjectId("Garden"));
    expect({
      prj_kitchen: records.prj_kitchen,
      prj_trips: records.prj_trips,
    }).toMatchInlineSnapshot(`
      {
        "prj_kitchen": {
          "about": "Plans",
          "color": "amber",
          "created": "2026-09-02T09:14:00Z",
          "emoji": "🍳",
          "legacyId": "prj_old",
          "retired": true,
        },
        "prj_trips": {
          "created": "2026-09-03T09:14:00Z",
        },
      }
    `);
    expect(await moveProjectFrontMatterToStore(runningPlace())).toEqual({
      done: [],
      left: [],
    });
  });

  // An older build on another computer reads a file with no front matter as
  // a project with an id drawn from its name, and writes that id and its own
  // look back into the file.
  it("absorbs what an older build writes back, keeping the record's id", async () => {
    await writeFile(
      "Kitchen",
      "---\nid: prj_kitchen\ncreated: 2026-09-02T09:14:00Z\n---\n\nInduction only.\n",
    );
    await moveProjectFrontMatterToStore(runningPlace());

    await writeFile(
      "Kitchen",
      "---\nid: prj_drawnfromname\nemoji: 🔪\ncreated: 2026-11-01T00:00:00Z\n---\n\nInduction only.\n",
      new Date(Date.now() + 60_000),
    );
    await moveProjectFrontMatterToStore(runningPlace());

    expect(projectRecords(await projectsStore()).get("prj_kitchen")).toEqual({
      created: "2026-09-02T09:14:00Z",
      emoji: "🔪",
    });
    expect(projectRecords(await projectsStore()).has("prj_drawnfromname")).toBe(
      false,
    );
    expect(await projectFile("Kitchen")).toBe("Induction only.\n");
  });

  it("lets a change made in the app since the file was written outrank it", async () => {
    await writeFile(
      "Kitchen",
      "---\nid: prj_kitchen\ncreated: 2026-09-02T09:14:00Z\n---\n",
    );
    await moveProjectFrontMatterToStore(runningPlace());
    const [kitchen] = await readProjects();
    expect(kitchen).toBeDefined();
    if (kitchen) {
      await writeProject({ ...kitchen, emoji: "🍳" });
    }

    await writeFile(
      "Kitchen",
      "---\nemoji: 🔪\n---\n",
      new Date(Date.now() - 60 * 60_000),
    );
    await moveProjectFrontMatterToStore(runningPlace());

    expect(
      projectRecords(await projectsStore()).get("prj_kitchen")?.emoji,
    ).toBe("🍳");
    await expect(projectFile("Kitchen")).rejects.toThrow();
  });

  it("keeps a project's id through a rename in a file manager", async () => {
    await writeFile(
      "Kitchen",
      "---\nid: prj_kitchen\ncreated: 2026-09-02T09:14:00Z\n---\n\nInduction only.\n",
    );
    await moveProjectFrontMatterToStore(runningPlace());

    await fs.rename(
      path.join(folder(), "Kitchen"),
      path.join(folder(), "Cooking"),
    );
    await moveProjectFrontMatterToStore(runningPlace());

    expect(await readProjects()).toMatchObject([
      { id: "prj_kitchen", instructions: "Induction only.", name: "Cooking" },
    ]);
    expect(
      fsSync
        .readFileSync(
          path.join(folder(), "Cooking", PROJECT_ID_FILE_NAME),
          "utf8",
        )
        .trim(),
    ).toBe("prj_kitchen");
  });
});
