import { okAsync } from "neverthrow";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, ChatDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { ChatIdSchema } from "../../schemas/chat-id";
import { WINDOW_ID } from "../../schemas/window-id";
import { type ChatGrant } from "../permissions/rules";
import { folderReach } from "./folder-reach";
import { type ListedProject } from "./projects";

const world = vi.hoisted(() => ({
  denials: [] as string[],
  folders: [] as { level: "allow" | "ask" | "never"; path: string }[],
  withoutAsking: false,
  missing: new Set<string>(),
  places: {} as Record<string, "allow" | "ask" | "never">,
  tagged: undefined as string | undefined,
  projects: [] as ListedProject[],
}));

vi.mock(import("../record-folders"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatDir: () => ChatDirSchema.parse(path.resolve(path.sep, "chat-reach")),
  recordsDir: () => ChatDirSchema.parse(path.resolve(path.sep, "chat-reach")),
  sessionOfChat: () => StoreId.newSessionId(),
}));
vi.mock(import("../chat-reads"), () => ({
  ChatReads: {
    chatSession: () => okAsync({ project: world.tagged } as never),
  } as never,
}));
vi.mock(import("./projects"), async (importOriginal) => ({
  filedAs: (await importOriginal()).filedAs,
  listProjects: () => Promise.resolve(world.projects),
}));
vi.mock(import("../permissions/rules"), async (importOriginal) => ({
  ...(await importOriginal()),
  readablePermissionSettings: () =>
    Promise.resolve({
      apps: [],
      chats: {
        "chat-reach": {
          appGrants: [],
          denials: world.denials.map((target) => ({
            deniedAt: new Date(0),
            kind: "folder" as const,
            target,
          })),
          grants: [],
        },
      },
      projects: {},
      folders: world.folders.map(({ level, path: folderPath }) => ({
        addedAt: new Date(0),
        level,
        path: AbsolutePathSchema.parse(folderPath),
      })),
      places: world.places,
      dangerouslyAllowEveryFolder: world.withoutAsking,
    }),
}));
vi.mock(import("../path-exists"), () => ({
  pathExists: (folderPath: string) =>
    Promise.resolve(!world.missing.has(folderPath)),
}));

const chatId = ChatIdSchema.parse("chat-reach");
const home = os.homedir();
// The folder the app names itself while nobody has picked one, which is what
// the standing folders below carry.
const workspace = path.join(home, "Instrument");
const elsewhere = path.resolve(path.sep, "Volumes", "Archive");

function granted(...grants: { at: number; path: string }[]): ChatGrant[] {
  return grants.map((grant) => ({
    grantedAt: new Date(grant.at),
    path: AbsolutePathSchema.parse(grant.path),
    source: "attached",
  }));
}

/** The folders the chat reaches, in order. */
async function reach(grants: ChatGrant[]) {
  const folders = await folderReach(chatId, grants);
  return Object.entries(folders).map(([key, folder]) => {
    expect(key).toBe(folder.path);
    return folder.path;
  });
}

function project(name: string, folders: string[]): ListedProject {
  return {
    created: new Date(0),
    folders: folders.map((folderPath) => ({ path: folderPath })),
    id: `top_${name}`,
    name,
  };
}

beforeEach(() => {
  world.denials = [];
  world.folders = [];
  world.withoutAsking = false;
  world.missing = new Set();
  world.places = {};
  world.projects = [];
  world.tagged = undefined;
});

