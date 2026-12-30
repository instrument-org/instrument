import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import fs from "node:fs/promises";
import path from "node:path";
import { Temporal } from "temporal-polyfill";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { markChat } from "../../test/helpers/chat-marks";
import { chatFor } from "../../test/helpers/chat-record";
import { NO_MODELS } from "../../test/helpers/no-models";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { STUB_TRASH } from "../../test/helpers/stub-trash";
import { withTempDir } from "../../test/helpers/temp-dir";
import { usePlaces } from "../../test/helpers/use-places";
import { ChatReads } from "../chat-reads";
import { chatModelURI, chatSchedule } from "../chat-settings";
import { ChatWrites } from "../chat-writes";
import { chatById } from "../chat/chats";
import { startsTurn } from "../chat/starts-turn";
import { type ModelAccess } from "../model-access/model-access";
import {
  chatIds,
  forgetChatFolders,
  loadChatIndex,
  recordsDir,
  sessionOfChat,
} from "../record-folders";
import { chatRecords, writingChatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { closeHeldStores } from "../synced-store/held-stores";
import { isTypedByUser } from "../typed-by-user";
import { makeUpdateMemoriesChatWhenReady } from "./update-memories";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

const found = vi.hoisted(() => ({ ok: true }));
vi.mock("../model-access/find-model", () => ({
  findModel: () => Promise.resolve(found),
}));
vi.mock(import("../model-access/default-model"), async (actual) => ({
  ...(await actual()),
  defaultModelChoice: () => undefined,
}));

const DAY = 86_400_000;
const CHAT = "update-memories-weekly";
const MODEL = AIGatewayModelURI.Schema.parse(
  "openai/gpt-5.5?provider=openai&providerConfigId=mine",
);
const OURS = AIGatewayModelURI.Schema.parse(
  "instrument/auto?provider=instrument&providerConfigId=instrument",
);

const root = withTempDir("update-memories");

/** Lets go of all this process holds of the workspace it is in. */
async function leaveWorkspace() {
  await closeHeldStores();
  for (const id of chatIds()) {
    await writingChatRecords()?.close(id);
  }
  forgetChatFolders();
}

/** Has the workspace in a folder of its own, with an id that every computer reads alike. */
async function useWorkspace(name: string) {
  await leaveWorkspace();
  const dir = path.join(root.path, name);
  await fs.mkdir(path.join(dir, ".instrument", "chats"), { recursive: true });
  await fs.writeFile(
    path.join(dir, ".instrument", "workspace.json"),
    JSON.stringify({ id: "01WORKSPACE" }),
  );
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(dir, ".instrument", "chats")),
    deviceId: chatRecords().device,
    rootDir: WorkspaceDirSchema.parse(dir),
    workFoldersDir: AbsolutePathSchema.parse(path.join(dir, "work")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(dir, "machine")),
  });
  forgetChatFolders();
}

beforeEach(async () => {
  found.ok = true;
  await useWorkspace("here");
});

afterEach(async () => {
  vi.useRealTimers();
  await leaveWorkspace();
});

const services = (models: Partial<ModelAccess> = {}) => ({
  models: {
    ...NO_MODELS,
    defaultModelURI: () => Promise.resolve(MODEL),
    ...models,
  },
  personData: {},
  trash: STUB_TRASH,
  workspace: recordingWorkspace(),
});

/** `count` chats, one message in each, the first begun `days` ago. */
async function writeChats(count: number, days: number) {
  const now = Date.now();
  for (let nth = 0; nth < count; nth += 1) {
    const createdAt = new Date(nth === 0 ? now - days * DAY : now);
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId, undefined, { createdAt });
    const id = StoreId.newMessageId();
    const metadata = { createdAt, sessionId };
    (
      await ChatWrites.saveMessageWithParts(
        {
          id,
          metadata,
          parts: [
            {
              metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
              text: "Which glaze for the mugs?",
              type: "text",
            },
          ],
          role: "user",
        },
        chatId,
      )
    )._unsafeUnwrap();
  }
}

const updateChats = () => chatIds().filter((id) => id.startsWith(CHAT));

async function made(): Promise<ChatId> {
  await writeChats(20, 14);
  const chatId = await makeUpdateMemoriesChatWhenReady(services());
  if (!chatId) {
    throw new Error("No chat was made");
  }
  return chatId;
}

