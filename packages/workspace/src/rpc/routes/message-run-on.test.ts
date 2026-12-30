import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import { errAsync } from "neverthrow";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { onAgentNews } from "../../lib/agent-news";
import { ChatReads } from "../../lib/chat-reads";
import { getChatInfo } from "../../lib/chat-info";
import { chatComputer, setChatComputer } from "../../lib/chat-settings";
import { ChatWrites } from "../../lib/chat-writes";
import { markChatUnread } from "../../lib/chat/chats";
import { makeDraftFolder } from "../../lib/drafts/draft-folder";
import { draftsUnderWayIn, forgetDraft } from "../../lib/drafts/under-way";
import { chatDir, forgetChatFolders } from "../../lib/record-folders";
import { DEVICE_B, DEVICE_C } from "../../lib/records/test-records";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { TypedError } from "../../lib/errors";
import { chatFor } from "../../test/helpers/chat-record";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { type WorkspaceRPCContext } from "../base";
import { message } from "./message";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";

const reached = vi.hoisted(() => ({ models: 0 }));
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => {
    reached.models += 1;
    return Promise.resolve({ ok: true, value: {} }) as never;
  },
}));

const SONNET = {
  id: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  provider: "anthropic",
};
const THERE_CHOICE = {
  effort: "high",
  model: AIGatewayModelURI.CanonicalIdSchema.parse("claude-sonnet-5-5"),
  provider: "anthropic",
};
const modelURI = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
);

let rootDir: string;
const sent: unknown[] = [];

function context(): WorkspaceRPCContext {
  return {
    hasStarted: true,
    services: createMockServices({
      workspace: recordingWorkspace({ onCall: (event) => sent.push(event) }),
    }),
  };
}

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "message-run-on-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
  sent.length = 0;
  reached.models = 0;
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

it("writes the message and asks the other computer, running nothing here", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const notes = path.join(rootDir, "Notes", "plan.md");
  await fs.mkdir(path.dirname(notes), { recursive: true });
  await fs.writeFile(notes, "plan");

  await call(
    message.create,
    {
      files: [
        {
          filename: "plan.md",
          mimeType: "text/markdown",
          path: AbsolutePathSchema.parse(notes),
          size: 4,
        },
      ],
      id: chatId,
      modelChoice: {
        effort: "low",
        model: AIGatewayModelURI.CanonicalIdSchema.parse("claude-sonnet-5-5"),
        provider: "anthropic",
      },
      modelURI,
      prompt: "Read my plan.",
      runOn: { choice: THERE_CHOICE, device: DEVICE_B, model: SONNET },
    },
    { context: context() },
  );

  expect(sent).toEqual([]);
  expect(reached.models).toBe(0);
  // The chat's next message goes there too, until the person picks again.
  expect((await getChatInfo(NO_MODELS, chatId))._unsafeUnwrap().computer).toBe(
    DEVICE_B,
  );
  const messages = (
    await ChatReads.history({ chatId, sessionId })
  )._unsafeUnwrap().messages;
  expect(messages.map((each) => each.parts.map((part) => part.type))).toEqual([
    ["text", "data-attachments"],
  ]);
  const asks = (
    await ChatReads.deviceAsks({ chatId, sessionId })
  )._unsafeUnwrap();
  expect(asks.map(({ ask, status }) => ({ ...ask.turn, status }))).toEqual([
    {
      // What was chosen for the model there, not this computer's own.
      choice: THERE_CHOICE,
      message: messages[0]?.id,
      model: SONNET,
      status: "pending",
    },
  ]);
  // The copy goes with the chat.
  const copied = messages[0]?.parts.find(
    (part) => part.type === "data-attachments",
  );
  const filePath =
    copied?.type === "data-attachments" ? copied.data.files[0]?.filePath : "";
  await expect(
    fs.access(path.join(chatDir(chatId), filePath ?? "")),
  ).resolves.toBeUndefined();
});

it("refuses a file outside the Instrument folder, writing nothing", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "outside-"));
  const prices = path.join(outside, "prices.csv");
  await fs.writeFile(prices, "a,b");

  await expect(
    call(
      message.create,
      {
        files: [
          {
            filename: "prices.csv",
            mimeType: "text/csv",
            path: AbsolutePathSchema.parse(prices),
            size: 3,
          },
        ],
        id: chatId,
        modelURI,
        prompt: "Compare these.",
        runOn: { device: DEVICE_B, model: SONNET },
      },
      { context: context() },
    ),
  ).rejects.toThrow("Only files in the Instrument folder");

  const ids = await ChatReads.messageIds({ chatId, sessionId });
  expect(ids.isOk() ? ids.value : []).toEqual([]);
  await fs.rm(outside, { force: true, recursive: true });
});

it("takes the unread mark off a chat the person sends in, and leaves it on when the send is refused", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const unreadAt = async () =>
    (await ChatReads.chatSession({ chatId, sessionId }))._unsafeUnwrap()
      .unreadAt;
  const send = (device: typeof DEVICE_B) =>
    call(
      message.create,
      { id: chatId, modelURI, prompt: "Sort these.", runOn: { device } },
      { context: context() },
    );
  await send(DEVICE_B);
  await markChatUnread(chatId, { byUser: true });

  await expect(send(DEVICE_C)).rejects.toThrow("runs on another computer");
  expect(await unreadAt()).toBeDefined();

  await send(DEVICE_B);
  expect(await unreadAt()).toBeUndefined();
});

