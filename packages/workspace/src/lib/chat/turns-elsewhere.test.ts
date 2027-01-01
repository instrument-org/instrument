import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { createMemoryAppsConfig } from "../apps/memory-config";
import {
  type AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import ms from "ms";
import os from "node:os";
import path from "node:path";
import { ulid } from "ulid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AbsolutePathSchema,
  RelativePathSchema,
  WorkspaceDirSchema,
} from "../../schemas/paths";
import { type ChatId } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../../test/helpers/chat-task";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { setChatModel } from "../chat-settings";
import { type Workspace } from "../workspace";
import { chatDir, forgetChatFolders } from "../record-folders";
import { runningDevicesFolder } from "../local-records/held-copies";
import { noteDraftWritten } from "../drafts/under-way";
import { chatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { type ModelAccess } from "../model-access/model-access";
import {
  type AskActions,
  answerAsksAgain,
  answerAsksHere,
  GIVE_UP_MS,
  HOLD_MS,
  START_RETRY_MS,
  TAKE_MS,
} from "./tasks-elsewhere";
import { writeAsksDone } from "./asks-done";
import { WAKE_HOLD_MS } from "./wake-hold";
import {
  askedTurnEnded,
  askTurnAgain,
  askTurnElsewhere,
  askTurnStopElsewhere,
  cutOffTurnAskedByPhone,
  endsTurnAskedByPhone,
  giveUpTurnAsks,
  runAskedTurnHere,
  runTurnForMessage,
  takeBackAskedTurn,
  turnElsewhere,
  withdrawTurnAsk,
} from "./turns-elsewhere";
import { isWorking } from "./activity";
import { askActionsFor } from "./ask-actions";
import { chatTurnElsewhere } from "./chats";
import { MID_TURN_NOTE } from "./mid-turn";
import { askedWorkOn } from "./running-on";
import {
  recordingWorkspace,
  type WorkspaceCall,
} from "../../test/helpers/recording-workspace";
import { saveNote } from "./wake-queue";
import { usePlaces } from "../../test/helpers/use-places";
import { asStudio } from "../../test/helpers/other-computer";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

const apps = createMemoryAppsConfig();

const SONNET = {
  id: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  provider: "anthropic",
};

// The actions under test hand the model on without reading it.
const RUNNABLE = {
  uri: "anthropic/claude-sonnet-5-5",
} as unknown as AIGatewayModel.Type;

// The chat's model here, which Run here falls back to.
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: RUNNABLE }) as never,
}));

// No agent runs here; a case that needs the chat's turn at work says so.
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  isWorking: vi.fn(() => false),
}));

const workspace = recordingWorkspace();

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "turns-elsewhere-"));
  usePlaces({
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
async function chatWithMessage(attachment?: string, fromDraft?: string) {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await writtenIn(chatId);
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const written = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: { createdAt, sessionId, ...(fromDraft ? { fromDraft } : {}) },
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

/** Another message of the person's in the chat. */
async function chatWithMessageIn(chat: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}) {
  const createdAt = new Date();
  const id = StoreId.newMessageId();
  const written = await ChatWrites.saveMessageWithParts(
    {
      id,
      metadata: { createdAt, sessionId: chat.sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId: chat.sessionId,
          },
          text: "And the receipts.",
          type: "text",
        },
      ],
      role: "user",
    },
    chat.chatId,
  );
  if (written.isErr()) throw written.error;
  return id;
}

/**
 * A turn asked of the device this process's records are written as, from
 * another device; in a test the two are apart, so one process reads both
 * sides.
 */
async function askedHere(
  chat: Awaited<ReturnType<typeof chatWithMessage>>,
  at = new Date(),
  waitsUntil?: Date,
) {
  const id = StoreId.newSessionId();
  const written = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
    at,
    device: chatRecords().device,
    from: DEVICE_B,
    id,
    kind: "turn",
    turn: { message: chat.messageId, model: SONNET },
    ...(waitsUntil && { waitsUntil }),
  });
  if (written.isErr()) throw written.error;
  return id;
}

function actionsFor({ runs = true } = {}) {
  const ran: string[] = [];
  const failed: string[] = [];
  const startedFrom: (string | undefined)[] = [];
  const stopped: string[] = [];
  const actions: AskActions = {
    failTurn: (chatId) => {
      failed.push(chatId);
      return Promise.resolve();
    },
    // As running one does first: the notes about this computer, after the
    // message, naming the ask.
    runTurn: async (chatId, message, _model, { ask, notes }) => {
      ran.push(message.id);
      startedFrom.push(notes?.id);
      if (notes) return;
      await notesFor(chatId, message.metadata.sessionId, ask);
    },
    startTask: () => Promise.resolve(),
    stop: (_chatId, sessionId) => {
      stopped.push(sessionId);
      return Promise.resolve();
    },
    stoppable: () => Promise.resolve(true),
    turnModel: (_chatId, listed) =>
      Promise.resolve(runs && listed?.id === SONNET.id ? RUNNABLE : undefined),
  };
  return { actions, failed, ran, startedFrom, stopped };
}

/** The notes a computer writes to run the turn an ask names. */
async function notesFor(
  chatId: ChatId,
  sessionId: StoreId.Session,
  turnAsk: string,
) {
  const id = StoreId.newMessageId();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id,
      metadata: { createdAt: new Date(), sessionId, turnAsk },
      parts: [],
      role: "user",
    },
    chatId,
  );
  if (saved.isErr()) throw saved.error;
  return id;
}

/** A reply of the chat's turn, as the agent writes one. */
async function replied(
  chat: { chatId: ChatId; sessionId: StoreId.Session },
  finishReason: "stop" | "tool-calls" = "tool-calls",
) {
  const createdAt = new Date();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id: StoreId.newMessageId(),
      metadata: {
        createdAt,
        finishReason,
        finishedAt: createdAt,
        modelId: SONNET.id,
        providerId: "anthropic",
        sessionId: chat.sessionId,
      },
      parts: [],
      role: "assistant",
    },
    chat.chatId,
  );
  if (saved.isErr()) throw saved.error;
}

