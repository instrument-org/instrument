import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  readProjectFolders,
  setProjectFolders,
} from "../../lib/chat/project-folders-file";
import { PROJECT_FILE_NAME, projectsDir } from "../../lib/chat/projects";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type WorkspaceRPCContext } from "../base";
import { projects } from "./projects";
import { readActions } from "../../lib/actions/read";
import { forgetRecordedActions } from "../../test/helpers/recorded-actions";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";

// Whether writing a project's folders fails, which a test sets.
const grant = vi.hoisted(() => ({ fails: false }));
vi.mock(
  import("../../lib/chat/project-folders-file"),
  async (importOriginal) => {
    const original = await importOriginal();
    return {
      ...original,
      setProjectFolders: (
        ...args: Parameters<typeof original.setProjectFolders>
      ) =>
        grant.fails
          ? Promise.reject(new Error("project-folders.json is not writable"))
          : original.setProjectFolders(...args),
    };
  },
);

function createContext(): WorkspaceRPCContext {
  return {
    hasStarted: true,
    services: createMockServices(),
    workspaceConfig: getWorkspaceConfig(),
    // These routes never read the workspace, so the cast spares the test
    // starting a workspace it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

let root: string;
let folder: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "projects-route-"));
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "projects-route-folder-"));
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(`${root}-machine`),
  });
  grant.fails = false;
});

