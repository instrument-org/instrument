import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import {
  answerLocationInChat,
  locationLevel,
  readLocationPermissions,
  setLocationLevel,
} from "./location";
import {
  forgetChatPermissions,
  readPermissionSettings,
  resetPermissionSettings,
  updatePermissionSettings,
} from "./rules";
import { usePlaces } from "../../test/helpers/use-places";

const chat = ChatIdSchema.parse("chat-a");
const other = ChatIdSchema.parse("chat-b");
let file = "";

beforeEach(() => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "location-perms-"));
  const machineDir = `${rootDir}-machine`;
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(rootDir),
    workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
  });
  file = path.join(machineDir, "permissions.json");
});

const onDisk = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;

describe("location permission", () => {
  it("asks first until anyone answers", async () => {
    expect(await locationLevel(chat)).toEqual({
      declinedHere: false,
      level: "ask",
    });
  });

  it("keeps a chat's answer to that chat", async () => {
    await answerLocationInChat(chat, "allowed");
    await answerLocationInChat(other, "declined");
    expect((await locationLevel(chat)).level).toBe("allow");
    expect(await locationLevel(other)).toEqual({
      declinedHere: true,
      level: "never",
    });
  });

  it("lets Allowed in Settings outrank a chat's not now, and Not allowed outrank a chat's yes", async () => {
    await answerLocationInChat(chat, "declined");
    await answerLocationInChat(other, "allowed");
    await setLocationLevel("allow");
    expect((await locationLevel(chat)).level).toBe("allow");
    await setLocationLevel("never");
    expect(await locationLevel(other)).toEqual({
      declinedHere: false,
      level: "never",
    });
  });

  it.each(["ask", "never"] as const)(
    "takes back every chat's yes when Settings goes to %s, and keeps its not now",
    async (level) => {
      await answerLocationInChat(chat, "allowed");
      await answerLocationInChat(other, "declined");
      await setLocationLevel(level);
      await setLocationLevel("ask");
      expect((await locationLevel(chat)).level).toBe("ask");
      expect((await locationLevel(other)).level).toBe("never");
    },
  );

  it("counts a yes to an estimate as none for the exact location, in a chat and in Settings", async () => {
    await answerLocationInChat(chat, "allowed");
    expect((await locationLevel(chat, { exact: true })).level).toBe("ask");
    await setLocationLevel("allow");
    expect((await locationLevel(chat, { exact: true })).level).toBe("ask");
    expect((await locationLevel(chat)).level).toBe("allow");
  });

  it("keeps a yes to the exact location, which covers an estimate, until it is taken back", async () => {
    await answerLocationInChat(chat, "allowed", { exact: true });
    expect((await locationLevel(chat, { exact: true })).level).toBe("allow");
    expect((await locationLevel(chat)).level).toBe("allow");
    await setLocationLevel("allow", { exact: true });
    expect((await locationLevel(other, { exact: true })).level).toBe("allow");
    await setLocationLevel("ask");
    await setLocationLevel("allow");
    expect((await locationLevel(other, { exact: true })).level).toBe("ask");
  });

  it("survives a write by a build that does not know the key", async () => {
    // `updatePermissionSettings` parses the file without `location`, as
    // every earlier build's does, and returns only what it read.
    await setLocationLevel("allow");
    await answerLocationInChat(chat, "declined");
    await updatePermissionSettings((settings) => ({
      ...settings,
      apps: [{ addedAt: new Date(), level: "allow", name: "Mail" }],
    }));
    expect(await readLocationPermissions()).toEqual({
      chats: { [chat]: { answer: "declined", at: expect.any(Date) } },
      level: "allow",
    });
    expect((await readPermissionSettings()).apps).toHaveLength(1);
  });

  it("leaves every other key of the file as it was, one a newer build wrote included", async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        apps: [
          { addedAt: "2026-12-01T00:00:00.000Z", level: "never", name: "Mail" },
        ],
        fromNewerBuild: { kept: true },
      }),
    );
    await setLocationLevel("never");
    expect(onDisk()).toMatchObject({
      apps: [{ level: "never", name: "Mail" }],
      fromNewerBuild: { kept: true },
      location: { chats: {}, level: "never" },
    });
  });

  it("reads a damaged key as Ask first, losing only the chat that will not parse", async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        location: {
          chats: {
            [chat]: { answer: "allowed", at: "2026-12-01T00:00:00.000Z" },
            [other]: { answer: "maybe" },
          },
          level: "sometimes",
        },
      }),
    );
    expect((await locationLevel(chat)).level).toBe("allow");
    expect((await locationLevel(other)).level).toBe("ask");
  });

  it("forgets a deleted chat's answer, and a reset forgets them all", async () => {
    await answerLocationInChat(chat, "declined");
    await forgetChatPermissions(chat);
    expect(Object.keys((await readLocationPermissions()).chats)).toEqual([]);
    await setLocationLevel("allow");
    await answerLocationInChat(other, "declined");
    await resetPermissionSettings();
    expect(await readLocationPermissions()).toEqual({
      chats: {},
      level: "ask",
    });
  });
});
