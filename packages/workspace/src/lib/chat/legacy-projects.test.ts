import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DeviceIdSchema } from "../../schemas/device-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { readProjects, writeProject } from "./legacy-projects";
import {
  PROJECT_FILE_NAME,
  PROJECT_ID_FILE_NAME,
  toTheSecond,
} from "./project-file";
import {
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";
import { folderProjectId, projectsDir } from "./projects";

// The folders are at the workspace root, so each test gets a root of its
// own, removed after it.
const roots: string[] = [];

beforeEach(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "legacy-projects-"));
  roots.push(root);
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, ".machine")),
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

/** A project as a launch step writes one: its folder, id file and record. */
function made(name: string, id = folderProjectId(name)) {
  return writeProject({ created: toTheSecond(new Date()), id, name });
}

describe("readProjects", () => {
  it("names each project for its folder, and follows a folder renamed by hand", async () => {
    const trips = await made("Trips", "prj_TRIPS");
    await fs.rename(
      path.join(projectsDir(), "Trips"),
      path.join(projectsDir(), "Away"),
    );

    expect(await readProjects()).toEqual([{ ...trips, name: "Away" }]);
    expect(idFileOf("Away")).toBe("prj_TRIPS");
  });

  it("lists every folder as a project, the person's own included, and none of the system's", async () => {
    await fs.mkdir(path.join(projectsDir(), "Garden"), { recursive: true });
    await fs.mkdir(path.join(projectsDir(), "Repo"));
    await fs.writeFile(
      path.join(projectsDir(), "Repo", PROJECT_FILE_NAME),
      "# Repo\n\nRun the tests first.\n",
    );
    await fs.mkdir(path.join(projectsDir(), ".git"));
    await fs.writeFile(path.join(projectsDir(), "notes.txt"), "not a folder");

    const listed = await readProjects();

    expect(
      listed.map(({ id, instructions, name }) => ({ id, instructions, name })),
    ).toEqual([
      {
        id: folderProjectId("Garden"),
        instructions: undefined,
        name: "Garden",
      },
      {
        id: folderProjectId("Repo"),
        instructions: "# Repo\n\nRun the tests first.",
        name: "Repo",
      },
    ]);
    expect(await storeOf(folderProjectId("Garden"))).toBeDefined();
  });

  it("makes a copy of a project's folder a project of its own", async () => {
    const trips = await made("Trips");
    await fs.cp(
      path.join(projectsDir(), "Trips"),
      path.join(projectsDir(), "Trips copy"),
      { recursive: true },
    );

    expect((await readProjects()).map(({ id, name }) => [name, id])).toEqual([
      ["Trips", trips.id],
      ["Trips copy", folderProjectId("Trips copy")],
    ]);
    expect(idFileOf("Trips copy")).toBe(folderProjectId("Trips copy"));
  });

  it("keeps a project's id for its folder while its AGENTS.md cannot be read", async () => {
    const trips = await made("Trips", "prj_TRIPS");
    // A file that is there but cannot be read, on every system.
    await fs.mkdir(path.join(projectsDir(), "Trips", PROJECT_FILE_NAME));

    expect(await readProjects()).toEqual([]);
    expect(idFileOf("Trips")).toBe(trips.id);
  });

  it("leaves a folder whose id file cannot be read, and lists the others", async () => {
    const home = await made("Home");
    const trips = path.join(projectsDir(), "Trips");
    // A folder in the id file's place reads as an error that is not "missing".
    await fs.mkdir(path.join(trips, PROJECT_ID_FILE_NAME), { recursive: true });

    expect(await readProjects()).toMatchObject([{ id: home.id }]);
    expect(
      fsSync.statSync(path.join(trips, PROJECT_ID_FILE_NAME)).isDirectory(),
    ).toBe(true);
  });

  it("takes the record of the computer that made a project when it syncs in after the folder", async () => {
    const id = "prj_TRIPS";
    // The folder and its id file arrive from the other computer first.
    await fs.mkdir(path.join(projectsDir(), "Trips"), { recursive: true });
    await fs.writeFile(
      path.join(projectsDir(), "Trips", PROJECT_ID_FILE_NAME),
      `${id}\n`,
    );
    expect(await readProjects()).toMatchObject([{ id, name: "Trips" }]);

    // Then its record, written there before this computer read the folder.
    await writeProjectRecords(await otherDevice(), [
      {
        at: Date.UTC(2026, 0, 1),
        id,
        record: { color: "blue", created: "2026-01-01T00:00:00Z", emoji: "🧳" },
      },
    ]);
    await (await projectsStore()).look();

    expect(await readProjects()).toMatchObject([
      { color: "blue", emoji: "🧳", id, name: "Trips" },
    ]);
  });

  it("writes a new folder's id down only once its own could no longer be syncing in", async () => {
    await fs.mkdir(path.join(projectsDir(), "Garden"), { recursive: true });

    await readProjects();
    const whileNew = idFileOf("Garden");
    vi.useFakeTimers({ now: Date.now() + 10 * 60 * 1000, toFake: ["Date"] });
    await readProjects();

    expect(whileNew).toBeUndefined();
    expect(idFileOf("Garden")).toBe(folderProjectId("Garden"));
  });
});

describe("writeProject", () => {
  it("keeps the name, home and hints a 3.0 record has", async () => {
    const trips = await made("Trips");
    const store = await projectsStore();
    await writeProjectRecords(store, [
      {
        id: trips.id,
        record: {
          ...projectRecords(store).get(trips.id),
          created: "2026-01-01T00:00:00Z",
          hints: { folderName: "Trips" },
          home: "Projects/Trips",
          name: "Trips",
        },
      },
    ]);

    await writeProject({ ...trips, color: "amber" }, { keepWords: true });

    expect(await storeOf(trips.id)).toMatchObject({
      color: "amber",
      hints: { folderName: "Trips" },
      home: "Projects/Trips",
      name: "Trips",
    });
  });
});

/** The id a project folder's `.instrument-project` names. */
function idFileOf(folder: string): string | undefined {
  try {
    return fsSync
      .readFileSync(
        path.join(projectsDir(), folder, PROJECT_ID_FILE_NAME),
        "utf8",
      )
      .trim();
  } catch {
    return undefined;
  }
}

async function storeOf(id: string) {
  return projectRecords(await projectsStore()).get(id);
}

/** The projects store as another computer sharing the workspace has it. */
function otherDevice() {
  return projectsStore({
    device: DeviceIdSchema.parse("dev_Z9Y8X7W6"),
    rootDir: getWorkspaceConfig().rootDir,
  });
}
