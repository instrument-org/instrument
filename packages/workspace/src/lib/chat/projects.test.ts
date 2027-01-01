import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { utcStamp } from "../utc-stamp";
import { onAgentNews } from "../agent-news";
import { SyncedStoreBehindError } from "../synced-store/synced-store";
import { settleRecordsCopies } from "../local-records/held-copies";
import { closeHeldStores } from "../synced-store/held-stores";
import { workspacePlaces } from "../workspace-places";
import { DeviceIdSchema } from "../../schemas/device-id";
import {
  reachOf,
  readPermissionSettings,
  rulesFor,
  updatePermissionSettings,
} from "../permissions/rules";
import { readMovesAhead } from "../rewrite-stored-paths";
import { PROJECT_ID_FILE_NAME } from "./project-file";
import { readProjectFolders, setProjectFolders } from "./project-folders-file";
import {
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";
import {
  createProject,
  filedAs,
  folderProjectId,
  isProject,
  listProjects,
  restoreProject,
  retireProject,
  PROJECT_FILE_NAME,
  projectName,
  ProjectNameError,
  projectsDir,
  updateProject,
} from "./projects";
import { usePlaces } from "../../test/helpers/use-places";

// Projects' folders are at the workspace root, so each test gets a root of
// its own, removed after it rather than left in the machine's temporary
// folder.
const roots: string[] = [];

beforeEach(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "projects-"));
  roots.push(root);
  // A test that keeps the workspace apart from the Instrument folder sets
  // `outputDir` itself; every other one finds `Projects/` in the workspace.
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    outputDir: undefined,
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, ".machine")),
  });
});

afterEach(async () => {
  // The workspace's local copy sends this device's files into the folder in
  // the background; done first, or one lands while the folder is removed,
  // which Windows then refuses as not empty.
  await settleRecordsCopies();
  await closeHeldStores();
  vi.restoreAllMocks();
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

/**
 * Puts the home folder apart from the machine's temporary folder, which on
 * Windows is in it (`AppData\Local\Temp`), so a folder made there is one
 * outside the home folder on every platform.
 */
function homeApartFromTemp() {
  vi.spyOn(os, "homedir").mockReturnValue(path.join(roots[0] ?? "", "home"));
}

describe("filedAs", () => {
  const base = { created: new Date(0), name: "Kitchen remodel" };
  const known = [
    { ...base, id: "prj_live" },
    { ...base, id: "prj_gone", retired: true },
    { ...base, aliasOf: "prj_live", id: "prj_alias", retired: true },
  ];

  it.each([
    ["a live project", "prj_live", "prj_live"],
    ["a deleted project, read as unfiled", "prj_gone", undefined],
    [
      "an alias, read as the project it was folded into",
      "prj_alias",
      "prj_alias",
    ],
    ["no project", null, undefined],
  ])("files a chat under %s", (_, id, expected) => {
    expect(filedAs(known, id)?.id).toBe(expected);
  });
});

describe("projectName", () => {
  it.each([
    ["#Reddit", "Reddit"],
    ["  Pelican   News  ", "Pelican News"],
    ["a name that runs well past the limit", "a name that runs well pa"],
  ])("makes %j into %j", (raw, expected) => {
    expect(projectName(raw)).toBe(expected);
  });
});

describe("createProject", () => {
  it("adds a project with an id of its own, keeping the order", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 16), toFake: ["Date"] });
    const reddit = await createProject({ emoji: "🦆", name: "# Reddit" });
    vi.advanceTimersByTime(1000);
    const home = await createProject({ name: "Home" });
    vi.useRealTimers();

    expect(reddit.id).toMatch(/^prj_/);
    expect(reddit.name).toBe("Reddit");
    expect(reddit.emoji).toBe("🦆");
    const listed = await listProjects();
    expect(listed.map((project) => project.id)).toEqual([reddit.id, home.id]);
  });

  it("writes its record and this computer's folder list, and nothing into its folder", async () => {
    const made = await createProject({ emoji: "🛒", name: "Shopping" });

    // The id a build before 3.0 gives the same folder, so the two agree.
    expect(made.id).toBe(folderProjectId("Shopping"));
    expect(await storeOf(made.id)).toEqual({
      created: utcStamp(made.created),
      emoji: "🛒",
      home: "Projects/Shopping",
      madeFolder: true,
      name: "Shopping",
    });
    expect((await readProjectFolders()).get(made.id)).toEqual([
      path.join(projectsDir(), "Shopping"),
    ]);
    expect(fsSync.readdirSync(path.join(projectsDir(), "Shopping"))).toEqual(
      [],
    );
  });

  it("takes a folder already in Projects/ as it is", async () => {
    const garden = path.join(projectsDir(), "Garden");
    await fs.mkdir(garden, { recursive: true });
    await fs.writeFile(path.join(garden, "seeds.txt"), "tomatoes");
    await fs.writeFile(path.join(garden, PROJECT_FILE_NAME), "Water often.\n");

    const made = await createProject({ name: "Garden" });

    expect(await listProjects()).toEqual([
      { ...made, instructions: "Water often." },
    ]);
    expect(tree(projectsDir())).toEqual([
      "Garden/AGENTS.md",
      "Garden/seeds.txt",
    ]);
  });

  it("refuses instructions for a folder in Projects/ that has its own, writing nothing", async () => {
    const garden = path.join(projectsDir(), "Garden");
    await fs.mkdir(garden, { recursive: true });
    await fs.writeFile(path.join(garden, PROJECT_FILE_NAME), "Water often.\n");

    await expect(
      createProject({ instructions: "Never water.", name: "Garden" }),
    ).rejects.toThrow(ProjectNameError);

    expect(await listProjects()).toEqual([]);
    expect(
      await fs.readFile(path.join(garden, PROJECT_FILE_NAME), "utf8"),
    ).toBe("Water often.\n");
  });

  it("gives a new project an id of its own where a record already has the one its name gives", async () => {
    // A project a build before 3.0 made and lost the folder of.
    await writeProjectRecords(await projectsStore(), [
      {
        id: folderProjectId("Taxes"),
        record: { created: "2026-01-01T00:00:00Z" },
      },
    ]);

    const made = await createProject({ name: "Taxes" });

    expect(made.id).not.toBe(folderProjectId("Taxes"));
  });

  it("gives a project over a folder outside Projects/ an id its folder's name does not decide", async () => {
    // Two computers each making a project over a folder called Docs, before
    // either sees the other's, must not make one record of the two.
    const clients = await fs.mkdtemp(path.join(os.tmpdir(), "projects-a-"));
    const personal = await fs.mkdtemp(path.join(os.tmpdir(), "projects-b-"));
    roots.push(clients, personal);
    await fs.mkdir(path.join(clients, "Docs"));
    await fs.mkdir(path.join(personal, "Docs"));

    const client = await createProject({
      folder: path.join(clients, "Docs"),
      name: "Client files",
    });
    await (await projectsStore()).apply([{ key: client.id, t: "del" }]);
    const own = await createProject({
      folder: path.join(personal, "Docs"),
      name: "Personal files",
    });

    expect(client.id).toMatch(/^prj_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(client.id).not.toBe(folderProjectId("Docs"));
    expect(own.id).not.toBe(client.id);
  });
});