/** A taken answer to an ask, as this computer writes it. */
async function taken(
  chat: { chatId: ChatId; sessionId: StoreId.Session },
  ask: string,
) {
  const answered = await ChatWrites.deviceAnswer(chat.chatId, chat.sessionId, {
    ask,
    result: "taken",
  });
  if (answered.isErr()) throw answered.error;
}

async function answers(chat: { chatId: ChatId; sessionId: StoreId.Session }) {
  const asks = await ChatReads.deviceAsks(chat);
  return asks._unsafeUnwrap().map((state) => ({
    kind: state.ask.kind,
    reason: state.status === "refused" ? state.reason : undefined,
    status: state.status,
  }));
}

/** Writes the file of the device `askedHere` asks from, which says it is a phone. */
async function askerIsPhone() {
  const { devicesDir } = runningDevicesFolder();
  await fs.mkdir(path.join(devicesDir, DEVICE_B), { recursive: true });
  await fs.writeFile(
    path.join(devicesDir, DEVICE_B, "device.json"),
    JSON.stringify({
      device: DEVICE_B,
      format: 1,
      name: "Another device",
      platform: "ios",
    }),
  );
}

describe("a turn asked of this computer", () => {
  it("is taken once and run once", async () => {
    const chat = await chatWithMessage();
    await askedHere(chat);
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);
    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([chat.messageId]);
    expect(await answers(chat)).toEqual([
      { kind: "turn", reason: undefined, status: "taken" },
    ]);
  });

  it("is told once when a phone asked, as the chat first comes to rest after it", async () => {
    const chat = await chatWithMessage();
    expect(await endsTurnAskedByPhone(chat.chatId)).toBe(false);
    const ask = await askedHere(chat);
    expect(await endsTurnAskedByPhone(chat.chatId)).toBe(false);
    await ChatWrites.deviceAnswer(chat.chatId, chat.sessionId, {
      ask,
      result: "taken",
    });
    await askerIsPhone();
    expect(await endsTurnAskedByPhone(chat.chatId)).toBe(true);
    expect(await endsTurnAskedByPhone(chat.chatId)).toBe(false);
  });

  it("is a phone's as it is found cut off, and one begun by a message sent here is not", async () => {
    const chat = await chatWithMessage();
    const ask = await askedHere(chat);
    await taken(chat, ask);
    await askerIsPhone();
    const begin = async (after: StoreId.Message) => {
      const began = await ChatWrites.turnBegan(chat.chatId, chat.sessionId, {
        after,
      });
      if (began.isErr()) throw began.error;
    };
    await begin(await notesFor(chat.chatId, chat.sessionId, ask));
    expect(await cutOffTurnAskedByPhone(chat.chatId)).toBe(true);
    // Nor is its chat's next settling the phone's.
    expect(await endsTurnAskedByPhone(chat.chatId)).toBe(false);

    await begin(await chatWithMessageIn(chat));
    expect(await cutOffTurnAskedByPhone(chat.chatId)).toBe(false);
  });

  it("is refused when this computer cannot run its model", async () => {
    const chat = await chatWithMessage();
    await askedHere(chat);
    const { actions, ran } = actionsFor({ runs: false });

    await answerAsksHere(workspace, chat.chatId, actions);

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

    await answerAsksHere(workspace, chat.chatId, actions);
    expect(await answers(chat)).toMatchObject([{ status: "pending" }]);

    // The copier brings the file apart from the log: no arrival of the log
    // follows, so the clock's next look runs it.
    const file = path.join(chatDir(chat.chatId), attachment);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "notes");
    await answerAsksAgain(workspace, actions);

    expect(ran).toEqual([chat.messageId]);
  });

  it("holds a later message behind one still waiting for its file", async () => {
    const attachment = "attachments/m1/photo.jpg";
    const chat = await chatWithMessage(attachment);
    await askedHere(chat);
    const second = await chatWithMessageIn(chat);
    await askedHere({ ...chat, messageId: second });
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);
    expect(ran).toEqual([]);

    const file = path.join(chatDir(chat.chatId), attachment);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "photo");
    await answerAsksAgain(workspace, actions);

    expect(ran).toEqual([chat.messageId, second]);
  });

  it("waits for a folder sent from a draft, and runs once it arrives", async () => {
    const chat = await chatWithMessage();
    const copy = path.join(chatDir(chat.chatId), "attachments", "m2", "Photos");
    const createdAt = new Date();
    const messageId = StoreId.newMessageId();
    const written = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: { createdAt, sessionId: chat.sessionId },
        parts: [
          {
            data: { files: [], folders: [{ path: copy }] },
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId,
              sessionId: chat.sessionId,
            },
            type: "data-attachments",
          },
        ],
        role: "user",
      },
      chat.chatId,
    );
    if (written.isErr()) throw written.error;
    await askedHere({ ...chat, messageId });
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);
    expect(ran).toEqual([]);

    await fs.mkdir(copy, { recursive: true });
    await answerAsksAgain(workspace, actions);

    expect(ran).toEqual([messageId]);
  });

  it("is refused once too old, with the file still missing", async () => {
    const chat = await chatWithMessage("attachments/m1/notes.txt");
    await askedHere(chat, new Date(Date.now() - TAKE_MS));

    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);

    expect(await answers(chat)).toEqual([
      { kind: "turn", reason: "missing-file", status: "refused" },
    ]);
  });

  describe("a turn that waits longer, asked while this computer was asleep", () => {
    const now = new Date();
    const hoursAgo = (hours: number) =>
      new Date(now.getTime() - ms("1 hour") * hours);
    const fromNow = (wait: number) => new Date(now.getTime() + wait);

    /** Asked three hours ago, to wait a day. */
    async function askedInSleep(attachment?: string) {
      const chat = await chatWithMessage(attachment);
      const at = hoursAgo(3);
      const id = await askedHere(chat, at, new Date(at.getTime() + HOLD_MS));
      return { ...chat, id };
    }

    it("is run once what was written meanwhile had time to arrive", async () => {
      const chat = await askedInSleep();
      const { actions, ran } = actionsFor();
      const looks: number[] = [];
      const look = (at: Date) =>
        answerAsksHere(
          workspace,
          chat.chatId,
          { ...actions, lookAgain: (_, inMs) => looks.push(inMs) },
          at,
        );

      await look(now);
      expect(ran).toEqual([]);
      expect(looks).toEqual([WAKE_HOLD_MS]);

      await look(fromNow(WAKE_HOLD_MS));
      expect(ran).toEqual([chat.messageId]);
      expect(await answers(chat)).toMatchObject([{ status: "taken" }]);
    });

    it("is left alone when it was taken back meanwhile", async () => {
      const chat = await askedInSleep();
      const { actions, ran } = actionsFor();
      await answerAsksHere(workspace, chat.chatId, actions, now);
      await withdrawTurnAsk(chat.chatId, chat.id);

      await answerAsksHere(
        workspace,
        chat.chatId,
        actions,
        fromNow(WAKE_HOLD_MS),
      );

      expect(ran).toEqual([]);
      expect(await answers(chat)).toMatchObject([{ status: "withdrawn" }]);
    });

    it("is refused once another computer replied", async () => {
      const chat = await askedInSleep();
      await replied(chat, "stop");
      const { actions, ran } = actionsFor();

      await answerAsksHere(workspace, chat.chatId, actions, now);

      expect(ran).toEqual([]);
      expect(await answers(chat)).toMatchObject([
        { reason: "answered", status: "refused" },
      ]);
    });

    it("gives its files as long to arrive as those of one asked while awake", async () => {
      const chat = await askedInSleep("attachments/m1/notes.txt");
      const { actions } = actionsFor();

      await answerAsksHere(workspace, chat.chatId, actions, now);
      expect(await answers(chat)).toMatchObject([{ status: "pending" }]);

      await answerAsksHere(workspace, chat.chatId, actions, fromNow(TAKE_MS));
      expect(await answers(chat)).toMatchObject([
        { reason: "missing-file", status: "refused" },
      ]);
    });

    it.each([
      ["until just before the asker gives up", ms("3 hours"), "expired"],
      ["no longer than a day", ms("3 days"), "pending"],
    ])("waits %s", async (_, waits, standing) => {
      const chat = await chatWithMessage();
      const at = standing === "expired" ? hoursAgo(3) : hoursAgo(25);
      await askedHere(chat, at, new Date(at.getTime() + waits + 60_000));
      const { actions, ran } = actionsFor();

      await answerAsksHere(workspace, chat.chatId, actions, now);
      await answerAsksHere(
        workspace,
        chat.chatId,
        actions,
        fromNow(WAKE_HOLD_MS),
      );

      expect(ran).toEqual([]);
      expect(await answers(chat)).toMatchObject([
        standing === "expired"
          ? { reason: "expired", status: "refused" }
          : { status: "pending" },
      ]);
    });
  });

  it("runs a turn taken and not run (the app quit between) on the next look", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    await taken(chat, id);
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);
    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([chat.messageId]);
  });

  it("runs a second message asked while its first turn runs, after it", async () => {
    const chat = await chatWithMessage();
    await askedHere(chat);
    const { actions, ran } = actionsFor();
    await answerAsksHere(workspace, chat.chatId, actions);

    // The person sends again; the turn writes on before the ask arrives.
    const second = await chatWithMessageIn(chat);
    await replied(chat);
    await askedHere({ ...chat, messageId: second });
    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([chat.messageId, second]);
  });

  it("starts again from its notes when the app quit before the turn started", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    await taken(chat, id);
    const notes = await notesFor(chat.chatId, chat.sessionId, id);
    const { actions, ran, startedFrom } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([chat.messageId]);
    expect(startedFrom).toEqual([notes]);
  });

  it("is not run again once its turn answered after its notes", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    await taken(chat, id);
    await notesFor(chat.chatId, chat.sessionId, id);
    await replied(chat);
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([]);
  });

  it("is not run again once it was stopped before it replied", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    await taken(chat, id);
    const after = await notesFor(chat.chatId, chat.sessionId, id);
    for (const written of [
      await ChatWrites.turnBegan(chat.chatId, chat.sessionId, { after }),
      await ChatWrites.turnEnded(chat.chatId, chat.sessionId, "stopped"),
    ]) {
      if (written.isErr()) throw written.error;
    }
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([]);
  });

  it.each([
    {
      end: "read",
      name: "is not run again at launch once the turn it joined read it",
    },
    {
      end: "quit",
      name: "runs at launch when the app quit before the turn it joined read it",
    },
    {
      end: "stopped",
      name: "is not run at launch when the person stopped the turn it waited behind",
    },
  ])("$name", async ({ end }) => {
    const read = end === "read";
    const chat = await chatWithMessage();
    const first = await askedHere(chat);
    await taken(chat, first);
    const after = await notesFor(chat.chatId, chat.sessionId, first);
    const began = await ChatWrites.turnBegan(chat.chatId, chat.sessionId, {
      after,
    });
    if (began.isErr()) throw began.error;
    await replied(chat);
    const messageId = await chatWithMessageIn(chat);
    const second = await askedHere({ ...chat, messageId });
    await taken(chat, second);
    const notes = await notesFor(chat.chatId, chat.sessionId, second);
    if (read) await replied(chat, "stop");
    if (end === "stopped") {
      const stop = await ChatWrites.stopped(
        chat.chatId,
        chat.sessionId,
        "person",
        new Date(),
      );
      if (stop.isErr()) throw stop.error;
    }
    const ended = await ChatWrites.turnEnded(
      chat.chatId,
      chat.sessionId,
      read ? "finished" : "stopped",
    );
    if (ended.isErr()) throw ended.error;
    const { actions, ran, startedFrom } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual(end === "quit" ? [messageId] : []);
    expect(startedFrom).toEqual(end === "quit" ? [notes] : []);
  });

  it("is not started again once the chat has gone on here since it was cut off", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    await taken(chat, id);
    await notesFor(chat.chatId, chat.sessionId, id);
    await chatWithMessageIn(chat);
    await replied(chat, "stop");
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([]);
  });

  it("is over where it failed to start, as its records name it", async () => {
    const chat = await chatWithMessage();
    const ask = await askedHere(chat);
    await taken(chat, ask);
    // A failed turn is written without the actor.
    const workspaceRef = {} as unknown as Workspace;

    await askActionsFor(
      createMockServices({
        models: NO_MODELS,
        personData: {},
        preferences: PERSON_ALLOWS,
        browser,
        tabHost: {},
        apps,
        workspace: workspaceRef,
      }),
    ).failTurn(chat.chatId, chat.sessionId, {
      ask,
      message: chat.messageId,
    });

    expect((await ChatReads.turns(chat))._unsafeUnwrap().at(-1)).toMatchObject({
      ask,
      ended: { how: "failed" },
      message: chat.messageId,
      standing: "over",
    });
  });

  it("ends with an error reply when the model it took is gone at the next look", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    await taken(chat, id);
    const { actions, failed, ran } = actionsFor({ runs: false });

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([]);
    expect(failed).toEqual([chat.chatId]);
  });

  it("runs on this computer's default model when the ask names none, or one it lacks", async () => {
    const models: ModelAccess = {
      ...NO_MODELS,
      defaultModelURI: () =>
        Promise.resolve(
          AIGatewayModelURI.Schema.parse(
            "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
          ),
        ),
    };
    // The model is read without the actor.
    const workspaceRef = {} as unknown as Workspace;

    const { turnModel } = askActionsFor(
      createMockServices({
        models,
        personData: {},
        preferences: PERSON_ALLOWS,
        browser,
        tabHost: {},
        apps,
        workspace: workspaceRef,
      }),
    );
    const { chatId } = await chatWithMessage();
    expect(await turnModel(chatId, undefined)).toBe(RUNNABLE);
    // This computer has no connection that lists it.
    expect(await turnModel(chatId, SONNET)).toBe(RUNNABLE);
  });

  it("writes its notes after a message from a computer whose clock is ahead", async () => {
    const chat = await chatWithMessage();
    // Written on a computer whose clock is a minute ahead of this one.
    const createdAt = new Date(Date.now() + 60_000);
    const id = StoreId.MessageSchema.parse(`msg_${ulid(createdAt.getTime())}`);
    const message = {
      id,
      metadata: { createdAt, sessionId: chat.sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId: chat.sessionId,
          },
          text: "And the receipts.",
          type: "text" as const,
        },
      ],
      role: "user" as const,
    };
    const written = await ChatWrites.saveMessageWithParts(message, chat.chatId);
    if (written.isErr()) throw written.error;
    const sent: WorkspaceCall[] = [];
    const workspaceRef = recordingWorkspace({
      onCall: (event) => sent.push(event),
    });

    await runTurnForMessage({
      chatId: chat.chatId,
      message,
      model: RUNNABLE,
      services: createMockServices({
        models: NO_MODELS,
        personData: {},
        preferences: PERSON_ALLOWS,
        browser,
        tabHost: {},
        apps,
        workspace: workspaceRef,
      }),
    });

    const [woken] = sent;
    expect(woken?.type).toBe("addMessage");
    expect(
      (woken?.type === "addMessage" ? woken.value.message.id : "") > id,
    ).toBe(true);
  });

  it("stops the chat's turn it took when asked", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    const { actions, stopped } = actionsFor();
    await answerAsksHere(workspace, chat.chatId, actions);

    const asked = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: "stop-1",
      kind: "stop",
      stop: { ask: id, by: "person", session: chat.sessionId },
    });
    if (asked.isErr()) throw asked.error;
    await answerAsksHere(workspace, chat.chatId, actions);

    expect(stopped).toEqual([chat.sessionId]);
    expect(await answers(chat)).toMatchObject([
      { kind: "turn", status: "taken" },
      { kind: "stop", status: "taken" },
    ]);
  });

  it("is stopped without starting again when a crash cut it off before it replied", async () => {
    const chat = await chatWithMessage();
    const id = await askedHere(chat);
    await taken(chat, id);
    const after = await notesFor(chat.chatId, chat.sessionId, id);
    for (const written of [
      await ChatWrites.turnBegan(chat.chatId, chat.sessionId, { after }),
      await ChatWrites.turnEnded(chat.chatId, chat.sessionId, "cutOff"),
      await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
        at: new Date(),
        device: chatRecords().device,
        from: DEVICE_B,
        id: "stop-1",
        kind: "stop",
        stop: { ask: id, by: "person", session: chat.sessionId },
      }),
    ]) {
      if (written.isErr()) throw written.error;
    }
    const { actions, ran, stopped } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([]);
    expect(stopped).toEqual([]);
    const asks = (await ChatReads.deviceAsks(chat))._unsafeUnwrap();
    expect(asks.at(-1)).toMatchObject({
      answer: { reason: "unstarted" },
      status: "taken",
    });
  });
});

