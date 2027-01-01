import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import { errAsync } from "neverthrow";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { publisher } from "../../rpc/publisher";
import { type AnyAgent } from "../../agents/types";
import { type WorkspaceRPCContext } from "../../rpc/base";
import { message } from "../../rpc/routes/message";
import { turnElsewhereRoutes } from "../../rpc/routes/turn-elsewhere";
import { chatFor } from "../../test/helpers/chat-record";
import { writtenIn } from "../../test/helpers/chat-task";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import {
  asStudio,
  STUDIO,
  studioBegins,
  studioFinishes,
  studioIs,
} from "../../test/helpers/other-computer";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { type CapabilityContext } from "../capabilities/define";
import { taskList } from "../capabilities/task/list";
import { taskSend } from "../capabilities/task/send";
import { taskStop } from "../capabilities/task/stop";
import { setChatModel } from "../chat-settings";
import { type DeviceAsk } from "../../schemas/device-ask";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { draftsUnderWayIn, forgetDraft } from "../drafts/under-way";
import { TypedError } from "../errors";
import { prepareModelMessages } from "../prepare-model-messages";
import { forgetChatFolders } from "../record-folders";
import { type ChatRecords, chatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { workspacePlaces } from "../workspace-places";
import { startChatSettle } from "./chats";
import { workingElsewhere } from "./tasks-elsewhere";
import { askTurnStopElsewhere, turnElsewhere } from "./turns-elsewhere";
import { enqueueWake } from "./wake-queue";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

const apps = createMemoryAppsConfig();

/**
 * A chat another of the person's computers is partway through a turn of,
 * begun there from a message sent there: what a send, a wake and the task
 * commands do about it on this one.
 */

const { sent, workspace } = await vi.hoisted(async () => {
  const { recordingWorkspace } =
    await import("../../test/helpers/recording-workspace");
  const events: { type: string }[] = [];
  return {
    sent: events,
    workspace: recordingWorkspace({
      onCall: (asked) => {
        events.push(asked);
      },
    }),
  };
});
const services = createMockServices({
  models: NO_MODELS,
  personData: {},
  preferences: PERSON_ALLOWS,
  browser,
  tabHost: {},
  apps,
  workspace,
});
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: {} }) as never,
}));

const modelURI = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
);
const SONNET = {
  id: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  provider: "anthropic",
};

let root: string;
let chatId: ChatId;
let sessionId: StoreId.Session;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "open-elsewhere-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  forgetChatFolders();
  sent.length = 0;
  sessionId = StoreId.newSessionId();
  chatId = await chatFor(sessionId);
  await writtenIn(chatId);
  await setChatModel(NO_MODELS, chatId, modelURI);
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(root);
});

const sends = (input: { edits?: StoreId.Message; fromDraft?: string } = {}) =>
  call(
    message.create,
    { id: chatId, modelURI, prompt: "Is it ordered yet?", ...input },
    {
      context: {
        services,
      } as WorkspaceRPCContext,
    },
  );

const messagesHere = async () =>
  (await ChatReads.history({ chatId, sessionId }))._unsafeUnwrap().messages;

const asksMade = async () =>
  (await ChatReads.deviceAsks({ chatId, sessionId }))
    ._unsafeUnwrap()
    .map(({ ask: { device, kind, stop, turn } }) => ({
      device,
      kind,
      ...(stop ? { stop } : {}),
      ...(turn ? { turn } : {}),
    }));

/** The chat's next request, as JSON. */
async function modelReads(): Promise<string> {
  const request = await prepareModelMessages({
    agent: {
      getMessages: () => Promise.resolve([]),
    } as unknown as AnyAgent,
    chatId,
    model: createMockAIGatewayModel(),
    services,
    sessionId,
    signal: new AbortController().signal,
  });
  return JSON.stringify(request._unsafeUnwrap());
}

/** The turns started here. */
const startedHere = () => sent.filter(({ type }) => type === "addMessage");