describe("listProjects", () => {
  it("makes no project of a folder in Projects/ on its own", async () => {
    await fs.mkdir(path.join(projectsDir(), "Garden"), { recursive: true });
    await fs.writeFile(
      path.join(projectsDir(), "Garden", PROJECT_FILE_NAME),
      "# Garden\n",
    );

    expect(await listProjects()).toEqual([]);
    expect(tree(projectsDir())).toEqual(["Garden/AGENTS.md"]);
    expect(projectRecords(await projectsStore()).size).toBe(0);
  });

  it("finds a project another computer made by its home, with the instructions there", async () => {
    const id = folderProjectId("Trips");
    await fs.mkdir(path.join(projectsDir(), "Trips"), { recursive: true });
    await fs.writeFile(
      path.join(projectsDir(), "Trips", PROJECT_FILE_NAME),
      "Aisle seats.\n",
    );
    await writeProjectRecords(await otherDevice(), [
      {
        id,
        record: {
          created: "2026-01-01T00:00:00Z",
          emoji: "🧳",
          home: "Projects/Trips",
          name: "Trips",
        },
      },
    ]);
    await (await projectsStore()).look();

    expect(await listProjects()).toEqual([
      {
        created: new Date("2026-01-01T00:00:00Z"),
        emoji: "🧳",
        folder: path.join(projectsDir(), "Trips"),
        id,
        instructions: "Aisle seats.",
        name: "Trips",
      },
    ]);
  });

  it("reads a record with no home from the first of its folders here, and lists the rest", async () => {
    const id = "prj_SITE";
    const site = await fs.mkdtemp(path.join(os.tmpdir(), "projects-site-"));
    roots.push(site);
    await fs.writeFile(path.join(site, PROJECT_FILE_NAME), "Run the tests.\n");
    await writeProjectRecords(await projectsStore(), [
      { id, record: { created: "2026-01-01T00:00:00Z", name: "Site" } },
    ]);
    await setProjectFolders(id, [site, "/Users/someone/Assets"]);

    expect(await listProjects()).toEqual([
      {
        created: new Date("2026-01-01T00:00:00Z"),
        folder: site,
        folders: [{ path: "/Users/someone/Assets" }],
        id,
        instructions: "Run the tests.",
        name: "Site",
      },
    ]);
  });

  it("reads a record folded into another as that project, retired, and changes that one for it", async () => {
    const kitchen = await createProject({ emoji: "🍳", name: "Kitchen" });
    const second = folderProjectId("Cooking");
    await writeProjectRecords(await projectsStore(), [
      {
        id: second,
        record: {
          created: "2026-01-01T00:00:00Z",
          legacyId: kitchen.id,
          retired: true,
        },
      },
    ]);

    expect(
      (await listProjects()).map(({ emoji, id, aliasOf, name, retired }) => ({
        emoji,
        id,
        aliasOf,
        name,
        retired,
      })),
    ).toEqual([
      {
        emoji: "🍳",
        id: kitchen.id,
        aliasOf: undefined,
        name: "Kitchen",
        retired: undefined,
      },
      {
        emoji: "🍳",
        id: second,
        aliasOf: kitchen.id,
        name: "Kitchen",
        retired: true,
      },
    ]);
    expect(await isProject(second)).toBe(true);
    expect(await isProject("prj_nothing")).toBe(false);

    await updateProject(second, { color: "amber" });

    expect(await storeOf(kitchen.id)).toMatchObject({ color: "amber" });
    expect(await storeOf(second)).not.toHaveProperty("color");
  });
});

