import { createMemoryAppsConfig } from "../apps/memory-config";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { DeviceIdSchema } from "../../schemas/device-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { forgetApps, seedApps } from "../../test/helpers/seed-app";
import { recordConnection } from "../apps/connection";
import { AppSlugSchema } from "../apps/manifest";
import { setAppAccount } from "../apps/store";
import {
  type AskingCall,
  cardLine,
  closeAsksOf,
  computerOf,
  openPermissionAsks,
  recordAsk,
  recordPick,
  recordPrint,
  recordQuestion,
  recordSignIn,
  thisDevice,
} from "./asks";
import { openAsks } from "./open-asks";
import { ruleRefusal } from "../permissions/rules-fs";
import { rulesFor } from "../permissions/rules";
import { sessionOfChat } from "../record-folders";
import { writeDeviceFile } from "../records/device-file";
import { localRecordsLayout } from "../local-records/local-layout";
import { workspacePlaces } from "../workspace-places";
import { watchForMacosAsking } from "../permissions/macos";
import { installMacosAccess } from "../permissions/macos-access";

const apps = createMemoryAppsConfig();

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
      recordSignIn(
        apps,
        asker,
        [{ name: "Linear", slug: "linear" }],
        undefined,
      ),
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
  onTestFinished(installMacosAccess({ macosPromptOnScreen: promptOnScreen }));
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

it.each([
  {
    kind: "folder",
    line: "Your Mac prevented Instrument from accessing “Pantry”",
    status: "macos-refused",
    target: path.join(os.homedir(), "Pantry"),
  },
  {
    kind: "app",
    line: "Instrument needs access to Reminders",
    status: "macos-refused",
    target: "Reminders",
  },
  {
    automation: true,
    kind: "app",
    line: "Instrument needs permission to control Photos",
    status: "macos-refused",
    target: "Photos",
  },
  {
    kind: "app",
    line: "Instrument needs permission to control Notes",
    status: "macos-refused",
    target: "Notes",
  },
  {
    kind: "app",
    line: "Instrument needs permission to control System Events",
    status: "macos-refused",
    target: "System Settings",
  },
  {
    kind: "folder",
    line: "Your Mac keeps “Mail” private",
    status: "macos-private",
    target: path.join(os.homedir(), "Library", "Mail"),
  },
] as const)(
  "says what the Mac keeps from the app: $line",
  ({ line, ...card }) => {
    expect(cardLine(card)).toBe(line);
  },
);

it("names a connected app's card for a further address by the address, once no app on it is left to connect", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await recordSignIn(
    apps,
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

it("records whose account a card asks for, or that it is one more", async () => {
  onTestFinished(forgetApps);
  const web = (user: string) => ({
    service: "gmail",
    type: "web",
    url: `https://mail.google.com/mail/${user}`,
  });
  await seedApps({
    gmail: { name: "Gmail", setup: web("u/0/") },
    "gmail-2": { name: "Gmail", setup: web("u/1/") },
    "gmail-3": { name: "Gmail", setup: web("u/2/") },
  });
  await recordConnection(apps, "gmail", { status: "connected" });
  await recordConnection(apps, "gmail-2", { status: "connected" });
  await setAppAccount(AppSlugSchema.parse("gmail-2"), "sam@example.com");
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await recordSignIn(
    apps,
    {
      chatId,
      messageId: StoreId.newMessageId(),
      partId: StoreId.newPartId(),
      sessionId,
      signal: undefined,
    },
    ["gmail", "gmail-2", "gmail-3"].map((slug) => ({ name: "Gmail", slug })),
    undefined,
  );
  const [card] = await openAsks(chatId);
  if (card?.kind !== "sign-in") {
    throw new Error("expected the sign-in card up");
  }
  // The first connected before and nobody named it, so it is not a new one.
  expect(card.apps).toEqual([
    { name: "Gmail", slug: "gmail", standing: "waiting" },
    {
      name: "Gmail",
      slug: "gmail-2",
      standing: "waiting",
      title: "Gmail · sam@example.com",
    },
    { another: true, name: "Gmail", slug: "gmail-3", standing: "waiting" },
  ]);
  expect(cardLine({ ...card, apps: card.apps.slice(2) })).toBe(
    "Waiting for you to connect another Gmail account",
  );
});

it("takes a device this same computer was before a reinstall for this one", async () => {
  const { devicesDir } = localRecordsLayout(
    workspacePlaces().workspaceMachineDir,
  );
  const before = DeviceIdSchema.parse("dev_BEF0RE00");
  const other = DeviceIdSchema.parse("dev_0THERMAC");
  const mac = {
    hardware: "hw-1",
    home: "/Users/mac-user",
    name: "MacBook",
    platform: "darwin",
  };
  for (const [device, file] of [
    [thisDevice(), mac],
    [before, { ...mac, name: "Old name" }],
    [other, { ...mac, hardware: "hw-2" }],
  ] as const) {
    await writeDeviceFile({ device, devicesDir, file });
  }
  expect(await computerOf(before)).toBe(thisDevice());
  expect(await computerOf(other)).toBe(other);
});
