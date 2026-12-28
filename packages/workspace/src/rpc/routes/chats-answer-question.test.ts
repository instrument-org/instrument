import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { ASK_FRESH_MS } from "@instrument-org/shared";
import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setChatModel } from "../../lib/chat-settings";
import {
  appendAnswer,
  recordAsk,
  recordQuestion,
  releaseQuestions,
} from "../../lib/chat/asks";
import { openAsks } from "../../lib/chat/open-asks";
import { ChatReads } from "../../lib/chat-reads";
import { ChatWrites } from "../../lib/chat-writes";
import { ensureChatSession } from "../../lib/create-session";
import { driveAsks, withdrawQuestion } from "../../lib/chat/drive-asks";
import { enqueueWake } from "../../lib/chat/wake-queue";
import { chatDir, sessionOfChat } from "../../lib/record-folders";
import {
  ChatRecords,
  installChatRecords,
  writingChatRecords,
} from "../../lib/records/chat-records";
import { writeDeviceFile } from "../../lib/records/device-file";
import { newDeviceId } from "../../lib/records/device-id";
import { localRecordsLayout } from "../../lib/local-records/local-layout";
import { type ChatId } from "../../schemas/chat-id";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { workspacePlaces } from "../../lib/workspace-places";
import { WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { writeMessage } from "../../test/helpers/told-history";
import { chats } from "./chats";
import { permissions } from "./permissions";
import {
  recordingWorkspace,
  type WorkspaceCall,
} from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";

vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: {} } as never),
}));

const apps = createMemoryAppsConfig();

const sent: Extract<WorkspaceCall, { type: "addMessage" }>[] = [];

const context = () => ({
  hasStarted: true,
  services: createMockServices({
    apps,
    workspace: recordingWorkspace({
      onCall: (event) => {
        if (event.type === "addMessage") {
          sent.push(event);
        }
      },
    }),
  }),
  workspaceConfig: getWorkspaceConfig(),
  // A wake asks only `addMessage`, which hands a session its note.
  workspaceRef: recordingWorkspace({
    onCall: (event) => {
      if (event.type === "addMessage") {
        sent.push(event);
      }
    },
  }),
});

beforeEach(() => {
  sent.length = 0;
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(
      fs.mkdtempSync(path.join(os.tmpdir(), "answer-question-")),
    ),
  });
});

/** A chat someone has written in, whose agent asked a question with `choose`. */
async function chatAsking() {
  const chatId = await chatFor(StoreId.newSessionId());
  const written = await setChatModel(
    chatId,
    AIGatewayModelURI.Schema.parse(
      "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
    ),
  );
  if (written.isErr()) {
    throw written.error;
  }
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    throw new Error("expected the chat's session");
  }
  (await ensureChatSession(chatId))._unsafeUnwrap();
  const messageId = StoreId.newMessageId();
  const partId = StoreId.newPartId();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: {
        createdAt: new Date(),
        finishedAt: new Date(),
        finishReason: "stop",
        modelId: "glm-5.3-flash",
        providerId: "openai-compatible",
        sessionId,
      },
      parts: [
        {
          input: {
            questions: [
              {
                choices: [{ label: "Tea" }, { label: "Coffee" }],
                header: "Pick",
                question: "Which one?",
              },
            ],
          },
          metadata: {
            createdAt: new Date(),
            endedAt: new Date(),
            id: partId,
            messageId,
            sessionId,
          },
          output: { asked: true },
          state: "output-available",
          toolCallId: "call_choose",
          type: "tool-choose",
        },
      ],
      role: "assistant",
    },
    chatId,
  );
  if (saved.isErr()) {
    throw saved.error;
  }
  // What the call's own run records: the question, named by its call.
  await recordQuestion(
    { chatId, messageId, partId, sessionId, signal: undefined },
    [
      {
        choices: [{ label: "Tea" }, { label: "Coffee" }],
        header: "Pick",
        question: "Which one?",
      },
    ],
  );
  return { askId: partId, chatId, messageId, partId, sessionId };
}

