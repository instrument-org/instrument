import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AbsolutePathSchema,
  RelativePathSchema,
  WorkspaceDirSchema,
} from "../../schemas/paths";
import { type ChatId } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { writtenIn } from "../../test/helpers/chat-task";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { chatDir, forgetChatFolders } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  type AskActions,
  answerAsksHere,
  GIVE_UP_MS,
  TAKE_MS,
} from "./tasks-elsewhere";
import {
  askTurnElsewhere,
  askTurnStopElsewhere,
  giveUpTurnAsks,
  turnElsewhere,
  withdrawTurnAsk,
} from "./turns-elsewhere";

const SONNET = {
  id: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  provider: "anthropic",
};

// The actions under test hand the model on without reading it.
const RUNNABLE = {
  uri: "anthropic/claude-sonnet-5-5",
} as unknown as AIGatewayModel.Type;

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "turns-elsewhere-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

/** A chat with the person's message in it, and the message. */
async function chatWithMessage(attachment?: string) {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await writtenIn(chatId);
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const written = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          text: "Summarize the notes.",
          type: "text",
        },
        ...(attachment === undefined
          ? []
          : [
              {
                data: {
                  files: [
                    {
                      filename: "notes.txt",
                      filePath: RelativePathSchema.parse(attachment),
                      mimeType: "text/plain",
                      modifiedAt: 0,
                      size: 5,
                    },
                  ],
                },
                metadata: {
                  createdAt,
                  id: StoreId.newPartId(),
                  messageId,
                  sessionId,
                },
                type: "data-attachments" as const,
              },
            ]),
      ],
      role: "user",
    },
    chatId,
  );
  if (written.isErr()) throw written.error;
  return { chatId, messageId, sessionId };
}

/**
 * A turn asked of the device this process's records are written as, from
 * another device; in a test the two are apart, so one process reads both
 * sides.
 */
async function askedHere(
  chat: Awaited<ReturnType<typeof chatWithMessage>>,
  at = new Date(),
) {
  const id = StoreId.newSessionId();
  const written = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
    at,
    device: chatRecords().device,
    from: DEVICE_B,
    id,
    kind: "turn",
    turn: { message: chat.messageId, model: SONNET },
  });
  if (written.isErr()) throw written.error;
  return id;
}

function actionsFor({ runs = true } = {}) {
  const ran: string[] = [];
  const stopped: string[] = [];
  const actions: AskActions = {
    // As running one does first: the notes about this computer, after the message.
    runTurn: async (chatId, message) => {
      ran.push(message.id);
      const createdAt = new Date();
      const saved = await ChatWrites.saveMessageWithParts(
        {
          id: StoreId.newMessageId(),
          metadata: { createdAt, sessionId: message.metadata.sessionId },
          parts: [],
          role: "user",
        },
        chatId,
      );
      if (saved.isErr()) throw saved.error;
    },
    startTask: () => Promise.resolve(),
    stop: (_chatId, sessionId) => {
      stopped.push(sessionId);
      return Promise.resolve();
    },
    stoppable: () => Promise.resolve(true),
    turnModel: (listed) =>
      Promise.resolve(runs && listed?.id === SONNET.id ? RUNNABLE : undefined),
  };
  return { actions, ran, stopped };
}

async function answers(chat: { chatId: ChatId; sessionId: StoreId.Session }) {
  const asks = await ChatReads.deviceAsks(chat);
  return asks._unsafeUnwrap().map((state) => ({
    kind: state.ask.kind,
    reason: state.status === "refused" ? state.reason : undefined,
    status: state.status,
  }));
}