describe("updateProject", () => {
  it("changes what was given and leaves the rest", async () => {
    const made = await createProject({ emoji: "🦆", name: "Reddit" });

    await updateProject(made.id, { color: "#ff0000", name: "Ducks" });

    expect(await listProjects()).toEqual([
      {
        ...made,
        color: "#ff0000",
        folder: path.join(projectsDir(), "Ducks"),
        name: "Ducks",
      },
    ]);
  });

  it("swaps an emoji for an icon and back, keeping the color", async () => {
    const made = await createProject({
      color: "amber",
      emoji: "🦆",
      name: "Reddit",
    });

    await updateProject(made.id, { emoji: "", icon: "bird" });
    const withIcon = (await listProjects())[0];
    await updateProject(made.id, { emoji: "🐤", icon: "" });
    const withEmoji = (await listProjects())[0];

    expect(
      [withIcon, withEmoji].map((each) => [each?.emoji, each?.icon]),
    ).toEqual([
      [undefined, "bird"],
      ["🐤", undefined],
    ]);
    expect(withEmoji?.color).toBe("amber");
  });

  it("keeps a field a newer build added to the record", async () => {
    const made = await createProject({ emoji: "🦆", name: "Reddit" });
    const store = await projectsStore();
    await store.apply([
      {
        key: made.id,
        t: "set",
        value: { ...projectRecords(store).get(made.id), pinned: true },
      },
    ]);

    await updateProject(made.id, { color: "#ff0000" });

    expect(store.get(made.id)).toMatchObject({
      color: "#ff0000",
      emoji: "🦆",
      name: "Reddit",
      pinned: true,
    });
  });

  it("keeps a project's emoji through a change that names no mark", async () => {
    const made = await createProject({ emoji: "🦆", name: "Reddit" });

    await updateProject(made.id, { instructions: "Old posts first." });

    expect((await listProjects())[0]?.emoji).toBe("🦆");
  });

  it("renames the folder it made in Projects/ along with the project", async () => {
    const made = await createProject({
      instructions: "Aisle seats.",
      name: "Trips",
    });

    await updateProject(made.id, { name: "Travel" });

    expect(tree(projectsDir())).toEqual(["Travel/AGENTS.md"]);
    expect(await storeOf(made.id)).toMatchObject({
      home: "Projects/Travel",
      name: "Travel",
    });
    expect((await readProjectFolders()).get(made.id)).toEqual([
      path.join(projectsDir(), "Travel"),
    ]);
    expect(await listProjects()).toEqual([
      {
        ...made,
        folder: path.join(projectsDir(), "Travel"),
        instructions: "Aisle seats.",
        name: "Travel",
      },
    ]);
  });

  it("keeps a folder closed inside a project whose folder is renamed with it", async () => {
    const made = await createProject({ name: "Trips" });
    const closed = path.join(projectsDir(), "Trips", "Private");
    await fs.mkdir(closed);
    await updatePermissionSettings((settings) => ({
      ...settings,
      folders: [
        {
          addedAt: new Date(0),
          level: "never",
          path: AbsolutePathSchema.parse(closed),
        },
      ],
    }));

    await updateProject(made.id, { name: "Travel" });

    const folder = path.join(projectsDir(), "Travel");
    const rules = rulesFor({
      extraAllows: [folder],
      settings: await readPermissionSettings(),
    });
    expect(
      ["Private/a.txt", "plan.md"].map(
        (name) => reachOf(rules, path.join(folder, name), "read").level,
      ),
    ).toEqual(["never", "allow"]);
  });

  it("tells the app where a folder renamed with its project went, and of no other change", async () => {
    const told = vi.fn();
    onTestFinished(onAgentNews(told));
    const made = await createProject({ name: "Trips" });
    await updateProject(made.id, { about: "Where to next." });
    expect(told).not.toHaveBeenCalled();

    await updateProject(made.id, { name: "Travel" });

    expect(told.mock.calls).toEqual([
      [
        {
          from: path.join(projectsDir(), "Trips"),
          to: path.join(projectsDir(), "Travel"),
          type: "projectFolderMoved",
        },
      ],
    ]);
  });

  it("notes a folder's rename until its rules are written, for the next run to follow", async () => {
    const machineDir = workspacePlaces().workspaceMachineDir;
    const made = await createProject({ name: "Trips" });
    const move = {
      from: path.join(projectsDir(), "Trips"),
      to: path.join(projectsDir(), "Travel"),
    };
    const rename = fs.rename;
    const noted: unknown[] = [];
    vi.spyOn(fsSync.promises, "rename").mockImplementation(async (from, to) => {
      if (from === move.from) {
        noted.push(...readMovesAhead(machineDir, []));
      }
      await rename(from, to);
    });

    await updateProject(made.id, { name: "Travel" });

    expect(noted).toEqual([move]);
    expect(readMovesAhead(machineDir, [])).toEqual([]);
  });

  it("waits for a program with a file open in the folder to let it be renamed", async () => {
    const made = await createProject({ name: "Trips" });
    // The tests refuse to rename a folder over an open database everywhere,
    // as Windows does over any open file.
    const holder = new DatabaseSync(
      path.join(projectsDir(), "Trips", "held.db"),
    );
    const rename = fsSync.promises.rename;
    vi.spyOn(fsSync.promises, "rename").mockImplementation(async (from, to) => {
      try {
        await rename(from, to);
      } catch (error) {
        holder.close();
        throw error;
      }
    });

    await updateProject(made.id, { name: "Travel" });

    expect(await fs.readdir(projectsDir())).toEqual(["Travel"]);
  });

  it("notes no rename of a folder that could not be renamed", async () => {
    const made = await createProject({ name: "Trips" });
    vi.spyOn(fsSync.promises, "rename").mockRejectedValue(new Error("EPERM"));

    await expect(updateProject(made.id, { name: "Travel" })).rejects.toThrow(
      "EPERM",
    );

    expect(readMovesAhead(workspacePlaces().workspaceMachineDir, [])).toEqual(
      [],
    );
  });

  it("leaves a folder's rename noted where its rules could not be written", async () => {
    const machineDir = workspacePlaces().workspaceMachineDir;
    const made = await createProject({ name: "Trips" });
    fsSync.writeFileSync(
      path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.permissions),
      "{",
    );

    await updateProject(made.id, { name: "Travel" });

    expect(readMovesAhead(machineDir, [])).toEqual([
      {
        from: path.join(projectsDir(), "Trips"),
        to: path.join(projectsDir(), "Travel"),
      },
    ]);
  });

  it("renames a folder whose name only changes case", async () => {
    const made = await createProject({ name: "Trips" });

    await updateProject(made.id, { name: "trips" });

    expect(fsSync.readdirSync(projectsDir())).toEqual(["trips"]);
    expect(await storeOf(made.id)).toMatchObject({
      home: "Projects/trips",
      name: "trips",
    });
  });

  it("refuses a name another folder in Projects/ has, changing nothing", async () => {
    const made = await createProject({ name: "Trips" });
    await fs.mkdir(path.join(projectsDir(), "Travel"));

    await expect(updateProject(made.id, { name: "Travel" })).rejects.toThrow(
      new ProjectNameError("Projects already has a folder called “Travel”"),
    );

    expect(fsSync.readdirSync(projectsDir()).toSorted()).toEqual([
      "Travel",
      "Trips",
    ]);
    expect(await storeOf(made.id)).toMatchObject({
      home: "Projects/Trips",
      name: "Trips",
    });
  });

  it.each([
    ["picked", true],
    ["found there", false],
  ])(
    "renames only the project over a folder in Projects/ it was %s, not made",
    async (_case, picked) => {
      const atlas = path.join(projectsDir(), "Atlas");
      await fs.mkdir(atlas, { recursive: true });
      await fs.writeFile(path.join(atlas, "notes.txt"), "north");
      const made = await createProject({
        ...(picked ? { folder: atlas } : {}),
        name: "Atlas",
      });
      expect(await storeOf(made.id)).not.toHaveProperty("madeFolder");

      await updateProject(made.id, { name: "Maps" });

      expect(tree(projectsDir())).toEqual(["Atlas/notes.txt"]);
      expect(await storeOf(made.id)).toMatchObject({
        home: "Projects/Atlas",
        name: "Maps",
      });
    },
  );

  it("renames only the project over a folder in Projects/ whose record does not say the app made it", async () => {
    // A record a build of 3.0 before `madeFolder` wrote.
    const id = folderProjectId("Atlas");
    await fs.mkdir(path.join(projectsDir(), "Atlas"), { recursive: true });
    await writeProjectRecords(await projectsStore(), [
      {
        id,
        record: {
          created: "2026-01-01T00:00:00Z",
          home: "Projects/Atlas",
          name: "Atlas",
        },
      },
    ]);

    await updateProject(id, { name: "Maps" });

    expect(fsSync.readdirSync(projectsDir())).toEqual(["Atlas"]);
  });

  it("forgets it made the folder once the project is pointed at another", async () => {
    const made = await createProject({ name: "Trips" });
    expect(await storeOf(made.id)).toMatchObject({ madeFolder: true });
    const elsewhere = path.join(projectsDir(), "Elsewhere");
    await fs.mkdir(elsewhere);

    await updateProject(made.id, { folder: elsewhere });

    expect(await storeOf(made.id)).not.toHaveProperty("madeFolder");
  });

  it("changes nothing, its folder included, when one part of a change is refused", async () => {
    await createProject({ name: "Home" });
    const made = await createProject({ name: "Trips" });
    const elsewhere = await fs.mkdtemp(path.join(os.tmpdir(), "projects-d-"));
    roots.push(elsewhere);
    const record = await storeOf(made.id);
    const folders = await readProjectFolders();

    await expect(
      updateProject(made.id, { folder: elsewhere, name: "home" }),
    ).rejects.toThrow(
      new ProjectNameError("There is already a project called “Home”"),
    );

    expect(await storeOf(made.id)).toEqual(record);
    expect(await readProjectFolders()).toEqual(folders);
    expect(
      (await listProjects()).find((each) => each.id === made.id)?.folder,
    ).toBe(path.join(projectsDir(), "Trips"));
  });

  it("refuses instructions for a project with no folder here before changing its name", async () => {
    const id = "prj_AWAY";
    await writeProjectRecords(await projectsStore(), [
      { id, record: { created: "2026-01-01T00:00:00Z", name: "Away" } },
    ]);

    await expect(
      updateProject(id, { instructions: "Pack light.", name: "Abroad" }),
    ).rejects.toThrow(
      new ProjectNameError("“Abroad” has no folder on this computer"),
    );

    expect(await storeOf(id)).toMatchObject({ name: "Away" });
  });

  it("renames only the project when its folder is not one it made in Projects/", async () => {
    const id = "prj_SITE";
    const site = await fs.mkdtemp(path.join(os.tmpdir(), "projects-site-"));
    roots.push(site);
    await writeProjectRecords(await projectsStore(), [
      { id, record: { created: "2026-01-01T00:00:00Z", name: "Site" } },
    ]);
    await setProjectFolders(id, [site]);

    await updateProject(id, { name: "Website" });

    expect(await storeOf(id)).toMatchObject({ name: "Website" });
    expect(await storeOf(id)).not.toHaveProperty("home");
    expect(fsSync.existsSync(site)).toBe(true);
    expect(fsSync.existsSync(projectsDir())).toBe(false);
  });

  it("renames the folder it made in the Instrument folder's Projects/ when the workspace is kept elsewhere", async () => {
    const instrument = await fs.mkdtemp(
      path.join(os.tmpdir(), "projects-output-"),
    );
    roots.push(instrument);
    usePlaces({
      outputDir: AbsolutePathSchema.parse(instrument),
    });
    const made = await createProject({ name: "Trips" });
    const trips = path.join(instrument, "Projects", "Trips");
    expect(made.folder).toBe(trips);
    expect(await storeOf(made.id)).not.toHaveProperty("home");

    await updateProject(made.id, { name: "Travel" });

    const travel = path.join(instrument, "Projects", "Travel");
    expect(fsSync.readdirSync(path.join(instrument, "Projects"))).toEqual([
      "Travel",
    ]);
    expect(await storeOf(made.id)).toMatchObject({
      hints: { folderName: "Travel" },
      name: "Travel",
    });
    expect((await readProjectFolders()).get(made.id)).toEqual([travel]);
  });

  it("locates a project's folder: outside the workspace in this computer's list, inside it in the record", async () => {
    homeApartFromTemp();
    const made = await createProject({ name: "Trips" });
    const others = await fs.mkdtemp(path.join(os.tmpdir(), "projects-other-"));
    const moved = await fs.mkdtemp(path.join(os.tmpdir(), "projects-moved-"));
    roots.push(others, moved);
    await updateProject(made.id, { folders: [{ path: others }] });
    await fs.rm(path.join(projectsDir(), "Trips"), { recursive: true });

    await updateProject(made.id, { folder: moved });

    expect(await storeOf(made.id)).toEqual({
      created: utcStamp(made.created),
      hints: { folderName: path.basename(moved) },
      name: "Trips",
    });
    expect((await readProjectFolders()).get(made.id)).toEqual([moved, others]);
    expect((await listProjects())[0]).toMatchObject({
      folder: moved,
      folders: [{ path: others }],
    });

    const inside = path.join(workspacePlaces().rootDir, "Trips here");
    await fs.mkdir(inside);
    await updateProject(made.id, { folder: inside });

    expect(await storeOf(made.id)).toEqual({
      created: utcStamp(made.created),
      home: "Trips here",
      name: "Trips",
    });
    expect((await readProjectFolders()).get(made.id)).toEqual([inside, others]);
    // A renamed project keeps a folder the person located where it is.
    await updateProject(made.id, { name: "Travel" });
    expect(fsSync.existsSync(inside)).toBe(true);

    await expect(
      updateProject(made.id, { folder: path.join(moved, "none") }),
    ).rejects.toThrow(
      new ProjectNameError(`There is no folder at ${path.join(moved, "none")}`),
    );
  });

  it.each([
    [
      "a name another project has",
      "home",
      "There is already a project called “Home”",
    ],
    [
      "a character no folder can hold",
      "Deals: big",
      "Project name can't contain any of: < > : \" / \\ | ? *",
    ],
    ["a leading period", ".hidden", "Project name can't start with a period"],
  ])("refuses %s", async (_case, name, message) => {
    await createProject({ name: "Home" });
    const made = await createProject({ name: "Trips" });

    await expect(updateProject(made.id, { name })).rejects.toThrow(
      new ProjectNameError(message),
    );
  });
});