it("sends to the computer the chat's turn is on, and refuses one for a third", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const send = (prompt: string, runOn?: { device: typeof DEVICE_B }) =>
    call(
      message.create,
      { id: chatId, modelURI, prompt, ...(runOn ? { runOn } : {}) },
      { context: context() },
    );
  await send("Sort the receipts.", { device: DEVICE_B });
  (await setChatComputer(chatId, null))._unsafeUnwrap();

  await send("And the letters.");
  await expect(send("And the photos.", { device: DEVICE_C })).rejects.toThrow(
    "The chat’s turn runs on another computer",
  );
  await send("And the photos.", { device: DEVICE_B });

  // Neither is a pick, so the box goes back to this computer after.
  expect(await chatComputer(chatId)).toBeNull();
  expect(reached.models).toBe(0);
  const asks = (
    await ChatReads.deviceAsks({ chatId, sessionId })
  )._unsafeUnwrap();
  expect(asks.map(({ ask }) => ask.device)).toEqual([
    DEVICE_B,
    DEVICE_B,
    DEVICE_B,
  ]);
});

it.each([
  [
    "asks the other computer for a message stored by a send that failed to ask it",
    async (send: () => Promise<unknown>) => {
      const asking = vi
        .spyOn(ChatWrites, "deviceAsk")
        .mockReturnValueOnce(
          errAsync(new TypedError.Storage("The disk is full")),
        );
      await expect(send()).rejects.toThrow();
      asking.mockRestore();
    },
  ],
  [
    "asks the other computer once for a message whose send a run ended under after asking",
    async (send: () => Promise<unknown>) => {
      await send();
      // What is under way goes with the run.
      forgetDraft("draft-1");
    },
  ],
])("%s, sent again from its draft", async (_name, sendFirst) => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const send = () =>
    call(
      message.create,
      {
        fromDraft: "draft-1",
        id: chatId,
        modelURI,
        prompt: "Sort the receipts.",
        runOn: { device: DEVICE_B, model: SONNET },
      },
      { context: context() },
    );
  await sendFirst(send);

  expect(await send()).toEqual({ sessionId });

  const { messages } = (
    await ChatReads.history({ chatId, sessionId })
  )._unsafeUnwrap();
  expect(messages).toHaveLength(1);
  const asks = (
    await ChatReads.deviceAsks({ chatId, sessionId })
  )._unsafeUnwrap();
  expect(asks.map(({ ask }) => [ask.device, ask.turn])).toEqual([
    [DEVICE_B, { message: messages[0]?.id, model: SONNET }],
  ]);
  // Its draft is kept until the turn there ends, for Undo send to give back.
  expect(draftsUnderWayIn(chatId)).toEqual(["draft-1"]);
  expect(sent).toEqual([]);
  forgetDraft("draft-1");
});

it("carries folders in the Instrument folder and in the draft's folder, and refuses one outside", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const recipes = path.join(rootDir, "Recipes");
  await fs.mkdir(recipes, { recursive: true });
  const created = new Date();
  const { dir } = makeDraftFolder({
    draft: { created, id: "d1", updated: created, words: "Sort these" },
    rootDir,
    timeZone: "UTC",
  });
  await fs.mkdir(path.join(dir, "Photos"));
  await fs.writeFile(path.join(dir, "Photos", "a.jpg"), "jpg");
  const carried: unknown[] = [];
  const stop = onAgentNews((news) => {
    if (news.type === "messageWritten") {
      carried.push(news.draft?.carried);
    }
  });
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "outside-"));
  const send = (folder: string, fromDraft?: string) =>
    call(
      message.create,
      {
        folders: [{ path: AbsolutePathSchema.parse(folder) }],
        ...(fromDraft ? { fromDraft } : {}),
        id: chatId,
        modelURI,
        prompt: "Sort these.",
        runOn: { device: DEVICE_B },
      },
      { context: context() },
    );

  await expect(send(outside)).rejects.toThrow(
    "Only files in the Instrument folder",
  );
  await send(recipes, "d1");
  stop();

  const messages = (
    await ChatReads.history({ chatId, sessionId })
  )._unsafeUnwrap().messages;
  const attachments = messages[0]?.parts.find(
    (part) => part.type === "data-attachments",
  );
  const folders =
    attachments?.type === "data-attachments"
      ? (attachments.data.folders ?? []).map((folder) =>
          path.basename(folder.path),
        )
      : [];
  expect(folders.toSorted()).toEqual(["Photos", "Recipes"]);
  expect(carried).toMatchObject([{ folders: [path.join(dir, "Photos")] }]);
  await fs.rm(outside, { force: true, recursive: true });
});

it("refuses a place marked in a file outside the Instrument folder", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "outside-"));
  const ask = (file: string) => ({
    asks: [
      {
        file: { name: "plan.md", path: file },
        instruction: "Shorten this",
        target: "lines 1-2",
      },
    ],
  });
  const send = (file: string) =>
    call(
      message.create,
      {
        asks: ask(file),
        id: chatId,
        modelURI,
        prompt: "Edit it.",
        runOn: { device: DEVICE_B },
      },
      { context: context() },
    );

  await expect(send(path.join(outside, "plan.md"))).rejects.toThrow(
    "Only files in the Instrument folder",
  );
  await send(path.join(rootDir, "Notes", "plan.md"));
  await fs.rm(outside, { force: true, recursive: true });
});
