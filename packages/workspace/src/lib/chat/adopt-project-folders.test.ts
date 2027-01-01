import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DeviceIdSchema } from "../../schemas/device-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { settleRecordsCopies } from "../local-records/held-copies";
import { runningPlace } from "../synced-store/held-stores";
import { adoptProjectFolders } from "./adopt-project-folders";
import { readLegacyProjects } from "./legacy-projects";
import { PROJECT_ID_FILE_NAME, toTheSecond } from "./project-file";
import {
  markProjectFoldersAdopted,
  projectFoldersAdopted,
  readProjectFolders,
} from "./project-folders-file";
import {
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";
import { folderProjectId, listProjects, projectsDir } from "./projects";
import { restoreProjectNames } from "./restore-project-names";
import { projectBefore3 } from "../../test/helpers/project-before-3";
import { usePlaces } from "../../test/helpers/use-places";

let root: string;
/** This computer's machine folder, and another computer's. */
let machine: string;
let otherMachine: string;

beforeEach(() => {
  root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "adopt-projects-")),
  );
  machine = path.join(root, ".machine");
  otherMachine = path.join(root, ".other-machine");
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(machine),
  });
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(root, { force: true, recursive: true });
});

/** This computer, as the launch names it before the workspace is up. */
const here = () => ({ machineDir: machine, place: runningPlace() });

/** Another computer sharing the workspace. */
const there = () => ({
  machineDir: otherMachine,
  place: { device: DeviceIdSchema.parse("dev_Z9Y8X7W6"), rootDir: root },
});

/** A project as a build before 3.0 left it: its folder, its id file and its record. */
function made2x(
  name: string,
  extra: { instructions?: string; retired?: true } = {},
) {
  return projectBefore3({
    created: toTheSecond(new Date("2026-06-01T00:00:00Z")),
    id: folderProjectId(name),
    name,
    ...extra,
  });
}

/** Every `.instrument-project` left under `Projects/`, by its folder. */
function markers(): Record<string, string> {
  return Object.fromEntries(
    fs.readdirSync(projectsDir()).flatMap((name) => {
      const file = path.join(projectsDir(), name, PROJECT_ID_FILE_NAME);
      return fs.existsSync(file)
        ? [[name, fs.readFileSync(file, "utf8").trim()]]
        : [];
    }),
  );
}

async function records() {
  const store = await projectsStore();
  await store.caughtUp();
  return projectRecords(store);
}

/** Settings › Permissions on a computer, granting folders under projects as a build before 3.0 did. */
function grant(machineDir: string, projects: Record<string, string[]>) {
  fs.mkdirSync(machineDir, { recursive: true });
  fs.writeFileSync(
    path.join(machineDir, "permissions.json"),
    JSON.stringify({
      projects: Object.fromEntries(
        Object.entries(projects).map(([id, paths]) => [
          id,
          {
            folders: paths.map((each) => ({
              addedAt: "2026-06-01T00:00:00.000Z",
              path: each,
            })),
          },
        ]),
      ),
    }),
  );
}