afterEach(() => {
  for (const dir of [root, `${root}-machine`, folder]) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

function list() {
  return call(projects.list, undefined, { context: createContext() });
}

function get(projectId: string) {
  return call(projects.get, { projectId }, { context: createContext() });
}

it("makes a project in a new folder in Projects/ with its other folders in one call", async () => {
  const created = await call(
    projects.create,
    {
      color: "#3b6ef6",
      emoji: "🌱",
      folders: [{ path: folder }],
      name: "Garden",
    },
    { context: createContext() },
  );

  expect(await get(created.id)).toMatchObject({
    folder: path.join(projectsDir(), "Garden"),
    folders: [{ path: folder }],
    id: created.id,
    name: "Garden",
  });
  const [listed] = await list();
  expect(listed).toMatchObject({ id: created.id, name: "Garden" });
  expect(listed).not.toHaveProperty("folders");
  expect(fs.readdirSync(path.join(projectsDir(), "Garden"))).toEqual([]);
  expect((await readProjectFolders()).get(created.id)).toEqual([
    path.join(projectsDir(), "Garden"),
    folder,
  ]);
});

it("records a project made, and nothing for a name already in use", async () => {
  forgetRecordedActions();
  const create = (name: string) =>
    call(projects.create, { name }, { context: createContext() });
  await create("Garden");
  await create("Pantry");
  await create("Garden");
  expect(
    (await readActions({ personData: {}, since: 0 })).flatMap((action) =>
      action.kind === "change" ? [`${action.did} ${action.name}`] : [],
    ),
  ).toEqual(["created Garden", "created Pantry"]);
});

it("records a project renamed, and nothing for a change that keeps its name", async () => {
  const garden = await call(
    projects.create,
    { name: "Garden" },
    { context: createContext() },
  );
  forgetRecordedActions();
  const update = (change: { emoji?: string; name?: string }) =>
    call(
      projects.update,
      { ...change, projectId: garden.id },
      { context: createContext() },
    );
  await update({ emoji: "🌱" });
  await update({ name: "Garden" });
  await update({ name: "Yard" });
  expect(
    (await readActions({ personData: {}, since: 0 })).filter(
      (action) => action.kind === "change",
    ),
  ).toMatchObject([{ did: "renamed", from: "Garden", name: "Yard" }]);
});

it("records a folder added to a project and one removed from it", async () => {
  const site = path.join(folder, "site");
  const notes = path.join(folder, "notes");
  fs.mkdirSync(site);
  fs.mkdirSync(notes);
  const garden = await call(
    projects.create,
    { folders: [{ path: site }], name: "Garden" },
    { context: createContext() },
  );
  forgetRecordedActions();

  await call(
    projects.update,
    { folders: [{ path: notes }], projectId: garden.id },
    { context: createContext() },
  );

  expect(
    (await readActions({ personData: {}, since: 0 })).filter(
      (action) => action.kind === "change",
    ),
  ).toMatchObject([
    { did: "added", name: notes, to: "Garden" },
    { did: "removed", from: "Garden", name: site },
  ]);
});

it("makes a project on a folder the person picked, writing nothing into it", async () => {
  fs.writeFileSync(path.join(folder, "notes.txt"), "seeds");

  const created = await call(
    projects.create,
    { folder, name: "Garden" },
    { context: createContext() },
  );

  expect(await get(created.id)).toMatchObject({
    folder,
    hints: { folderName: path.basename(folder) },
    name: "Garden",
  });
  expect(fs.readdirSync(folder)).toEqual(["notes.txt"]);
  expect(fs.existsSync(projectsDir())).toBe(false);
  expect((await readProjectFolders()).get(created.id)).toEqual([folder]);
});

it("leaves no project behind when its folders cannot be written", async () => {
  grant.fails = true;
  await expect(
    call(
      projects.create,
      { folders: [{ path: folder }], name: "Garden" },
      { context: createContext() },
    ),
  ).rejects.toThrow();

  expect(await list()).toEqual([]);
  expect(fs.existsSync(path.join(projectsDir(), "Garden"))).toBe(false);
});

it("keeps a folder of the person's that stood where a failed project was made", async () => {
  const theirs = path.join(projectsDir(), "Garden");
  fs.mkdirSync(theirs, { recursive: true });
  fs.writeFileSync(path.join(theirs, "seeds.txt"), "tomatoes");
  grant.fails = true;

  await expect(
    call(
      projects.create,
      { folders: [{ path: folder }], name: "Garden" },
      { context: createContext() },
    ),
  ).rejects.toThrow();

  // What the person put there stays, and nothing of the app's is left in it.
  expect(fs.readdirSync(theirs)).toEqual(["seeds.txt"]);
});

it("puts a retired project back as it was when its folders cannot be written", async () => {
  const first = await call(
    projects.create,
    { color: "#3b6ef6", name: "Garden" },
    { context: createContext() },
  );
  await call(
    projects.retire,
    { projectId: first.id },
    { context: createContext() },
  );
  grant.fails = true;

  await expect(
    call(
      projects.create,
      { color: "#e5484d", folders: [{ path: folder }], name: "Garden" },
      { context: createContext() },
    ),
  ).rejects.toThrow();

  expect(await get(first.id)).toMatchObject({
    color: "#3b6ef6",
    id: first.id,
    retired: true,
  });
});

it("refuses a name in use given folders, leaving that project alone", async () => {
  const first = await call(
    projects.create,
    { name: "Garden" },
    { context: createContext() },
  );

  await expect(
    call(
      projects.create,
      { folders: [{ path: folder }], name: "garden" },
      { context: createContext() },
    ),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: "There is already a project called “Garden”",
  });
  expect((await get(first.id))?.folders).toBeUndefined();
});

it("says a rename onto a folder Projects/ already has as a bad request", async () => {
  const garden = await call(
    projects.create,
    { name: "Garden" },
    { context: createContext() },
  );
  fs.mkdirSync(path.join(projectsDir(), "Yard"));

  await expect(
    call(
      projects.update,
      { name: "Yard", projectId: garden.id },
      { context: createContext() },
    ),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: "Projects already has a folder called “Yard”",
  });
  expect(await get(garden.id)).toMatchObject({
    folder: path.join(projectsDir(), "Garden"),
    name: "Garden",
  });
});