it("closes the question, writes the answer onto the call, and wakes the chat with it", async () => {
  const { askId, chatId, messageId, partId, sessionId } = await chatAsking();

  await call(
    chats.answerQuestion,
    { answer: { replies: [{ picked: ["Tea"] }] }, askId, id: chatId },
    { context: context() },
  );

  expect(await openAsks(chatId)).toEqual([]);
  const transcript = await ChatReads.transcript({
    chatId,
    only: new Set([messageId]),
    sessionId,
  });
  const part = transcript
    ._unsafeUnwrap()
    .flatMap((message) => message.parts)
    .find((each) => each.metadata.id === partId);
  expect(part).toMatchObject({
    output: { answer: { replies: [{ picked: ["Tea"] }] }, asked: true },
  });
  await vi.waitFor(() => {
    expect(
      sent
        .filter(
          (event) => event.type === "addMessage" && event.value.id === chatId,
        )
        .map((event) => ({
          parts: event.value.message?.parts.map((woken) => woken.type),
          sessionId: event.value.sessionId,
        })),
    ).toEqual([{ parts: ["data-questionAnswer"], sessionId }]);
  });
});

it("refuses a second answer to the same question", async () => {
  const { askId, chatId } = await chatAsking();
  await call(
    chats.answerQuestion,
    { answer: { replies: [{ skipped: true }] }, askId, id: chatId },
    { context: context() },
  );

  await expect(
    call(
      chats.answerQuestion,
      { answer: { replies: [{ picked: ["Coffee"] }] }, askId, id: chatId },
      { context: context() },
    ),
  ).rejects.toThrow("That question was already answered.");
});

it("takes a question down for the agent, marking its call and waking nobody", async () => {
  const { askId, chatId, messageId, sessionId } = await chatAsking();

  expect(await withdrawQuestion(chatId, askId)).toBe("Which one?");
  await driveAsks(
    chatId,
    createMockServices({ apps, workspace: context().workspaceRef }),
  );

  expect(await openAsks(chatId)).toEqual([]);
  const transcript = await ChatReads.transcript({
    chatId,
    only: new Set([messageId]),
    sessionId,
  });
  expect(transcript._unsafeUnwrap()[0]?.parts[0]).toMatchObject({
    output: { asked: true, withdrawn: true },
  });
  expect(sent.filter((event) => event.value.id === chatId)).toEqual([]);
  await expect(withdrawQuestion(chatId, askId)).rejects.toThrow(
    "That question is no longer up.",
  );
});

it("never takes down a question whose answer is not read yet", async () => {
  const { askId, chatId } = await chatAsking();
  await appendAnswer(chatId, askId, {
    answer: { replies: [{ picked: ["Tea"] }] },
    kind: "question",
  });

  await expect(withdrawQuestion(chatId, askId)).rejects.toThrow(
    "The user already answered that question.",
  );
  await driveAsks(
    chatId,
    createMockServices({ apps, workspace: context().workspaceRef }),
  );
  await vi.waitFor(() => {
    expect(
      sent
        .filter((event) => event.value.id === chatId)
        .map((event) => event.value.message?.parts.map(({ type }) => type)),
    ).toEqual([["data-questionAnswer"]]);
  });
});

it("tells a wake about something else which questions are open, and not one held for its turn to end", async () => {
  const { askId, chatId, sessionId } = await chatAsking();
  const wake = () =>
    enqueueWake({
      chatId,
      part: { data: { waitedFor: "image" }, type: "data-signedIn" },
      sessionId,
      services: createMockServices({ apps, workspace: context().workspaceRef }),
    });
  await wake();
  // A question the running turn asked leaves the first behind, and is not up.
  await asksInTurn(chatId, sessionId, "Which planet?");
  await wake();

  expect(
    sent
      .filter((event) => event.value.id === chatId)
      .map((event) =>
        event.value.message?.parts.flatMap((part) =>
          part.type === "data-openQuestions" ? part.data.questions : [],
        ),
      ),
  ).toEqual([[{ ask: askId, question: "Which one?" }], []]);
});

it("keeps a permission answer from closing a question", async () => {
  const { askId, chatId } = await chatAsking();

  await expect(
    call(
      permissions.answer,
      { askId, decision: "allowed", id: chatId },
      { context: context() },
    ),
  ).rejects.toThrow("That request was already answered.");
  expect((await openAsks(chatId)).map((ask) => ask.kind)).toEqual(["question"]);
});