describe("a message sent here", () => {
  it("goes to the computer while it is awake, on the model chosen here where it lists it", async () => {
    await studioIs("awake", { models: [SONNET] });
    await studioBegins(chatId, sessionId, "order-shelves");

    await sends();

    expect(startedHere()).toEqual([]);
    const written = (await messagesHere()).at(-1);
    expect(await asksMade()).toEqual([
      {
        device: DEVICE_B,
        kind: "turn",
        turn: { message: written?.id, model: SONNET },
      },
    ]);
  });

  it("is stopped with that turn while it waits for the computer to take it", async () => {
    await studioIs("awake");
    const opener = await studioBegins(chatId, sessionId, "order-shelves");
    await sends();
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      onEarlierTurn: true,
      status: "waiting",
    });

    await askTurnStopElsewhere(chatId, "person");

    const states = (
      await ChatReads.deviceAsks({ chatId, sessionId })
    )._unsafeUnwrap();
    expect(states.map(({ ask, status }) => [ask.kind, status])).toEqual([
      ["turn", "withdrawn"],
      ["stop", "pending"],
      ["stop", "pending"],
    ]);
    expect(states.map(({ ask }) => ask.stop?.message)).toContain(opener);
  });

  it("starts a turn here once that one ended", async () => {
    await studioIs("awake");
    await studioBegins(chatId, sessionId, "order-shelves");
    await studioFinishes(chatId, sessionId);

    await sends();

    expect(startedHere()).toHaveLength(1);
    expect(await asksMade()).toEqual([]);
  });

  it("is not taken as an edit while the turn it would undo runs there", async () => {
    await studioIs("awake");
    const opener = await studioBegins(chatId, sessionId, "order-shelves");

    await expect(sends({ edits: opener })).rejects.toThrow(
      "The chat’s turn runs on another computer",
    );
  });

  it("is answered here when the computer sleeps, which is asked to stop, and the model is told what it can't see", async () => {
    await studioIs("asleep", { sinceMs: 60_000 });
    const opener = await studioBegins(chatId, sessionId, "order-shelves");

    await sends();

    expect(startedHere()).toHaveLength(1);
    expect(await asksMade()).toEqual([
      {
        device: DEVICE_B,
        kind: "stop",
        stop: { by: "person", message: opener, session: sessionId },
      },
    ]);
    const read = await modelReads();
    expect(read).toContain(
      `was being done on ${STUDIO}, another of the user's computers, which went to sleep partway through`,
    );
    expect(read).toContain(
      `This call was made on ${STUDIO}, another of the user's computers, and its result has not reached this one.`,
    );
  });

  it("starts a turn here once that computer says nothing of the turn is left there", async () => {
    await studioIs("awake");
    const opener = await studioBegins(chatId, sessionId, "order-shelves");
    const asked = await ChatWrites.deviceAsk(chatId, sessionId, {
      at: new Date(),
      device: DEVICE_B,
      from: workspacePlaces().deviceId,
      id: "stop-1",
      kind: "stop",
      stop: { by: "person", message: opener, session: sessionId },
    });
    asked._unsafeUnwrap();
    await asStudio(chatId, (records) =>
      records.deviceAnswer(chatId, sessionId, {
        ask: "stop-1",
        reason: "ended",
        result: "refused",
      }),
    );

    await sends();

    expect(startedHere()).toHaveLength(1);
  });

  it("asks nothing of a computer that has slept for days, as one replaced does", async () => {
    await studioIs("asleep", { sinceMs: 3 * 24 * 60 * 60 * 1000 });
    await studioBegins(chatId, sessionId, "order-shelves");

    await sends();

    expect(startedHere()).toHaveLength(1);
    expect(await asksMade()).toEqual([]);
  });
});

