import type { ModelMessage } from "ai";

import { subMinutes } from "date-fns/subMinutes";
import fs from "node:fs/promises";
import path from "node:path";

import { CHAT_FOLDER_NAMES } from "../constants";
import { workDir } from "./work-dir";
import { errAsync, ResultAsync } from "neverthrow";
import { sift } from "radashi";
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

import type { SessionMessage } from "../schemas/session/message";

import { type AnyAgent } from "../agents/types";
import { RelativePathSchema } from "../schemas/paths";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { noteReportedContextLength } from "@instrument-org/ai-gateway/context-windows";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { asStudio } from "../test/helpers/other-computer";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { noteTick, resetAwakeClock } from "./awake-clock";
import { appendAnswer } from "./chat/asks";
import { MID_TURN_NOTE } from "./chat/mid-turn";
import { latestStepIn } from "./chat/step-label";
import { retractKeepingRollover } from "./chat/take-back";
import { unansweredMessages } from "./chat/unanswered-messages";
import { liveMessages } from "./chat/activity";
import { ChatReads } from "./chat-reads";
import { handoffNotesDir, handoffNotesPath } from "./chat-dir-utils";
import { ChatWrites } from "./chat-writes";
import { createMemoryPart } from "./create-memory-part";
import { chatRecords } from "./records/chat-records";
import { DEVICE_B } from "./records/test-records";
import { TypedError } from "./errors";
import { forgetMemory, memoryDir, saveMemory } from "./memory/store";
import { prepareModelMessages, requestNotesIn } from "./prepare-model-messages";
import { mediaDigest } from "./refused-media";
import { SESSION_CONTEXT_VERSION } from "./session-baseline";
import { chatDir, forgetChat, placeChat } from "./record-folders";
import { SUMMARIZING_LINE } from "./summarizing";
import { workspacePlaces } from "./workspace-places";
import { shellPath } from "./workspace-fs-layout";
import { type WorkspaceServices } from "./workspace-services";
import { STUB_TRASH } from "../test/helpers/stub-trash";

// Half of an emoji: the code unit left behind when text is cut mid-character.
// A provider handed one rejects the whole request, so nothing may carry it out.
const LONE_SURROGATE = "\u{D83D}";

/** A one-pixel PNG, as `read_file` returns an image. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const anthropicModel = createMockAIGatewayModel({ author: "anthropic" });

/** Every text a request carries, whichever role and shape holds it. */
function modelTexts(messages: ModelMessage[]) {
  return messages.flatMap((message) =>
    typeof message.content === "string"
      ? [message.content]
      : message.content.flatMap((part) => {
          if (part.type === "text") {
            return [part.text];
          }
          if (part.type === "tool-result" && part.output.type === "text") {
            return [part.output.value];
          }
          return [];
        }),
  );
}

/** A request as its bytes, without the cache breakpoints each step moves. */
function withoutProviderOptions(messages: ModelMessage[]) {
  return JSON.parse(
    JSON.stringify(messages, (key, value: unknown) =>
      key === "providerOptions" ? undefined : value,
    ),
  ) as unknown;
}

/** The message of each cache breakpoint a request carries, in order. */
function markedMessages(messages: ModelMessage[]) {
  return messages.flatMap((message) =>
    [
      message,
      ...(typeof message.content === "string" ? [] : message.content),
    ].flatMap((holder) =>
      "providerOptions" in holder &&
      holder.providerOptions?.anthropic?.cacheControl
        ? [message]
        : [],
    ),
  );
}

/** A tool call id holding what Anthropic's id pattern refuses. */
const HOSTILE_TOOL_CALL_ID = StoreId.ToolCallSchema.parse("call/01:abc.def");