it("closes the chat's questions and permission cards when the person writes instead, and leaves one a command waits on", async () => {
  const { chatId, sessionId } = await chatAsking();
  await recordAsk(
    { chatId, sessionId, signal: undefined },
    "folder",
    "/Users/me/Pantry",
  );
  await recordAsk(
    { chatId, sessionId, waits: true, signal: undefined },
    "folder",
    "/Users/me/Cellar",
  );
  expect((await openAsks(chatId)).map((ask) => ask.kind).toSorted()).toEqual([
    "folder",
    "folder",
    "question",
  ]);

  await writeMessage(chatId, sessionId, "user", [
    { state: "done", text: "Tea, please.", type: "text" },
  ]);

  expect(
    (await openAsks(chatId)).map((ask) =>
      ask.kind === "folder" ? ask.target : ask.kind,
    ),
  ).toEqual(["/Users/me/Cellar"]);
});

/** The `choose` call's output as its records hold it now. */
async function callOutput(
  chatId: ChatId,
  sessionId: StoreId.Session,
  messageId: StoreId.Message,
  partId: StoreId.Part,
) {
  const transcript = await ChatReads.transcript({
    chatId,
    only: new Set([messageId]),
    sessionId,
  });
  const part = transcript
    ._unsafeUnwrap()
    .flatMap((message) => message.parts)
    .find((each) => each.metadata.id === partId);
  return part && "output" in part ? part.output : undefined;
}

it("records on the call that a reply written past the card answered it", async () => {
  const { chatId, messageId, partId, sessionId } = await chatAsking();
  await writeMessage(chatId, sessionId, "user", [
    { state: "done", text: "2", type: "text" },
  ]);

  await driveAsks(
    chatId,
    createMockServices({ apps, workspace: context().workspaceRef }),
  );

  expect(await callOutput(chatId, sessionId, messageId, partId)).toEqual({
    asked: true,
    inReply: true,
  });
});

it("leaves a call stopped past as it was, since no reply answered it", async () => {
  const { chatId, messageId, partId, sessionId } = await chatAsking();
  (
    await ChatWrites.stopped(chatId, sessionId, "person", new Date())
  )._unsafeUnwrap();

  await driveAsks(
    chatId,
    createMockServices({ apps, workspace: context().workspaceRef }),
  );

  expect(await callOutput(chatId, sessionId, messageId, partId)).toEqual({
    asked: true,
  });
});

it("closes a question the person wrote past, waking nobody, so no launch drives it again", async () => {
  const { askId, chatId, sessionId } = await chatAsking();
  await writeMessage(chatId, sessionId, "user", [
    { state: "done", text: "Tea, please.", type: "text" },
  ]);

  await driveAsks(
    chatId,
    createMockServices({ apps, workspace: context().workspaceRef }),
  );

  const ask = (await ChatReads.asks({ chatId, sessionId }))
    ._unsafeUnwrap()
    .asks.find(({ id }) => id === askId);
  expect(ask?.stage).toMatchObject({
    is: "closed",
    outcome: { kind: "left" },
    woken: true,
  });
  expect(
    sent.filter(
      (event) => event.type === "addMessage" && event.value.id === chatId,
    ),
  ).toEqual([]);
});

it("keeps the question open past a note no one typed", async () => {
  const { chatId, sessionId } = await chatAsking();

  await writeMessage(chatId, sessionId, "user", [
    {
      data: { answer: "allowed", kind: "folder", target: "/Users/me/Pantry" },
      type: "data-permissionAnswer",
    },
  ]);

  expect((await openAsks(chatId)).map((ask) => ask.kind)).toEqual(["question"]);
});

it("closes the chat's questions when the person stops it", async () => {
  const { chatId, sessionId } = await chatAsking();

  (
    await ChatWrites.stopped(chatId, sessionId, "person", new Date())
  )._unsafeUnwrap();

  expect(await openAsks(chatId)).toEqual([]);
});