describe("a draft's message the computer was never asked to answer, sent again after it wrote on for the one before", () => {
  /** The draft's message stored with no computer asked, then words of that computer's. */
  async function storedThenWordsThere(finishReason: "stop" | "tool-calls") {
    await studioIs("awake");
    await studioBegins(chatId, sessionId, "order-shelves");
    const asking = vi
      .spyOn(ChatWrites, "deviceAsk")
      .mockReturnValueOnce(
        errAsync(new TypedError.Storage("The disk is full")),
      );
    await expect(sends({ fromDraft: "draft-1" })).rejects.toThrow();
    asking.mockRestore();
    const stored = (await messagesHere()).at(-1);
    await asStudio(chatId, async (records) => {
      const at = { createdAt: new Date(), sessionId };
      const step = StoreId.newMessageId();
      await records.appendMessage(chatId, {
        id: step,
        metadata: {
          ...at,
          finishReason,
          finishedAt: at.createdAt,
          modelId: "m",
          providerId: "p",
        },
        role: "assistant",
      });
      await records.appendPart(chatId, {
        metadata: { ...at, id: StoreId.newPartId(), messageId: step },
        text: "The shelves are in the basket.",
        type: "text",
      });
    });
    return stored?.id;
  }

  afterEach(() => {
    forgetDraft("draft-1");
  });

  it("is asked of the computer while it is on that turn", async () => {
    const stored = await storedThenWordsThere("tool-calls");

    expect(await sends({ fromDraft: "draft-1" })).toEqual({ sessionId });

    expect(await asksMade()).toEqual([
      { device: DEVICE_B, kind: "turn", turn: { message: stored } },
    ]);
    expect(draftsUnderWayIn(chatId)).toEqual(["draft-1"]);
  });

  it("starts a turn here once that turn ended", async () => {
    await storedThenWordsThere("stop");

    expect(await sends({ fromDraft: "draft-1" })).toEqual({ sessionId });

    expect(sent.map(({ type }) => type)).toEqual(["runTurn"]);
    expect(await asksMade()).toEqual([]);
    expect(draftsUnderWayIn(chatId)).toEqual(["draft-1"]);
  });
});

describe("a turn asked of that computer", () => {
  /** A turn here for another message, over. */
  async function finishesHere() {
    const after = StoreId.newMessageId();
    for (const written of [
      await ChatWrites.saveMessageWithParts(
        {
          id: after,
          metadata: { createdAt: new Date(), sessionId },
          parts: [],
          role: "user",
        },
        chatId,
      ),
      await ChatWrites.turnBegan(chatId, sessionId, { after }),
      await ChatWrites.saveMessageWithParts(
        {
          id: StoreId.newMessageId(),
          metadata: {
            createdAt: new Date(),
            finishReason: "stop",
            finishedAt: new Date(),
            modelId: "m",
            providerId: "p",
            sessionId,
          },
          parts: [],
          role: "assistant",
        },
        chatId,
      ),
      await ChatWrites.turnEnded(chatId, sessionId, "finished"),
    ]) {
      written._unsafeUnwrap();
    }
  }
  const askedOfStudio = async () => {
    await studioIs("awake");
    await studioBegins(chatId, sessionId, "order-shelves");
    await sends();
    await studioFinishes(chatId, sessionId);
    const [asked] = (
      await ChatReads.deviceAsks({ chatId, sessionId })
    )._unsafeUnwrap();
    if (!asked) {
      throw new Error("The message was not asked of the other computer");
    }
    return asked.ask.id;
  };

  it("is not waited for once the chat has gone on here", async () => {
    await askedOfStudio();
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      status: "waiting",
    });

    await finishesHere();

    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
  });

  it("is not running there, as far as the chat goes, once it has gone on here", async () => {
    const ask = await askedOfStudio();
    await asStudio(chatId, async (records) => {
      await records.deviceAnswer(chatId, sessionId, { ask, result: "taken" });
      const after = StoreId.newMessageId();
      await records.appendMessage(chatId, {
        id: after,
        metadata: { createdAt: new Date(), sessionId, turnAsk: ask },
        role: "user",
      });
      await records.turnBegan(chatId, sessionId, { after });
    });
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      status: "running",
    });

    await finishesHere();

    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
  });
});

