import { call, ORPCError } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type HostFiles } from "../../lib/host-files";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { ChatIdSchema } from "../../schemas/chat-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { createMockServices } from "../../test/helpers/mock-services";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceRPCContext } from "../base";
import { computer } from "./computer";

const { chatId } = createMockChatConfig(ChatIdSchema.parse("computer-route"));

let tmpDir: string;

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "computer-route-"));
  await fs.writeFile(path.join(tmpDir, "notes.md"), "# Notes\n");
});

afterAll(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

function createContext(files: HostFiles = {}): WorkspaceRPCContext {
  return {
    hasStarted: true,
    services: createMockServices({ files }),
    workspaceConfig: getWorkspaceConfig(),
    // The listing never reads the workspace, so the cast spares the test
    // starting a workspace it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

describe("workspace.computer.list", () => {
  it.each([
    ["a file", "notes.md"],
    // Windows reports a path through a file as missing (ENOENT), not ENOTDIR.
    ...(process.platform === "win32"
      ? []
      : [["a path through a file", path.join("notes.md", "inside")]]),
  ])("answers NOT_A_FOLDER for %s", async (_, relative) => {
    const target = path.join(tmpDir, relative);
    const listing = call(
      computer.list,
      { id: chatId, path: target },
      { context: createContext() },
    );

    await expect(listing).rejects.toBeInstanceOf(ORPCError);
    await expect(listing).rejects.toMatchObject({
      code: "NOT_A_FOLDER",
      data: { path: target },
      defined: true,
    });
  });

  it("answers NOT_FOUND for a path with nothing at it", async () => {
    const target = path.join(tmpDir, "missing");
    await expect(
      call(
        computer.list,
        { id: chatId, path: target },
        { context: createContext() },
      ),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      data: { path: target },
      defined: true,
    });
  });

  it("lists a folder", async () => {
    const listing = await call(
      computer.list,
      { id: chatId, path: tmpDir },
      { context: createContext() },
    );

    expect(
      listing.kind === "listing" && listing.entries.map((entry) => entry.name),
    ).toEqual(["notes.md"]);
  });

  it("lists a project folder's AGENTS.md as any file, hidden from no one", async () => {
    const project = path.join(tmpDir, "Projects", "Garden");
    await fs.mkdir(project, { recursive: true });
    await fs.writeFile(path.join(project, "AGENTS.md"), "");
    await fs.writeFile(path.join(project, "seeds.csv"), "");

    const listing = await call(
      computer.list,
      { id: chatId, path: project },
      { context: createContext() },
    );

    expect(
      listing.kind === "listing" &&
        listing.entries.map(({ hidden, name }) => ({ hidden, name })),
    ).toMatchInlineSnapshot(`
      [
        {
          "hidden": undefined,
          "name": "AGENTS.md",
        },
        {
          "hidden": undefined,
          "name": "seeds.csv",
        },
      ]
    `);
  });

  it("lists a package as a file by the Finder's name, and hides what it hides", async () => {
    const folder = path.join(tmpDir, "finder");
    await fs.mkdir(path.join(folder, "Calculator.app", "Contents"), {
      recursive: true,
    });
    await fs.mkdir(path.join(folder, "Library"));
    await fs.writeFile(path.join(folder, "report.pdf"), "");
    const files: HostFiles = {
      finderEntries: async (asked) =>
        asked === folder
          ? [
              {
                hidesExtension: true,
                kind: "Application",
                name: "Calculator.app",
                package: true,
              },
              { hidden: true, name: "Library" },
            ]
          : [],
    };
    const listing = await call(
      computer.list,
      { id: chatId, path: folder },
      { context: createContext(files) },
    );
    expect(
      listing.kind === "listing" &&
        listing.entries.map(
          ({ createdAt: _created, modifiedAt: _modified, path: _, ...entry }) =>
            entry,
        ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hidden": true,
          "kind": "folder",
          "name": "Library",
        },
        {
          "displayName": "Calculator",
          "kind": "file",
          "name": "Calculator.app",
          "package": true,
          "typeName": "Application",
        },
        {
          "kind": "file",
          "mimeType": "application/pdf",
          "name": "report.pdf",
          "size": 0,
        },
      ]
    `);
  });

  it("follows a Finder alias to a folder, and a path that runs through one", async () => {
    const folder = path.join(tmpDir, "aliases");
    const target = path.join(tmpDir, "alias-target");
    await fs.mkdir(path.join(target, "inner"), { recursive: true });
    await fs.writeFile(path.join(target, "inner", "notes.md"), "");
    await fs.mkdir(folder);
    const alias = path.join(folder, "Projects alias");
    // An alias is a bookmark file, which begins with its magic.
    await fs.writeFile(alias, "book\0\0\0\0mark");
    const files: HostFiles = {
      finderEntries: async (asked) =>
        asked === folder ? [{ alias: true, name: "Projects alias" }] : [],
      resolveAlias: async (asked) => (asked === alias ? target : undefined),
    };
    const list = async (at: string) => {
      const listing = await call(
        computer.list,
        { id: chatId, path: at },
        { context: createContext(files) },
      );
      return (
        listing.kind === "listing" &&
        listing.entries.map(({ kind, name }) => `${kind} ${name}`)
      );
    };
    expect(await list(folder)).toEqual(["folder Projects alias"]);
    expect(await list(path.join(alias, "inner"))).toEqual(["file notes.md"]);

    const context = createContext(files);
    expect(await call(computer.locate, { path: alias }, { context })).toEqual({
      kind: "folder",
      path: target,
    });
    const events = await call(
      computer.live.list,
      { id: chatId, path: folder },
      { context },
    );
    expect(await events.next()).toMatchObject({
      value: {
        folder: { entries: [{ kind: "folder", name: "Projects alias" }] },
      },
    });
    await events.return?.();
  });

  // Windows ignores a folder's POSIX mode bits, so 0o000 shuts nothing there.
  it.skipIf(process.platform === "win32")(
    "says a refused folder is a package, which the folder panel cannot pick",
    async () => {
      const target = path.join(tmpDir, "Photos Library.photoslibrary");
      await fs.mkdir(target, { mode: 0o000 });
      const files: HostFiles = {
        finderEntries: async (asked) =>
          asked === tmpDir
            ? [{ name: "Photos Library.photoslibrary", package: true }]
            : [],
      };
      try {
        await expect(
          call(
            computer.list,
            { id: chatId, path: target },
            { context: createContext(files) },
          ),
        ).resolves.toMatchObject({ kind: "refused", package: true });
      } finally {
        await fs.chmod(target, 0o700);
      }
    },
  );

  // Windows ignores a folder's POSIX mode bits, so 0o000 shuts nothing there.
  it.skipIf(process.platform === "win32")(
    "answers a folder it may not read as refused rather than failing",
    async () => {
      const target = path.join(tmpDir, "shut");
      await fs.mkdir(target, { mode: 0o000 });
      try {
        await expect(
          call(
            computer.list,
            { id: chatId, path: target },
            { context: createContext() },
          ),
        ).resolves.toMatchObject({ kind: "refused", reason: "account" });
      } finally {
        await fs.chmod(target, 0o700);
      }
    },
  );
});

describe("before the workspace has started", () => {
  const context = {
    ...createContext(),
    hasStarted: false,
    services: createMockServices(),
  };

  it("lists the places, with none of the folders only the app knows", async () => {
    usePlaces({
      knownFolders: {
        desktop: tmpDir,
        documents: tmpDir,
        downloads: tmpDir,
        music: tmpDir,
        pictures: tmpDir,
        videos: tmpDir,
      },
    });

    const places = await call(computer.places, undefined, { context });

    expect(JSON.stringify(places)).not.toContain(path.basename(tmpDir));
  });

  it("lists the disks", async () => {
    await expect(
      call(computer.drives, undefined, { context }),
    ).resolves.toEqual(expect.any(Array));
  });
});
