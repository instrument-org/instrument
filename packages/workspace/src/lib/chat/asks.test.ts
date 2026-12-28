import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import {
  type AskingCall,
  cardLine,
  closeAsksOf,
  openPermissionAsks,
  recordAsk,
  recordPick,
  recordPrint,
  recordQuestion,
  recordSignIn,
} from "./asks";
import { openAsks } from "./open-asks";
import { ruleRefusal } from "../permissions/rules-fs";
import { rulesFor } from "../permissions/rules";
import { sessionOfChat } from "../record-folders";
import { watchForMacosAsking } from "../permissions/macos";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";

const settings = {
  apps: [],
  chats: {},
  projects: {},
  folders: [],
  places: {},
  dangerouslyAllowEveryFolder: false,
};

/** A home folder on this disk, with a Documents folder and a file in it. */
const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "asks-home-")));
mkdirSync(path.join(home, "Documents"));
writeFileSync(path.join(home, "notes.md"), "");

it("names the folder to ask for, and raises no card itself", async () => {
  const { chatId } = createMockChatConfig(ChatIdSchema.parse("asks-test"));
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
    { chatId, reason: "To copy it.", sessionId: first, signal: undefined },
    "folder",
    target,
  );
  await recordAsk(
    { chatId, reason: "Again.", sessionId: first, signal: undefined },
    "folder",
    target,
  );
  await recordAsk(
    { chatId, reason: "To read it.", sessionId: second, signal: undefined },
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

type CardAsker = AskingCall & {
  messageId: StoreId.Message;
  partId: StoreId.Part;
};

it.each<[string, (asker: CardAsker) => Promise<unknown>]>([
  ["permission", (asker) => recordAsk(asker, "app", "Shortcuts")],
  [
    "question",
    (asker) =>
      recordQuestion(asker, [
        {
          choices: [{ label: "Blue" }, { label: "Green" }],
          header: "Color",
          question: "Which color?",
        },
      ]),
  ],
  [
    "pick",
    (asker) =>
      recordPick(asker, { of: "files", what: "the lease", why: "To read it." }),
  ],
  [
    "print",
    (asker) =>
      recordPrint(asker, {
        file: "/Users/mac-user/menu.pdf",
        pageCount: 1,
        settings: { copies: 1, printer: "Office" },
      }),
  ],
  [
    "sign-in",
    (asker) =>
      recordSignIn(asker, [{ name: "Linear", slug: "linear" }], undefined),
  ],
])(
  "puts up no %s card for a call stopped while it waits its turn",
  async (_, record) => {
    const chatId = await chatFor();
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("no chat session");
    }
    const stopped = new AbortController();
    const recorded = record({
      chatId,
      messageId: StoreId.newMessageId(),
      partId: StoreId.newPartId(),
      sessionId,
      signal: stopped.signal,
    });
    // Before the chat's queue of ask writes runs it.
    stopped.abort();
    await expect(recorded).rejects.toBe(stopped.signal.reason);
    expect(await openAsks(chatId)).toEqual([]);
  },
);

it("puts up no card for macOS asking once the command that looks is stopped", async () => {
  const chatId = await chatFor();
  const stopped = new AbortController();
  // The prompt shows as the command is stopped.
  const promptOnScreen = vi.fn(() => {
    stopped.abort();
    return Promise.resolve(true);
  });
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    macosPromptOnScreen: promptOnScreen,
  });
  const stop = watchForMacosAsking(
    { chatId, sessionId: StoreId.newSessionId() },
    "/Users/mac-user/Downloads",
    stopped.signal,
  );
  await vi.waitFor(() => {
    expect(promptOnScreen).toHaveBeenCalled();
  });
  // A card would be on record once the queue behind it has run.
  await closeAsksOf(chatId, StoreId.newSessionId());
  expect(await openAsks(chatId)).toEqual([]);
  stop();
});

it("marks a card one of the chat's tasks waits on", async () => {
  const chatId = await chatFor();
  const own = sessionOfChat(chatId);
  if (!own) {
    throw new Error("no chat session");
  }
  const target = path.join(os.homedir(), "Pictures");
  await recordAsk(
    { chatId, sessionId: own, signal: undefined },
    "folder",
    target,
  );
  expect((await openPermissionAsks(chatId))[0]?.byTask).toBeUndefined();
  await recordAsk(
    { chatId, sessionId: StoreId.newSessionId(), signal: undefined },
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
    { chatId, sessionId: own, waits: true, signal: undefined },
    "folder",
    target,
    macos,
  );
  expect((await openAsks(chatId))[0]?.askers).toEqual([
    { at: expect.any(Date), sessionId: own, waits: true },
  ]);
  // Its command's watch again: still waiting.
  await recordAsk(
    { chatId, sessionId: own, waits: true, signal: undefined },
    "folder",
    target,
    macos,
  );
  expect((await openAsks(chatId))[0]?.askers).toEqual([
    { at: expect.any(Date), sessionId: own, waits: true },
  ]);
  await recordAsk(
    { chatId, reason: "To list it.", sessionId: own, signal: undefined },
    "folder",
    target,
    macos,
  );
  expect((await openAsks(chatId))[0]?.askers).toEqual([
    { at: expect.any(Date), reason: "To list it.", sessionId: own },
  ]);
});

it("never asks for the home folder whole, and asks for a file directly in it alone", () => {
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

it("names a connected app's card for a further address by the address, once no app on it is left to connect", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await recordSignIn(
    {
      chatId,
      messageId: StoreId.newMessageId(),
      partId: StoreId.newPartId(),
      sessionId,
      signal: undefined,
    },
    [
      { name: "Linear", slug: "linear" },
      {
        hosts: ["https://uploads.shelfmark.example"],
        name: "Shelfmark",
        slug: "shelfmark",
      },
    ],
    undefined,
  );
  const [card] = await openAsks(chatId);
  if (card?.kind !== "sign-in") {
    throw new Error("expected the sign-in card up");
  }
  expect(cardLine(card)).toBe("Waiting for you to connect Linear");
  // Its API beside it is a row of its own, under the same name.
  expect(
    cardLine({
      ...card,
      apps: [
        ...card.apps,
        { name: "Linear", slug: "linear.api", standing: "waiting" },
      ],
    }),
  ).toBe("Waiting for you to connect Linear");
  expect(
    cardLine({
      ...card,
      apps: card.apps.map((app) =>
        app.slug === "linear" ? { ...app, standing: "connected" } : app,
      ),
    }),
  ).toBe("Send your Shelfmark key to uploads.shelfmark.example?");
});