describe("retireProject", () => {
  it("moves a project behind the ones in use, touching no folder", async () => {
    const reddit = await createProject({
      instructions: "Old posts first.",
      name: "Reddit",
    });
    const home = await createProject({ name: "Home" });

    await retireProject(reddit.id);

    const listed = await listProjects();
    expect(listed.map((project) => [project.id, project.retired])).toEqual([
      [home.id, undefined],
      [reddit.id, true],
    ]);
    expect(tree(projectsDir())).toEqual(["Reddit/AGENTS.md"]);
    expect(await storeOf(reddit.id)).toMatchObject({
      name: "Reddit",
      retired: true,
    });
  });

  it("lets a project in use take a retired one's name", async () => {
    const old = await createProject({ name: "Trips" });
    await retireProject(old.id);
    const made = await createProject({ name: "Away" });
    await fs.rm(path.join(projectsDir(), "Trips"), { recursive: true });

    await updateProject(made.id, { name: "Trips" });

    expect((await listProjects()).map(({ id, name }) => [id, name])).toEqual([
      [made.id, "Trips"],
      [old.id, "Trips"],
    ]);
  });
});

describe("restoreProject", () => {
  it("puts a retired project back among the ones in use", async () => {
    const reddit = await createProject({ name: "Reddit" });
    await retireProject(reddit.id);

    await restoreProject(reddit.id);

    const listed = await listProjects();
    expect(listed.map((project) => [project.name, project.retired])).toEqual([
      ["Reddit", undefined],
    ]);
  });
});

