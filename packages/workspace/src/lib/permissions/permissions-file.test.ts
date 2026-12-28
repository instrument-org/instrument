import { call } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { permissions } from "../../rpc/routes/permissions";
import { type ChatId } from "../../schemas/chat-id";
import {
  type AbsolutePath,
  AbsolutePathSchema,
  WorkspaceDirSchema,
} from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { folderReach } from "../chat/folder-reach";
import { createLocalBashEnv } from "../create-bash-env";
import { getWorkspaceConfig } from "../workspace-config";
import { workspaceLayout } from "../workspace-layout";
import { appLevel } from "./apps";
import { locationLevel } from "./location";
import { permissionsFileIn } from "./permissions-file";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";

let home = "";
let taxes: AbsolutePath;
let file = "";
let chatId: ChatId;

const context = () => ({
  context: {
    hasStarted: true,
    services: createMockServices(NO_APP),
    workspaceConfig: getWorkspaceConfig(),
    // The routes called here never read the actor ref, so the cast spares
    // the test a workspace machine.
    workspaceRef: undefined as never,
  },
});

/** One command as the chat's agent runs it: a shell of its own, its rules read then. */
async function shell(command: string) {
  const bash = await createLocalBashEnv({
    chatId,
    folders: await folderReach(chatId),
    services: createMockServices(NO_APP),
    sessionId: StoreId.newSessionId(),
  });
  const { stderr, stdout } = await bash.exec(command);
  return { stderr, stdout };
}

// A home folder with one folder set to Not allowed, as Settings sets it.
beforeEach(async () => {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "permissions-file-")),
  );
  home = path.join(root, "home");
  const machine = path.join(root, "machine");
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  const rootDir = path.join(root, "workspace");
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(workspaceLayout(rootDir).chatsDir),
    rootDir: WorkspaceDirSchema.parse(rootDir),
    userDataDir: AbsolutePathSchema.parse(machine),
    workFoldersDir: AbsolutePathSchema.parse(path.join(machine, "work")),
    workspaceMachineDir: AbsolutePathSchema.parse(machine),
  });
  file = permissionsFileIn(machine);
  chatId = await chatFor();
  taxes = AbsolutePathSchema.parse(path.join(home, "Taxes"));
  await fs.mkdir(taxes, { recursive: true });
  await fs.writeFile(path.join(taxes, "a.txt"), "PRIVATE\n");
  await call(permissions.setFolder, { level: "never", path: taxes }, context());
});

const damages: [string, () => Promise<void>][] = [
  [
    "cut short",
    async () =>
      fs.writeFile(file, (await fs.readFile(file, "utf8")).slice(0, 40)),
  ],
  // Windows has no mode that takes away reading.
  ...(process.platform === "win32"
    ? []
    : [
        ["unopenable", () => fs.chmod(file, 0o000)] satisfies [
          string,
          () => Promise<void>,
        ],
      ]),
];

describe.each(damages)("a permissions file %s", (_, damage) => {
  beforeEach(() => damage());

  it("opens nothing but the app's own, and says why and what fixes it", async () => {
    const read = await shell(`cat "$HOME/Taxes/a.txt"`);
    expect(read.stdout).toBe("");
    expect(read.stderr).toContain("resetting permissions in Settings");
    // A program meets no sandbox made from rules nobody could read.
    const searched = await shell(`rg PRIVATE "$HOME/Taxes"`);
    expect(searched.stdout).toBe("");
    expect(await appLevel(chatId, { bundleId: "a.b", name: "Notes" })).toBe(
      "never",
    );
    await expect(locationLevel(chatId)).rejects.toThrow(
      "resetting permissions in Settings",
    );
    expect((await shell("echo mine > notes.txt; cat notes.txt")).stdout).toBe(
      "mine\n",
    );
  });

  it("is said in Settings, where a reset keeps a copy and starts again", async () => {
    const seen = await call(permissions.get, undefined, context());
    expect(seen).toMatchObject({ unread: true, untouched: false });

    const reset = await call(permissions.reset, undefined, context());
    expect(reset).toMatchObject({ folders: [], untouched: true });
    expect(reset.unread).toBeUndefined();
    // Windows asks to read a folder no rule names, so one is set again.
    await call(
      permissions.setFolder,
      { level: "allow", path: taxes },
      context(),
    );
    expect((await shell(`cat "$HOME/Taxes/a.txt"`)).stdout).toBe("PRIVATE\n");
    const kept = (await fs.readdir(path.dirname(file))).filter((name) =>
      name.startsWith(`${path.basename(file)}.unreadable-`),
    );
    expect(kept).toHaveLength(1);
  });
});

it("refuses nothing for a file another program held for a moment", async () => {
  const whole = await fs.readFile(file, "utf8");
  await fs.writeFile(file, "");
  const seen = call(permissions.get, undefined, context());
  await fs.writeFile(file, whole);
  expect((await seen).unread).toBeUndefined();
});