describe("prepareModelMessages", () => {
  let sessionId: StoreId.Session;
  let chatId: ReturnType<typeof ChatIdSchema.parse>;
  let services: WorkspaceServices;
  let contextMessages: SessionMessage.ContextWithParts[];
  let getMessages: Mock<AnyAgent["getMessages"]>;
  let agent: AnyAgent;

  function partMetadata(messageId: StoreId.Message, createdAt = new Date()) {
    return {
      createdAt,
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    };
  }

  function contextMessage(
    createdAt: Date,
    text: string,
    realRole: "system" | "user" = "system",
  ): SessionMessage.ContextWithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        agentName: "main",
        contextVersion: SESSION_CONTEXT_VERSION,
        createdAt,
        realRole,
        sessionId,
      },
      parts: [{ metadata: partMetadata(id, createdAt), text, type: "text" }],
      role: "session-context",
    };
  }

  /** A user turn holding text plus a media file, both hostile. */
  function userMessage(text: string): SessionMessage.UserWithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: { createdAt: new Date(), sessionId },
      parts: [
        { metadata: partMetadata(id), state: "done", text, type: "text" },
        {
          mediaType: "audio/mp3",
          metadata: partMetadata(id),
          type: "file",
          url: "data:audio/mp3;base64,QUJD",
        },
      ],
      role: "user",
    };
  }

  function assistantMessage(text: string): SessionMessage.AssistantWithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        createdAt: new Date(),
        finishReason: "stop",
        modelId: "mock-model-id",
        providerId: "mock-provider-id",
        sessionId,
      },
      parts: [
        { metadata: partMetadata(id), state: "done", text, type: "text" },
      ],
      role: "assistant",
    };
  }

  /**
   * An assistant turn reporting the input tokens the provider counted for it.
   *
   * `inputTokens` is the whole of what occupied the window, cache reads
   * included, which is what the budget reads and why nothing here adds the
   * cache fields on top of it.
   */
  function assistantMessageWithUsage(
    text: string,
    inputTokens: number,
    reasoningTokens = 0,
  ): SessionMessage.AssistantWithParts {
    const message = assistantMessage(text);
    return {
      ...message,
      metadata: {
        ...message.metadata,
        usage: {
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            noCacheTokens: inputTokens,
          },
          inputTokens,
          outputTokenDetails: { reasoningTokens, textTokens: 0 },
          outputTokens: reasoningTokens,
          totalTokens: inputTokens,
        },
      },
    };
  }

  /** An assistant turn whose tool call carries an id and output of our choosing. */
  function toolCallMessage(
    output: string,
    toolCallId = HOSTILE_TOOL_CALL_ID,
  ): SessionMessage.AssistantWithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        createdAt: new Date(),
        finishReason: "tool-calls",
        modelId: "mock-model-id",
        providerId: "mock-provider-id",
        sessionId,
      },
      parts: [
        SessionMessagePart.coerce({
          input: { filePath: "./notes.txt" },
          metadata: { ...partMetadata(id), endedAt: new Date() },
          output: {
            content: output,
            displayedLines: 1,
            filePath: RelativePathSchema.parse("./notes.txt"),
            hasMoreLines: false,
            modifiedAt: 1_234_567_890,
            offset: 1,
            state: "exists",
            totalLines: 1,
            truncatedByBytes: false,
          },
          state: "output-available",
          toolCallId,
          type: "tool-read_file",
        }),
      ],
      role: "assistant",
    };
  }

  /** An assistant turn that recorded nothing but a failure. */
  function failedMessage(): SessionMessage.AssistantWithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        createdAt: new Date(),
        error: {
          kind: "api-call",
          message: "Overloaded",
          name: "AI_APICallError",
          url: "https://example.com",
        },
        finishReason: "unknown",
        modelId: "mock-model-id",
        providerId: "mock-provider-id",
        sessionId,
      },
      parts: [
        {
          metadata: partMetadata(id),
          state: "done",
          text: "half a sen",
          type: "text",
        },
      ],
      role: "assistant",
    };
  }

  /**
   * A turn holding nothing a model message can carry, which is what a message
   * stored before its parts were written leaves behind. It converts to content
   * of length zero, and a provider refuses a message with no content at all.
   */
  function contentlessMessage(): SessionMessage.UserWithParts {
    return {
      id: StoreId.newMessageId(),
      metadata: { createdAt: new Date(), sessionId },
      parts: [],
      role: "user",
    };
  }

  /** Store a message, failing the test loudly if the store refuses it. */
  async function save(message: SessionMessage.WithParts) {
    const result = await ChatWrites.saveMessageWithParts(message, chatId);
    result._unsafeUnwrap();
  }

  /**
   * Stores the reply to `request` with the notes it added, as a turn's
   * request does (`llm-request.ts`).
   */
  async function answer(
    request: ModelMessage[],
    text: string,
    tokens = 0,
    reply = assistantMessageWithUsage(text, tokens),
  ) {
    await save({
      ...reply,
      parts: [
        ...reply.parts,
        ...requestNotesIn(request).map((data) => ({
          data,
          metadata: partMetadata(reply.id),
          type: "data-requestNote" as const,
        })),
      ],
    });
  }

  async function prepare(model = anthropicModel) {
    const result = await prepareModelMessages({
      agent,
      model,
      services,
      sessionId,
      signal: AbortSignal.timeout(30_000),
      chatId,
    });
    return result._unsafeUnwrap();
  }

  beforeEach(async () => {
    sessionId = StoreId.newSessionId();
    ({ chatId, services } = createMockChatConfig(ChatIdSchema.parse("mock"), {
      model: anthropicModel,
    }));
    await writeWorkspaceRecord(workspacePlaces().rootDir);
    contextMessages = [contextMessage(new Date(), "You are a helpful agent.")];
    getMessages = vi.fn<AnyAgent["getMessages"]>(() =>
      Promise.resolve(contextMessages),
    );
    agent = {
      agentTools: {},
      getMessages,
      getTools: () => Promise.resolve([]),
      name: "instrument",
      onFinish: () => Promise.resolve(),
      onJoin: () => Promise.resolve(),
      onStart: () => Promise.resolve(),
      shouldContinue: () => Promise.resolve(true),
      // The prompt of whatever baseline this build would write now.
      systemPrompt: () =>
        contextMessages
          .filter((message) => message.metadata.realRole === "system")
          .flatMap((message) => message.parts)
          .map((part) => (part.type === "text" ? part.text : ""))
          .join(""),
    };
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
  });

  describe("invariants a request cannot go out without", () => {
    beforeEach(async () => {
      // A conversation carrying everything the passes disagree about: a tool
      // call id Anthropic refuses, a lone surrogate in the user's text and in
      // what the tool read back, media this model cannot accept, and a turn
      // holding no model-visible content at all.
      for (const message of [
        userMessage(`Read my notes ${LONE_SURROGATE}please`),
        toolCallMessage(`line one ${LONE_SURROGATE}`),
        contentlessMessage(),
      ]) {
        await save(message);
      }
    });

    it("keeps every tool call paired with its result", async () => {
      const messages = await prepare();

      const callIds = new Set<string>();
      const resultIds = new Set<string>();
      for (const message of messages) {
        if (typeof message.content === "string") {
          continue;
        }
        for (const part of message.content) {
          if (part.type === "tool-call") {
            callIds.add(part.toolCallId);
          }
          if (part.type === "tool-result") {
            resultIds.add(part.toolCallId);
          }
        }
      }

      expect(resultIds.size).toBeGreaterThan(0);
      expect([...resultIds].sort()).toEqual([...callIds].sort());
      // Normalized on the way out, since the stored id is not one Anthropic takes.
      expect([...callIds]).toMatchInlineSnapshot(`
        [
          "call_01_abc_def",
        ]
      `);
    });

    it("sends no message with empty content", async () => {
      const messages = await prepare();

      expect(messages.length).toBeGreaterThan(0);
      for (const message of messages) {
        expect(message.content.length).toBeGreaterThan(0);
      }
    });

    it("strips lone surrogates from every text it carries", async () => {
      // Read the strings themselves rather than a serialization of them:
      // `JSON.stringify` escapes a lone surrogate to `\uXXXX`, so a search of
      // its output would come back clean whether or not the half was removed.
      const texts = modelTexts(await prepare());

      expect(texts.filter((text) => text.includes(LONE_SURROGATE))).toEqual([]);
      // The words around the removed half close up, which is what proves the
      // pass ran at all: unsanitized, the half still sits between them.
      expect(texts).toContain("Read my notes please");
      expect(texts.join("\n")).toContain("line one");
    });

    it("replaces media the model cannot read with a note saying so", async () => {
      const messages = await prepare();

      expect(modelTexts(messages).join("\n")).toContain(
        "Audio file removed - your model lacks audio input capability.",
      );
      // Nothing is silently gone: no audio slot is left behind either.
      expect(JSON.stringify(messages)).not.toContain("audio/mp3");
    });

    it("leaves a non-Anthropic model's ids and breakpoints untouched", async () => {
      const messages = await prepare(createMockAIGatewayModel());

      expect(JSON.stringify(messages)).toContain(HOSTILE_TOOL_CALL_ID);
      for (const message of messages) {
        expect(message.providerOptions?.anthropic).toBeUndefined();
      }
    });
  });

  describe("attached pictures", () => {
    const seeing = createMockAIGatewayModel({
      author: "anthropic",
      contextLength: 1000,
      features: ["inputImage", "inputText", "outputText", "tools"],
    });

    /** A message with a picture the chat keeps the only copy of. */
    async function pictureMessage(
      text: string,
    ): Promise<SessionMessage.UserWithParts> {
      const id = StoreId.newMessageId();
      const filePath = `${CHAT_FOLDER_NAMES.attachments}/${id}/${text}.png`;
      const file = path.join(chatDir(chatId), filePath);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, Buffer.from(PNG, "base64"));
      return {
        id,
        metadata: { createdAt: new Date(), sessionId },
        parts: [
          { metadata: partMetadata(id), state: "done", text, type: "text" },
          SessionMessagePart.coerce({
            data: {
              files: [
                {
                  filename: `${text}.png`,
                  filePath,
                  mimeType: "image/png",
                  modifiedAt: 0,
                  shown: { height: 1, width: 1 },
                  size: 68,
                },
              ],
            },
            metadata: partMetadata(id),
            type: "data-attachments",
          }),
        ],
        role: "user",
      };
    }

    /** The app's own notes after a message another computer sent, on a user message with no words. */
    function appNote(): SessionMessage.UserWithParts {
      const id = StoreId.newMessageId();
      return {
        id,
        metadata: { createdAt: new Date(), sessionId },
        parts: [
          SessionMessagePart.coerce({
            data: { date: "2026-10-17" },
            metadata: partMetadata(id),
            type: "data-dateChange",
          }),
        ],
        role: "user",
      };
    }

    /** Each turn naming an attached picture, and whether the picture goes with it. */
    function picturesIn(messages: ModelMessage[]) {
      return messages.flatMap((message) => {
        if (message.role !== "user" || typeof message.content === "string") {
          return [];
        }
        const text = modelTexts([message]).join("\n");
        const name = /attachments\/[^/]+\/(\w+)\.png/.exec(text)?.[1];
        return name === undefined
          ? []
          : [
              {
                name,
                saysShown: text.includes("shown below at 1x1"),
                sent: message.content.some((part) => part.type === "file"),
              },
            ];
      });
    }

    it("sends one to a model with image input and names it by path to one without", async () => {
      await save(await pictureMessage("first"));

      expect(picturesIn(await prepare(seeing))).toEqual([
        { name: "first", saysShown: true, sent: true },
      ]);
      expect(
        picturesIn(await prepare({ ...seeing, features: ["inputText"] })),
      ).toEqual([{ name: "first", saysShown: false, sent: false }]);
    });

    it("names one by path once its file is a link or gone", async () => {
      const message = await pictureMessage("first");
      await save(message);
      const file = path.join(
        chatDir(chatId),
        CHAT_FOLDER_NAMES.attachments,
        message.id,
        "first.png",
      );
      const elsewhere = path.join(chatDir(chatId), "elsewhere.png");
      await fs.rename(file, elsewhere);
      const byPath = [{ name: "first", saysShown: false, sent: false }];

      expect(picturesIn(await prepare(seeing))).toEqual(byPath);
      // Windows has no O_NOFOLLOW, so there a link at the file's own name is
      // opened through (`openOwnFileToRead`).
      if (process.platform !== "win32") {
        await fs.symlink(elsewhere, file);
        expect(picturesIn(await prepare(seeing))).toEqual(byPath);
      }
    });

    it("says where one a provider refused was left out, beside a note that allows for it", async () => {
      await save(await pictureMessage("first"));
      const failed = failedMessage();
      await save({
        ...failed,
        metadata: {
          ...failed.metadata,
          refusedMedia: [mediaDigest(Buffer.from(PNG, "base64"))],
        },
      });

      const request = await prepare(seeing);

      expect(picturesIn(request)).toMatchObject([{ sent: false }]);
      const said = modelTexts(request).join("\n");
      expect(
        said
          .slice(said.indexOf("<uploaded_files>"))
          .replace(/`[^`]*first\.png`/, "`first.png`"),
      ).toMatchInlineSnapshot(`
        "<uploaded_files>
        The user uploaded these files with this message. They are now available at the paths listed below. Assume they are directly relevant to the user's request.
        - \`first.png\` (68B), shown below at 1x1
        You can already see each picture marked as shown below, unless a line in its place says it was left out. Read a picture you can see only to zoom in with \`region\`.
        </uploaded_files>
        [image/png omitted: the model's provider refused the request that carried it. If other files were in that request, one of those may be the one it refused: read this one again, by itself, to send it once more. If it is omitted again, convert it to another format and read that.]"
      `);
    });

    it("keeps only the newest carried message's picture across a rollover, however many follow", async () => {
      await save(await pictureMessage("first"));
      await save(assistantMessage("Looked."));
      await save(await pictureMessage("second"));
      await save(appNote());
      for (let index = 0; index < 4; index++) {
        await save(assistantMessageWithUsage(`turn ${index}`, 900));
      }
      const carried = [
        { name: "first", saysShown: false, sent: false },
        { name: "second", saysShown: true, sent: true },
      ];

      expect(picturesIn(await prepare(seeing))).toEqual(carried);

      await save(await pictureMessage("third"));
      expect(picturesIn(await prepare(seeing))).toEqual([
        ...carried,
        { name: "third", saysShown: true, sent: true },
      ]);
    });
  });

  describe("cache breakpoints", () => {
    it("places at most four over a long conversation", async () => {
      // Anthropic accepts four `cache_control` blocks per request and rejects
      // the request outright on the fifth, so the ceiling has to hold however
      // long the conversation gets.
      for (let turn = 0; turn < 6; turn++) {
        await save(userMessage(`turn ${turn}`));
        await save(assistantMessage(`reply ${turn}`));
      }

      const messages = await prepare();

      const breakpoints = markedMessages(messages).length;

      expect(messages.length).toBeGreaterThan(10);
      expect(breakpoints).toBeGreaterThan(0);
      expect(breakpoints).toBeLessThanOrEqual(4);
    });

    it("keeps one where the first clearing ends, through later ones", async () => {
      const steps = Array.from({ length: 6 }, (_, index) =>
        toolCallMessage(
          "x".repeat(3000),
          StoreId.ToolCallSchema.parse(`call/${String(index)}:abc.def`),
        ),
      );
      const idOf = (index: number) => {
        const id = steps[index]?.id;
        if (id === undefined) {
          throw new Error(`No step ${String(index)}`);
        }
        return id;
      };
      await save(userMessage("Read them all"));
      for (const step of steps) {
        await save(step);
      }
      /** Clears through step `end` on step `on`, and what is sent then. */
      const clearedThrough = async (end: number, on: number) => {
        const saved = await ChatWrites.savePart(
          {
            data: { inputsWhole: true, results: 1, through: idOf(end) },
            metadata: partMetadata(idOf(on)),
            type: "data-toolResultsCleared",
          },
          chatId,
        );
        saved._unsafeUnwrap();
        return prepare();
      };
      const resultOf = (message: ModelMessage) =>
        message.role === "tool"
          ? message.content.flatMap((part) =>
              part.type === "tool-result" ? [part.toolCallId] : [],
            )
          : [];

      const once = await clearedThrough(1, 4);
      const twice = await clearedThrough(3, 5);

      for (const messages of [once, twice]) {
        const marked = markedMessages(messages);
        expect(marked).toHaveLength(4);
        expect(marked.flatMap(resultOf)).toContain("call_1_abc_def");
      }
      const front = (messages: ModelMessage[]) =>
        withoutProviderOptions(
          messages.slice(
            0,
            messages.findIndex((message) =>
              resultOf(message).includes("call_1_abc_def"),
            ) + 1,
          ),
        );
      expect(front(twice)).toEqual(front(once));
      expect(withoutProviderOptions(twice)).not.toEqual(
        withoutProviderOptions(once),
      );
    });
  });

  describe("ordering", () => {
    it("puts the context message first and keeps the turns in order", async () => {
      for (const message of [
        userMessage("first"),
        toolCallMessage("read"),
        userMessage("second"),
      ]) {
        await save(message);
      }

      const messages = await prepare();

      expect(messages.map((message) => message.role)).toMatchInlineSnapshot(`
        [
          "system",
          "user",
          "assistant",
          "tool",
          "user",
        ]
      `);
      const userTexts = messages.flatMap((message) =>
        message.role === "user" && Array.isArray(message.content)
          ? message.content.flatMap((part) =>
              part.type === "text" ? [part.text] : [],
            )
          : [],
      );
      expect(
        userTexts.filter((text) => !text.startsWith("<system_note>")),
      ).toEqual(["first", "second"]);
    });

    /** The notes a computer asked for a turn begins it with. */
    const notesFor = (ask: { id: string }) => {
      const notes = userMessage(`notes for ${ask.id}`);
      return {
        ...notes,
        metadata: { ...notes.metadata, turnAsk: ask.id },
        parts: [],
      };
    };
    /** A reply that ended. */
    const said = (
      text: string,
      finishReason: "aborted" | "stop" | "tool-calls" = "stop",
    ) => {
      const reply = assistantMessage(text);
      return {
        ...reply,
        metadata: {
          ...reply.metadata,
          finishedAt: new Date(),
          finishReason,
        },
      };
    };

    it.each([
      {
        ended: "aborted" as const,
        sent: ["Studio, first.", "Studio, late.", "Here, last."],
        what: "sends what a computer cut off wrote late above the replies of the one asked after it",
      },
      {
        ended: "stop" as const,
        sent: ["Here, last."],
        what: "leaves out a whole reply another computer gave to the same message",
      },
    ])("$what", async ({ ended, sent }) => {
      const question = userMessage("Is the greenhouse order in?");
      await save(question);
      const [studio, here] = [DEVICE_B, chatRecords().device].map(
        (device, index) => ({
          at: new Date(Date.now() + index),
          device,
          from: chatRecords().device,
          id: StoreId.newSessionId(),
          kind: "turn" as const,
          turn: { message: question.id },
        }),
      );
      assert(studio && here);
      for (const ask of [studio, here]) {
        const asked = await ChatWrites.deviceAsk(chatId, sessionId, ask);
        asked._unsafeUnwrap();
      }
      await asStudio(chatId, async (records) => {
        await records.appendMessageWithParts(chatId, notesFor(studio));
        await records.appendMessageWithParts(chatId, said("Studio, first."));
      });
      await save(notesFor(here));
      await save(said("Here, last."));
      await asStudio(chatId, (records) =>
        records.appendMessageWithParts(chatId, said("Studio, late.", ended)),
      );

      const request = JSON.stringify(await prepare());
      expect(
        ["Here, last.", "Studio, late.", "Studio, first."]
          .filter((text) => request.includes(text))
          .toSorted((a, b) => request.indexOf(a) - request.indexOf(b)),
      ).toEqual(sent);
    });

    // The other computer began its last step before the second message
    // reached it, so its answer to the first comes after the second.
    it("sends another computer's answer to the message before a follow-up", async () => {
      const askStudio = async (text: string) => {
        const question = userMessage(text);
        await save(question);
        const ask = {
          at: new Date(),
          device: DEVICE_B,
          from: chatRecords().device,
          id: StoreId.newSessionId(),
          kind: "turn" as const,
          turn: { message: question.id },
        };
        const asked = await ChatWrites.deviceAsk(chatId, sessionId, ask);
        asked._unsafeUnwrap();
        return ask;
      };
      const studioWrites = (message: SessionMessage.WithParts) =>
        asStudio(chatId, (records) =>
          records.appendMessageWithParts(chatId, message),
        );
      await studioWrites(notesFor(await askStudio("Is the order in?")));
      await studioWrites(said("Looking.", "tool-calls"));
      const next = await askStudio("And the pots?");
      await studioWrites(said("The order is in."));
      await studioWrites(notesFor(next));
      await studioWrites(said("The pots come Friday."));

      const request = JSON.stringify(await prepare());
      expect(request).toContain("The order is in.");
      expect(request).toContain("The pots come Friday.");
    });

    it("hoists the system prompt over a context message minted before it", async () => {
      // An agent contributes more than one context message, and they go out in
      // ulid order, which is the order they were built in. Build the user-role
      // one first and the system prompt is no longer first by position, which
      // some providers refuse outright.
      const now = new Date();
      contextMessages = [
        contextMessage(now, "The task layout.", "user"),
        contextMessage(now, "You are a helpful agent."),
      ];
      await save(userMessage("first"));

      const messages = await prepare();

      expect(messages.map((message) => message.role)).toMatchInlineSnapshot(`
        [
          "system",
          "user",
          "user",
        ]
      `);
      expect(messages[0]?.content).toBe("You are a helpful agent.");
    });
  });

  describe("trailing failures", () => {
    it("drops a failed tail and keeps the history it followed", async () => {
      for (const message of [
        userMessage("do something"),
        toolCallMessage("read"),
        failedMessage(),
      ]) {
        await save(message);
      }

      const messages = await prepare();

      expect(JSON.stringify(messages)).not.toContain("half a sen");
      expect(messages.map((message) => message.role)).toMatchInlineSnapshot(`
        [
          "system",
          "user",
          "assistant",
          "tool",
        ]
      `);
    });

    it("leaves a failed half out once its retry finished, and keeps it stored", async () => {
      await save(userMessage("do something"));
      await save(failedMessage());
      const retry = assistantMessage("the whole answer");
      await save({
        ...retry,
        metadata: { ...retry.metadata, finishedAt: new Date() },
      });
      await save(userMessage("and then"));

      const messages = await prepare();

      expect(JSON.stringify(messages)).not.toContain("half a sen");
      expect(messages.map((message) => message.role)).toMatchInlineSnapshot(`
        [
          "system",
          "user",
          "assistant",
          "user",
        ]
      `);
      const stored = await ChatReads.transcript({ chatId, sessionId });
      expect(JSON.stringify(stored._unsafeUnwrap())).toContain("half a sen");
    });
  });

  describe("session context", () => {
    it("reuses a stored context message instead of rebuilding it", async () => {
      const stored = contextMessage(new Date(), "You are a helpful agent.");
      await save(stored);

      const messages = await prepare();

      expect(getMessages).not.toHaveBeenCalled();
      expect(messages[0]).toEqual({
        content: "You are a helpful agent.",
        providerOptions: {
          anthropic: { cacheControl: { type: "ephemeral" } },
          bedrock: { cachePoint: { type: "ephemeral" } },
          openaiCompatible: { cache_control: { type: "ephemeral" } },
        },
        role: "system",
      });
    });

    it("keeps a baseline however old it is", async () => {
      const stored = contextMessage(
        subMinutes(new Date(), 61),
        "The standing instructions.",
        "user",
      );
      await save(stored);
      contextMessages = [
        ...contextMessages,
        contextMessage(new Date(), "The rebuilt instructions.", "user"),
      ];

      const messages = await prepare();

      // Age is not a reason to rewrite it. Replacing the message would move the
      // front of every later request, which is the prefix a provider cache is
      // keyed on, to restate facts that mostly did not change.
      expect(getMessages).not.toHaveBeenCalled();
      expect(JSON.stringify(messages)).toContain("The standing instructions.");
      expect(JSON.stringify(messages)).not.toContain(
        "The rebuilt instructions.",
      );
      const storedResult = await ChatReads.transcript({
        sessionId,
        chatId,
      });
      expect(storedResult._unsafeUnwrap().map((message) => message.id)).toEqual(
        [stored.id],
      );
    });

    it("builds the baseline once and never rewrites it as history grows", async () => {
      let build = 0;
      getMessages.mockImplementation(() =>
        Promise.resolve([
          ...contextMessages,
          contextMessage(
            new Date(),
            `The standing context, build ${++build}.`,
            "user",
          ),
        ]),
      );

      await save(userMessage("first"));
      const first = await prepare();
      await save(assistantMessage("Done."));
      const second = await prepare();

      expect(getMessages).toHaveBeenCalledOnce();
      expect(second[0]?.content).toEqual(first[0]?.content);
      expect(JSON.stringify(second)).not.toContain("build 2");
    });

    it("reconstructs an unchanged session identically", async () => {
      await save(userMessage("first"));
      await save(assistantMessage("Done."));

      // Nothing in the assembly reads a clock or rescans the machine, so a
      // request rebuilt from the same stored session is the same bytes.
      expect(await prepare()).toEqual(await prepare());
    });

    it("rebuilds a baseline written before the marker existed, once", async () => {
      // What a release that predates the marker left behind. Nothing in it says
      // which shape it holds, so the only safe reading is that it predates
      // whatever this build puts in a baseline.
      const stored = contextMessage(
        new Date(),
        "The instructions the old release wrote.",
      );
      const { contextVersion: _contextVersion, ...metadata } = stored.metadata;
      await save({ ...stored, metadata });
      contextMessages = [
        contextMessage(new Date(), "The instructions this release writes."),
      ];

      const first = await prepare();

      expect(getMessages).toHaveBeenCalledOnce();
      expect(JSON.stringify(first)).toContain(
        "The instructions this release writes.",
      );
      expect(JSON.stringify(first)).not.toContain(
        "The instructions the old release wrote.",
      );
      // Replaced, not added to: the superseded baseline left in the store would
      // be sent alongside the new one for the rest of the session.
      const storedResult = await ChatReads.transcript({
        sessionId,
        chatId,
      });
      expect(storedResult._unsafeUnwrap().map((message) => message.id)).toEqual(
        contextMessages.map((message) => message.id),
      );

      const second = await prepare();

      // Marked on the way in, so the next turn reuses it like any other and the
      // request prefix moves once rather than on every turn from here on.
      expect(getMessages).toHaveBeenCalledOnce();
      expect(second).toEqual(first);
    });

    it("writes the whole baseline on the next turn after a part of it failed to save", async () => {
      await save(userMessage("First question"));
      contextMessages = [
        contextMessage(new Date(), "The system prompt."),
        contextMessage(new Date(), "The computer this chat runs on.", "user"),
      ];
      const saveMessageWithParts =
        ChatWrites.saveMessageWithParts.bind(ChatWrites);
      const spy = vi
        .spyOn(ChatWrites, "saveMessageWithParts")
        .mockImplementation((message, id) =>
          message.role === "session-context" &&
          message.metadata.realRole === "user"
            ? errAsync(new TypedError.Storage("Write failed"))
            : saveMessageWithParts(message, id),
        );
      try {
        const failed = await prepareModelMessages({
          agent,
          chatId,
          model: anthropicModel,
          services,
          sessionId,
          signal: AbortSignal.timeout(30_000),
        });
        expect(failed.isErr()).toBe(true);
      } finally {
        spy.mockRestore();
      }

      const texts = modelTexts(await prepare());

      expect(
        texts.some((text) => text.includes("The computer this chat runs on.")),
      ).toBe(true);
    });

    it("rebuilds a baseline marked with a shape older than this build's", async () => {
      const stored = contextMessage(
        new Date(),
        "The instructions the old release wrote.",
      );
      await save({
        ...stored,
        metadata: {
          ...stored.metadata,
          contextVersion: SESSION_CONTEXT_VERSION - 1,
        },
      });
      contextMessages = [
        contextMessage(new Date(), "The instructions this release writes."),
      ];

      const messages = await prepare();

      expect(getMessages).toHaveBeenCalledOnce();
      expect(JSON.stringify(messages)).toContain(
        "The instructions this release writes.",
      );
      expect(JSON.stringify(messages)).not.toContain(
        "The instructions the old release wrote.",
      );
    });

    it("leaves a task's inherited baseline to its chat when rebuilding", async () => {
      const chatSessionId = sessionId;
      const inherited = contextMessage(
        new Date(),
        "The prompt the previous build wrote.",
      );
      await save({
        ...inherited,
        metadata: {
          ...inherited.metadata,
          contextVersion: SESSION_CONTEXT_VERSION - 1,
        },
      });
      const forkedAt = userMessage("Look into it in the background.");
      await save(forkedAt);
      sessionId = StoreId.newSessionId();
      await ChatWrites.startSession(chatId, {
        createdAt: new Date(),
        forkedAt: forkedAt.id,
        id: sessionId,
        parent: chatSessionId,
        startedAs: "Task",
      });
      contextMessages = [
        contextMessage(new Date(), "The prompt this build writes."),
      ];

      const messages = await prepare();

      expect(JSON.stringify(messages)).toContain(
        "The prompt this build writes.",
      );
      expect(JSON.stringify(messages)).not.toContain(
        "The prompt the previous build wrote.",
      );
      const chatOwn = await ChatReads.transcript({
        chatId,
        inherited: false,
        sessionId: chatSessionId,
      });
      expect(
        chatOwn
          ._unsafeUnwrap()
          .filter((message) => message.role === "session-context"),
      ).toHaveLength(1);
    });

    it("keeps a baseline whose system prompt this build no longer writes", async () => {
      // What an app update and a chat moving to another computer both look
      // like. The new prompt waits for a rollover or a long absence.
      await save(
        contextMessage(new Date(), "The prompt the previous build wrote."),
      );
      contextMessages = [
        contextMessage(new Date(), "The prompt this build writes."),
      ];

      const request = JSON.stringify(await prepare());

      expect(getMessages).not.toHaveBeenCalled();
      expect(request).toContain("The prompt the previous build wrote.");
      expect(request).not.toContain("The prompt this build writes.");
    });

    describe("when the person comes back to an older prompt", () => {
      const HOUR_MS = 60 * 60 * 1000;
      const repliedAt = new Date(2026, 11, 1, 9);

      /** A chat this build's prompt differs from, last answered at `repliedAt`. */
      async function chatOnOlderPrompt(
        contextVersion = SESSION_CONTEXT_VERSION,
      ) {
        const stored = contextMessage(repliedAt, "The prompt it began with.");
        await save({
          ...stored,
          metadata: { ...stored.metadata, contextVersion },
        });
        await save(userMessage("first"));
        const reply = assistantMessage("Done.");
        await save({
          ...reply,
          metadata: {
            ...reply.metadata,
            createdAt: new Date(repliedAt.getTime() - HOUR_MS),
            finishedAt: repliedAt,
          },
        });
        contextMessages = [
          contextMessage(new Date(), "The prompt this build writes."),
        ];
      }

      function sentAfter(gapMs: number) {
        const message = userMessage("I'm back");
        return {
          ...message,
          metadata: {
            ...message.metadata,
            createdAt: new Date(repliedAt.getTime() + gapMs),
          },
        };
      }

      it("writes the baseline again once the cache has gone cold", async () => {
        await chatOnOlderPrompt();
        await save(sentAfter(4 * HOUR_MS));

        const first = await prepare();

        expect(JSON.stringify(first)).toContain(
          "The prompt this build writes.",
        );
        expect(JSON.stringify(first)).not.toContain(
          "The prompt it began with.",
        );

        // A request sent again before any reply, as after a failure, reads
        // back what the first one wrote.
        await prepare();
        expect(getMessages).toHaveBeenCalledOnce();
      });

      it("keeps the baseline while a cache could still hold it", async () => {
        await chatOnOlderPrompt();
        await save(sentAfter(4 * HOUR_MS - 1));

        await prepare();

        expect(getMessages).not.toHaveBeenCalled();
      });

      it("keeps a baseline whose prompt this build still writes", async () => {
        await chatOnOlderPrompt();
        contextMessages = [
          contextMessage(new Date(), "The prompt it began with."),
        ];
        await save(sentAfter(4 * HOUR_MS));

        await prepare();

        expect(getMessages).not.toHaveBeenCalled();
      });

      it("keeps the baseline on a wake, which carries no notes of what changed", async () => {
        await chatOnOlderPrompt();
        const wake = sentAfter(4 * HOUR_MS);
        await save({
          ...wake,
          parts: [
            {
              data: { minutes: 240 },
              metadata: partMetadata(wake.id),
              type: "data-messageGap",
            },
          ],
        });

        await prepare();

        expect(getMessages).not.toHaveBeenCalled();
      });

      it("keeps a baseline marked with a newer shape", async () => {
        await chatOnOlderPrompt(SESSION_CONTEXT_VERSION + 1);
        await save(sentAfter(4 * HOUR_MS));

        await prepare();

        expect(getMessages).not.toHaveBeenCalled();
      });
    });

    it("starts each request with the whole of the one before it", async () => {
      await save(userMessage("first"));
      const first = await prepare();
      // An app update rewrites the prompt this build would write, and the
      // computer changes under the chat: neither touches what was sent.
      contextMessages = [
        contextMessage(new Date(), "The prompt a later build writes."),
      ];
      await save(assistantMessage("Done."));
      const moved = userMessage("and now?");
      await save({
        ...moved,
        parts: [
          ...moved.parts,
          {
            data: { computer: "Windows (win32 10.0.26200)", platform: "win32" },
            metadata: partMetadata(moved.id),
            type: "data-environmentChange",
          },
        ],
      });

      const second = await prepare();

      // The last messages of the first request carried its cache breakpoints,
      // which the second places on its own last messages instead. A marker is
      // not part of the bytes a cache matches, so it is left out here.
      const withoutBreakpoints = (messages: ModelMessage[]): unknown =>
        JSON.parse(
          JSON.stringify(messages, (key, value: unknown) =>
            key === "providerOptions" ? undefined : value,
          ),
        );
      expect(withoutBreakpoints(second.slice(0, first.length - 1))).toEqual(
        withoutBreakpoints(first.slice(0, first.length - 1)),
      );
      expect(JSON.stringify(second.at(-1))).toContain(
        "Windows (win32 10.0.26200)",
      );
    });

    it("writes the baseline again when the window rolls over past it", async () => {
      const smallWindowModel = createMockAIGatewayModel({
        contextLength: 1000,
      });
      await save(userMessage("First question"));
      await prepare(smallWindowModel);
      for (let index = 0; index < 4; index++) {
        await save(assistantMessageWithUsage(`turn ${index}`, 900));
      }
      // Minted now, as a build writing it would: after the turns it follows.
      contextMessages = [
        contextMessage(new Date(), "The prompt a later build writes."),
      ];

      const rolledOver = JSON.stringify(await prepare(smallWindowModel));

      expect(getMessages).toHaveBeenCalledTimes(2);
      expect(rolledOver).toContain("The prompt a later build writes.");
      expect(rolledOver).not.toContain("You are a helpful agent.");

      await save(userMessage("Next question"));
      await prepare(smallWindowModel);

      // Written once for the rollover, then read back like any other.
      expect(getMessages).toHaveBeenCalledTimes(2);
    });

    it("sends a task's own baseline rather than the one it inherited", async () => {
      const chatSessionId = sessionId;
      await save(contextMessage(new Date(), "The chat's prompt."));
      const forkedAt = userMessage("Look into it in the background.");
      await save(forkedAt);
      sessionId = StoreId.newSessionId();
      await ChatWrites.startSession(chatId, {
        createdAt: new Date(),
        forkedAt: forkedAt.id,
        id: sessionId,
        parent: chatSessionId,
        startedAs: "Task",
      });
      await save(contextMessage(new Date(), "The task's own prompt."));

      const request = JSON.stringify(await prepare());

      expect(getMessages).not.toHaveBeenCalled();
      expect(request).toContain("The task's own prompt.");
      expect(request).not.toContain("The chat's prompt.");
    });

    it("keeps a baseline whose context message differs but whose prompt is current", async () => {
      // The context message carries the task's own facts (date, folders), which
      // differ from a fresh build's by design; only the prompt says which build
      // wrote the baseline.
      await save(contextMessage(new Date(), "You are a helpful agent."));
      await save(
        contextMessage(new Date(), "The folders when it started.", "user"),
      );

      const messages = await prepare();

      expect(getMessages).not.toHaveBeenCalled();
      expect(JSON.stringify(messages)).toContain(
        "The folders when it started.",
      );
    });

    it("keeps a baseline marked with a shape newer than this build's", async () => {
      const stored = contextMessage(
        new Date(),
        "The instructions a later release wrote.",
      );
      await save({
        ...stored,
        metadata: {
          ...stored.metadata,
          contextVersion: SESSION_CONTEXT_VERSION + 1,
        },
      });

      const messages = await prepare();

      // An older build running against a newer baseline has nothing better to
      // put there, and rewriting it would undo the upgrade on every downgrade.
      expect(getMessages).not.toHaveBeenCalled();
      expect(JSON.stringify(messages)).toContain(
        "The instructions a later release wrote.",
      );
    });
  });

  describe("time notice", () => {
    /**
     * Local, so the clock the notice prints reads the same in any time zone,
     * and far ahead, since the chat's records never write a time before one
     * they have written.
     */
    const at = (hour: number, minute = 0) =>
      new Date(2126, 11, 22, hour, minute);

    /** What the request at `now` says of the time that no earlier one did. */
    async function toldAt(now: Date) {
      vi.setSystemTime(now);
      const request = await prepare();
      const told = requestNotesIn(request).filter(
        ({ kind }) => kind === "time",
      );
      await answer(request, "Working on it.");
      return told.map(({ text }) => text.split("\n")[1]);
    }

    function wake(
      part: Pick<
        Extract<
          SessionMessagePart.DataPart,
          { type: "data-fromChat" | "data-scheduledRun" }
        >,
        "data" | "type"
      >,
    ): SessionMessage.UserWithParts {
      const id = StoreId.newMessageId();
      return {
        id,
        metadata: { createdAt: new Date(), sessionId },
        parts: [
          {
            ...part,
            metadata: partMetadata(id),
          } as SessionMessagePart.DataPart,
        ],
        role: "user",
      };
    }

    beforeEach(() => {
      vi.useFakeTimers({ now: at(13), toFake: ["Date"] });
      // The chat's own session is the one its records are read by.
      forgetChat(chatId);
      placeChat(chatId, sessionId);
    });

    afterEach(() => {
      resetAwakeClock();
      vi.useRealTimers();
    });

    it("tells a session the time at half an hour, then at twice as long each time, until the person writes", async () => {
      await save(userMessage("Trace the family back."));

      expect(await toldAt(at(13, 29))).toEqual([]);
      expect(await toldAt(at(13, 31))).toEqual([
        "It is 1:31 PM on Sunday, December 22. The user last wrote or answered a question in this chat 31 minutes ago.",
      ]);
      expect(await toldAt(at(13, 59))).toEqual([]);
      expect(await toldAt(at(14, 5))).toHaveLength(1);
      expect(await toldAt(at(14, 59))).toEqual([]);
      expect(await toldAt(at(16, 10))).toEqual([
        "It is 4:10 PM on Sunday, December 22. The user last wrote or answered a question in this chat 3 hours ago.",
      ]);

      await save(userMessage("How is it going?"));
      expect(await toldAt(at(16, 30))).toEqual([]);
      expect(await toldAt(at(16, 41))).toHaveLength(1);
    });

    it("counts from an answer the person gave on a card", async () => {
      await save(userMessage("Trace the family back."));
      vi.setSystemTime(at(13, 20));
      await appendAnswer(chatId, "ask", {
        decision: "declined",
        kind: "print",
      });

      expect(await toldAt(at(13, 45))).toEqual([]);
      expect(await toldAt(at(13, 51))).toHaveLength(1);
    });

    it("leaves out the time the computer slept, and says when it did", async () => {
      await save(userMessage("Trace the family back."));
      noteTick(at(13, 1).getTime());

      expect(await toldAt(at(21))).toEqual([]);
      for (let tick = 1; tick <= 80; tick += 1) {
        noteTick(at(21).getTime() + tick * 30_000);
      }
      expect(await toldAt(at(21, 40))).toEqual([
        "It is 9:40 PM on Sunday, December 22. The user last wrote or answered a question in this chat 41 minutes ago. This computer was asleep from 1:01 PM to 9:00 PM; that time is not counted.",
      ]);
    });

    it("counts a task's wait from what the person last wrote in the chat, not from what its chat sent it", async () => {
      const chatSessionId = sessionId;
      await save(userMessage("Trace the family back."));
      const handedOff = assistantMessage("Started a task.");
      await save(handedOff);
      vi.setSystemTime(at(13, 20));
      const taskSessionId = StoreId.newSessionId();
      sessionId = taskSessionId;
      await ChatWrites.startSession(chatId, {
        createdAt: new Date(),
        forkedAt: handedOff.id,
        id: taskSessionId,
        parent: chatSessionId,
        startedAs: "Task",
      });
      await save(
        wake({
          data: { kind: "assignment", text: "Trace the family back." },
          type: "data-fromChat",
        }),
      );
      // Told nothing while the task is young, however long the wait.
      contextMessages = [];
      expect(await toldAt(at(13, 45))).toEqual([]);
      expect(await toldAt(at(13, 51))).toHaveLength(1);

      vi.setSystemTime(at(13, 55));
      await save(
        wake({
          data: { kind: "message", text: "Look at the census too." },
          type: "data-fromChat",
        }),
      );
      expect(await toldAt(at(14, 1))).toHaveLength(1);

      vi.setSystemTime(at(14, 10));
      sessionId = chatSessionId;
      await save(userMessage("Anything yet?"));
      sessionId = taskSessionId;
      expect(await toldAt(at(14, 35))).toEqual([]);
      expect(await toldAt(at(14, 41))).toHaveLength(1);
    });

    it("counts a scheduled run from its start", async () => {
      await save(userMessage("Every day, sum up the news."));
      vi.setSystemTime(at(18));
      await save(
        wake({
          data: { by: "schedule", name: "News", timeZone: "UTC" },
          type: "data-scheduledRun",
        }),
      );

      expect(await toldAt(at(18, 5))).toEqual([]);
      expect(await toldAt(at(18, 45))).toEqual([
        "It is 6:45 PM on Sunday, December 22. This scheduled run started 45 minutes ago.",
      ]);
    });

    describe("of a scheduled run whose request waited", () => {
      const TOMORROW = new Date(2126, 11, 23, 7);

      /** A run due at 6 PM, its note written at `startedAt`. */
      function run(startedAt: Date, nudge?: number) {
        vi.setSystemTime(startedAt);
        return wake({
          data: {
            by: "schedule",
            due: at(18).getTime(),
            name: "Heater",
            ...(nudge && { nudge }),
            timeZone: "UTC",
          },
          type: "data-scheduledRun",
        });
      }

      const starts = (startedAt = at(18), nudge?: number) =>
        save(run(startedAt, nudge));

      /** The request at `now`, and what it adds of the run being late. */
      async function requestAt(now: Date) {
        vi.setSystemTime(now);
        const request = await prepare();
        return {
          late: requestNotesIn(request).filter(
            ({ kind }) => kind === "late-run",
          ),
          request,
        };
      }

      it("tells it how late it is, once, in the same place on every later request", async () => {
        await starts();
        const first = await requestAt(TOMORROW);
        expect(first.late.map(({ text }) => text)).toEqual([
          expect.stringContaining("so this run is 13 hours late"),
        ]);
        await answer(first.request, "Working on it.");

        const second = await requestAt(new Date(2126, 11, 23, 7, 10));
        expect(second.late).toEqual([]);
        expect(
          withoutProviderOptions(second.request.slice(0, first.request.length)),
        ).toEqual(withoutProviderOptions(first.request));
      });

      it("tells it through a nudge where the reply it told failed, again only once it is far later", async () => {
        await starts();
        await save(failedMessage());
        await starts(at(18, 6), 1);
        const first = await requestAt(at(18, 6));
        expect(first.late.map(({ text }) => text)).toEqual([
          expect.stringContaining("so this run is 6 minutes late"),
        ]);
        await answer(first.request, "", 0, failedMessage());
        await starts(at(18, 7), 2);

        expect((await requestAt(at(18, 7))).late).toEqual([]);
        expect(
          (await requestAt(TOMORROW)).late.map(({ text }) => text),
        ).toEqual([expect.stringContaining("so this run is 13 hours late")]);
      });

      it("tells it where only another computer has replied since, which finished a turn of its own", async () => {
        await starts();
        await asStudio(chatId, (records) =>
          records.appendMessageWithParts(
            chatId,
            assistantMessage("The shelves are ordered."),
          ),
        );
        expect((await requestAt(TOMORROW)).late).toHaveLength(1);
      });

      it.each([
        ["one within five minutes of its time", () => starts(), at(18, 5)],
        [
          "one another computer ran",
          async () => {
            await asStudio(chatId, async (records) => {
              for (const message of [
                run(at(18)),
                assistantMessage("The heater is on."),
              ]) {
                await records.appendMessageWithParts(chatId, message);
              }
            });
          },
          TOMORROW,
        ],
        [
          "one whose own note says so",
          () => starts(TOMORROW),
          new Date(2126, 11, 23, 7, 1),
        ],
        [
          "one that has replied since",
          async () => {
            await starts();
            await save(assistantMessage("The heater is on."));
          },
          TOMORROW,
        ],
        [
          "one the person wrote after",
          async () => {
            await starts();
            await save(failedMessage());
            vi.setSystemTime(TOMORROW);
            await save(userMessage("Turn it on anyway."));
          },
          TOMORROW,
        ],
      ])("says nothing to %s", async (_, started, now) => {
        await started();
        expect((await requestAt(now)).late).toEqual([]);
      });
    });
  });

  describe("context budget", () => {
    // 1,000 tokens of window: the reserve caps at a fifth of it, leaving 800
    // usable, so a count of 800 fills it.
    const smallWindowModel = createMockAIGatewayModel({ contextLength: 1000 });

    /** The boundary the session records, or undefined if it has never reset. */
    beforeEach(async () => {
      await fs.rm(handoffNotesDir(chatDir(chatId)), {
        force: true,
        recursive: true,
      });
    });

    /** This session's notes on this device, where the agent is told to write them. */
    function ownNotes() {
      return handoffNotesPath(
        chatDir(chatId),
        sessionId,
        workspacePlaces().deviceId,
      );
    }

    async function storedBoundary() {
      const result = await ChatReads.session({ chatId, sessionId });
      return result._unsafeUnwrap().rolledOverAfterMessageId;
    }

    async function storedRolloverParts() {
      const result = await ChatReads.transcript({ sessionId, chatId });
      return result
        ._unsafeUnwrap()
        .flatMap((message) => message.parts)
        .filter((part) => part.type === "data-contextRollover");
    }

    /** A turn the provider refused for size, which reports no usage at all. */
    function refusedForSize(): SessionMessage.AssistantWithParts {
      const message = assistantMessage("");
      return {
        ...message,
        metadata: {
          ...message.metadata,
          error: {
            classification: "context-overflow",
            kind: "api-call",
            message: "prompt is too long",
            name: "AI_APICallError",
            url: "https://example.test/v1/messages",
          },
          finishReason: "error",
        },
      };
    }

    describe("a model whose window is unknown", () => {
      it("does not roll over, however full it is", async () => {
        await save(userMessage("First question"));
        for (const text of ["one", "two", "three", "four"]) {
          await save(assistantMessageWithUsage(text, 10_000_000));
        }

        await prepare(anthropicModel);

        expect(await storedBoundary()).toBeUndefined();
      });

      it("assembles the same request whether occupancy is huge or tiny", async () => {
        await save(userMessage("First question"));
        await save(assistantMessageWithUsage("tiny", 1));
        const withTinyUsage = await prepare(anthropicModel);

        // A second session identical but for the number the provider reported.
        sessionId = StoreId.newSessionId();
        await ChatWrites.startSession(chatId, {
          createdAt: new Date(),
          id: sessionId,
        });
        await save(userMessage("First question"));
        await save(assistantMessageWithUsage("tiny", 10_000_000));
        const withHugeUsage = await prepare(anthropicModel);

        expect(modelTexts(withHugeUsage)).toStrictEqual(
          modelTexts(withTinyUsage),
        );
      });
    });

    describe("a model whose window is known", () => {
      // The reply reported 650 reasoning tokens, which take the reported 200
      // past the usable 800 when the request sends its reasoning.
      it.each([
        {
          failed: false,
          name: "this model's",
          resets: true,
          sentBy: smallWindowModel,
        },
        {
          failed: false,
          name: "another model's",
          resets: false,
          sentBy: createMockAIGatewayModel({
            canonicalId: "another-model",
            contextLength: 1000,
          }),
        },
        {
          failed: true,
          name: "a failed reply's",
          resets: false,
          sentBy: smallWindowModel,
        },
      ])(
        "counts $name encrypted reasoning from an earlier turn only when the request sends it",
        async ({ failed, resets, sentBy }) => {
          await save(userMessage("First question"));
          for (let index = 0; index < 4; index++) {
            await save(assistantMessageWithUsage(`turn ${index}`, 200));
          }
          await save(userMessage("Second question"));
          const base = assistantMessageWithUsage("", 200, 650);
          await save({
            ...base,
            metadata: {
              ...base.metadata,
              aiGatewayModel: sentBy,
              ...(failed && {
                error: failedMessage().metadata.error,
                finishReason: "unknown" as const,
              }),
            },
            parts: [
              {
                metadata: partMetadata(base.id),
                providerMetadata: {
                  openai: {
                    itemId: "rs_1",
                    reasoningEncryptedContent: "x".repeat(4334),
                  },
                },
                state: "done",
                text: "",
                type: "reasoning",
              },
              ...base.parts.filter(() => !failed),
            ],
          });
          await save(userMessage("Third question"));

          await prepare(smallWindowModel);

          expect((await storedBoundary()) !== undefined).toBe(resets);
        },
      );
    });

    describe("a model whose provider reported its window", () => {
      // A Claude account's catalog row, which lists the model's window as
      // Claude Code last reported it, or none at all.
      const reportingModel = (contextLength?: number) =>
        createMockAIGatewayModel({
          contextLength,
          providerConfigId: `reporting-${StoreId.newSessionId()}`,
        });

      it("rolls over against the reported window where the catalog has none", async () => {
        const model = reportingModel();
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await prepare(model);
        expect(await storedBoundary()).toBeUndefined();

        noteReportedContextLength(model, 1000);
        await prepare(model);

        expect(await storedBoundary()).toBeDefined();
      });

      it("rolls over against the reported window rather than the catalog's", async () => {
        const model = reportingModel(1_000_000);
        noteReportedContextLength(model, 1000);
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }

        const texts = modelTexts(await prepare(model));

        expect(await storedBoundary()).toBeDefined();
        expect(texts.some((text) => text.includes("turn 0"))).toBe(false);
      });
    });

    describe("rollover", () => {
      /** A conversation over the usable window, with `turns` model turns in it. */
      async function fillPast(turns: number) {
        await save(userMessage("First question"));
        for (let index = 0; index < turns; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
      }

      it("does not fire when there are too few model turns to reclaim", async () => {
        await fillPast(3);

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBeUndefined();
      });

      it("refuses read-only rather than recording one", async () => {
        await fillPast(4);

        const result = await prepareModelMessages({
          agent,
          chatId,
          model: smallWindowModel,
          readOnly: true,
          services,
          sessionId,
          signal: AbortSignal.timeout(30_000),
        });

        expect(result.isErr()).toBe(true);
        expect(await storedBoundary()).toBeUndefined();
        expect(await storedRolloverParts()).toHaveLength(0);
      });

      it("records the boundary on the newest message once it can reclaim", async () => {
        await fillPast(4);
        const before = await ChatReads.transcript({ sessionId, chatId });
        const newestId = before._unsafeUnwrap().at(-1)?.id;

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBe(newestId);
      });

      it("stops sending the model's half and keeps the user's", async () => {
        await fillPast(4);

        const messages = await prepare(smallWindowModel);
        const texts = modelTexts(messages);

        expect(texts.some((text) => text.includes("First question"))).toBe(
          true,
        );
        expect(texts.some((text) => text.includes("turn 0"))).toBe(false);
      });

      it("deletes nothing from disk", async () => {
        await fillPast(4);

        // Context messages are written by the first assembly, so what this
        // compares is the conversation, which a rollover must leave alone.
        async function conversationIds() {
          const result = await ChatReads.transcript({
            sessionId,
            chatId,
          });
          return result
            ._unsafeUnwrap()
            .filter((message) => message.role !== "session-context")
            .map((message) => message.id);
        }

        const before = await conversationIds();

        await prepare(smallWindowModel);

        expect(await conversationIds()).toStrictEqual(before);
      });

      it("marks the transcript where the boundary landed", async () => {
        await fillPast(4);

        await prepare(smallWindowModel);

        const rolloverParts = await storedRolloverParts();
        const boundary = await storedBoundary();
        expect(rolloverParts).toHaveLength(1);
        expect(rolloverParts[0]?.metadata.messageId).toBe(boundary);
      });

      it("hands back the notes the agent left, in the request itself", async () => {
        await fs.mkdir(path.dirname(ownNotes()), { recursive: true });
        await fs.writeFile(
          ownNotes(),
          "Format: the number, then the English word.",
          "utf8",
        );
        await fillPast(4);

        const messages = await prepare(smallWindowModel);
        const notice = modelTexts(messages).find((text) =>
          text.includes("continued in a fresh window"),
        );

        // Inlined, not pointed at. An agent told where its notes were did not
        // spend the tool call to go and get them.
        expect(notice).toContain("Format: the number, then the English word.");
      });

      it("says so plainly when the agent left none", async () => {
        await fillPast(4);

        const messages = await prepare(smallWindowModel);
        const notice = modelTexts(messages).find((text) =>
          text.includes("continued in a fresh window"),
        );

        expect(notice).toContain("No handoff notes were found");
        expect(notice).toContain(shellPath(ownNotes()));
        // The agent cannot make the folder, so it is there before the agent
        // is told to write in it.
        expect((await fs.stat(path.dirname(ownNotes()))).isDirectory()).toBe(
          true,
        );
      });

      // The failure this exists for was not the turn after the cut. An agent
      // told once, on the turn it rolled over, answered three further turns in
      // a format it had lost with its own history.
      it("keeps saying so on later turns, where it was first said", async () => {
        await fillPast(4);
        const first = await prepare(smallWindowModel);
        await answer(first, "done");

        await save(userMessage("and again"));
        const later = await prepare(smallWindowModel);

        expect(withoutProviderOptions(later.slice(0, first.length))).toEqual(
          withoutProviderOptions(first),
        );
        expect(
          modelTexts(later).filter((text) =>
            text.includes("continued in a fresh window"),
          ),
        ).toHaveLength(1);
      });

      // The notice tells the agent to keep its notes current, and each copy
      // stays in the window, so one per edit would fill it again.
      it("says it once when the agent edits its notes after the cut", async () => {
        await fillPast(4);
        await answer(await prepare(smallWindowModel), "done");
        await fs.writeFile(ownNotes(), "Renamed 4 of 12 photos.", "utf8");

        await save(userMessage("and again"));
        const later = await prepare(smallWindowModel);

        expect(requestNotesIn(later)).toEqual([]);
        expect(
          modelTexts(later).filter((text) =>
            text.includes("continued in a fresh window"),
          ),
        ).toHaveLength(1);
      });

      it("says nothing about a rollover in a session that never had one", async () => {
        await save(userMessage("First question"));
        await save(assistantMessageWithUsage("plenty of room", 100));

        expect(
          modelTexts(await prepare(smallWindowModel)).some((text) =>
            text.includes("continued in a fresh window"),
          ),
        ).toBe(false);
      });

      it("marks it once, not again on every later turn", async () => {
        await fillPast(4);

        await prepare(smallWindowModel);
        await prepare(smallWindowModel);

        expect(await storedRolloverParts()).toHaveLength(1);
      });

      // A cut at the person's newest message carries their words and no
      // step, so the model is not told to continue from results it lacks.
      it("claims no carried step when the cut came at the person's message", async () => {
        await fillPast(4);
        await save(userMessage("Next question"));

        const messages = await prepare(smallWindowModel);
        const notice = modelTexts(messages).find((text) =>
          text.includes("continued in a fresh window"),
        );

        expect(await storedBoundary()).toBeDefined();
        expect(notice).toContain("have not been carried across at all");
        expect(notice).not.toContain("Your last step before the cut");
      });

      /** A step that read `line` and reported `inputTokens`, as a turn records one. */
      function readStepWithUsage(line: string, inputTokens: number) {
        const step = toolCallMessage(line);
        return {
          ...step,
          metadata: {
            ...step.metadata,
            usage: assistantMessageWithUsage("", inputTokens).metadata.usage,
          },
        };
      }

      // A message sent mid-turn is saved between steps, so it is the newest
      // when the next step's request rolls over, and the boundary lands on
      // it; the step before it, whose results the model has not read yet,
      // is carried (`carriedStepIndex`).
      it("carries the last step's results when a message sent mid-turn is the newest", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 3; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await save(readStepWithUsage("The line the step just read.", 900));
        const steering = userMessage("Use the second column too.");
        await save({
          ...steering,
          parts: [
            ...steering.parts,
            {
              data: { text: MID_TURN_NOTE },
              metadata: partMetadata(steering.id),
              type: "data-intent",
            },
          ],
        });

        const texts = modelTexts(await prepare(smallWindowModel));

        expect(
          texts.some((text) => text.includes("The line the step just read.")),
        ).toBe(true);
      });

      /** A memory note as a chat's user message carries one. */
      function memoryNote(
        messageId: StoreId.Message,
        tells: "changes" | "whole",
        memories: { name: string; text: string }[],
        told: Record<string, string>,
      ): SessionMessagePart.Type {
        return {
          data: {
            forgotten: [],
            memories: memories.map((memory) => ({ ...memory, at: 0 })),
            more: 0,
            sentAt: 0,
            tells,
            told,
          },
          metadata: partMetadata(messageId),
          type: "data-memory",
        };
      }

      // The newest message's note was written as a change against a whole
      // note the cut then strips (`typedOnly`), so the rollover tells the
      // whole of memory on that message (`withMemoryToldWhole`).
      it("tells the whole of memory on the turn that rolls over", async () => {
        // Only the chat's own session is told memory.
        forgetChat(chatId);
        placeChat(chatId, sessionId);
        await saveMemory(memoryDir(), {
          name: "units",
          text: "Prefers metric units.",
        });
        await saveMemory(memoryDir(), {
          name: "city",
          text: "Lives in Lisbon.",
        });
        const first = userMessage("First question");
        await save({
          ...first,
          parts: [
            ...first.parts,
            memoryNote(
              first.id,
              "whole",
              [{ name: "units", text: "Prefers metric units." }],
              { units: "d1" },
            ),
          ],
        });
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const next = userMessage("Next question");
        await save({
          ...next,
          parts: [
            ...next.parts,
            memoryNote(
              next.id,
              "changes",
              [{ name: "city", text: "Lives in Lisbon." }],
              { city: "d2", units: "d1" },
            ),
          ],
        });

        try {
          const texts = modelTexts(await prepare(smallWindowModel));

          expect(
            texts.some((text) => text.includes("Prefers metric units.")),
          ).toBe(true);
        } finally {
          // Memory is the workspace's, which every other test here shares.
          await forgetMemory(memoryDir(), "units", { trash: STUB_TRASH });
          await forgetMemory(memoryDir(), "city", { trash: STUB_TRASH });
        }
      });

      /** The memory note a message sent now would carry. */
      async function memoryNoteNow(messageId = StoreId.newMessageId()) {
        return createMemoryPart({
          createdAt: new Date(),
          history: (
            await ChatReads.history({ chatId, sessionId })
          )._unsafeUnwrap(),
          messageId,
          sessionId,
        });
      }

      // The whole note a rollover saves is on the person's newest message,
      // which the boundary comes after.
      it("tells memory on the turn that rolls over and not on the next message", async () => {
        // Only the chat's own session is told memory.
        forgetChat(chatId);
        placeChat(chatId, sessionId);
        await saveMemory(memoryDir(), {
          name: "units",
          text: "Prefers metric units.",
        });
        const first = userMessage("First question");
        const note = await memoryNoteNow(first.id);
        await save({ ...first, parts: [...first.parts, ...sift([note])] });
        await save(userMessage("Second question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        // A message sent as the boundary is drawn reads the history then.
        let toldAtBoundary: unknown = "no rollover";
        const drawBoundary = ChatWrites.rollover;
        const rollover = vi
          .spyOn(ChatWrites, "rollover")
          .mockImplementation((boundary) =>
            drawBoundary(boundary).map(async () => {
              toldAtBoundary = await memoryNoteNow();
            }),
          );

        try {
          const texts = modelTexts(await prepare(smallWindowModel));

          expect(
            texts.filter((text) => text.includes("Prefers metric units.")),
          ).toHaveLength(1);
          expect(await memoryNoteNow()).toBeUndefined();
          expect(toldAtBoundary).toBeUndefined();
        } finally {
          rollover.mockRestore();
          // Memory is the workspace's, which every other test here shares.
          await forgetMemory(memoryDir(), "units", { trash: STUB_TRASH });
        }
      });

      /** A refused request, then the person's next message, `times` over. */
      async function refusedAgain(times: number) {
        for (let index = 0; index < times; index++) {
          await save(refusedForSize());
          await save(userMessage(`Try again ${index}`));
        }
      }

      // The rule `contextOverflowNeedsRollover` documents: a refusal that
      // follows a rollover with no turn counted between them is not answered
      // with another, here at a boundary on the person's message.
      it("answers no refusal that follows a rollover at the person's message", async () => {
        await fillPast(4);
        await save(userMessage("Next question"));
        await prepare(smallWindowModel);
        const boundary = await storedBoundary();
        await refusedAgain(4);

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBe(boundary);
      });

      // The carried step keeps its rollover mark, so the check sees the
      // reset already tried and does not roll over a second time once the
      // window holds four model turns, three refusals and the carried step.
      it("answers no refusal that follows a rollover at a carried step", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 3; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await save(readStepWithUsage("The line the step just read.", 900));
        await prepare(smallWindowModel);
        const boundary = await storedBoundary();
        await refusedAgain(3);

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBe(boundary);
      });
    });

    describe("a run of the chat's schedule that starts fresh", () => {
      const HOUR_MS = 60 * 60 * 1000;
      const start = new Date(Date.UTC(2026, 11, 1, 8));

      /** `message` as written `hours` after the chat began. */
      function written<T extends SessionMessage.WithParts>(
        hours: number,
        message: T,
      ): T {
        const createdAt = new Date(start.getTime() + hours * HOUR_MS);
        return {
          ...message,
          metadata: { ...message.metadata, createdAt },
          parts: message.parts.map((part) => ({
            ...part,
            metadata: { ...part.metadata, createdAt },
          })),
        };
      }

      function run(nudge?: number): SessionMessage.UserWithParts {
        const id = StoreId.newMessageId();
        return {
          id,
          metadata: { createdAt: new Date(), sessionId },
          parts: [
            {
              data: {
                by: "schedule",
                due: start.getTime(),
                name: "Flour prices",
                ...(nudge && { nudge }),
                timeZone: "UTC",
              },
              metadata: partMetadata(id),
              type: "data-scheduledRun",
            },
          ],
          role: "user",
        };
      }

      /** What the person typed, then two runs, the last's request holding `tokens`. */
      async function scheduledChat(tokens: number) {
        await save(written(0, userMessage("Watch the prices, rye first.")));
        await save(
          written(0, assistantMessageWithUsage("I'll check daily.", 100)),
        );
        await save(written(12, run()));
        await save(
          written(
            12,
            toolCallMessage(
              "rye 3.70, oat 4.00",
              StoreId.ToolCallSchema.parse("call_first_run"),
            ),
          ),
        );
        await save(written(12, assistantMessage("Rye is 3.70.")));
        await save(written(24, run()));
        await save(written(24, toolCallMessage("rye 3.80, oat 4.10")));
        await save(
          written(24, assistantMessageWithUsage("Rye is 3.80.", tokens)),
        );
      }

      it("sends what was typed, each run's reply with its date, and the last run's steps alone", async () => {
        await scheduledChat(200);
        const next = written(28, run());
        await save(next);

        const request = await prepare();
        const texts = modelTexts(request);

        expect(await storedBoundary()).toBe(next.id);
        expect(texts.filter((text) => text.includes("rye first"))).toHaveLength(
          1,
        );
        const dated = texts.findIndex((text) =>
          text.includes(`("Flour prices") started Tue, Dec 1,`),
        );
        expect(texts[dated + 1]).toBe("Rye is 3.70.");
        expect(texts[dated + 2]).toContain(
          `("Flour prices") started Wed, Dec 2,`,
        );
        const sent = JSON.stringify(request);
        expect(sent).toContain("rye 3.80, oat 4.10");
        expect(sent).not.toContain("rye 3.70, oat 4.00");
        const notice = requestNotesIn(request)[0]?.text;
        expect(notice).toContain("This run starts in a fresh window");
        expect(notice).toContain("your work in the last run");
        expect(notice).not.toContain("ran out of context");
      });

      it.each([
        ["within four hours of the last reply", 200, 27.99, () => run()],
        ["before the window has doubled", 199, 28, () => run()],
        ["for a nudge", 200, 28, () => run(1)],
        ["for a message the person wrote", 200, 28, () => userMessage("Hi")],
      ])("does not start fresh %s", async (_, tokens, hours, next) => {
        await scheduledChat(tokens);
        await save(written(hours, next()));

        await prepare();

        expect(await storedBoundary()).toBeUndefined();
      });

      it("sends the same window on, and starts fresh again only once that one has doubled", async () => {
        await scheduledChat(200);
        await save(written(28, run()));
        const first = await prepare();
        await answer(
          first,
          "",
          0,
          written(28, assistantMessageWithUsage("Rye is 3.90.", 110)),
        );
        await save(written(52, run()));

        const later = await prepare();

        expect(withoutProviderOptions(later.slice(0, first.length))).toEqual(
          withoutProviderOptions(first),
        );
        expect(await storedRolloverParts()).toHaveLength(1);

        await save(written(52, assistantMessageWithUsage("Still 3.90.", 220)));
        await save(written(76, run()));
        await prepare();
        expect(await storedRolloverParts()).toHaveLength(2);
      });

      it("holds under a model with a larger window", async () => {
        await scheduledChat(200);
        await save(written(28, run()));
        await prepare(createMockAIGatewayModel({ contextLength: 100_000 }));
        await save(written(28, assistantMessage("Rye is 3.90.")));
        await save(written(29, userMessage("Thanks")));

        const request = await prepare(
          createMockAIGatewayModel({
            canonicalId: "roomier-model",
            contextLength: 1_000_000,
          }),
        );

        expect(JSON.stringify(request)).not.toContain("rye 3.70, oat 4.00");
      });

      it("hands on the summary of the window it replaces", async () => {
        await scheduledChat(100);
        const summarized = assistantMessage("All settled.");
        await save(
          written(25, {
            ...summarized,
            parts: [
              ...summarized.parts,
              {
                data: {
                  droppedMessages: 1,
                  retainedUserMessages: 1,
                  summary: "The mill is on Orchard Lane.",
                },
                metadata: partMetadata(summarized.id),
                type: "data-contextRollover",
              },
            ],
          }),
        );
        (
          await ChatWrites.rollover({
            after: summarized.id,
            chatId,
            sessionId,
            usableTokens: undefined,
            windows: undefined,
          })
        )._unsafeUnwrap();
        for (const tokens of [100, 200]) {
          await save(written(26, assistantMessageWithUsage("Same.", tokens)));
        }
        const next = written(48, run());
        await save(next);

        const request = await prepare();

        expect(await storedBoundary()).toBe(next.id);
        expect(requestNotesIn(request)[0]?.text).toContain(
          "The mill is on Orchard Lane.",
        );
      });
    });

    describe("a task whose chat rolls over while it runs", () => {
      /** A step that read `line`, under a call id of its own. */
      function step(line: string, inputTokens: number) {
        const message = assistantMessageWithUsage("", inputTokens);
        return {
          ...message,
          parts: [
            SessionMessagePart.coerce({
              input: { filePath: "./notes.txt" },
              metadata: { ...partMetadata(message.id), endedAt: new Date() },
              output: {
                content: line,
                displayedLines: 1,
                filePath: RelativePathSchema.parse("./notes.txt"),
                hasMoreLines: false,
                modifiedAt: 1_234_567_890,
                offset: 1,
                state: "exists",
                totalLines: 1,
                truncatedByBytes: false,
              },
              state: "output-available",
              toolCallId: StoreId.ToolCallSchema.parse(
                `call_${message.id.slice(-8)}`,
              ),
              type: "tool-read_file",
            }),
          ],
        };
      }

      /** Each call id sent without its result, and each result without its call. */
      function unpaired(messages: ModelMessage[]) {
        const calls = new Set<string>();
        const results = new Set<string>();
        for (const message of messages) {
          if (typeof message.content === "string") {
            continue;
          }
          for (const part of message.content) {
            if (part.type === "tool-call") {
              calls.add(part.toolCallId);
            }
            if (part.type === "tool-result") {
              results.add(part.toolCallId);
            }
          }
        }
        return [
          ...[...calls].filter((id) => !results.has(id)),
          ...[...results].filter((id) => !calls.has(id)),
        ];
      }

      /**
       * A chat that forks a task at its newest step, the task's first
       * request and a step of its own, then the chat's next request rolling
       * over at that step, the one the task was forked at: answers the
       * task's first request.
       */
      async function forkThenRollTheChatOver() {
        const chatSessionId = sessionId;
        await save(userMessage("First question"));
        await prepare(smallWindowModel);
        for (let index = 0; index < 3; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const forkedAt = step("Started the task.", 900);
        await save(forkedAt);

        const taskSessionId = StoreId.newSessionId();
        sessionId = taskSessionId;
        await ChatWrites.startSession(chatId, {
          createdAt: new Date(),
          forkedAt: forkedAt.id,
          id: taskSessionId,
          parent: chatSessionId,
          startedAs: "Task",
        });
        await save(userMessage("Rename the photos."));
        await save(step("Task read: 12 photos.", 100));
        const first = await prepare(smallWindowModel);

        sessionId = chatSessionId;
        contextMessages = [
          contextMessage(new Date(), "The prompt the chat's rollover wrote."),
        ];
        await prepare(smallWindowModel);
        expect(await storedBoundary()).toBe(forkedAt.id);

        sessionId = taskSessionId;
        contextMessages = [
          contextMessage(new Date(), "The prompt the task wrote for itself."),
        ];
        await save(step("Task renamed 12 photos.", 120));
        return first;
      }

      it("pairs every call with its result and sends the task's own last step", async () => {
        await forkThenRollTheChatOver();

        const request = await prepare(smallWindowModel);
        const texts = modelTexts(request);

        expect(unpaired(request)).toEqual([]);
        expect(texts.some((text) => text.includes("Started the task."))).toBe(
          true,
        );
        expect(
          texts.some((text) => text.includes("Task renamed 12 photos.")),
        ).toBe(true);
        expect(await storedBoundary()).toBeUndefined();
      });

      it("carries the task's own last step when the task then rolls over", async () => {
        await forkThenRollTheChatOver();
        for (let index = 0; index < 3; index++) {
          await save(step(`Task moved photo ${index}.`, 900));
        }

        const request = await prepare(smallWindowModel);
        const texts = modelTexts(request);

        expect(unpaired(request)).toEqual([]);
        expect(texts.some((text) => text.includes("Task moved photo 2."))).toBe(
          true,
        );
        expect(
          texts.some((text) => text.includes("Task renamed 12 photos.")),
        ).toBe(false);
        expect(
          texts.find((text) => text.includes("continued in a fresh window")),
        ).toContain("Your last step before the cut");
      });

      // The chat retracts the baseline the task was sending and its new one
      // sorts after the task began; the task goes on with the one it began
      // with, so its requests keep their front (`baselineAsBegun`).
      it("keeps sending the baseline the task began with", async () => {
        const first = await forkThenRollTheChatOver();

        const request = await prepare(smallWindowModel);

        expect(request[0]).toEqual(first[0]);
      });
    });

    describe("a model priced higher past a prompt size", () => {
      // A window with room to spare and a price step of 1,000 prompt tokens,
      // so a request measured at 900 is past the 85% it acts at.
      const steppedModel = {
        ...createMockAIGatewayModel({ contextLength: 1_000_000 }),
        pricing: { higherPriceFromPromptTokens: 1000, input: 0.1, output: 0.5 },
      };
      // No price step, and a window whose usable 1,000 tokens (past the
      // 250-token reserve) act the same way.
      const windowedModel = createMockAIGatewayModel({ contextLength: 1250 });
      const stepCases = [
        ["near the price step", steppedModel],
        ["near the window, with no price step", windowedModel],
      ] as const;

      /** A step that read a file `characters` long, under a call id of its own. */
      function readStep(characters: number, inputTokens: number) {
        const message = assistantMessageWithUsage("", inputTokens);
        return {
          ...message,
          parts: [
            SessionMessagePart.coerce({
              input: { filePath: "./notes.txt" },
              metadata: { ...partMetadata(message.id), endedAt: new Date() },
              output: {
                content: "x".repeat(characters),
                displayedLines: 1,
                filePath: RelativePathSchema.parse("./notes.txt"),
                hasMoreLines: false,
                modifiedAt: 1_234_567_890,
                offset: 1,
                state: "exists",
                totalLines: 1,
                truncatedByBytes: false,
              },
              state: "output-available",
              toolCallId: StoreId.ToolCallSchema.parse(
                `call_${message.id.slice(-8)}`,
              ),
              type: "tool-read_file",
            }),
          ],
        };
      }

      /** A `bash` call that printed a line and took a screenshot. */
      function screenshotStep(): SessionMessage.AssistantWithParts {
        const step = assistantMessageWithUsage("", 100);
        return {
          ...step,
          parts: [
            SessionMessagePart.coerce({
              input: { command: "agent-browser screenshot", yieldMs: 1000 },
              metadata: { ...partMetadata(step.id), endedAt: new Date() },
              output: {
                command: "agent-browser screenshot",
                commands: ["agent-browser"],
                durationMs: 1,
                exitCode: 0,
                omittedBytes: 0,
                output: "Page title: Quarterly numbers",
                screenshot: {
                  base64Data: PNG,
                  height: 1,
                  mimeType: "image/png",
                  viewHeight: 1,
                  viewWidth: 1,
                  width: 1,
                },
              },
              state: "output-available",
              toolCallId: StoreId.ToolCallSchema.parse("call_shot"),
              type: "tool-bash",
            }),
          ],
        };
      }

      /** A `read_file` call that returned an image. */
      function imageStep(): SessionMessage.AssistantWithParts {
        const step = assistantMessageWithUsage("", 100);
        return {
          ...step,
          parts: [
            SessionMessagePart.coerce({
              input: { filePath: "./chart.png" },
              metadata: { ...partMetadata(step.id), endedAt: new Date() },
              output: {
                base64Data: PNG,
                filePath: "./chart.png",
                mimeType: "image/png",
                modifiedAt: 1_234_567_890,
                state: "image",
              },
              state: "output-available",
              toolCallId: StoreId.ToolCallSchema.parse("call_chart"),
              type: "tool-read_file",
            }),
          ],
        };
      }

      async function prepareWith(
        summarize: Parameters<typeof prepareModelMessages>[0]["summarize"],
        model: typeof windowedModel = steppedModel,
      ) {
        const result = await prepareModelMessages({
          agent,
          chatId,
          model,
          services,
          sessionId,
          signal: AbortSignal.timeout(30_000),
          summarize,
        });
        return result._unsafeUnwrap();
      }

      it.each(stepCases)(
        "%s, clears old tool results first, and asks for no summary",
        async (_, model) => {
          await save(userMessage("Read them all"));
          for (let index = 0; index < 5; index++) {
            await save(readStep(3000, 900));
          }
          const summarize = vi.fn(() => Promise.resolve(undefined));

          const messages = await prepareWith(summarize, model);

          expect(summarize).not.toHaveBeenCalled();
          expect(
            modelTexts(messages).filter((text) =>
              text.includes("cleared from context to save space"),
            ),
          ).toHaveLength(2);
        },
      );

      /**
       * A step whose command was over 1,200 characters, long enough to clear,
       * and printed `printed` of them.
       */
      function scriptStep(printed: number) {
        const message = assistantMessageWithUsage("", 900);
        return {
          ...message,
          parts: [
            SessionMessagePart.coerce({
              input: { command: `echo ${"c".repeat(1200)}`, yieldMs: 1000 },
              metadata: { ...partMetadata(message.id), endedAt: new Date() },
              output: {
                command: "echo",
                commands: ["echo"],
                durationMs: 1,
                exitCode: 0,
                omittedBytes: 0,
                output: "x".repeat(printed),
              },
              state: "output-available",
              toolCallId: StoreId.ToolCallSchema.parse(
                `call_${message.id.slice(-8)}`,
              ),
              type: "tool-bash",
            }),
          ],
        };
      }

      /** The commands `messages` send that were cleared, and that were not. */
      function commandsSent(messages: ModelMessage[]) {
        const sent = JSON.stringify(messages);
        return {
          cleared:
            sent.split("[1205 characters cleared from context]").length - 1,
          whole: sent.split(`echo ${"c".repeat(1200)}`).length - 1,
        };
      }

      async function storedClearings() {
        const result = await ChatReads.transcript({ sessionId, chatId });
        return result
          ._unsafeUnwrap()
          .flatMap((message) => message.parts)
          .flatMap((part) =>
            part.type === "data-toolResultsCleared" ? [part.data] : [],
          );
      }

      it("keeps inputs whole where clearing results alone frees enough", async () => {
        await save(userMessage("Run them all"));
        for (let index = 0; index < 5; index++) {
          await save(scriptStep(3000));
        }

        const messages = await prepareWith(() => Promise.resolve(undefined));

        expect(await storedClearings()).toEqual([
          expect.objectContaining({ inputsWhole: true, results: 2 }),
        ]);
        expect(commandsSent(messages)).toEqual({ cleared: 0, whole: 5 });
      });

      it("clears inputs too where results alone would not free enough", async () => {
        await save(userMessage("Run them all"));
        for (let index = 0; index < 5; index++) {
          await save(scriptStep(10));
        }
        const summarize = vi.fn(() => Promise.resolve(undefined));

        const messages = await prepareWith(summarize);

        expect(await storedClearings()).toEqual([
          { results: 2, through: expect.any(String) },
        ]);
        expect(commandsSent(messages)).toEqual({ cleared: 2, whole: 3 });
        expect(summarize).not.toHaveBeenCalled();
      });

      // The newest count is of the request before the clearing, which the next
      // request is smaller than.
      it("does not reset on a count from before a clearing", async () => {
        await save(userMessage("Read them all"));
        const first = readStep(3000, 900);
        await save(first);
        for (let index = 0; index < 3; index++) {
          await save(readStep(3000, 900));
        }
        const newest = readStep(3000, 1100);
        await save({
          ...newest,
          parts: [
            ...newest.parts,
            {
              data: { results: 1, through: first.id },
              metadata: partMetadata(newest.id),
              type: "data-toolResultsCleared",
            },
          ],
        });

        await prepare(windowedModel);

        expect(await storedBoundary()).toBeUndefined();
      });

      // A chat records its next clearing on its newest message, which can be
      // the step that started a task; the running task keeps its results.
      it("keeps a task's request as it was when its chat then clears", async () => {
        const chatSessionId = sessionId;
        await save(userMessage("Read them all"));
        for (let index = 0; index < 4; index++) {
          await save(readStep(3000, 100));
        }
        const forkedAt = readStep(3000, 100);
        await save(forkedAt);
        sessionId = StoreId.newSessionId();
        await ChatWrites.startSession(chatId, {
          createdAt: new Date(),
          forkedAt: forkedAt.id,
          id: sessionId,
          parent: chatSessionId,
          startedAs: "Task",
        });
        await save(userMessage("Sort the files."));
        const first = await prepareWith(() => Promise.resolve(undefined));
        (
          await ChatWrites.savePart(
            {
              data: { results: 5, through: forkedAt.id },
              metadata: {
                createdAt: new Date(Date.now() + 1000),
                id: StoreId.newPartId(),
                messageId: forkedAt.id,
                sessionId: chatSessionId,
              },
              type: "data-toolResultsCleared",
            },
            chatId,
          )
        )._unsafeUnwrap();

        const second = await prepareWith(() => Promise.resolve(undefined));

        expect(second).toEqual(first);
      });

      // The work folder is this computer's: on another, or once it was
      // removed, a placeholder would name a file that is not there.
      it("writes a cleared result's file again when the work folder lost it", async () => {
        // Every test here shares the mock chat's work folder.
        const saved = path.join(workDir(chatId), CHAT_FOLDER_NAMES.toolOutput);
        await fs.rm(saved, { force: true, recursive: true });
        await save(userMessage("Read them all"));
        for (let index = 0; index < 5; index++) {
          await save(readStep(3000, 900));
        }
        await prepareWith(() => Promise.resolve(undefined));
        const names = await fs.readdir(saved);
        expect(names).toHaveLength(2);
        await fs.rm(saved, { force: true, recursive: true });

        await prepareWith(() => Promise.resolve(undefined));

        expect((await fs.readdir(saved)).toSorted()).toEqual(names.toSorted());
      });

      // The reply reported 650 reasoning tokens, which take a reported 250 to
      // 900: past the 850 the step acts at, short of the 1,000 window.
      it("summarizes before the window fills when earlier turns' encrypted reasoning nears it", async () => {
        await save(userMessage("First question"));
        const reasoned = assistantMessageWithUsage("turn 0", 200, 650);
        await save({
          ...reasoned,
          metadata: { ...reasoned.metadata, aiGatewayModel: windowedModel },
          parts: [
            {
              metadata: partMetadata(reasoned.id),
              providerMetadata: {
                openai: {
                  itemId: "rs_1",
                  reasoningEncryptedContent: "x".repeat(4334),
                },
              },
              state: "done",
              text: "",
              type: "reasoning",
            },
            ...reasoned.parts,
          ],
        });
        await save(userMessage("Go on"));
        for (let index = 1; index <= 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 250));
        }
        const summarize = vi.fn(() =>
          Promise.resolve({ summary: "Answered a first question.", usage: {} }),
        );

        const messages = await prepareWith(summarize, windowedModel);

        expect(summarize).toHaveBeenCalledOnce();
        expect(
          modelTexts(messages).find((text) =>
            text.includes("continued in a fresh window"),
          ),
        ).toContain("Answered a first question.");
      });

      // A chat brought from a model with a higher working limit: 1,500 is past
      // this one's 1,000 and well inside the 8,000 its window can take.
      it.each([
        ["past the working limit alone, summarizes", 1500, 1],
        ["past the whole window, rolls over with no summary", 8000, 0],
      ])("%s", async (_, inputTokens, summaries) => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, inputTokens));
        }
        const summarize = vi.fn(() =>
          Promise.resolve({ summary: "Answered a first question.", usage: {} }),
        );

        const messages = await prepareWith(summarize, {
          ...createMockAIGatewayModel({ contextLength: 10_000 }),
          autoCompactTokenLimit: 1000,
        });

        expect(summarize).toHaveBeenCalledTimes(summaries);
        expect(await storedBoundary()).toBeDefined();
        expect(modelTexts(messages).join("\n")).not.toContain("turn 0");
      });

      it.each(stepCases)(
        "%s, rolls over onto a summary written from the request itself once nothing is left to clear",
        async (_, model) => {
          await save(userMessage("First question"));
          for (let index = 0; index < 4; index++) {
            await save(assistantMessageWithUsage(`turn ${index}`, 900));
          }
          const summarize = vi.fn((sent: ModelMessage[]) =>
            Promise.resolve(
              modelTexts(sent).some((text) => text.includes("turn 3"))
                ? { summary: "The user asked a first question.", usage: {} }
                : undefined,
            ),
          );

          const messages = await prepareWith(summarize, model);
          const notice = modelTexts(messages).find((text) =>
            text.includes("continued in a fresh window"),
          );

          expect(summarize).toHaveBeenCalledOnce();
          expect(await storedBoundary()).toBeDefined();
          expect(
            modelTexts(messages).some((text) => text.includes("turn 0")),
          ).toBe(false);
          expect(notice).toContain(
            "<summary>\nThe user asked a first question.\n</summary>",
          );

          // Read back from the record on every later request, with no call.
          await save(userMessage("and again"));
          const later = await prepareWith(undefined, model);
          expect(
            modelTexts(later).find((text) =>
              text.includes("continued in a fresh window"),
            ),
          ).toContain("The user asked a first question.");
        },
      );

      // Measured on Haiku 5.5: every summarized rollover was drawn right
      // after a result, and with the step dropped the next window read the
      // page again before it edited anything.
      it("carries the step the cut came after, with its result cut to size", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await save(readStep(60_000, 900));

        const messages = await prepareWith(() =>
          Promise.resolve({ summary: "Read the notes.", usage: {} }),
        );
        const texts = modelTexts(messages);
        const result = texts.find((text) => text.includes("xxxx"));

        expect(await storedBoundary()).toBeDefined();
        expect(texts.some((text) => text.includes("turn 0"))).toBe(false);
        expect(result).toContain("omitted");
        expect(result?.length).toBeLessThan(25_000);
        expect(
          texts.find((text) => text.includes("continued in a fresh window")),
        ).toContain("Your last step before the cut");
      });

      // A carried result is stored with its bytes in a blob like any other,
      // so the request reads them back for the carried step too.
      it("carries an image the cut came after with its bytes, on every later request", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const step = assistantMessageWithUsage("", 900);
        await save({
          ...step,
          parts: [
            SessionMessagePart.coerce({
              input: { filePath: "./chart.png" },
              metadata: { ...partMetadata(step.id), endedAt: new Date() },
              output: {
                base64Data: PNG,
                filePath: "./chart.png",
                mimeType: "image/png",
                modifiedAt: 1_234_567_890,
                state: "image",
              },
              state: "output-available",
              toolCallId: StoreId.ToolCallSchema.parse("call_chart"),
              type: "tool-read_file",
            }),
          ],
        });
        // Where the provider takes media in a tool result, or beside it.
        const sentImages = (messages: ModelMessage[]) =>
          messages.flatMap((message) =>
            typeof message.content === "string"
              ? []
              : message.content.flatMap((part) => {
                  if (part.type === "file") {
                    return [part.mediaType];
                  }
                  return part.type === "tool-result" &&
                    part.output.type === "content"
                    ? part.output.value.flatMap((item) =>
                        item.type === "file" ? [item.mediaType] : [],
                      )
                    : [];
                }),
          );
        const seeing = {
          ...steppedModel,
          features: [...steppedModel.features, "inputImage" as const],
        };

        const messages = await prepareWith(
          () => Promise.resolve({ summary: "Looked at the chart.", usage: {} }),
          seeing,
        );
        await save(userMessage("and again"));
        const later = await prepareWith(undefined, seeing);

        expect(await storedBoundary()).toBeDefined();
        expect(sentImages(messages)).toEqual(["image/png"]);
        expect(sentImages(later)).toEqual(["image/png"]);
      });

      // "Go with that one" means nothing without the replies it answers.
      it("still has what it told the person after the cut, and not its steps", async () => {
        await save(userMessage("Compare the two"));
        for (let index = 0; index < 3; index++) {
          await save(readStep(400, 900));
        }
        const sending = readStep(400, 900);
        const sentCall = StoreId.newPartId();
        await save({
          ...sending,
          parts: [
            SessionMessagePart.coerce({
              input: { message: "The first is cheaper." },
              metadata: { ...partMetadata(sending.id), id: sentCall },
              output: { sent: true },
              state: "output-available",
              toolCallId: StoreId.ToolCallSchema.parse("call_sent"),
              type: "tool-send_to_user",
            }),
            {
              metadata: { ...partMetadata(sending.id), sentBy: sentCall },
              state: "done",
              text: "The first is cheaper.",
              type: "text",
            },
          ],
        });
        await save(assistantMessageWithUsage("The second lasts longer.", 900));
        await save(userMessage("Go with that one"));

        const messages = await prepareWith(() =>
          Promise.resolve({ summary: "Compared two.", usage: {} }),
        );

        expect(await storedBoundary()).toBeDefined();
        expect(
          messages
            .filter(({ role }) => role !== "system")
            .map((message) => [
              message.role,
              modelTexts([message]).join(" ").slice(0, 40),
            ]),
        ).toMatchInlineSnapshot(`
          [
            [
              "user",
              "Compare the two <system_note>
          Audio file",
            ],
            [
              "assistant",
              "The first is cheaper.",
            ],
            [
              "assistant",
              "The second lasts longer.",
            ],
            [
              "user",
              "Go with that one <system_note>
          Audio fil",
            ],
            [
              "user",
              "<instrument-system-note>
          This conversati",
            ],
          ]
        `);
        const [mark] = await storedRolloverParts();
        expect(mark?.data).toMatchObject({
          droppedMessages: 3,
          retainedUserMessages: 2,
        });
        // The same window on the next request, read back from the mark.
        expect(
          (await prepareWith(undefined)).slice(0, messages.length),
        ).toEqual(messages);
      });

      // The replies a cut carried are no turns built up since it.
      it("waits for new turns before it summarizes again, whatever replies it carried", async () => {
        const turn = async () => {
          await save(userMessage("And the next one?"));
          await save(readStep(400, 900));
          await save(assistantMessageWithUsage("An answer.", 900));
        };
        for (let index = 0; index < 5; index++) {
          await turn();
        }
        const summarize = vi.fn(() =>
          Promise.resolve({ summary: "Answered five.", usage: {} }),
        );
        await prepareWith(summarize);
        await turn();
        await prepareWith(summarize);
        expect(summarize).toHaveBeenCalledTimes(1);

        await turn();
        await prepareWith(summarize);
        expect(summarize).toHaveBeenCalledTimes(2);
      });

      it("draws no boundary when the summary cannot be written", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const savePart = ChatWrites.savePart.bind(ChatWrites);
        const spy = vi
          .spyOn(ChatWrites, "savePart")
          .mockImplementation((part, id) =>
            part.type === "data-contextRollover"
              ? errAsync(new TypedError.Storage("Write failed"))
              : savePart(part, id),
          );
        try {
          const messages = await prepareWith(() =>
            Promise.resolve({ summary: "Lost.", usage: {} }),
          );

          expect(await storedBoundary()).toBeUndefined();
          expect(
            modelTexts(messages).some((text) => text.includes("turn 0")),
          ).toBe(true);
        } finally {
          spy.mockRestore();
        }
      });

      it("keeps the history when no summary comes back", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }

        const messages = await prepareWith(() => Promise.resolve(undefined));

        expect(await storedBoundary()).toBeUndefined();
        expect(
          modelTexts(messages).some((text) => text.includes("turn 0")),
        ).toBe(true);
      });

      // A Stop that takes back the message the summary's rollover was drawn
      // at moves the boundary and its mark to the message before it
      // (`retractKeepingRollover`), so the next request keeps the summary.
      it("keeps the summary's rollover when the message it was drawn at is taken back", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const asked = userMessage("Next question");
        await save({
          ...asked,
          metadata: { ...asked.metadata, fromDraft: "draft-1" },
        });
        await prepareWith(() =>
          Promise.resolve({ summary: "Answered a first question.", usage: {} }),
        );
        // What `takeBackUnanswered` does once the stopped turn wound down.
        const history = (
          await ChatReads.history({ chatId, sessionId })
        )._unsafeUnwrap().messages;
        const found = unansweredMessages(history, sessionId);
        (
          await retractKeepingRollover({
            chatId,
            history,
            messageIds: found?.takesOut ?? [],
            sessionId,
          })
        )._unsafeUnwrap();
        await save(userMessage("Next question, asked again"));
        const summarize = vi.fn(() =>
          Promise.resolve({ summary: "Answered it again.", usage: {} }),
        );

        const texts = modelTexts(await prepareWith(summarize));

        expect(summarize).not.toHaveBeenCalled();
        expect(
          texts.some((text) => text.includes("Answered a first question.")),
        ).toBe(true);
        expect(texts.some((text) => text.includes("turn 0"))).toBe(false);
      });

      // A blob that is there but cannot be read (here a folder in its
      // place, as an unreadable or not yet downloaded file would be) leaves
      // its call to be sent without the file, rather than failing every
      // request until it reads (`inflated`).
      it("builds the request when a call's blob cannot be read", async () => {
        await save(userMessage("Look at the chart"));
        await save(imageStep());
        const blobs = path.join(chatDir(chatId), "blobs");
        const names = await fs.readdir(blobs);
        for (const name of names) {
          await fs.rm(path.join(blobs, name));
          await fs.mkdir(path.join(blobs, name));
        }

        try {
          const result = await prepareModelMessages({
            agent,
            chatId,
            model: steppedModel,
            services,
            sessionId,
            signal: AbortSignal.timeout(30_000),
          });

          expect(result.isOk()).toBe(true);
        } finally {
          // The chat's records outlive the test, and a blob already there is
          // never written again.
          for (const name of names) {
            await fs.rm(path.join(blobs, name), { recursive: true });
          }
        }
      });

      // A missing blob takes only its file: what a `bash` command printed
      // is still sent without its screenshot.
      it("keeps what a command printed when its screenshot's blob is missing", async () => {
        await save(userMessage("Open the page"));
        await save(screenshotStep());
        const blobs = path.join(chatDir(chatId), "blobs");
        for (const name of await fs.readdir(blobs)) {
          await fs.rm(path.join(blobs, name));
        }

        // A result with an image in it is content rather than text.
        const request = JSON.stringify(await prepareWith(undefined));

        expect(request).toContain("Page title: Quarterly numbers");
      });

      it("sends what a command printed while its screenshot's blob is there", async () => {
        await save(userMessage("Open the page"));
        await save(screenshotStep());

        // A result with an image in it is content rather than text.
        const request = JSON.stringify(await prepareWith(undefined));

        expect(request).toContain("Page title: Quarterly numbers");
      });

      describe("the working line while the summary is written", () => {
        /** What the chat's row says from the session's running turn alone. */
        const line = async () =>
          latestStepIn(await liveMessages({ chatId, sessionId }));

        async function fillToTheStep() {
          await save(userMessage("First question"));
          for (let index = 0; index < 4; index++) {
            await save(assistantMessageWithUsage(`turn ${index}`, 900));
          }
        }

        it("names it from the request until the rollover is written", async () => {
          await fillToTheStep();
          const seen: Record<string, string | undefined> = {};
          const savePart = ChatWrites.savePart.bind(ChatWrites);
          const spy = vi
            .spyOn(ChatWrites, "savePart")
            .mockImplementation((part, id) =>
              part.type === "data-contextRollover"
                ? new ResultAsync(
                    line().then(async (said) => {
                      seen.atRollover = said;
                      return await savePart(part, id);
                    }),
                  )
                : savePart(part, id),
            );
          try {
            await prepareWith(async () => {
              seen.whileAsked = await line();
              return { summary: "The user asked a first question.", usage: {} };
            });
          } finally {
            spy.mockRestore();
          }

          expect(await storedBoundary()).toBeDefined();
          expect(seen).toEqual({
            atRollover: SUMMARIZING_LINE,
            whileAsked: SUMMARIZING_LINE,
          });
          expect(await line()).toBeUndefined();
          // Never written: the session's records have no trace of it.
          expect(
            (await ChatReads.transcript({ chatId, sessionId }))
              ._unsafeUnwrap()
              .flatMap((message) => message.parts)
              .some((part) => part.type === "data-summarizing"),
          ).toBe(false);
        });

        it.each([
          ["no summary comes back", () => Promise.resolve(undefined)],
          [
            "the summary request fails",
            () => Promise.reject(new Error("Provider down")),
          ],
        ])("goes when %s", async (_, summarize) => {
          await fillToTheStep();

          await prepareWith(summarize).catch(() => undefined);

          expect(await storedBoundary()).toBeUndefined();
          expect(await line()).toBeUndefined();
        });
      });

      it("waits four model turns before asking again after a summary came to nothing", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const summarize = vi.fn(() => Promise.resolve(undefined));

        await prepareWith(summarize);
        await save(assistantMessageWithUsage("turn 4", 900));
        await prepareWith(summarize);
        expect(summarize).toHaveBeenCalledOnce();

        for (let index = 5; index < 8; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await prepareWith(summarize);
        expect(summarize).toHaveBeenCalledTimes(2);
      });

      // A Stop while the summary is written aborts it; that is no failed
      // summary, so the next turn asks for one again.
      it("asks again on the next turn after a Stop during the summary", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const stop = new AbortController();
        const summarize = vi.fn(() => {
          stop.abort();
          return Promise.resolve(undefined);
        });

        await prepareModelMessages({
          agent,
          chatId,
          model: steppedModel,
          services,
          sessionId,
          signal: stop.signal,
          summarize,
        });
        await save(assistantMessageWithUsage("turn 4", 900));
        await prepareWith(summarize);

        expect(summarize).toHaveBeenCalledTimes(2);
      });

      // The wait counts turns in the window the summary failed in; a window
      // the session rolled over into since starts its count again.
      it("asks again in a new window once it has four model turns, after a rollover with no summary", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 8; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        const summarize = vi.fn(() => Promise.resolve(undefined));
        await prepareWith(summarize, windowedModel);
        expect(summarize).toHaveBeenCalledOnce();

        // Past the window: rolled over by measure, with no summary asked.
        await save(assistantMessageWithUsage("turn 8", 2000));
        await prepareWith(summarize, windowedModel);
        expect(await storedBoundary()).toBeDefined();
        expect(summarize).toHaveBeenCalledOnce();

        await save(userMessage("Second question"));
        for (let index = 9; index < 13; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await prepareWith(summarize, windowedModel);
        expect(summarize).toHaveBeenCalledTimes(2);
      });

      it("asks for nothing below 85% of the step", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 800));
        }
        const summarize = vi.fn(() => Promise.resolve(undefined));

        await prepareWith(summarize);

        expect(summarize).not.toHaveBeenCalled();
      });
    });

    it("tells the model of checklist ticks once, on the user's next message", async () => {
      const reply = assistantMessageWithUsage("- [ ] Book the venue", 100);
      await save(userMessage("Plan the party"));
      await save(reply);
      const [replyText] = reply.parts;
      if (!replyText) {
        throw new Error("The reply has no text part");
      }
      await ChatWrites.tick(chatId, sessionId, {
        checked: true,
        item: "Book the venue",
        part: replyText.metadata.id,
        written: false,
      });
      await save(userMessage("What next?"));

      const told = (texts: string[]) =>
        texts.filter((text) => text.includes("In the checklists"));
      expect(told(modelTexts(await prepare(smallWindowModel)))).toHaveLength(1);
      // Told once: the next message, with nothing ticked since, says nothing.
      await save(assistantMessageWithUsage("Order the cake.", 100));
      await save(userMessage("Done"));
      expect(told(modelTexts(await prepare(smallWindowModel)))).toHaveLength(1);
    });

    describe("a model switch", () => {
      // Roomy enough that the small model's whole usable window is noise in it,
      // so what these tests turn on is which window is being read rather than
      // where a threshold happens to fall.
      const roomyModel = createMockAIGatewayModel({
        canonicalId: "roomy-model-id",
        contextLength: 100_000,
      });

      /** The same turn, as the model that ran before the switch reported it. */
      function fromAnotherModel(
        message: SessionMessage.AssistantWithParts,
      ): SessionMessage.AssistantWithParts {
        return {
          ...message,
          metadata: { ...message.metadata, modelId: "roomy-model-id" },
        };
      }

      /** A conversation the previous model filled, before the switch. */
      async function fillPastOnAnotherModel(turns: number) {
        await save(userMessage("First question"));
        for (let index = 0; index < turns; index++) {
          await save(
            fromAnotherModel(assistantMessageWithUsage(`turn ${index}`, 900)),
          );
        }
      }

      async function storedModelChangeParts() {
        const result = await ChatReads.transcript({ sessionId, chatId });
        return result
          ._unsafeUnwrap()
          .flatMap((message) => message.parts)
          .filter((part) => part.type === "data-modelChange");
      }

      it("records the move, with the window either side of it", async () => {
        await fillPastOnAnotherModel(4);

        await prepare(smallWindowModel);

        const parts = await storedModelChangeParts();

        expect(parts).toHaveLength(1);
        expect(parts[0]?.data).toEqual({
          from: {
            modelId: "roomy-model-id",
          },
          to: {
            contextLength: 1000,
            maker: "test",
            modelId: "mock-model-id",
            name: "Mock Model",
            provider: "instrument",
            providerId: "mock-provider-id",
            providerName: "Test Provider",
          },
        });
      });

      it("records it once, not again on every later turn", async () => {
        await fillPastOnAnotherModel(4);
        await prepare(smallWindowModel);

        await save(assistantMessageWithUsage("answered here", 100));
        await save(userMessage("and again"));
        await prepare(smallWindowModel);

        expect(await storedModelChangeParts()).toHaveLength(1);
      });

      it("records which model answered once, on the user's next turn", async () => {
        const reply = assistantMessageWithUsage("answer", 100);
        await save(userMessage("First question"));
        await save({
          ...reply,
          metadata: {
            ...reply.metadata,
            aiGatewayModel: smallWindowModel,
            modelId: smallWindowModel.canonicalId,
            modelIdServed: "maker/served",
          },
        });
        await save(userMessage("Next question"));
        await prepare(smallWindowModel);
        await prepare(smallWindowModel);

        const result = await ChatReads.transcript({ sessionId, chatId });
        expect(
          result
            ._unsafeUnwrap()
            .flatMap((message) => message.parts)
            .filter((part) => part.type === "data-modelAnswered")
            .map((part) => part.data),
        ).toEqual([{ modelId: "maker/served", providerName: "Test Provider" }]);
        expect(await storedModelChangeParts()).toEqual([]);
      });

      it("tells the model of the switch on the turn it starts answering", async () => {
        await save(userMessage("First question"));
        await save(fromAnotherModel(assistantMessageWithUsage("answer", 100)));
        await save(userMessage("Next question"));

        const told = (texts: string[]) =>
          texts.filter((text) => text.includes("switched this chat's model"));

        expect(told(modelTexts(await prepare(smallWindowModel))))
          .toMatchInlineSnapshot(`
            [
              "
            <instrument-system-note>
            The user switched this chat's model from Roomy Model Id to Mock Model, made by test, served through Test Provider (model id mock-provider-id). Replies before this came from the earlier model. From here you run on Mock Model. This replaces what you were told above about your model. You are still Instrument, the agent. Asked what model you are, name the model plainly.
            </instrument-system-note>",
            ]
          `);
        // The same bytes on the next turn, so the cached prefix holds.
        expect(told(modelTexts(await prepare(smallWindowModel)))).toHaveLength(
          1,
        );
      });

      it("records nothing for a session that never switched", async () => {
        await save(userMessage("First question"));
        await save(assistantMessageWithUsage("plenty of room", 100));

        await prepare(smallWindowModel);

        expect(await storedModelChangeParts()).toHaveLength(0);
      });

      it("does not reset on a count carried over from the model that ran before", async () => {
        await fillPastOnAnotherModel(4);

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBeUndefined();
      });

      it("resets once the model being asked has reported a count of its own", async () => {
        await fillPastOnAnotherModel(4);
        await prepare(smallWindowModel);
        await save(assistantMessageWithUsage("first turn here", 900));

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBeDefined();
      });

      it("resets on a refused request without waiting for that count", async () => {
        // Otherwise nothing ends this: a refused turn reports no usage, so the
        // next turn reads the same carried-over count, defers again, and sends
        // the same oversized request forever.
        await fillPastOnAnotherModel(4);
        await save(refusedForSize());

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBeDefined();
      });

      it("stops narrowing the history once a model has room for all of it", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await prepare(smallWindowModel);
        expect(
          modelTexts(await prepare(smallWindowModel)).some((text) =>
            text.includes("turn 0"),
          ),
        ).toBe(false);

        const messages = await prepare(roomyModel);

        expect(
          modelTexts(messages).some((text) => text.includes("turn 0")),
        ).toBe(true);
        expect(
          modelTexts(messages).some((text) =>
            text.includes("continued in a fresh window"),
          ),
        ).toBe(false);
      });

      it("leaves the boundary on disk, so returning to the small window restores it", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await prepare(smallWindowModel);
        const boundary = await storedBoundary();

        await prepare(roomyModel);

        expect(await storedBoundary()).toBe(boundary);
        expect(
          modelTexts(await prepare(smallWindowModel)).some((text) =>
            text.includes("turn 0"),
          ),
        ).toBe(false);
      });
    });

    describe("a boundary decided once for each model", () => {
      /**
       * One model, as two processes serve it: the provider connection a
       * window is reported under, and another that has heard nothing, which
       * is what a restart or another computer is to the in-memory reports.
       */
      const served = () =>
        createMockAIGatewayModel({
          canonicalId: "decided-model-id",
          contextLength: 1000,
          providerConfigId: `served-${StoreId.newSessionId()}`,
        });

      /** A session rolled over under the small window. */
      async function rolledOver() {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await prepare(smallWindowModel);
        expect(await storedBoundary()).toBeDefined();
      }

      const sendsTurn0 = (messages: ModelMessage[]) =>
        modelTexts(messages).some((text) => text.includes("turn 0"));

      async function storedWindows() {
        const result = await ChatReads.session({ chatId, sessionId });
        return result._unsafeUnwrap().rolloverWindows;
      }

      it("keeps a boundary it held after the provider reports a larger window", async () => {
        await rolledOver();
        expect(sendsTurn0(await prepare(served()))).toBe(false);

        const reporting = served();
        noteReportedContextLength(reporting, 100_000);

        expect(sendsTurn0(await prepare(reporting))).toBe(false);
        expect((await storedWindows())?.["decided-model-id"]).toEqual({
          lifted: false,
          usableTokens: 800,
        });
      });

      it("keeps a boundary it lifted once the reported window is forgotten", async () => {
        await rolledOver();
        const reporting = served();
        noteReportedContextLength(reporting, 100_000);
        expect(sendsTurn0(await prepare(reporting))).toBe(true);

        expect(sendsTurn0(await prepare(served()))).toBe(true);
        expect((await storedWindows())?.["decided-model-id"]?.lifted).toBe(
          true,
        );
      });

      it("decides nothing for a model whose window is unknown, holding the boundary", async () => {
        await rolledOver();

        const unknown = createMockAIGatewayModel({
          canonicalId: "unknown-window-model-id",
        });

        expect(sendsTurn0(await prepare(unknown))).toBe(false);
        expect(
          (await storedWindows())?.["unknown-window-model-id"],
        ).toBeUndefined();
      });

      // A lifted history that outgrows the window is refused like any other
      // request, and the refusal rolls the session over again, under a new
      // boundary whose only verdict is the model it was drawn for.
      it("rolls a lifted history over again when the provider refuses it for size", async () => {
        await rolledOver();
        const first = await storedBoundary();
        const reporting = served();
        noteReportedContextLength(reporting, 100_000);
        await prepare(reporting);
        // It answers once in the lifted window, then is refused.
        await save(assistantMessageWithUsage("answered lifted", 50_000));
        await save(refusedForSize());

        await prepare(reporting);

        expect(await storedBoundary()).not.toBe(first);
        expect(await storedWindows()).toEqual({
          "decided-model-id": { lifted: false, usableTokens: 80_000 },
        });
      });
    });

    describe("a request the provider refused for size", () => {
      it("resets a session whose window the provider never reported", async () => {
        // Budgeting is off for this model and cannot be turned on, so the
        // refusal is the only evidence of a ceiling the session will ever get.
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 900));
        }
        await save(refusedForSize());

        await prepare(anthropicModel);

        expect(await storedBoundary()).toBeDefined();
      });

      it("resets a session the arithmetic reads as having room to spare", async () => {
        // The advertised window was wrong, or something outside the transcript
        // took the room. Either way the provider outranks the arithmetic.
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 10));
        }
        await save(refusedForSize());

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBeDefined();
      });

      it("leaves a session alone when the turn before it succeeded", async () => {
        await save(userMessage("First question"));
        for (let index = 0; index < 4; index++) {
          await save(assistantMessageWithUsage(`turn ${index}`, 10));
        }

        await prepare(smallWindowModel);

        expect(await storedBoundary()).toBeUndefined();
      });
    });
  });
});