describe("project folders", () => {
  it("keeps the instructions alone in AGENTS.md and the rest in the projects store", async () => {
    const made = await createProject({
      about: "What to buy and where",
      emoji: "🛒",
      name: "Shopping",
    });
    expect(tree(projectsDir())).toEqual([]);
    await updateProject(made.id, {
      color: "amber",
      folders: [{ path: "/Users/someone/Deals" }],
      instructions: "I have the Prime card.",
    });

    expect(tree(projectsDir())).toMatchInlineSnapshot(`
      [
        "Shopping/AGENTS.md",
      ]
    `);
    expect(await projectFile("Shopping")).toMatchInlineSnapshot(`
      "I have the Prime card.
      "
    `);
    expect(await storeOf(made.id)).toEqual({
      about: "What to buy and where",
      color: "amber",
      created: utcStamp(made.created),
      emoji: "🛒",
      home: "Projects/Shopping",
      madeFolder: true,
      name: "Shopping",
    });
    expect((await readProjectFolders()).get(made.id)).toEqual([
      path.join(projectsDir(), "Shopping"),
      "/Users/someone/Deals",
    ]);
    expect(await listProjects()).toEqual([
      {
        ...made,
        color: "amber",
        folders: [{ path: "/Users/someone/Deals" }],
        instructions: "I have the Prime card.",
      },
    ]);
  });

  it("takes the file away when the instructions are cleared", async () => {
    const made = await createProject({
      instructions: "Aisle seats.",
      name: "Trips",
    });
    expect(tree(projectsDir())).toEqual(["Trips/AGENTS.md"]);

    await updateProject(made.id, { instructions: "" });

    expect(tree(projectsDir())).toEqual([]);
    expect(fsSync.existsSync(path.join(projectsDir(), "Trips"))).toBe(true);
  });

  it("never touches AGENTS.md for a change to anything else", async () => {
    const made = await createProject({ name: "Trips" });
    const file = path.join(projectsDir(), "Trips", PROJECT_FILE_NAME);
    // Written by hand, or by another agent opened in the folder.
    await fs.writeFile(file, "Aisle seats, always.\n");

    await updateProject(made.id, { color: "amber", emoji: "✈️" });
    await retireProject(made.id);

    expect(await fs.readFile(file, "utf8")).toBe("Aisle seats, always.\n");
    expect(await storeOf(made.id)).toMatchObject({
      color: "amber",
      emoji: "✈️",
      retired: true,
    });
  });

  it("keeps the created stamp in the store as ISO 8601 in UTC, to the second", async () => {
    const made = await createProject({ name: "Shopping" });

    expect((await storeOf(made.id))?.created).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
    );
    expect((await storeOf(made.id))?.created).toBe(utcStamp(made.created));
    // What is in hand and what is read back are the same project, to the second.
    expect((await listProjects())[0]?.created).toEqual(made.created);
  });

  it("reads front matter it does not know, and writes instructions as the whole file", async () => {
    const made = await createProject({ emoji: "✈️", name: "Trips" });
    // Two keys another client wrote, which this build has never heard of.
    await fs.writeFile(
      path.join(projectsDir(), "Trips", PROJECT_FILE_NAME),
      `---\nsortsAfter: Home\nseen:\n  - phone\n---\n`,
    );
    expect((await listProjects())[0]?.others).toEqual({
      seen: ["phone"],
      sortsAfter: "Home",
    });

    await updateProject(made.id, { instructions: "Aisle seats." });

    expect(await projectFile("Trips")).toBe("Aisle seats.\n");
  });

  it("keeps a project whose folder is gone, and its AGENTS.md when the folder comes back", async () => {
    const made = await createProject({
      instructions: "Aisle seats.",
      name: "Trips",
    });
    const folder = path.join(projectsDir(), "Trips");
    const aside = path.join(workspacePlaces().rootDir, "Trips aside");
    await fs.rename(folder, aside);

    const { instructions: _gone, ...without } = made;
    expect(await listProjects()).toEqual([without]);
    await fs.rename(aside, folder);
    expect(await listProjects()).toEqual([made]);
  });

  it("reads a project's CLAUDE.md where its folder has no AGENTS.md, and AGENTS.md alone where it has both", async () => {
    const made = await createProject({ name: "Site" });
    const folder = path.join(projectsDir(), "Site");
    await fs.writeFile(path.join(folder, "CLAUDE.md"), "Run the tests.\n");

    expect(await listProjects()).toEqual([
      {
        ...made,
        instructions: "Run the tests.",
        instructionsFile: "CLAUDE.md",
      },
    ]);
    await fs.writeFile(path.join(folder, PROJECT_FILE_NAME), "Ship daily.\n");
    expect(await listProjects()).toEqual([
      { ...made, instructions: "Ship daily." },
    ]);
  });

  it("says a project's instructions were not read, never that it has none", async () => {
    const made = await createProject({ name: "Site" });
    const file = path.join(projectsDir(), "Site", PROJECT_FILE_NAME);
    // A folder at the file's path is there and cannot be read.
    await fs.mkdir(file);
    expect(await listProjects()).toEqual([
      { ...made, instructionsNotRead: true },
    ]);
    await fs.rmdir(file);
    expect(await listProjects()).toEqual([made]);
  });

  it("makes a project of a folder of the user's anywhere, writing nothing into it", async () => {
    homeApartFromTemp();
    const elsewhere = await fs.mkdtemp(
      path.join(os.tmpdir(), "projects-site-"),
    );
    roots.push(elsewhere);
    await fs.writeFile(path.join(elsewhere, "CLAUDE.md"), "Run the tests.\n");

    const made = await createProject({ folder: elsewhere, name: "Site" });

    expect(made.folder).toBe(elsewhere);
    expect(await storeOf(made.id)).toEqual({
      created: utcStamp(made.created),
      hints: { folderName: path.basename(elsewhere) },
      name: "Site",
    });
    expect((await readProjectFolders()).get(made.id)).toEqual([elsewhere]);
    expect(fsSync.readdirSync(elsewhere)).toEqual(["CLAUDE.md"]);
    expect(fsSync.existsSync(projectsDir())).toBe(false);
    expect(await listProjects()).toEqual([
      {
        ...made,
        hints: { folderName: path.basename(elsewhere) },
        instructions: "Run the tests.",
        instructionsFile: "CLAUDE.md",
      },
    ]);
    await expect(
      createProject({ folder: path.join(elsewhere, "none"), name: "Gone" }),
    ).rejects.toThrow("There is no folder at");
  });

  it("keeps working when another agent rewrites AGENTS.md whole", async () => {
    const made = await createProject({
      emoji: "🌱",
      instructions: "Water on Sundays.",
      name: "Garden",
    });
    await fs.writeFile(
      path.join(projectsDir(), "Garden", PROJECT_FILE_NAME),
      "# Garden\n\nWater on Sundays and Wednesdays.\n",
    );

    expect(await listProjects()).toEqual([
      {
        ...made,
        instructions: "# Garden\n\nWater on Sundays and Wednesdays.",
      },
    ]);
  });

  it("returns the project already called that, and brings back a retired one", async () => {
    const made = await createProject({ name: "Trips" });
    await updateProject(made.id, { instructions: "Aisle seats." });

    const again = await createProject({ name: "trips" });
    expect(again.id).toBe(made.id);
    await retireProject(made.id);
    const revived = await createProject({ emoji: "✈️", name: "Trips" });
    expect(revived).toEqual({
      ...made,
      emoji: "✈️",
      instructions: "Aisle seats.",
    });
    const [listed] = await listProjects();
    expect(listed?.retired).toBeUndefined();
  });

  it("makes the folder of a retired project it brings back where that is gone", async () => {
    const made = await createProject({ name: "Trips" });
    await retireProject(made.id);
    await fs.rmdir(path.join(projectsDir(), "Trips"));

    expect(await createProject({ name: "trips" })).toEqual(made);
    expect(await fs.readdir(projectsDir())).toEqual(["Trips"]);
  });

  it("makes a project of its own where the retired one's folder was elsewhere and is not here", async () => {
    const elsewhere = path.join(roots[0] ?? "", "..", `trips-${Date.now()}`);
    await fs.mkdir(elsewhere);
    const was = await createProject({ folder: elsewhere, name: "Trips" });
    await retireProject(was.id);
    await fs.rmdir(elsewhere);

    const made = await createProject({ name: "Trips" });
    expect(made).toMatchObject({
      folder: path.join(projectsDir(), "Trips"),
      name: "Trips",
    });
    expect(made.id).not.toBe(was.id);
    expect(await fs.readdir(projectsDir())).toEqual(["Trips"]);

    // Retired in its turn, the one with a folder is the one that comes back.
    await retireProject(made.id);
    expect((await createProject({ name: "Trips" })).id).toBe(made.id);
  });

  it.each([
    ["instructions", { instructions: "Window seats." }],
    ["folders", { folders: [{ path: os.tmpdir() }] }],
  ])(
    "refuses a name in use given %s, leaving that project as it was",
    async (_case, given) => {
      const made = await createProject({ name: "Trips" });
      await updateProject(made.id, { instructions: "Aisle seats." });

      await expect(createProject({ name: "trips", ...given })).rejects.toThrow(
        new ProjectNameError("There is already a project called “Trips”"),
      );
      expect(await listProjects()).toEqual([
        { ...made, instructions: "Aisle seats." },
      ]);
    },
  );
});