describe("adoptProjectFolders", () => {
  it("gives each project of a 2.0.11 workspace its name and folder, and takes its id file away", async () => {
    const kitchen = await made2x("Kitchen", { instructions: "Metric only." });
    const garden = await made2x("Garden", { retired: true });
    expect(Object.keys(markers()).toSorted()).toEqual(["Garden", "Kitchen"]);

    const adopted = await adoptProjectFolders(here());

    expect(adopted).toEqual({
      done: ["gave 2 projects a name and a folder"],
      left: [],
    });
    expect(await records()).toEqual(
      new Map([
        [
          kitchen.id,
          {
            created: "2026-06-01T00:00:00Z",
            home: "Projects/Kitchen",
            madeFolder: true,
            name: "Kitchen",
          },
        ],
        [
          garden.id,
          {
            created: "2026-06-01T00:00:00Z",
            home: "Projects/Garden",
            madeFolder: true,
            name: "Garden",
            retired: true,
          },
        ],
      ]),
    );
    expect(await readProjectFolders(machine)).toEqual(
      new Map([
        [kitchen.id, [path.join(projectsDir(), "Kitchen")]],
        [garden.id, [path.join(projectsDir(), "Garden")]],
      ]),
    );
    expect(markers()).toEqual({});
    expect(projectFoldersAdopted(machine)).toBe(true);
    expect(await listProjects()).toEqual([
      {
        ...kitchen,
        folder: path.join(projectsDir(), "Kitchen"),
        instructions: "Metric only.",
      },
      { ...garden, folder: path.join(projectsDir(), "Garden") },
    ]);
  });

  it("lists a project's granted folders after its own, and leaves permissions.json as it was", async () => {
    const kitchen = await made2x("Kitchen");
    grant(machine, { [kitchen.id]: ["/Users/someone/Recipes"] });
    const permissions = fs.readFileSync(
      path.join(machine, "permissions.json"),
      "utf8",
    );

    await adoptProjectFolders(here());

    expect((await readProjectFolders(machine)).get(kitchen.id)).toEqual([
      path.join(projectsDir(), "Kitchen"),
      "/Users/someone/Recipes",
    ]);
    expect(await listProjects()).toMatchObject([
      { folders: [{ path: "/Users/someone/Recipes" }], id: kitchen.id },
    ]);
    expect(
      fs.readFileSync(path.join(machine, "permissions.json"), "utf8"),
    ).toBe(permissions);
  });

  it("does nothing on a second run, and makes no project of a folder made in Projects/ since", async () => {
    await made2x("Kitchen");
    await adoptProjectFolders(here());
    const folders = fs.readFileSync(
      path.join(machine, "project-folders.json"),
      "utf8",
    );
    const before = await records();
    fs.mkdirSync(path.join(projectsDir(), "Scratch"));

    expect(await adoptProjectFolders(here())).toEqual({ done: [], left: [] });

    expect(await records()).toEqual(before);
    expect(
      fs.readFileSync(path.join(machine, "project-folders.json"), "utf8"),
    ).toBe(folders);
    expect((await listProjects()).map((project) => project.name)).toEqual([
      "Kitchen",
    ]);
  });

  it("leaves the computer to adopt again at the next launch while a project folder cannot be read", async () => {
    const kitchen = await made2x("Kitchen");
    const garden = await made2x("Garden");
    // Garden's AGENTS.md is there but cannot be read as a file just now.
    const words = path.join(projectsDir(), "Garden", "AGENTS.md");
    fs.mkdirSync(words);

    const first = await adoptProjectFolders(here());

    expect(projectFoldersAdopted(machine)).toBe(false);
    expect(first.left).toEqual([
      {
        reason:
          "a project folder could not be read, so this computer adopts them again at the next launch",
        where: projectsDir(),
      },
    ]);
    // Every marker stays, so the next launch reads every folder as before.
    expect(markers()).toEqual({ Garden: garden.id, Kitchen: kitchen.id });

    fs.rmdirSync(words);
    await adoptProjectFolders(here());

    expect(projectFoldersAdopted(machine)).toBe(true);
    expect(markers()).toEqual({});
    expect(await records()).toEqual(
      new Map([
        [
          kitchen.id,
          {
            created: "2026-06-01T00:00:00Z",
            home: "Projects/Kitchen",
            madeFolder: true,
            name: "Kitchen",
          },
        ],
        [
          garden.id,
          {
            created: "2026-06-01T00:00:00Z",
            home: "Projects/Garden",
            madeFolder: true,
            name: "Garden",
          },
        ],
      ]),
    );
  });

  it("adopts a project whose marker is still there on a computer already marked done, and only that one", async () => {
    // A computer a build that skipped an unreadable folder marked done.
    const kitchen = await made2x("Kitchen");
    const garden = await made2x("Garden");
    fs.rmSync(path.join(projectsDir(), "Kitchen", PROJECT_ID_FILE_NAME));
    await writeProjectRecords(await projectsStore(), [
      {
        id: kitchen.id,
        record: {
          created: "2026-06-01T00:00:00Z",
          home: "Projects/Kitchen",
          name: "Kitchen",
        },
      },
    ]);
    markProjectFoldersAdopted(machine);
    // A folder of the person's, which no marker makes a project.
    fs.mkdirSync(path.join(projectsDir(), "Scratch"));

    await adoptProjectFolders(here());

    expect(markers()).toEqual({});
    const adopted = await records();
    expect(adopted.size).toBe(2);
    expect(adopted.get(garden.id)).toEqual({
      created: "2026-06-01T00:00:00Z",
      home: "Projects/Garden",
      madeFolder: true,
      name: "Garden",
    });
    expect((await readProjectFolders(machine)).get(garden.id)).toEqual([
      path.join(projectsDir(), "Garden"),
    ]);
    const folders = fs.readFileSync(
      path.join(machine, "project-folders.json"),
      "utf8",
    );

    expect(await adoptProjectFolders(here())).toEqual({ done: [], left: [] });
    expect(await records()).toEqual(adopted);
    expect(
      fs.readFileSync(path.join(machine, "project-folders.json"), "utf8"),
    ).toBe(folders);
    expect((await listProjects()).map((project) => project.name)).toEqual([
      "Garden",
      "Kitchen",
    ]);
  });

  it("keeps the name and home a project already has from another computer", async () => {
    const kitchen = await made2x("Kitchen");
    await adoptProjectFolders(there());
    const named = (await records()).get(kitchen.id);

    await adoptProjectFolders(here());

    expect((await records()).get(kitchen.id)).toEqual(named);
    expect((await readProjectFolders(machine)).get(kitchen.id)).toEqual([
      path.join(projectsDir(), "Kitchen"),
    ]);
  });

  // A project renamed under a build before 3.0 keeps the id its first name
  // gave it. Once one computer has taken the marker away, a computer still
  // on that build gives the folder the id its new name gives, writes it a
  // marker and a record, and may file chats under it, until it updates.
  it("folds the second id a build before 3.0 gives a project's folder into the project", async () => {
    const cooking = await made2x("Cooking");
    fs.renameSync(
      path.join(projectsDir(), "Cooking"),
      path.join(projectsDir(), "Kitchen"),
    );
    // This computer updates first, and its records reach the workspace.
    await adoptProjectFolders(here());
    await settleRecordsCopies();
    expect(markers()).toEqual({});

    // The other computer, still on the earlier build, reads the folder once
    // it is too old to be syncing in, and grants a folder under the id it
    // gave it.
    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000, toFake: ["Date"] });
    const second = folderProjectId("Kitchen");
    expect(
      (await readLegacyProjects(there().place)).projects.map(({ id, name }) => [
        name,
        id,
      ]),
    ).toEqual([["Kitchen", second]]);
    expect(markers()).toEqual({ Kitchen: second });
    grant(otherMachine, { [second]: ["/Users/someone/Recipes"] });

    // Then it updates.
    const adopted = await adoptProjectFolders(there());

    expect(adopted.done).toEqual([
      `read ${second} as ${cooking.id}, whose folder it was given`,
    ]);
    const after = await records();
    expect(after.get(cooking.id)).toMatchObject({
      home: "Projects/Kitchen",
      name: "Kitchen",
    });
    expect(after.get(second)).toEqual({
      created: expect.any(String),
      legacyId: cooking.id,
      retired: true,
    });
    expect(markers()).toEqual({});
    expect(await readProjectFolders(otherMachine)).toEqual(
      new Map([
        [
          cooking.id,
          [path.join(projectsDir(), "Kitchen"), "/Users/someone/Recipes"],
        ],
      ]),
    );
    // What it filed under the second id reads as the project, and no menu
    // offers it twice.
    expect(
      (await listProjects()).map(({ id, name, retired }) => [
        id,
        name,
        retired,
      ]),
    ).toEqual([
      [cooking.id, "Kitchen", undefined],
      [second, "Kitchen", true],
    ]);
  });

  // A computer still on 2.0.11 writes a project's whole record on any edit,
  // with only the fields it knows, so an edit there after this computer
  // adopted the project takes its name and folder away.
  it("gives a project its name and folder back after a build before 3.0 edits it", async () => {
    const kitchen = await made2x("Kitchen");
    await adoptProjectFolders(here());
    const { created } = (await records()).get(kitchen.id) ?? {};
    const other = await projectsStore(there().place);
    await other.apply([
      { key: kitchen.id, t: "set", value: { color: "#c0392b", created } },
    ]);
    await records();
    expect(await listProjects()).toEqual([]);
    // Adopting again finds no marker, so does not bring it back.
    await adoptProjectFolders(here());
    expect(await listProjects()).toEqual([]);

    expect(await restoreProjectNames(here().place)).toEqual({
      restored: [kitchen.id],
    });

    expect((await records()).get(kitchen.id)).toEqual({
      color: "#c0392b",
      created,
      home: "Projects/Kitchen",
      madeFolder: true,
      name: "Kitchen",
    });
    expect((await listProjects()).map(({ name }) => name)).toEqual(["Kitchen"]);
    expect(await restoreProjectNames(here().place)).toEqual({ restored: [] });
  });

  it("leaves a second id read as another project, which never had a name", async () => {
    const cooking = await made2x("Cooking");
    const second = folderProjectId("Kitchen");
    await writeProjectRecords(await projectsStore(), [
      {
        id: second,
        record: {
          created: "2026-06-02T00:00:00.000Z",
          legacyId: cooking.id,
          retired: true,
        },
      },
    ]);
    await adoptProjectFolders(here());

    expect(await restoreProjectNames(here().place)).toEqual({ restored: [] });
    expect((await records()).get(second)).toMatchObject({ retired: true });
    expect((await records()).get(second)?.name).toBeUndefined();
  });
});