describe("what this computer says of a message it took, once done with it", () => {
  type Chat = Awaited<ReturnType<typeof chatWithMessage>>;

  /** How each turn ask came out, by this computer's own word; none while it has given none. */
  async function outcomes(chat: Chat) {
    return (await ChatReads.deviceAsks(chat))
      ._unsafeUnwrap()
      .flatMap((state) =>
        state.ask.kind === "turn"
          ? [state.status === "taken" ? state.done?.how : state.status]
          : [],
      );
  }

  async function doneRecords(chat: Chat) {
    const dir = chatDir(chat.chatId);
    const logs = (await fs.readdir(dir)).filter((name) =>
      name.endsWith(".jsonl"),
    );
    const lines = await Promise.all(
      logs.map((name) => fs.readFile(path.join(dir, name), "utf8")),
    );
    return lines.join("\n").split('"t":"deviceDone"').length - 1;
  }

  async function turnRuns(
    chat: Chat,
    after: StoreId.Message,
    how?: "failed" | "finished",
  ) {
    const began = await ChatWrites.turnBegan(chat.chatId, chat.sessionId, {
      after,
    });
    if (began.isErr()) throw began.error;
    if (how) {
      await replied(chat, "stop");
      const ended = await ChatWrites.turnEnded(
        chat.chatId,
        chat.sessionId,
        how,
      );
      if (ended.isErr()) throw ended.error;
    }
  }

  it("says once how its turn ended, and of each message that turn read", async () => {
    const chat = await chatWithMessage();
    await taken(chat, await askedHere(chat));
    const [first] = (await ChatReads.deviceAsks(chat))._unsafeUnwrap();
    await turnRuns(
      chat,
      await notesFor(chat.chatId, chat.sessionId, first!.ask.id),
    );
    const second = await askedHere({
      ...chat,
      messageId: await chatWithMessageIn(chat),
    });
    await taken(chat, second);
    await notesFor(chat.chatId, chat.sessionId, second);
    await writeAsksDone(workspace, chat.chatId);
    expect(await outcomes(chat)).toEqual([undefined, undefined]);

    await replied(chat, "stop");
    await ChatWrites.turnEnded(chat.chatId, chat.sessionId, "finished");
    await writeAsksDone(workspace, chat.chatId);
    await writeAsksDone(workspace, chat.chatId);

    expect(await outcomes(chat)).toEqual(["finished", "finished"]);
    expect(await doneRecords(chat)).toBe(2);
  });

  it("says one it set going is over once the chat rests with no turn to show for it, and not while anything is at work or after a quit", async () => {
    const chat = await chatWithMessage();
    const { actions, ran } = actionsFor();
    await askedHere(chat);
    await answerAsksHere(workspace, chat.chatId, actions);
    expect(ran).toEqual([chat.messageId]);

    await writeAsksDone(workspace, chat.chatId);
    vi.mocked(isWorking).mockReturnValueOnce(true);
    await writeAsksDone(workspace, chat.chatId, { wasRun: () => true });
    expect(await outcomes(chat)).toEqual([undefined]);

    await writeAsksDone(workspace, chat.chatId, { wasRun: () => true });
    expect(await outcomes(chat)).toEqual(["dropped"]);
  });

  it("starts none at launch that it said it was done with", async () => {
    const chat = await chatWithMessage();
    const ask = await askedHere(chat);
    await taken(chat, ask);
    await notesFor(chat.chatId, chat.sessionId, ask);
    await ChatWrites.deviceDone(chat.chatId, chat.sessionId, {
      ask,
      how: "dropped",
    });
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([]);
  });

  it("has nothing left to stop of one it said it was done with", async () => {
    const chat = await chatWithMessage();
    const ask = await askedHere(chat, new Date(Date.now() - 1000));
    await taken(chat, ask);
    await ChatWrites.deviceDone(chat.chatId, chat.sessionId, {
      ask,
      how: "dropped",
    });
    const stop = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: ulid(),
      kind: "stop",
      stop: { ask, by: "person", session: chat.sessionId },
    });
    if (stop.isErr()) throw stop.error;

    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);

    expect((await answers(chat)).at(-1)).toEqual({
      kind: "stop",
      reason: "ended",
      status: "refused",
    });
    expect(await outcomes(chat)).toEqual(["dropped"]);
  });

  it("says one that moved to another computer before it began here moved", async () => {
    const chat = await chatWithMessage();
    const ask = await askedHere(chat, new Date(Date.now() - 1000));
    await taken(chat, ask);
    const moved = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: DEVICE_B,
      from: DEVICE_B,
      id: ulid(),
      kind: "turn",
      turn: { message: chat.messageId },
    });
    if (moved.isErr()) throw moved.error;

    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);

    expect(await outcomes(chat)).toEqual(["moved", "pending"]);
  });

  it("says one stopped before it began is stopped", async () => {
    const chat = await chatWithMessage();
    const ask = await askedHere(chat);
    await taken(chat, ask);
    const stop = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: ulid(),
      kind: "stop",
      stop: { ask, by: "person", session: chat.sessionId },
    });
    if (stop.isErr()) throw stop.error;

    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);

    expect(await outcomes(chat)).toEqual(["stopped"]);
  });

  it("says how a turn begun again for it ended, over what it said before", async () => {
    const chat = await chatWithMessage();
    const ask = await askedHere(chat);
    await taken(chat, ask);
    const notes = await notesFor(chat.chatId, chat.sessionId, ask);
    await turnRuns(chat, notes, "failed");
    await writeAsksDone(workspace, chat.chatId);
    expect(await outcomes(chat)).toEqual(["failed"]);

    await turnRuns(chat, notes, "finished");
    await writeAsksDone(workspace, chat.chatId);

    expect(await outcomes(chat)).toEqual(["finished"]);
  });

  describe("when its start fails", () => {
    const missing = Object.assign(new Error("not here yet"), {
      code: "ENOENT",
    });

    function failingActions(error: Error) {
      const { actions, ran } = actionsFor();
      const failures: unknown[] = [];
      let isFixed = false;
      return {
        actions: {
          ...actions,
          failTurn: (_chatId, _sessionId, turn) => {
            failures.push(turn.error);
            return Promise.resolve();
          },
          runTurn: (...run) =>
            isFixed ? actions.runTurn(...run) : Promise.reject(error),
        } satisfies AskActions,
        failures,
        fix: () => {
          isFixed = true;
        },
        ran,
      };
    }

    it("tries again on the clock, with no later message run before it", async () => {
      const chat = await chatWithMessage();
      await askedHere(chat, new Date(Date.now() - 1000));
      const later = await chatWithMessageIn(chat);
      await askedHere({ ...chat, messageId: later });
      const { actions, failures, fix, ran } = failingActions(missing);

      await answerAsksHere(workspace, chat.chatId, actions);
      expect(await outcomes(chat)).toEqual([undefined, "pending"]);

      fix();
      await answerAsksAgain(workspace, actions);

      expect(ran).toEqual([chat.messageId, later]);
      expect(failures).toEqual([]);
    });

    it("ends failed, with the error, once it has failed for long enough", async () => {
      const chat = await chatWithMessage();
      await askedHere(chat);
      const { actions, failures } = failingActions(missing);
      const now = new Date();
      await answerAsksHere(workspace, chat.chatId, actions, now);

      await answerAsksAgain(
        workspace,
        actions,
        new Date(now.getTime() + START_RETRY_MS),
      );

      expect(failures).toEqual([missing]);
      expect(await outcomes(chat)).toEqual(["failed"]);
    });

    it("ends failed at once on what waiting can't fix", async () => {
      const chat = await chatWithMessage();
      await askedHere(chat);
      const refused = new Error("no such account");
      const { actions, failures } = failingActions(refused);

      await answerAsksHere(workspace, chat.chatId, actions);

      expect(failures).toEqual([refused]);
      expect(await outcomes(chat)).toEqual(["failed"]);
    });
  });
});