/** A project's file as it reads. */
async function projectFile(name: string): Promise<string> {
  return fs.readFile(path.join(projectsDir(), name, PROJECT_FILE_NAME), "utf8");
}

/** A project's record as the projects store has it. */
async function storeOf(id: string) {
  return projectRecords(await projectsStore()).get(id);
}

/** Every file under a folder, an `.instrument-project` included, so a test sees one written. */
function tree(dir: string): string[] {
  return fsSync
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .replaceAll(path.sep, "/"),
    )
    .sort();
}

/** The projects store as another computer sharing the workspace has it. */
function otherDevice() {
  return projectsStore({
    device: DeviceIdSchema.parse("dev_Z9Y8X7W6"),
    rootDir: workspacePlaces().rootDir,
  });
}

describe("a change made while another device's cannot be read", () => {
  it.runIf(process.platform !== "win32")(
    "is refused, and keeps what that device changed",
    async () => {
      const made = await createProject({ name: "Trips" });
      const other = await otherDevice();
      await other.caughtUp();
      await writeProjectRecords(other, [
        {
          id: made.id,
          record: {
            created: "2026-01-01T00:00:00Z",
            home: "Projects/Trips",
            name: "Trips",
            retired: true,
          },
        },
      ]);
      const file = path.join(
        workspacePlaces().rootDir,
        ".instrument/devices/dev_Z9Y8X7W6/projects.jsonl",
      );
      await fs.chmod(file, 0o000);

      await expect(
        updateProject(made.id, { color: "#ff0000" }),
      ).rejects.toThrow(SyncedStoreBehindError);

      await fs.chmod(file, 0o644);
      await updateProject(made.id, { color: "#ff0000" });
      expect(await storeOf(made.id)).toMatchObject({
        color: "#ff0000",
        retired: true,
      });
    },
  );
});

describe("changes asked for at once", () => {
  it("keep both, and make one project of one name", async () => {
    const [a, b] = await Promise.all([
      createProject({ name: "Trips" }),
      createProject({ name: "trips" }),
      listProjects(),
    ]);
    expect(a.id).toBe(b.id);
    await Promise.all([
      updateProject(a.id, { color: "#ff0000" }),
      updateProject(a.id, { about: "Where to go." }),
      updateProject(a.id, { name: "Travel" }),
      listProjects(),
    ]);
    expect(await listProjects()).toMatchObject([
      { about: "Where to go.", color: "#ff0000", id: a.id, name: "Travel" },
    ]);
    expect(fsSync.readdirSync(projectsDir())).toEqual(["Travel"]);
    expect(
      fsSync.existsSync(
        path.join(projectsDir(), "Travel", PROJECT_ID_FILE_NAME),
      ),
    ).toBe(false);
  });
});
