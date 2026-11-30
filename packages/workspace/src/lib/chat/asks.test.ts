import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { cardLine, closeAsksOf, openPermissionAsks, recordAsk } from "./asks";
import { openAsks } from "./open-asks";
import { ruleRefusal } from "../permissions/rules-fs";
import { rulesFor } from "../permissions/rules";
import { sessionOfChat } from "../record-folders";

const settings = {
  apps: [],
  chats: {},
  projects: {},
  folders: [],
  places: {},
  dangerouslyAllowEveryFolder: false,
};

it("names the folder to ask for, and raises no card itself", async () => {
  const chatId = createMockChatConfig(ChatIdSchema.parse("asks-test"));
  const home = os.homedir();
  const rules = {
    ...rulesFor({ home, settings }),
    asker: { chatId, sessionId: StoreId.newSessionId() },
  };
  const refusal = ruleRefusal({
    hostPath: path.join(home, "Documents", "Clients", "a.pdf"),
    op: "read",
    rules,
    spell: (hostPath) =>
      `~/${path.relative(home, hostPath).replaceAll(path.sep, "/")}`,
  });
  expect(refusal).toMatchInlineSnapshot(
    `""~/Documents/Clients/a.pdf" needs the person's yes. If the work needs it, ask for "~/Documents/Clients" with ask_permission."`,
  );
  expect(await openAsks(chatId)).toEqual([]);
});

it("asks once per folder, and a second session joins the card", async () => {
  const chatId = await chatFor();
  const first = StoreId.newSessionId();
  const second = StoreId.newSessionId();
  const target = path.join(os.homedir(), "Desktop");
  await recordAsk(
    { chatId, reason: "To copy it.", sessionId: first },
    "folder",
    target,
  );
  await recordAsk(
    { chatId, reason: "Again.", sessionId: first },
    "folder",
    target,
  );
  await recordAsk(
    { chatId, reason: "To read it.", sessionId: second },
    "folder",
    target,
  );
  const asks = await openAsks(chatId);
  expect(asks).toEqual([
    expect.objectContaining({
      askers: [
        { at: expect.any(Date), reason: "To copy it.", sessionId: first },
        { at: expect.any(Date), reason: "To read it.", sessionId: second },
      ],
      kind: "folder",
      status: "open",
      target,
    }),
  ]);
  await closeAsksOf(chatId, undefined);
  expect(await openAsks(chatId)).toEqual([]);
});

it("marks a card one of the chat's tasks waits on", async () => {
  const chatId = await chatFor();
  const own = sessionOfChat(chatId);
  if (!own) {
    throw new Error("no chat session");
  }
  const target = path.join(os.homedir(), "Pictures");
  await recordAsk({ chatId, sessionId: own }, "folder", target);
  expect((await openPermissionAsks(chatId))[0]?.byTask).toBeUndefined();
  await recordAsk(
    { chatId, sessionId: StoreId.newSessionId() },
    "folder",
    target,
  );
  expect((await openPermissionAsks(chatId))[0]?.byTask).toBe(true);
});

it("stops counting a session as waiting once it asks with a call that ends its turn", async () => {
  const chatId = await chatFor();
  const own = StoreId.newSessionId();
  const target = path.join(os.homedir(), "Downloads");
  const macos = { allowed: "allowed", status: "macos-asking" } as const;
  await recordAsk(
    { chatId, sessionId: own, waits: true },
    "folder",
    target,
    macos,
  );
  expect((await openAsks(chatId))[0]?.askers).toEqual([
    { at: expect.any(Date), sessionId: own, waits: true },
  ]);
  // Its command's watch again: still waiting.
  await recordAsk(
    { chatId, sessionId: own, waits: true },
    "folder",
    target,
    macos,
  );
  expect((await openAsks(chatId))[0]?.askers).toEqual([
    { at: expect.any(Date), sessionId: own, waits: true },
  ]);
  await recordAsk(
    { chatId, reason: "To list it.", sessionId: own },
    "folder",
    target,
    macos,
  );
  expect((await openAsks(chatId))[0]?.askers).toEqual([
    { at: expect.any(Date), reason: "To list it.", sessionId: own },
  ]);
});

it("never asks for the home folder whole, and asks for a file directly in it alone", () => {
  const home = os.homedir();
  const refusalFor = (hostPath: string, isDirectory: boolean) =>
    ruleRefusal({
      hostPath,
      isDirectory,
      op: "write",
      rules: {
        ...rulesFor({ home, settings }),
        asker: {
          chatId: ChatIdSchema.parse("asks-test"),
          sessionId: StoreId.newSessionId(),
        },
      },
      // Separators as macOS and Linux write them, so one text holds on Windows too.
      spell: (spelled) => spelled.replace(home, "~").replaceAll("\\", "/"),
    });
  expect(refusalFor(home, true)).toBe(
    `"~" is the home folder, which can't be asked for whole. You can already list it and read the files directly in it; to change one of those files, ask for that file. To look inside one of its folders that asks first, such as "~/Documents", "~/Desktop" or "~/Downloads", ask for that one. If none of them is likely, call pick_files.`,
  );
  expect(refusalFor(path.join(home, "notes.md"), false)).toBe(
    `"~/notes.md" needs the person's yes. If the work needs it, ask for "~/notes.md" with ask_permission.`,
  );
});

it.each([
  [
    "folder",
    path.join(os.homedir(), "Pantry"),
    "Waiting for your OK to use “Pantry”",
  ],
  ["app", "Reminders", "Waiting for your OK to use Reminders"],
] as const)("names the %s a card waits on", (kind, target, line) => {
  expect(cardLine({ kind, status: "open", target })).toBe(line);
});