describe("a stop naming the message whose turn it stops", () => {
  /** Asked from another device of this one, which started the turn itself. */
  async function stopAsked(
    chat: Awaited<ReturnType<typeof chatWithMessage>>,
    message: StoreId.Message = chat.messageId,
    session = chat.sessionId,
  ) {
    const asked = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: "stop-1",
      kind: "stop",
      stop: { by: "person", message, session },
    });
    if (asked.isErr()) throw asked.error;
    const { actions, stopped } = actionsFor();
    await answerAsksHere(workspace, chat.chatId, actions);
    return { answered: (await answers(chat))[0], stopped };
  }

  it("stops a turn no device asked for", async () => {
    const chat = await chatWithMessage();
    await replied(chat);
    const { answered, stopped } = await stopAsked(chat);
    expect(stopped).toEqual([chat.sessionId]);
    expect(answered).toMatchObject({ status: "taken" });
  });

  it("stops a task this computer started by itself", async () => {
    const chat = await chatWithMessage();
    const task = {
      chatId: chat.chatId,
      sessionId: await chatTaskFor(chat.chatId),
    };
    const message = await chatWithMessageIn(task);
    await replied(task);

    const { answered, stopped } = await stopAsked(
      chat,
      message,
      task.sessionId,
    );

    expect(stopped).toEqual([task.sessionId]);
    expect(answered).toMatchObject({ status: "taken" });
  });

  it("stops the turn that also reads a message added while it ran", async () => {
    const chat = await chatWithMessage();
    const began = await ChatWrites.turnBegan(chat.chatId, chat.sessionId, {
      after: chat.messageId,
    });
    if (began.isErr()) throw began.error;
    await replied(chat);
    await chatWithMessageIn(chat);
    const { stopped } = await stopAsked(chat);
    expect(stopped).toEqual([chat.sessionId]);
  });

  it("marks the chat stopped, as its own Stop does, when a tool was cut off", async () => {
    const chat = await chatWithMessage();
    await replied(chat);
    const sent: unknown[] = [];
    vi.mocked(isWorking).mockReturnValueOnce(true);
    const workspaceRef = recordingWorkspace({
      onCall: (event) => sent.push(event),
    }); // all a stop asks of the actor

    await askActionsFor(
      createMockServices({
        models: NO_MODELS,
        personData: {},
        preferences: PERSON_ALLOWS,
        browser,
        tabHost: {},
        apps,
        workspace: workspaceRef,
      }),
    ).stop(chat.chatId, chat.sessionId, "person");

    expect(sent).toMatchObject([
      { type: "stopSessions", value: { sessionId: chat.sessionId } },
    ]);
    expect((await ChatReads.stopped(chat))._unsafeUnwrap()?.by).toBe("person");
  });

  it("leaves a later turn alone once the message's reply ended", async () => {
    const chat = await chatWithMessage();
    await replied(chat, "stop");
    await chatWithMessageIn(chat);
    const { answered, stopped } = await stopAsked(chat);
    expect(stopped).toEqual([]);
    expect(answered).toMatchObject({ reason: "ended", status: "refused" });
  });

  it("leaves a later turn alone once the message's turn was stopped", async () => {
    const chat = await chatWithMessage();
    await replied(chat);
    const stop = await ChatWrites.stopped(
      chat.chatId,
      chat.sessionId,
      "person",
      new Date(),
    );
    if (stop.isErr()) throw stop.error;
    await chatWithMessageIn(chat);
    const { answered, stopped } = await stopAsked(chat);
    expect(stopped).toEqual([]);
    expect(answered).toMatchObject({ reason: "ended", status: "refused" });
  });
});