describe("a turn that computer's app crashed in", () => {
  /** Has the app of the other computer launched since all it wrote. */
  const studioLaunchedSince = () =>
    studioIs("awake", { launchedAt: new Date(Date.now() + 1000) });
  /** A message of the other computer's that starts a turn there, for an ask where one is given. */
  const studioOpens = (turnAsk?: string) =>
    asStudio(chatId, (records) =>
      records.appendMessage(chatId, {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: new Date(),
          sessionId,
          ...(turnAsk ? { turnAsk } : {}),
        },
        role: "user",
      }),
    );

  it.each([
    [
      "during a call",
      () => studioBegins(chatId, sessionId, "order-shelves").then(() => {}),
    ],
    ["before any reply", () => studioOpens()],
    [
      "with its begin written",
      () =>
        asStudio(chatId, async (records) => {
          const id = StoreId.newMessageId();
          await records.appendMessage(chatId, {
            id,
            metadata: { createdAt: new Date(), sessionId },
            role: "user",
          });
          await records.turnBegan(chatId, sessionId, { after: id });
        }),
    ],
  ])("is over once the app is open again, %s", async (_, crashed) => {
    await crashed();
    await studioIs("awake");
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      status: "running",
    });

    await studioLaunchedSince();
    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
    await sends();

    expect(startedHere()).toHaveLength(1);
    expect(await asksMade()).toEqual([]);
  });

  it("runs again there once it replies to the same message since", async () => {
    const TWO_HOURS = 2 * 60 * 60 * 1000;
    await studioIs("awake");
    await asStudio(chatId, async (records) => {
      await records.appendMessage(chatId, {
        id: StoreId.newMessageId(),
        metadata: { createdAt: new Date(Date.now() - TWO_HOURS), sessionId },
        role: "user",
      });
      await chatRecords().catchUp(chatId);
      expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
      await records.appendMessage(chatId, {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: new Date(),
          finishReason: "tool-calls",
          finishedAt: new Date(),
          modelId: "m",
          providerId: "p",
          sessionId,
        },
        role: "assistant",
      });
    });
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      status: "running",
    });
  });

  it("holds no wake here", async () => {
    await studioBegins(chatId, sessionId, "order-shelves");
    await studioLaunchedSince();

    await enqueueWake({
      chatId,
      part: { data: { text: "bg_1 finished" }, type: "data-intent" } as never,
      services,
    });

    expect(startedHere()).toHaveLength(1);
  });

  it("can't be told from one under way on a build that doesn't say when it launched, so neither holds the chat", async () => {
    await studioBegins(chatId, sessionId, "order-shelves");
    await studioIs("awake", { launchedAt: "unsaid" });

    await sends();

    expect(startedHere()).toHaveLength(1);
    expect(await asksMade()).toEqual([]);
  });

  it("is over when it was asked for from here, but one with no reply yet starts again there", async () => {
    await studioIs("awake");
    await studioOpens();
    await sends();
    const ask = (await ChatReads.deviceAsks({ chatId, sessionId }))
      ._unsafeUnwrap()
      .at(0)?.ask.id;
    if (ask === undefined) {
      throw new Error("The message was not asked of the other computer");
    }
    await asStudio(chatId, (records) =>
      records.deviceAnswer(chatId, sessionId, { ask, result: "taken" }),
    );
    await studioOpens(ask);

    await studioLaunchedSince();
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      askId: ask,
      status: "running",
    });

    await asStudio(chatId, (records) =>
      records.appendMessage(chatId, {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: new Date(),
          finishReason: "tool-calls",
          finishedAt: new Date(),
          modelId: "m",
          providerId: "p",
          sessionId,
        },
        role: "assistant",
      }),
    );
    await studioIs("awake");
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      status: "running",
    });
    await studioLaunchedSince();
    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
  });
});

