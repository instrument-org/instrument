import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DeviceIdSchema } from "../schemas/device-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { withTempDir } from "../test/helpers/temp-dir";
import { usePlaces } from "../test/helpers/use-places";
import {
  readProjectFolders,
  setProjectFolders,
} from "./chat/project-folders-file";
import {
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./chat/project-records";
import { createProject, listProjects, retireProject } from "./chat/projects";
import { followMoves, followMovesAhead } from "./follow-moves";
import { settleRecordsCopies } from "./local-records/held-copies";
import { noteMovesAhead } from "./rewrite-stored-paths";
import { closeHeldStores } from "./synced-store/held-stores";

const dir = withTempDir("follow-moves");
const at = (...segments: string[]) => path.join(dir.path, ...segments);
const inWorkspace = (...segments: string[]) => at("workspace", ...segments);

beforeEach(() => {
  for (const folder of ["machine", "workspace", "home"]) {
    fs.mkdirSync(at(folder));
  }
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(inWorkspace("chats")),
    outputDir: undefined,
    rootDir: WorkspaceDirSchema.parse(inWorkspace()),
    workspaceMachineDir: AbsolutePathSchema.parse(at("machine")),
  });
});
afterEach(async () => {
  await settleRecordsCopies();
  await closeHeldStores();
});

/** Moves what is at `from` to `to` on disk, as Files does, and has it followed. */
async function moveInFiles(from: string, to: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  await followMoves([{ from, to }]);
}

function made(folder: string) {
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

async function projectNow(id: string) {
  const project = (await listProjects()).find((each) => each.id === id);
  const record = projectRecords(await projectsStore()).get(id);
  return {
    folder: project?.folder,
    folders: project?.folders?.map((each) => each.path),
    home: record?.home,
  };
}

it("keeps a project on its folder in the workspace through a rename and its undo", async () => {
  const { id } = await createProject({ name: "Trips" });
  const [trips, travel] = [
    inWorkspace("Projects", "Trips"),
    inWorkspace("Projects", "Travel"),
  ];

  await moveInFiles(trips, travel);

  expect(await projectNow(id)).toMatchObject({
    folder: travel,
    home: "Projects/Travel",
  });
  expect((await readProjectFolders()).get(id)).toEqual([travel]);

  await moveInFiles(travel, trips);

  expect(await projectNow(id)).toMatchObject({
    folder: trips,
    home: "Projects/Trips",
  });
});

it("keeps every project in a folder that is renamed, a deleted one included", async () => {
  const first = await createProject({ name: "Trips" });
  const second = await createProject({ name: "Garden" });
  await retireProject(second.id);

  await moveInFiles(inWorkspace("Projects"), inWorkspace("Work"));

  expect(await projectNow(first.id)).toMatchObject({ home: "Work/Trips" });
  expect(await projectNow(second.id)).toMatchObject({ home: "Work/Garden" });
});

it("keeps a project on a folder outside the workspace, and on the ones added to it", async () => {
  const { id } = await createProject({
    folder: made(at("home", "Shelf", "Garden")),
    folders: [{ path: made(at("home", "Photos")) }],
    name: "Garden",
  });

  await moveInFiles(at("home", "Shelf"), at("home", "Shelves"));
  await moveInFiles(at("home", "Photos"), at("home", "Pictures", "Photos"));

  expect(await projectNow(id)).toEqual({
    folder: at("home", "Shelves", "Garden"),
    folders: [at("home", "Pictures", "Photos")],
    home: undefined,
  });
});

it("follows a folder out of the workspace on this computer, and the app's own back in for them all", async () => {
  const { id } = await createProject({ name: "Trips" });
  const trips = inWorkspace("Projects", "Trips");
  const out = at("home", "Trips");

  // As on a computer the project reached from another one.
  await setProjectFolders(id, []);
  await moveInFiles(trips, out);
  expect(await projectNow(id)).toMatchObject({ folder: out, home: undefined });

  await moveInFiles(out, trips);
  expect(await projectNow(id)).toMatchObject({
    folder: trips,
    home: "Projects/Trips",
  });
});

it("leaves a project where another computer has pointed it since", async () => {
  const { id } = await createProject({ name: "Trips" });
  const other = await projectsStore({
    device: DeviceIdSchema.parse("dev_Z9Y8X7W6"),
    rootDir: WorkspaceDirSchema.parse(inWorkspace()),
  });
  await other.caughtUp();
  await writeProjectRecords(other, [
    {
      id,
      record: {
        created: "2026-01-01T00:00:00Z",
        home: "Projects/Holidays",
        name: "Trips",
      },
    },
  ]);

  await moveInFiles(
    inWorkspace("Projects", "Trips"),
    inWorkspace("Projects", "Travel"),
  );

  expect(await projectNow(id)).toMatchObject({ home: "Projects/Holidays" });
});

it("leaves other computers on their own folder where one outside the workspace is moved into it", async () => {
  const { id } = await createProject({
    folder: made(at("home", "Site")),
    name: "Site",
  });

  await moveInFiles(at("home", "Site"), inWorkspace("Site"));

  expect(await projectNow(id)).toMatchObject({
    folder: inWorkspace("Site"),
    home: undefined,
  });
});

it("keeps a project on its folder where the move is followed by the next run", async () => {
  const { id } = await createProject({ name: "Trips" });
  const move = {
    from: inWorkspace("Projects", "Trips"),
    to: inWorkspace("Projects", "Travel"),
  };
  noteMovesAhead(at("machine"), [move]);
  fs.renameSync(move.from, move.to);

  await followMovesAhead(at("machine"));

  expect(await projectNow(id)).toMatchObject({
    folder: move.to,
    home: "Projects/Travel",
  });
});

it("keeps a project on its folder where its record comes from another computer after the move", async () => {
  const [trips, travel] = [
    inWorkspace("Projects", "Trips"),
    inWorkspace("Projects", "Travel"),
  ];
  made(trips);
  const id = "prj_trips";
  await setProjectFolders(id, [trips]);
  const store = await projectsStore();
  const caughtUp = store.caughtUp.bind(store);
  vi.spyOn(store, "caughtUp").mockImplementationOnce(async () => {
    await writeProjectRecords(store, [
      {
        id,
        record: {
          created: "2026-01-01T00:00:00Z",
          home: "Projects/Trips",
          name: "Trips",
        },
      },
    ]);
    await caughtUp();
  });

  await moveInFiles(trips, travel);

  expect(await projectNow(id)).toMatchObject({
    folder: travel,
    home: "Projects/Travel",
  });
});