/** A `choose` call on its own reply in the chat's session, asked during the turn and held. */
async function asksInTurn(
  chatId: ChatId,
  sessionId: StoreId.Session,
  question: string,
  messageId = StoreId.newMessageId(),
) {
  const partId = StoreId.newPartId();
  const card = [
    { choices: [{ label: "Yes" }, { label: "No" }], header: "", question },
  ];
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: new Date(),
          finishedAt: new Date(),
          finishReason: "tool-calls",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId,
        },
        parts: [
          {
            input: { questions: card },
            metadata: {
              createdAt: new Date(),
              endedAt: new Date(),
              id: partId,
              messageId,
              sessionId,
            },
            output: { asked: true },
            state: "output-available",
            toolCallId: `call_${partId}`,
            type: "tool-choose",
          },
        ],
        role: "assistant",
      },
      chatId,
    )
  )._unsafeUnwrap();
  await recordQuestion(
    { chatId, messageId, partId, sessionId, signal: undefined },
    card,
    {
      held: true,
    },
  );
  return partId;
}

/** The chat's open questions as the dock reads them. */
async function questionsOpen(chatId: ChatId) {
  return (await openAsks(chatId)).flatMap((ask) =>
    ask.kind === "question"
      ? [
          {
            answerable: ask.answerable,
            held: ask.held ?? false,
            question: ask.question,
          },
        ]
      : [],
  );
}

/** The notes the chat's session holds for answered questions, by what they answered. */
async function answerNotes(chatId: ChatId, sessionId: StoreId.Session) {
  return (await ChatReads.history({ chatId, sessionId }))
    ._unsafeUnwrap()
    .messages.flatMap((message) =>
      message.role === "user"
        ? message.parts.flatMap((part) =>
            part.type === "data-questionAnswer" ? [part.data.questions] : [],
          )
        : [],
    );
}