describe("a turn asked of that computer, its records leaving it open", () => {
  /** Asks a turn of it, which it takes and is partway through, then `after`. */
  async function underWay(
    after: (records: ChatRecords, ask: DeviceAsk) => Promise<void>,
  ) {
    await studioIs("awake");
    await studioBegins(chatId, sessionId, "order-shelves");
    await sends();
    await studioFinishes(chatId, sessionId);
    const ask = (await ChatReads.deviceAsks({ chatId, sessionId }))
      ._unsafeUnwrap()
      .at(0)?.ask;
    if (!ask) {
      throw new Error("The message was not asked of the other computer");
    }
    await asStudio(chatId, async (records) => {
      await records.deviceAnswer(chatId, sessionId, {
        ask: ask.id,
        result: "taken",
      });
      const notes = StoreId.newMessageId();
      await records.appendMessage(chatId, {
        id: notes,
        metadata: { createdAt: new Date(), sessionId, turnAsk: ask.id },
        role: "user",
      });
      await records.turnBegan(chatId, sessionId, { after: notes });
      await records.appendMessage(chatId, {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: new Date(),
          finishReason: "tool-calls",
          finishedAt: new Date(),
          modelId: "m",
          providerId: "p",
          sessionId,
        },
        role: "assistant",
      });
      await chatRecords().catchUp(chatId);
      expect(await turnElsewhere(workspace, chatId)).toMatchObject({
        status: "running",
      });
      await after(records, ask);
      await chatRecords().catchUp(chatId);
    });
    sent.length = 0;
  }

  it("is over once that computer has been gone for days, and a message starts here", async () => {
    await underWay(() => Promise.resolve());
    await studioIs("asleep", { sinceMs: 60_000 });
    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      status: "running",
    });

    await studioIs("asleep", { sinceMs: 3 * 24 * 60 * 60 * 1000 });
    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
    await sends();
    expect(startedHere()).toHaveLength(1);
  });

  it("is over once that computer answers a stop that nothing of it is left", async () => {
    await underWay(async (records, { device, from, id }) => {
      const asked = await ChatWrites.deviceAsk(chatId, sessionId, {
        at: new Date(),
        device,
        from,
        id: "stop",
        kind: "stop",
        stop: { ask: id, by: "person", session: sessionId },
      });
      asked._unsafeUnwrap();
      await records.catchUp(chatId);
      await records.deviceAnswer(chatId, sessionId, {
        ask: "stop",
        reason: "ended",
        result: "refused",
      });
    });
    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
  });
});

describe("a turn that computer writes the begin and the end of", () => {
  const createdAt = new Date();

  const opens = async (records: ChatRecords) => {
    const id = StoreId.newMessageId();
    await records.appendMessage(chatId, {
      id,
      metadata: { createdAt, sessionId },
      role: "user",
    });
    return id;
  };
  const replies = (records: ChatRecords, finishReason: "stop" | "tool-calls") =>
    records.appendMessage(chatId, {
      id: StoreId.newMessageId(),
      metadata: {
        createdAt: new Date(),
        finishedAt: new Date(),
        finishReason,
        modelId: "m",
        providerId: "p",
        sessionId,
      },
      role: "assistant",
    });
  /** What this computer reads of the turn once all that one wrote is here. */
  const readsHere = async (records: ChatRecords) => {
    await records.landed(chatId);
    await chatRecords().catchUp(chatId);
    return (await turnElsewhere(workspace, chatId))?.status;
  };

  it("runs there until its end arrives, whatever its replies say", async () => {
    await studioIs("awake");
    await asStudio(chatId, async (records) => {
      const after = await opens(records);
      await records.turnBegan(chatId, sessionId, { after });
      await replies(records, "stop");
      expect(await readsHere(records)).toBe("running");

      // Handing its work to a task ends a turn on the calls that did it.
      await replies(records, "tool-calls");
      await records.turnEnded(chatId, sessionId, "finished");
      expect(await readsHere(records)).toBeUndefined();

      // Try again there, on the same message.
      await records.turnBegan(chatId, sessionId, { after });
      expect(await readsHere(records)).toBe("running");
    });
  });

  it("is over once a crash there is swept, though its launch says nothing", async () => {
    await studioIs("awake");
    await asStudio(chatId, async (records) => {
      const after = await opens(records);
      await records.turnBegan(chatId, sessionId, { after });
      expect(await readsHere(records)).toBe("running");
    });
    // Opened there again, by the same launch of the app as far as this one knows.
    await asStudio(chatId, async (records) => {
      await records.read(chatId);
    });
    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
  });

  it("rests there on its card, as a message sent here starts one here", async () => {
    await studioIs("awake");
    await asStudio(chatId, async (records) => {
      const after = await opens(records);
      await records.turnBegan(chatId, sessionId, { after });
      await replies(records, "tool-calls");
      await records.turnEnded(chatId, sessionId, "card");
      expect(await readsHere(records)).toBeUndefined();
    });
    await sends();
    expect(startedHere()).toHaveLength(1);
  });
});