describe("when it is made", () => {
  it.each([
    [19, 14],
    [20, 13],
  ])("isn't after %i chats over %i days", async (count, days) => {
    await writeChats(count, days);
    await makeUpdateMemoriesChatWhenReady(services());
    expect(updateChats()).toEqual([]);
  });

  it("is after 20 chats over 14 days, once however many sends ask", async () => {
    await writeChats(20, 14);
    const given = services();
    await Promise.all([
      makeUpdateMemoriesChatWhenReady(given),
      makeUpdateMemoriesChatWhenReady(given),
    ]);
    await makeUpdateMemoriesChatWhenReady(given);
    expect(updateChats()).toEqual([CHAT]);
  });

  it("waits for a model a new chat could run on", async () => {
    await writeChats(20, 14);
    const account = (lastRead: undefined | { state: string; tier: string }) =>
      services({
        accountState: {
          lastRead: () => lastRead,
          read: () => Promise.resolve(lastRead?.state),
        },
        defaultModelURI: () => Promise.resolve(OURS),
      });

    await makeUpdateMemoriesChatWhenReady(
      services({ defaultModelURI: () => Promise.resolve(undefined) }),
    );
    found.ok = false;
    await makeUpdateMemoriesChatWhenReady(services());
    found.ok = true;
    await makeUpdateMemoriesChatWhenReady(account(undefined));
    await makeUpdateMemoriesChatWhenReady(
      account({ state: "plan-required", tier: "" }),
    );
    expect(updateChats()).toEqual([]);

    await makeUpdateMemoriesChatWhenReady(
      account({ state: "active", tier: "paid" }),
    );
    expect(updateChats()).toEqual([CHAT]);
  });
});

describe("the chat", () => {
  it("opens with the instructions, which nobody typed and no turn answers, on the model a new chat gets", async () => {
    const chatId = await made();
    const sessionId = sessionOfChat(chatId)!;
    const messages = (
      await ChatReads.transcript({ chatId, sessionId })
    )._unsafeUnwrap();
    expect(messages).toHaveLength(1);
    const [opening] = messages;
    expect(opening?.parts[0]).toMatchObject({
      text: (await chatSchedule(chatId))?.schedule.instructions,
    });
    expect(opening && isTypedByUser(opening)).toBe(false);
    expect(opening && startsTurn(opening)).toBe(false);
    expect(await chatModelURI(services().models, chatId)).toBe(MODEL);
    expect((await chatById(services().workspace, chatId))?.title).toBe(
      "Update memories",
    );
  });

  it.each([
    ["a Tuesday", "2026-12-08T14:41:09", "2026-12-09T14:00:00", "we"],
    ["a Friday", "2026-12-11T14:41:09", "2026-12-14T14:00:00", "mo"],
  ])(
    "made on %s, runs weekly from the next weekday, on the hour",
    async (_day, now, start, day) => {
      vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
      const chatId = await made();
      expect((await chatSchedule(chatId))?.schedule).toMatchObject({
        paused: false,
        rule: {
          recurrenceRules: [{ byDay: [{ day }], frequency: "weekly" }],
          start,
        },
      });
    },
  );
});

describe("once it was made", () => {
  it("isn't made again after it is deleted, though the word that it was made is still to come", async () => {
    const chatId = await made();
    const dir = recordsDir(chatId)!;
    await writingChatRecords()?.close(chatId);
    await markChat(dir, "delete");
    await closeHeldStores();
    for (const kept of [".instrument/devices", "machine"]) {
      await fs.rm(path.join(root.path, "here", kept), { recursive: true });
    }
    forgetChatFolders();
    await loadChatIndex();
    expect(updateChats()).toEqual([]);

    await makeUpdateMemoriesChatWhenReady(services());
    expect(updateChats()).toEqual([]);
  });

  it("isn't made again after an older build removed its folder and left no word of it", async () => {
    const chatId = await made();
    const dir = recordsDir(chatId)!;
    await writingChatRecords()?.close(chatId);
    await fs.rm(dir, { recursive: true });
    forgetChatFolders();
    await loadChatIndex();

    await makeUpdateMemoriesChatWhenReady(services());
    expect(updateChats()).toEqual([]);
  });

  it("is one chat where two computers each made it, as the person left it on either", async () => {
    const there = await made();
    const sessionId = sessionOfChat(there)!;
    const { schedule } = (await chatSchedule(there))!;
    (
      await ChatWrites.setting(there, sessionId, {
        field: "schedule",
        value: { ...schedule, paused: true },
      })
    )._unsafeUnwrap();
    await writingChatRecords()?.close(there);
    const from = recordsDir(there)!;
    const { device } = chatRecords();

    await useWorkspace("other");
    const here = await made();
    expect((await chatSchedule(here))?.schedule.paused).toBe(false);
    await writingChatRecords()?.close(here);
    const into = recordsDir(here)!;
    for (const name of await fs.readdir(from)) {
      if (!name.includes(device)) {
        continue;
      }
      const text = await fs.readFile(path.join(from, name), "utf8");
      await fs.writeFile(
        path.join(into, name.replaceAll(device, DEVICE_B)),
        text.replaceAll(device, DEVICE_B),
      );
    }
    forgetChatFolders();
    await loadChatIndex();

    expect(updateChats()).toEqual([CHAT]);
    expect(sessionOfChat(here)).toBe(sessionId);
    expect(
      (await ChatReads.transcript({ chatId: here, sessionId }))._unsafeUnwrap(),
    ).toHaveLength(1);
    expect((await chatSchedule(here))?.schedule.paused).toBe(true);
  });
});