describe("folderReach", () => {
  it("gives the window the home and workspace folders alone", async () => {
    world.tagged = "top_Trips";
    world.projects = [project("Trips", [elsewhere])];

    expect(
      Object.values(await folderReach(WINDOW_ID)).map((folder) => folder.path),
    ).toEqual([home, workspace]);
  });

  it("gives a chat that holds nothing the home and workspace folders", async () => {
    const folders = await folderReach(chatId, []);

    expect(
      Object.values(folders).map(({ access, path: folderPath }) => ({
        access,
        path: folderPath,
      })),
    ).toEqual([
      { access: "read-write", path: home },
      { access: "read-write", path: workspace },
    ]);
  });

  it("adds what the chat was sent, then its project's folders that are still there", async () => {
    const recipes = path.resolve(path.sep, "Volumes", "Kitchen", "Recipes");
    const gone = path.resolve(path.sep, "Volumes", "Gone");
    world.projects = [project("Cooking", [recipes, gone, elsewhere])];
    world.tagged = "top_Cooking";
    world.missing = new Set([gone]);

    const mounts = await reach(granted({ at: 1, path: elsewhere }));

    // The sent folder and the project's copy of it are one folder.
    expect(mounts.slice(2)).toEqual([elsewhere, recipes]);
  });

  it.runIf(process.platform === "darwin")(
    "reaches a folder sent and in the project once, by either spelling of its accents",
    async () => {
      world.projects = [project("Cooking", ["/Volumes/Cafe\u0301"])];
      world.tagged = "top_Cooking";

      const mounts = await reach(
        granted({ at: 1, path: "/Volumes/Caf\u00E9" }),
      );

      expect(mounts.slice(2)).toEqual(["/Volumes/Caf\u00E9"]);
    },
  );

  // A project's folder arrives after the folders already sent.
  it("puts a project's folder after the folders sent, namesakes included", async () => {
    const otherArchive = path.resolve(path.sep, "Volumes", "Old", "Archive");
    world.projects = [project("History", [otherArchive])];
    world.tagged = "top_History";

    const mounts = await reach(granted({ at: 1, path: elsewhere }));

    expect(mounts.slice(2)).toEqual([elsewhere, otherArchive]);
  });

  it("orders grants by when each was granted, whatever order they are listed in", async () => {
    const otherArchive = path.resolve(path.sep, "Volumes", "Old", "Archive");

    const after = await reach(
      granted({ at: 2, path: otherArchive }, { at: 1, path: elsewhere }),
    );

    expect(after.slice(2)).toEqual([elsewhere, otherArchive]);
  });

  it("reaches a grant beside the standing folders", async () => {
    const other = path.resolve(path.sep, "Volumes", "Work", "Instrument");

    const mounts = await reach(granted({ at: 1, path: other }));

    expect(mounts).toEqual([home, workspace, other]);
  });

  it("reaches the folders of a place of work set to Allowed, and no other place's", async () => {
    world.places = {
      appFiles: "allow",
      documents: "allow",
      passwords: "allow",
    };

    expect(await reach([])).toEqual([
      home,
      workspace,
      path.join(home, "Documents"),
    ]);
  });

  it("reaches the places of work that ask while folders are used without asking", async () => {
    world.withoutAsking = true;
    world.places = { downloads: "never" };

    const reached = await reach([]);

    expect(reached).toContain(path.join(home, "Desktop"));
    expect(reached).toContain(path.join(home, "Documents"));
    expect(reached).not.toContain(path.join(home, "Downloads"));
  });

  // A folder reached is opened as a grant is, which outranks both.
  it("leaves closed a folder of an open place marked Not allowed, or turned down in the chat", async () => {
    const [closed, turnedDown] = [
      path.join(home, "Desktop"),
      path.join(home, "Documents"),
    ];
    world.places = { desktop: "allow" };
    world.withoutAsking = true;
    world.folders = [{ level: "never", path: closed }];
    world.denials = [turnedDown];

    const reached = await reach([]);

    expect(reached).not.toContain(closed);
    expect(reached).not.toContain(turnedDown);
    expect(reached).toContain(path.join(home, "Downloads"));
  });

  it("drops a project's folders once the chat is no longer filed under it", async () => {
    world.projects = [project("Cooking", [elsewhere])];
    world.tagged = undefined;

    expect(await reach([])).toHaveLength(2);
  });
});