describe("a turn asked of this computer", () => {
  it("is taken once and run once", async () => {
    const chat = await chatWithMessage();
    await askedHere(chat);
    const { actions, ran } = actionsFor();

    await answerAsksHere(chat.chatId, actions);
    await answerAsksHere(chat.chatId, actions);

    expect(ran).toEqual([chat.messageId]);
    expect(await answers(chat)).toEqual([
      { kind: "turn", reason: undefined, status: "taken" },
    ]);
  });

  it("is refused when this computer cannot run its model", async () => {
    const chat = await chatWithMessage();
    await askedHere(chat);
    const { actions, ran } = actionsFor({ runs: false });

    await answerAsksHere(chat.chatId, actions);

    expect(ran).toEqual([]);
    expect(await answers(chat)).toEqual([
      { kind: "turn", reason: "no-model", status: "refused" },
    ]);
  });

  it("waits for a file the message took along, and runs once it arrives", async () => {
    const attachment = "attachments/m1/notes.txt";
    const chat = await chatWithMessage(attachment);
    await askedHere(chat);
    const { actions, ran } = actionsFor();

    await answerAsksHere(chat.chatId, actions);
    expect(await answers(chat)).toMatchObject([{ status: "pending" }]);

    const file = path.join(chatDir(chat.chatId), attachment);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "notes");
    await answerAsksHere(chat.chatId, actions);

    expect(ran).toEqual([chat.messageId]);
  });

  it("is refused once too old, with the file still missing", async () => {
    const chat = await chatWithMessage("attachments/m1/notes.txt");
    await askedHere(chat, new Date(Date.now() - TAKE_MS));

    await answerAsksHere(chat.chatId, actionsFor().actions);

    expect(await answers(chat)).toEqual([
      { kind: "turn", reason: "missing-file", status: "refused" },
    ]);
  });

  it("runs a turn taken and not run (the app quit between) on the next look", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    const answered = await ChatWrites.deviceAnswer(
      chat.chatId,
      chat.sessionId,
      { ask: id, result: "taken" },
    );
    if (answered.isErr()) throw answered.error;
    const { actions, ran } = actionsFor();

    await answerAsksHere(chat.chatId, actions);
    await answerAsksHere(chat.chatId, actions);

    expect(ran).toEqual([chat.messageId]);
  });

  it("stops the chat's turn it took when asked", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    const { actions, stopped } = actionsFor();
    await answerAsksHere(chat.chatId, actions);

    const asked = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: "stop-1",
      kind: "stop",
      stop: { ask: id, by: "person", session: chat.sessionId },
    });
    if (asked.isErr()) throw asked.error;
    await answerAsksHere(chat.chatId, actions);

    expect(stopped).toEqual([chat.sessionId]);
    expect(await answers(chat)).toMatchObject([
      { kind: "turn", status: "taken" },
      { kind: "stop", status: "taken" },
    ]);
  });
});

describe("a turn this computer asked of another", () => {
  /** Asked by the workspace's device of the one the records are written as. */
  async function askedThere(at?: Date) {
    const chat = await chatWithMessage();
    const id = await askTurnElsewhere({
      chatId: chat.chatId,
      device: chatRecords().device,
      message: chat.messageId,
      model: SONNET,
    });
    if (at) {
      const ask = (await ChatReads.deviceAsks(chat))._unsafeUnwrap()[0]!.ask;
      await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, { ...ask, at });
    }
    return { ...chat, id };
  }

  it("waits, runs, and is stopping once a stop is asked", async () => {
    const chat = await askedThere();
    expect(await turnElsewhere(chat.chatId)).toMatchObject({
      model: SONNET,
      status: "waiting",
    });

    await answerAsksHere(chat.chatId, actionsFor().actions);
    expect(await turnElsewhere(chat.chatId)).toMatchObject({
      status: "running",
    });

    expect(await askTurnStopElsewhere(chat.chatId, "person")).toBe(true);
    expect(await turnElsewhere(chat.chatId)).toMatchObject({
      status: "stopping",
    });
  });

  it("says why it was refused", async () => {
    const chat = await askedThere();
    await answerAsksHere(chat.chatId, actionsFor({ runs: false }).actions);
    expect(await turnElsewhere(chat.chatId)).toMatchObject({
      reason: "no-model",
      status: "refused",
    });
  });

  it("is taken back unanswered at the give-up time", async () => {
    const chat = await askedThere(new Date(Date.now() - GIVE_UP_MS));

    await giveUpTurnAsks(chat.chatId);

    expect(await answers(chat)).toMatchObject([{ status: "withdrawn" }]);
    expect(await turnElsewhere(chat.chatId)).toMatchObject({
      status: "unanswered",
    });
  });

  it("is not run there once taken back", async () => {
    const chat = await askedThere();
    await withdrawTurnAsk(chat.chatId, chat.id);
    const { actions, ran } = actionsFor();

    await answerAsksHere(chat.chatId, actions);

    expect(ran).toEqual([]);
  });
});