describe("questions asked in one turn", () => {
  it("holds them unanswerable while the turn runs, then puts them up in the order asked", async () => {
    const { chatId, sessionId } = await chatAsking();
    const first = await asksInTurn(chatId, sessionId, "Which planet?");
    await asksInTurn(chatId, sessionId, "Which moon?");

    expect(await questionsOpen(chatId)).toMatchInlineSnapshot(`
      [
        {
          "answerable": false,
          "held": true,
          "question": "Which planet?",
        },
        {
          "answerable": false,
          "held": true,
          "question": "Which moon?",
        },
      ]
    `);
    await expect(
      call(
        chats.answerQuestion,
        {
          answer: { replies: [{ picked: ["Yes"] }] },
          askId: first,
          id: chatId,
        },
        { context: context() },
      ),
    ).rejects.toThrow("That question was already answered.");

    await releaseQuestions(chatId, sessionId);

    expect(await questionsOpen(chatId)).toMatchInlineSnapshot(`
      [
        {
          "answerable": true,
          "held": false,
          "question": "Which planet?",
        },
        {
          "answerable": true,
          "held": false,
          "question": "Which moon?",
        },
      ]
    `);
  });

  it("wakes the chat once, when the last of them is answered", async () => {
    const { chatId, sessionId } = await chatAsking();
    const first = await asksInTurn(chatId, sessionId, "Which planet?");
    const second = await asksInTurn(chatId, sessionId, "Which moon?");
    await releaseQuestions(chatId, sessionId);
    const answer = (askId: string, picked: string) =>
      call(
        chats.answerQuestion,
        { answer: { replies: [{ picked: [picked] }] }, askId, id: chatId },
        { context: context() },
      );

    await answer(first, "Yes");
    expect(await answerNotes(chatId, sessionId)).toEqual([["Which planet?"]]);
    expect(
      sent.filter(
        (event) => event.type === "addMessage" && event.value.id === chatId,
      ),
    ).toEqual([]);

    await answer(second, "No");
    // The set's wake waits out its debounce, then writes its note to disk.
    await vi.waitFor(() => {
      expect(
        sent
          .filter(
            (event) => event.type === "addMessage" && event.value.id === chatId,
          )
          .map((event) =>
            event.value.message?.parts.flatMap((part) =>
              part.type === "data-questionAnswer" ? part.data.questions : [],
            ),
          ),
      ).toEqual([["Which moon?"]]);
    }, 10_000);
    expect(await answerNotes(chatId, sessionId)).toEqual([
      ["Which planet?"],
      ["Which moon?"],
    ]);
    expect(await questionsOpen(chatId)).toEqual([]);
    // Driven again, as every record change does: nothing more wakes it.
    await driveAsks(
      chatId,
      createMockServices({ apps, workspace: context().workspaceRef }),
    );
    expect(
      sent.filter(
        (event) => event.type === "addMessage" && event.value.id === chatId,
      ),
    ).toHaveLength(1);
  });

  it("takes no answer to a held question until its turn is over", async () => {
    const { chatId, sessionId } = await chatAsking();
    const askId = await asksInTurn(chatId, sessionId, "Which planet?");
    // As a device that does not know the question is held would write it.
    await writingChatRecords()?.answer(chatId, sessionId, {
      ask: askId,
      given: { answer: { replies: [{ picked: ["Yes"] }] }, kind: "question" },
    });

    await driveAsks(
      chatId,
      createMockServices({ apps, workspace: context().workspaceRef }),
    );
    expect(await questionsOpen(chatId)).toEqual([
      { answerable: false, held: true, question: "Which planet?" },
    ]);

    await releaseQuestions(chatId, sessionId);
    await driveAsks(
      chatId,
      createMockServices({ apps, workspace: context().workspaceRef }),
    );
    expect(await questionsOpen(chatId)).toEqual([]);
    await vi.waitFor(async () => {
      expect(await answerNotes(chatId, sessionId)).toEqual([["Which planet?"]]);
    });
  });

  it("closes the whole set when the person writes instead", async () => {
    const { chatId, sessionId } = await chatAsking();
    const first = await asksInTurn(chatId, sessionId, "Which planet?");
    await asksInTurn(chatId, sessionId, "Which moon?");
    await releaseQuestions(chatId, sessionId);
    await call(
      chats.answerQuestion,
      { answer: { replies: [{ picked: ["Yes"] }] }, askId: first, id: chatId },
      { context: context() },
    );

    await writeMessage(chatId, sessionId, "user", [
      { state: "done", text: "Never mind, Saturn.", type: "text" },
    ]);
    await driveAsks(
      chatId,
      createMockServices({ apps, workspace: context().workspaceRef }),
    );

    expect(await questionsOpen(chatId)).toEqual([]);
    expect(
      sent.filter(
        (event) => event.type === "addMessage" && event.value.id === chatId,
      ),
    ).toEqual([]);
  });

  it("closes what an earlier turn left open when a later one asks", async () => {
    const { chatId, sessionId } = await chatAsking();
    await asksInTurn(chatId, sessionId, "Which planet?");
    await releaseQuestions(chatId, sessionId);
    await writeMessage(chatId, sessionId, "user", [
      {
        data: { answer: "allowed", kind: "folder", target: "/Users/me/Pantry" },
        type: "data-permissionAnswer",
      },
    ]);

    await asksInTurn(chatId, sessionId, "Which planet, again?");

    expect(await questionsOpen(chatId)).toMatchInlineSnapshot(`
      [
        {
          "answerable": false,
          "held": true,
          "question": "Which planet, again?",
        },
      ]
    `);
  });
});