describe("a turn at rest there on a card it put up", () => {
  /** The other computer's turn ends on a question, `held` while it goes on. */
  async function studioAsks({ held = false } = {}) {
    await asStudio(chatId, async (records) => {
      const createdAt = new Date();
      const metadata = { createdAt, sessionId };
      await records.appendMessage(chatId, {
        id: StoreId.newMessageId(),
        metadata,
        role: "user",
      });
      const messageId = StoreId.newMessageId();
      const partId = StoreId.newPartId();
      await records.appendMessage(chatId, {
        id: messageId,
        metadata: {
          ...metadata,
          finishReason: "tool-calls",
          finishedAt: createdAt,
          modelId: "m",
          providerId: "p",
        },
        role: "assistant",
      });
      await records.ask(chatId, sessionId, {
        askedAt: createdAt,
        askers: [{ at: createdAt, partId, sessionId }],
        device: DEVICE_B,
        ...(held && { held: true as const }),
        id: partId,
        kind: "question",
        messageId,
        partId,
        questions: ["Which shelves?"],
        stage: { is: "open" },
      });
    });
  }

  it("is not running there, and a message sent here starts a turn here", async () => {
    await studioIs("awake");
    await studioAsks();

    expect(await turnElsewhere(workspace, chatId)).toBeUndefined();
    await sends();

    expect(startedHere()).toHaveLength(1);
    expect(await asksMade()).toEqual([]);
  });

  it("is running there while the turn that asked goes on", async () => {
    await studioIs("awake");
    await studioAsks({ held: true });

    expect(await turnElsewhere(workspace, chatId)).toMatchObject({
      status: "running",
    });
  });
});

describe("the line at the chat's end", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes once that computer sleeps, which writes nothing in the chat", async () => {
    await studioIs("awake");
    await studioBegins(chatId, sessionId, "order-shelves");
    vi.useFakeTimers({ toFake: ["clearTimeout", "setTimeout"] });
    const controller = new AbortController();
    const line = await call(
      turnElsewhereRoutes.liveTurnElsewhere,
      { id: chatId },
      {
        context: {
          services,
        } as WorkspaceRPCContext,
        signal: controller.signal,
      },
    );
    expect((await line.next()).value).toMatchObject({ status: "running" });

    await studioIs("asleep");
    const next = line.next();
    await vi.advanceTimersByTimeAsync(5000);

    expect((await next).value).toBeNull();
    controller.abort();
  });
});

describe("a process that computer left running", () => {
  const PROCESS = { command: "node send-invoices.js", id: "bg_1" };
  /** What the next message sent here says of processes. */
  const told = async () => {
    await sends();
    const part = (await messagesHere())
      .at(-1)
      ?.parts.find(({ type }) => type === "data-backgroundProcesses");
    return part?.type === "data-backgroundProcesses" ? part.data : undefined;
  };

  beforeEach(async () => {
    await asStudio(chatId, async (records) => {
      const createdAt = new Date();
      const id = StoreId.newMessageId();
      await records.appendMessage(chatId, {
        id,
        metadata: { createdAt, sessionId },
        role: "user",
      });
      await records.appendPart(chatId, {
        data: { ended: [], running: [{ ...PROCESS, runningForMs: 1000 }] },
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        type: "data-backgroundProcesses",
      });
    });
    await studioFinishes(chatId, sessionId);
  });

  it("is told as that computer's, once", async () => {
    await studioIs("awake");

    expect(await told()).toEqual({
      elsewhere: [{ ...PROCESS, computer: STUDIO, device: DEVICE_B }],
      ended: [],
      running: [],
    });
    expect(await told()).toBeUndefined();
  });

  it("is told as ended once that computer quit", async () => {
    await studioIs("closed");

    expect(await told()).toEqual({ ended: [PROCESS], running: [] });
    expect(await told()).toBeUndefined();
  });
});