describe("a turn this computer asked of another", () => {
  /** Asked by the workspace's device of the one the records are written as. */
  async function askedThere(at?: Date, fromDraft?: string) {
    const chat = await chatWithMessage(undefined, fromDraft);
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
    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      model: SONNET,
      status: "waiting",
    });

    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);
    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      status: "running",
    });

    expect(await askTurnStopElsewhere(chat.chatId, "person")).toBe(true);
    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      status: "stopping",
    });
  });

  it("is the chat's open turn on that computer while it waits there", async () => {
    const chat = await chatWithMessage();
    await askTurnElsewhere({
      chatId: chat.chatId,
      device: DEVICE_B,
      message: chat.messageId,
      model: SONNET,
    });

    expect(await chatTurnElsewhere(workspace, chat.chatId)).toMatchObject({
      device: DEVICE_B,
    });
  });

  it("says why it was refused", async () => {
    const chat = await askedThere();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actionsFor({ runs: false }).actions,
    );
    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      reason: "no-model",
      status: "refused",
    });
  });

  it("is taken back unanswered at the give-up time", async () => {
    const chat = await askedThere(new Date(Date.now() - GIVE_UP_MS));

    await giveUpTurnAsks(chat.chatId);

    expect(await answers(chat)).toMatchObject([{ status: "withdrawn" }]);
    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      status: "unanswered",
    });
  });

  it("is not run there once taken back", async () => {
    const chat = await askedThere();
    await withdrawTurnAsk(chat.chatId, chat.id);
    const { actions, ran } = actionsFor();

    await answerAsksHere(workspace, chat.chatId, actions);

    expect(ran).toEqual([]);
  });

  it("is taken back with Undo send, giving the draft back", async () => {
    const chat = await askedThere(undefined, "draft-1");
    noteDraftWritten("draft-1", chat.chatId, { ...chat, links: [] });

    expect(await takeBackAskedTurn(chat.chatId, chat.messageId)).toEqual({
      draftIds: ["draft-1"],
    });

    expect(await answers(chat)).toMatchObject([{ status: "withdrawn" }]);
    const ids = (await ChatReads.messageIds(chat))._unsafeUnwrap();
    expect(ids).not.toContain(chat.messageId);
    expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();
  });

  it("is not run there after Undo send, and keeps its message, once a relaunch finished the draft", async () => {
    const chat = await askedThere(undefined, "draft-1");

    expect(
      await takeBackAskedTurn(chat.chatId, chat.messageId),
    ).toBeUndefined();

    expect(await answers(chat)).toMatchObject([{ status: "withdrawn" }]);
    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      status: "unanswered",
    });
    expect((await ChatReads.messageIds(chat))._unsafeUnwrap()).toContain(
      chat.messageId,
    );
  });

  it("stays sent once the other computer took it", async () => {
    const chat = await askedThere(undefined, "draft-1");
    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);

    expect(await takeBackAskedTurn(chat.chatId, chat.messageId)).toBe("sent");
    // Nothing taken back that the other computer runs.
    const asks = (await ChatReads.deviceAsks(chat))._unsafeUnwrap();
    expect(asks.map(({ ask }) => ask.withdrawn)).toEqual([undefined]);
    expect((await ChatReads.messageIds(chat))._unsafeUnwrap()).toContain(
      chat.messageId,
    );
  });

  it("stays sent once the computer it was moved from has begun on it", async () => {
    const chat = await chatWithMessage(undefined, "draft-1");
    const began = await ChatWrites.turnBegan(chat.chatId, chat.sessionId, {
      after: chat.messageId,
    });
    if (began.isErr()) throw began.error;
    await askTurnElsewhere({
      chatId: chat.chatId,
      device: DEVICE_B,
      message: chat.messageId,
      model: SONNET,
    });

    expect(await takeBackAskedTurn(chat.chatId, chat.messageId)).toBe("sent");
  });

  it("asks the same computer again with Try again, on the model chosen", async () => {
    const chat = await askedThere();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actionsFor({ runs: false }).actions,
    );
    const haiku = {
      id: "claude-haiku-5-5",
      name: "Claude Haiku 5.5",
      provider: "anthropic",
    };

    expect(await askTurnAgain({ chatId: chat.chatId, model: haiku })).toBe(
      true,
    );

    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      message: chat.messageId,
      model: haiku,
      status: "waiting",
    });
  });

  it("says once that the turn ended there", async () => {
    const chat = await askedThere();
    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);
    expect(await askedTurnEnded(workspace, chat.chatId)).toBe(false);

    const createdAt = new Date();
    const saved = await ChatWrites.saveMessageWithParts(
      {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt,
          finishReason: "stop",
          finishedAt: createdAt,
          modelId: "claude-sonnet-5-5",
          providerId: "anthropic",
          sessionId: chat.sessionId,
        },
        parts: [],
        role: "assistant",
      },
      chat.chatId,
    );
    if (saved.isErr()) throw saved.error;

    expect(await askedTurnEnded(workspace, chat.chatId)).toBe(true);
    expect(await askedTurnEnded(workspace, chat.chatId)).toBe(false);
  });

  /**
   * A second message asked of the computer while the turn of the first runs
   * there: its notes are written, and wait for the turn's next step.
   */
  async function followUpThere() {
    const chat = await askedThere();
    const { actions, stopped } = actionsFor();
    await answerAsksHere(workspace, chat.chatId, actions);
    const began = await ChatWrites.turnBegan(chat.chatId, chat.sessionId, {
      after: await notesOf(chat, chat.id),
    });
    if (began.isErr()) throw began.error;
    await replied(chat);
    const ask = await askTurnElsewhere({
      chatId: chat.chatId,
      device: chatRecords().device,
      message: await chatWithMessageIn(chat),
      model: SONNET,
    });
    await answerAsksHere(workspace, chat.chatId, actions);
    return { ...chat, actions, ask, stopped };
  }

  async function notesOf(
    chat: { chatId: ChatId; sessionId: StoreId.Session },
    ask: string,
  ) {
    const { messages } = (await ChatReads.history(chat))._unsafeUnwrap();
    return messages.find(
      ({ metadata, role }) =>
        role === "user" && "turnAsk" in metadata && metadata.turnAsk === ask,
    )!.id;
  }

  /** The turn under way reads the notes of an ask, which join it. */
  async function readMidTurn(
    chat: { chatId: ChatId; sessionId: StoreId.Session },
    ask: string,
  ) {
    const messageId = await notesOf(chat, ask);
    const saved = await ChatWrites.savePart(
      {
        data: { text: MID_TURN_NOTE },
        metadata: {
          createdAt: new Date(),
          id: StoreId.newPartId(),
          messageId,
          sessionId: chat.sessionId,
        },
        type: "data-intent",
      },
      chat.chatId,
    );
    if (saved.isErr()) throw saved.error;
  }

  async function turnEnds(
    chat: { chatId: ChatId; sessionId: StoreId.Session },
    how: "finished" | "stopped",
  ) {
    const ended = await ChatWrites.turnEnded(chat.chatId, chat.sessionId, how);
    if (ended.isErr()) throw ended.error;
  }

  it("ends with the turn its message joined there", async () => {
    const chat = await followUpThere();
    await readMidTurn(chat, chat.ask);
    await replied(chat, "stop");
    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      askId: chat.ask,
      status: "running",
    });

    await turnEnds(chat, "finished");

    expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();
    expect(await askedTurnEnded(workspace, chat.chatId)).toBe(true);
    expect(await chatTurnElsewhere(workspace, chat.chatId)).toBeUndefined();
    expect(await askedWorkOn(workspace, chatRecords().device)).toEqual([]);
  });

  // The word that ends an ask whatever became of its message, a `how` this
  // build doesn't know included.
  it("ends once that computer says it is done, with no turn to show for it", async () => {
    const chat = await followUpThere();
    await turnEnds(chat, "finished");
    expect(await askedWorkOn(workspace, chatRecords().device)).toHaveLength(1);

    const done = await ChatWrites.deviceDone(chat.chatId, chat.sessionId, {
      ask: chat.ask,
      how: "a newer build's word",
    });
    if (done.isErr()) throw done.error;

    expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();
    expect(await askedTurnEnded(workspace, chat.chatId)).toBe(true);
    expect(await askedWorkOn(workspace, chatRecords().device)).toEqual([]);
  });

  it("is no open turn of the chat's once that computer says it is done", async () => {
    const chat = await chatWithMessage();
    const ask = await askTurnElsewhere({
      chatId: chat.chatId,
      device: DEVICE_B,
      message: chat.messageId,
      model: SONNET,
    });
    await asStudio(chat.chatId, async (records) => {
      await records.deviceAnswer(chat.chatId, chat.sessionId, {
        ask,
        result: "taken",
      });
    });
    expect(await chatTurnElsewhere(workspace, chat.chatId)).toMatchObject({
      device: DEVICE_B,
    });

    await asStudio(chat.chatId, (records) =>
      records.deviceDone(chat.chatId, chat.sessionId, { ask, how: "dropped" }),
    );

    expect(await chatTurnElsewhere(workspace, chat.chatId)).toBeUndefined();
  });

  it("runs again once a turn there begins for it after that computer said it was done", async () => {
    const chat = await followUpThere();
    await turnEnds(chat, "finished");
    await ChatWrites.deviceDone(chat.chatId, chat.sessionId, {
      ask: chat.ask,
      how: "failed",
    });
    expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();

    // The two are told apart by when they were written.
    const saidBy = Date.now();
    await vi.waitFor(() => {
      expect(Date.now()).toBeGreaterThan(saidBy);
    });
    await ChatWrites.turnBegan(chat.chatId, chat.sessionId, {
      after: await notesOf(chat, chat.ask),
    });

    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      askId: chat.ask,
      status: "running",
    });
  });

  it("still runs when the turn there finished without reading its message", async () => {
    const chat = await followUpThere();
    await turnEnds(chat, "finished");

    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      askId: chat.ask,
      status: "running",
    });
  });

  it("still runs when its message, sent on another model, stopped the turn there", async () => {
    const chat = await followUpThere();
    await turnEnds(chat, "stopped");

    expect(await turnElsewhere(workspace, chat.chatId)).toMatchObject({
      askId: chat.ask,
      status: "running",
    });
    expect(await askedTurnEnded(workspace, chat.chatId)).toBe(false);
  });

  it.each([{ read: true }, { read: false }])(
    "stops the turn its message was sent into there, read by it: $read",
    async ({ read }) => {
      const chat = await followUpThere();
      if (read) {
        await readMidTurn(chat, chat.ask);
      }

      await askTurnStopElsewhere(chat.chatId, "person");
      await answerAsksHere(workspace, chat.chatId, chat.actions);
      expect(chat.stopped).toEqual([chat.sessionId]);

      const stop = await ChatWrites.stopped(
        chat.chatId,
        chat.sessionId,
        "person",
        new Date(),
      );
      if (stop.isErr()) throw stop.error;
      await turnEnds(chat, "stopped");
      expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();
    },
  );

  it("is over once answered, though a note of a task that starts no turn follows", async () => {
    const chat = await askedThere();
    await answerAsksHere(workspace, chat.chatId, actionsFor().actions);
    await replied(chat, "stop");
    const event = {
      sessionId: StoreId.newSessionId(),
      status: "done" as const,
      title: "List the pantry",
    };
    for (const data of [
      {
        events: [{ ...event, needs: ["folder: Pantry"] }],
        quiet: true as const,
      },
      { events: [{ ...event, stoppedBy: "person" as const }] },
    ]) {
      await saveNote(chat.chatId, chat.sessionId, {
        data,
        type: "data-taskEvent",
      });
      expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();
    }
  });

  it("runs here with Run here, after the message, taking the ask back", async () => {
    const chat = await askedThere();
    const set = await setChatModel(
      NO_MODELS,
      chat.chatId,
      AIGatewayModelURI.Schema.parse(
        "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
      ),
    );
    if (set.isErr()) throw set.error;
    const sent: WorkspaceCall[] = [];
    const workspaceRef = recordingWorkspace({
      onCall: (event) => sent.push(event),
    });

    expect(
      await runAskedTurnHere({
        chatId: chat.chatId,
        services: createMockServices({
          models: NO_MODELS,
          personData: {},
          preferences: PERSON_ALLOWS,
          browser,
          tabHost: {},
          apps,
          workspace: workspaceRef,
        }),
      }),
    ).toBe(true);

    // This computer's own ask of it stands after the one taken back.
    expect(await answers(chat)).toMatchObject([
      { status: "withdrawn" },
      { kind: "turn" },
    ]);
    expect(sent.map(({ type }) => type)).toEqual(["addMessage"]);
    const [woken] = sent;
    const wokenId = woken?.type === "addMessage" ? woken.value.message.id : "";
    const ids = (await ChatReads.messageIds(chat))._unsafeUnwrap();
    expect(ids.at(-1)).toBe(wokenId);
    expect(wokenId > chat.messageId).toBe(true);
  });

  it("runs here once when Run here is pressed twice", async () => {
    const chat = await askedThere();
    const set = await setChatModel(
      NO_MODELS,
      chat.chatId,
      AIGatewayModelURI.Schema.parse(
        "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
      ),
    );
    if (set.isErr()) throw set.error;
    const sent: unknown[] = [];
    // Only `send` is read.
    const workspaceRef = recordingWorkspace({
      onCall: (event) => sent.push(event),
    });

    const ran = await Promise.all([
      runAskedTurnHere({
        chatId: chat.chatId,
        services: createMockServices({
          models: NO_MODELS,
          personData: {},
          preferences: PERSON_ALLOWS,
          browser,
          tabHost: {},
          apps,
          workspace: workspaceRef,
        }),
      }),
      runAskedTurnHere({
        chatId: chat.chatId,
        services: createMockServices({
          models: NO_MODELS,
          personData: {},
          preferences: PERSON_ALLOWS,
          browser,
          tabHost: {},
          apps,
          workspace: workspaceRef,
        }),
      }),
    ]);

    expect(ran).toEqual([true, false]);
    expect(sent).toHaveLength(1);
    // Its turn begun here, the note over the box goes before the reply comes.
    expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();
  });
});