// Every device writes its own logs into one synced folder; here each is a
// `ChatRecords` of its own over the same chats folder, and the one in place
// is the device the call runs on.
describe("from another computer", () => {
  const owner = () => {
    const records = writingChatRecords();
    if (!records) {
      throw new Error("expected the test's records in place");
    }
    return records;
  };
  const made: ChatRecords[] = [];
  afterEach(async () => {
    await Promise.all(made.splice(0).map((records) => records.dispose()));
  });

  /** Another device, its records over the same chats folder. */
  async function computer(name: string) {
    const device = newDeviceId();
    await writeDeviceFile({
      device,
      devicesDir: localRecordsLayout(workspacePlaces().workspaceMachineDir)
        .devicesDir,
      file: { name, platform: "darwin" },
    });
    const records = new ChatRecords({
      app: "0.0.0-test",
      device,
      dirOf: chatDir,
      fsync: false,
    });
    made.push(records);
    return records;
  }

  /** Runs `act` as the device `records` writes for, once it has read what the others wrote. */
  async function on<T>(
    records: ChatRecords,
    chatId: ChatId,
    act: () => Promise<T>,
  ) {
    const home = owner();
    await records.catchUp(chatId);
    installChatRecords(records);
    try {
      return await act();
    } finally {
      installChatRecords(home);
    }
  }

  const answer = (chatId: ChatId, askId: string, picked: string) =>
    call(
      chats.answerQuestion,
      { answer: { replies: [{ picked: [picked] }] }, askId, id: chatId },
      { context: context() },
    );

  it("shows a question answered elsewhere as answered, waiting for the computer that asked", async () => {
    const { askId, chatId } = await chatAsking();
    const phone = await computer("Alex's iPhone");
    const laptop = await computer("MacBook Air");

    await on(phone, chatId, () => answer(chatId, askId, "Tea"));

    expect(await on(laptop, chatId, () => openAsks(chatId))).toEqual([
      expect.objectContaining({
        answerable: false,
        answered: {
          answer: { replies: [{ picked: ["Tea"] }] },
          by: "Alex's iPhone",
          taken: false,
        },
        here: false,
        kind: "question",
      }),
    ]);
    await expect(
      on(laptop, chatId, () => answer(chatId, askId, "Coffee")),
    ).rejects.toThrow("That question was already answered.");
    expect(
      sent.filter(
        (event) => event.type === "addMessage" && event.value.id === chatId,
      ),
    ).toEqual([]);
  });

  // Nothing is written when an answer goes stale, so the view reads again
  // at that moment by itself.
  it("reads an answer still waiting for the computer that asked as given while away once it goes stale", async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });
    const controller = new AbortController();
    const home = owner();
    try {
      const { askId, chatId } = await chatAsking();
      const phone = await computer("Alex's iPhone");
      const laptop = await computer("MacBook Air");
      await on(phone, chatId, () => answer(chatId, askId, "Tea"));
      await laptop.catchUp(chatId);
      installChatRecords(laptop);
      const views = await call(
        chats.live.asks,
        { id: chatId },
        { context: context(), signal: controller.signal },
      );

      expect((await views.next()).value).toEqual([
        expect.objectContaining({
          answerable: false,
          answered: expect.objectContaining({ taken: false }),
        }),
      ]);
      await vi.advanceTimersByTimeAsync(ASK_FRESH_MS + 1000);
      expect((await views.next()).value).toEqual([
        expect.objectContaining({
          answerable: true,
          away: { by: "Alex's iPhone" },
        }),
      ]);
      await views.return(undefined);
    } finally {
      controller.abort();
      installChatRecords(home);
      vi.useRealTimers();
    }
  });

  it("starts one turn for two answers given on two devices at once, with the first", async () => {
    const { askId, chatId, messageId, partId, sessionId } = await chatAsking();
    const phone = await computer("Alex's iPhone");
    const laptop = await computer("MacBook Air");
    // Neither had seen the other's answer when it gave its own.
    await Promise.all([phone.catchUp(chatId), laptop.catchUp(chatId)]);
    await phone.answer(chatId, sessionId, {
      ask: askId,
      given: { answer: { replies: [{ picked: ["Tea"] }] }, kind: "question" },
    });
    await laptop.answer(chatId, sessionId, {
      ask: askId,
      given: {
        answer: { replies: [{ picked: ["Coffee"] }] },
        kind: "question",
      },
    });

    await owner().catchUp(chatId);
    await Promise.all([
      driveAsks(
        chatId,
        createMockServices({ apps, workspace: context().workspaceRef }),
      ),
      driveAsks(
        chatId,
        createMockServices({ apps, workspace: context().workspaceRef }),
      ),
    ]);

    const woken = () =>
      sent
        .filter(
          (event) => event.type === "addMessage" && event.value.id === chatId,
        )
        .flatMap((event) =>
          (event.value.message?.parts ?? []).flatMap((part) =>
            part.type === "data-questionAnswer"
              ? [part.data.answer.replies]
              : [],
          ),
        );
    await vi.waitFor(() => {
      expect(woken()).toEqual([[{ picked: ["Tea"] }]]);
    });
    const part = (
      await ChatReads.transcript({
        chatId,
        only: new Set([messageId]),
        sessionId,
      })
    )
      ._unsafeUnwrap()
      .flatMap((message) => message.parts)
      .find((each) => each.metadata.id === partId);
    expect(part).toMatchObject({
      output: { answer: { replies: [{ picked: ["Tea"] }] } },
    });
    expect(await on(laptop, chatId, () => openAsks(chatId))).toEqual([]);
  });
});