it("says where a project's folder was when it is not on this computer, and locates it", async () => {
  const site = path.join(folder, "site");
  fs.mkdirSync(site);
  const created = await call(
    projects.create,
    { folder: site, name: "Site" },
    { context: createContext() },
  );
  fs.renameSync(site, path.join(folder, "site moved"));

  expect(await get(created.id)).toMatchObject({
    folder: site,
    missing: true,
  });

  await call(
    projects.update,
    { folder: path.join(folder, "site moved"), projectId: created.id },
    { context: createContext() },
  );

  const located = await get(created.id);
  expect(located).toMatchObject({
    folder: path.join(folder, "site moved"),
    hints: { folderName: "site moved" },
  });
  expect(located).not.toHaveProperty("missing");
  expect((await readProjectFolders()).get(created.id)).toEqual([
    path.join(folder, "site moved"),
  ]);
});

it("lists why each project's folder is not here, where it is not", async () => {
  const site = path.join(folder, "site");
  const notes = path.join(folder, "notes");
  const away = path.join(folder, "away");
  for (const dir of [site, notes, away]) {
    fs.mkdirSync(dir);
  }
  const create = (at: string, name: string) =>
    call(projects.create, { folder: at, name }, { context: createContext() });
  // All made in one second, which is as finely as a project's start is kept,
  // so they list by name.
  vi.useFakeTimers({ now: Date.UTC(2026, 10, 16), toFake: ["Date"] });
  await create(site, "Site");
  await create(notes, "Notes");
  const elsewhere = await create(away, "Away");
  vi.useRealTimers();
  fs.rmSync(notes, { recursive: true });
  // Another computer's project: none of its folders are on this one.
  await setProjectFolders(elsewhere.id, []);

  expect(
    (await list()).map(({ folderMissing, name }) => ({ folderMissing, name })),
  ).toMatchInlineSnapshot(`
    [
      {
        "folderMissing": "notOnThisComputer",
        "name": "Away",
      },
      {
        "folderMissing": "notFound",
        "name": "Notes",
      },
      {
        "folderMissing": undefined,
        "name": "Site",
      },
    ]
  `);
});

it("makes an empty AGENTS.md for a project's instructions, once, and leaves a CLAUDE.md as it is", async () => {
  const created = await call(
    projects.create,
    { folder, name: "Site" },
    { context: createContext() },
  );
  const agents = path.join(folder, PROJECT_FILE_NAME);

  expect(await get(created.id)).not.toHaveProperty("instructionsPath");
  const made = await call(
    projects.createInstructions,
    { projectId: created.id },
    { context: createContext() },
  );
  expect(made).toEqual({ path: agents });
  expect(fs.readFileSync(agents, "utf8")).toBe("");
  expect(await get(created.id)).toMatchObject({ instructionsPath: agents });

  fs.writeFileSync(agents, "Ship daily.\n");
  await call(
    projects.createInstructions,
    { projectId: created.id },
    { context: createContext() },
  );
  expect(fs.readFileSync(agents, "utf8")).toBe("Ship daily.\n");

  fs.rmSync(agents);
  const claude = path.join(folder, "CLAUDE.md");
  fs.writeFileSync(claude, "Run the tests.\n");
  expect(
    await call(
      projects.createInstructions,
      { projectId: created.id },
      { context: createContext() },
    ),
  ).toEqual({ path: claude });
  expect(fs.existsSync(agents)).toBe(false);
});

it("refuses to make instructions for a project whose folder is not here", async () => {
  const site = path.join(folder, "site");
  fs.mkdirSync(site);
  const created = await call(
    projects.create,
    { folder: site, name: "Site" },
    { context: createContext() },
  );
  fs.rmSync(site, { recursive: true });

  await expect(
    call(
      projects.createInstructions,
      { projectId: created.id },
      { context: createContext() },
    ),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: "“Site” has no folder on this computer",
  });
  expect(fs.existsSync(site)).toBe(false);
});