describe("a wake here", () => {
  const wakes = () =>
    enqueueWake({
      chatId,
      part: { data: { text: "bg_1 finished" }, type: "data-intent" } as never,
      services,
    });
  const noted = () =>
    vi.waitFor(async () => {
      expect((await messagesHere()).at(-1)?.role).toBe("user");
    });

  it("starts its turn once that computer's ends", async () => {
    await studioIs("awake");
    await studioBegins(chatId, sessionId, "order-shelves");

    const woken = wakes();
    await noted();
    expect(startedHere()).toEqual([]);
    await studioFinishes(chatId, sessionId);
    await woken;

    expect(startedHere()).toHaveLength(1);
  });

  it("starts none when the person stopped the chat meanwhile, which settles it as theirs", async () => {
    startChatSettle(workspace);
    const settles: unknown[] = [];
    onTestFinished(
      publisher.subscribe("chat.settled", (settle) => {
        settles.push(settle);
      }),
    );
    await studioIs("awake");
    await studioBegins(chatId, sessionId, "order-shelves");

    const woken = wakes();
    await noted();
    await asStudio(chatId, async (records) => {
      await records.stopped(chatId, sessionId, "person");
    });
    await woken;

    expect(startedHere()).toEqual([]);
    await vi.waitFor(() => {
      expect(settles).toEqual([{ by: "person", id: chatId, sessionId }]);
    });
  });
});

describe("a task asked of that computer", () => {
  it("is at work there while that computer can be at it", async () => {
    const task = StoreId.newSessionId();
    const asked = await ChatWrites.deviceAsk(chatId, sessionId, {
      at: new Date(),
      device: DEVICE_B,
      from: chatRecords().device,
      id: "task",
      kind: "task",
      task: {
        brief: "Send the invites",
        forkedAt: StoreId.newMessageId(),
        handle: "t1",
        session: task,
        title: "Send the invites",
      },
    });
    asked._unsafeUnwrap();
    await studioIs("awake");
    await asStudio(chatId, (records) =>
      records.startSession(chatId, {
        createdAt: new Date(),
        handle: "t1",
        id: task,
        parent: sessionId,
        startedAs: "Send the invites",
      }),
    );
    await studioBegins(chatId, task, "send-invites");
    expect(await workingElsewhere(workspace, chatId, task)).toBe(true);

    await studioIs("asleep", { sinceMs: 3 * 24 * 60 * 60 * 1000 });
    expect(await workingElsewhere(workspace, chatId, task)).toBe(false);
  });
});

describe("a task that computer started by itself", () => {
  let task: StoreId.Session;
  let opener: StoreId.Message;

  beforeEach(async () => {
    await studioIs("awake");
    task = StoreId.newSessionId();
    await asStudio(chatId, async (records) => {
      await records.startSession(chatId, {
        createdAt: new Date(),
        handle: "t1",
        id: task,
        parent: sessionId,
        startedAs: "Send the invites",
      });
    });
    opener = await studioBegins(chatId, task, "send-invites");
  });

  const run = async (
    capability: {
      input: { parse: (value: unknown) => never };
      run: (input: never, context: CapabilityContext) => Promise<unknown>;
      text: (output: never) => unknown;
    },
    input: unknown,
  ) =>
    String(
      capability.text(
        (await capability.run(capability.input.parse(input), {
          chatId,
          remainingYieldMs: () => 10_000,
          role: "chat",
          services,
          sessionId,
          surface: "cli",
        } as unknown as CapabilityContext)) as never,
      ),
    );

  it("is listed as running, takes no message here, and is stopped there", async () => {
    expect(await run(taskList as never, {})).toMatch(/t1 +running/);
    await expect(
      run(taskSend as never, { message: "Send the invites.", task: "t1" }),
    ).rejects.toThrow(
      `send: t1 runs on ${STUDIO}, so only ${STUDIO} can send it. ${STUDIO} started it, and \`instrument task list\` says when it has finished.`,
    );
    expect(await run(taskStop as never, { tasks: ["t1"] })).toBe(
      `Asked ${STUDIO}, which started t1, to stop it. \`instrument task list\` shows it working until it has.\n`,
    );
    expect(sent).toEqual([]);
    expect(await asksMade()).toEqual([
      {
        device: DEVICE_B,
        kind: "stop",
        stop: { by: "agent", message: opener, session: task },
      },
    ]);
  });

  it("is this computer's to go on with once it has ended there", async () => {
    await studioFinishes(chatId, task);

    expect(await run(taskList as never, {})).not.toMatch(/t1 +running/);
    await run(taskSend as never, { message: "And the maps.", task: "t1" });

    expect(startedHere()).toHaveLength(1);
  });
});
