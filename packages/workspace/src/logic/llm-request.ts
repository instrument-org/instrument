import type { ModelMessage, TextStreamPart, ToolSet } from "ai";
import { err } from "neverthrow";
import { omit } from "radashi";

import { heldAfterWake } from "../lib/chat/wake-hold";
import {
  activityTelemetry,
  connectionFor,
  turnPurpose,
} from "../lib/activity/record";
import type { ActorRef, AnyMachineSnapshot } from "xstate";

import {
  type AIGatewayModel,
  CLAUDE_WEB_SEARCH_TOOL_NAME,
  ClaudeWebSearchResultSchema,
  fetchAISDKModel,
  findCachedModelByProviderId,
  namesSameModel,
} from "@instrument-org/ai-gateway";
import {
  APICallError,
  InvalidToolInputError,
  LoadAPIKeyError,
  NoSuchToolError,
  parsePartialJson,
  streamText,
} from "ai";
import { fromPromise } from "xstate";

import { type AnyAgent } from "../agents/types";
import {
  classifyProviderError,
  refusesImageInput,
} from "../lib/classify-provider-error";
import { fetchWithActivity } from "../lib/fetch-activity";
import { readRetryHeaders } from "../lib/provider-retry";
import {
  REPLY_CONTENT_PART_TYPES,
  unfinishedReply,
} from "../lib/unfinished-reply";
import { describeErrorCause } from "../lib/describe-error-cause";
import { extraUsageOf, planUsageOf } from "../lib/extra-usage";
import { getCurrentDate } from "../lib/get-current-date";
import { onLeftHostedLine } from "../lib/hosted-line";
import { savedReplyFile } from "../lib/reply-files";
import { isStorageFullError } from "../lib/is-storage-full-error";
import { writingChatRecords } from "../lib/records/chat-records";
import { isToolPart } from "../lib/is-tool-part";
import { DEFAULT_MAX_OUTPUT_TOKENS } from "../lib/llm-token-limits";
import {
  prepareModelMessages,
  requestNote,
  requestNotesIn,
} from "../lib/prepare-model-messages";
import { blamedMedia, carriesImage } from "../lib/refused-media";
import { summarizeBeforePriceStep } from "../lib/price-step-summary";
import { shellCommandFromToolName } from "../lib/repair-shell-command-tool-call";
import { repairArgumentKinds } from "../lib/repair-tool-argument-kinds";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import { turnNoteFor } from "../lib/turn-note";
import { turnRequest } from "../lib/turn-request";
import { getWorkspaceConfig } from "../lib/workspace-config";
import { getWorkspaceServerURL } from "../logic/server/url";
import { SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { TOOL_NAMES, ToolNameSchema } from "../tools/name";
import { StreamDegeneration } from "./stream-degeneration";

// A call's input arrives as fragments of JSON, and each one is parsed over
// the whole text so far for the window to draw the call as it is typed, so
// parsing on every fragment makes the work quadratic in the input's size.
// The parse is coalesced instead: it runs on the call's first fragment and
// after that only when this much time has passed or this much text has
// arrived since the last one, whichever comes first.
const INPUT_PARSE_INTERVAL_MS = 100;
const INPUT_PARSE_MAX_UNPARSED_CHARS = 4096;

interface LLMRequestInput {
  agent: AnyAgent;
  model: AIGatewayModel.Type;
  self: ActorRef<AnyMachineSnapshot, { type: "llmRequest.chunkReceived" }>;
  sessionId: StoreId.Session;
  stepCount: number;
  /**
   * Aborts the request while its caller waits for it to return: what it was
   * holding is written on the way out, which stopping the actor would leave
   * running after the caller has moved on. Aborted with why, an
   * `AbortReason`; an abort that says nothing reads as `unknown`.
   */
  stop?: AbortSignal;
  chatId: ChatId;
}

/**
 * A signal that aborts when `source` does, with an `AbortError` whatever
 * `source` was aborted with. The AI SDK takes an abort for one only by that
 * name: a stop's own reason (`"chat"`, `"manual"`) reached it as the reason
 * the response's body failed, so a task its chat stopped mid-reply surfaced
 * as "Failed to process successful response". Why the request stopped is
 * read from `stop` itself.
 */
function abortedAsAbortError(source: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const abort = () => {
    controller.abort(new DOMException("The request was stopped", "AbortError"));
  };
  if (source.aborted) {
    abort();
  } else {
    source.addEventListener("abort", abort, { once: true });
  }
  return controller.signal;
}

export const llmRequestLogic = fromPromise<
  {
    message: SessionMessage.Assistant;
    parts: SessionMessagePart.Type[];
    /** The stored messages the request was built from. */
    read?: ReadonlySet<StoreId.Message>;
  },
  LLMRequestInput
>(async ({ input, signal: actorSignal }) => {
  const { stop } = input;
  const signal = abortedAsAbortError(
    stop ? AbortSignal.any([actorSignal, stop]) : actorSignal,
  );
  const abortReason = () =>
    SessionMessage.AbortReasonSchema.catch("unknown").parse(
      stop?.aborted ? stop.reason : undefined,
    );
  await heldAfterWake(signal);

  // The first write that failed for lack of disk space. Once set, every later
  // write would fail the same way, so part saves stop, the stream loop ends
  // the request with a `disk-full` error, and the condition is reported once
  // rather than once per streaming save.
  let storageFullError: Error | undefined;

  const reportStorageError = (error: unknown) => {
    if (isStorageFullError(error)) {
      if (storageFullError !== undefined) {
        return;
      }
      storageFullError = error;
    }
    getWorkspaceConfig().captureException(error, {
      area: "llm-request",
      chatId: input.chatId,
      sessionId: input.sessionId,
    });
  };

  const writes = {
    saveMessage: (message: SessionMessage.Type) =>
      ChatWrites.saveMessage(message, input.chatId).match(
        (saved) => saved,
        (error) => {
          reportStorageError(error);
          return undefined;
        },
      ),
    /** Saves the part, and says whether it was saved. */
    savePart: async (part: SessionMessagePart.Type) => {
      if (storageFullError !== undefined) {
        return false;
      }
      const saved = await ChatWrites.savePart(part, input.chatId);
      if (saved.isErr()) {
        reportStorageError(saved.error);
        return false;
      }
      return true;
    },
    /**
     * A part only a developer reads: a save that fails is reported like any
     * other and stops there, so it neither fails a request nor stands in for
     * the error it records. Says whether it was saved, since a request note
     * that was not goes unsent.
     */
    saveDeveloperNote: async (part: SessionMessagePart.Type) => {
      try {
        return await writes.savePart(part);
      } catch (error) {
        reportStorageError(error);
        return false;
      }
    },
  };

  // Where a call's input stands between parses, keyed by part id, so the
  // fragments that have arrived since the last one are known. The clock is
  // performance.now rather than getCurrentDate because the cadence should
  // follow real elapsed time, not the mockable timestamp source.
  const pendingInputParses = new Map<
    string,
    { lastParsedAtMs?: number; unparsedChars: number }
  >();

  // Whether a call's input is parsed again for this fragment: on the first
  // one, and after that on the cadence above.
  const inputParseDue = (partId: string, deltaLength: number) => {
    let entry = pendingInputParses.get(partId);
    if (!entry) {
      entry = { unparsedChars: 0 };
      pendingInputParses.set(partId, entry);
    }
    entry.unparsedChars += deltaLength;
    const nowMs = performance.now();
    if (
      entry.lastParsedAtMs !== undefined &&
      nowMs - entry.lastParsedAtMs < INPUT_PARSE_INTERVAL_MS &&
      entry.unparsedChars < INPUT_PARSE_MAX_UNPARSED_CHARS
    ) {
      return false;
    }
    entry.lastParsedAtMs = nowMs;
    entry.unparsedChars = 0;
    return true;
  };

  // The reply as the window reads it while it streams, which the turn holds
  // and lets go of when it ends.
  const live = writingChatRecords()?.live(input.chatId, input.sessionId);

  const providerId = input.model.params.provider;
  const modelId = input.model.canonicalId;
  const { reasoning } = input.model;
  const assistantMessage: SessionMessage.Assistant = {
    id: StoreId.newMessageId(),
    metadata: {
      // Without the sentences on its thinking levels, which only the model
      // picker shows. The levels stay: a call made beside the finished reply
      // (`next-message.ts`, `work-summary.ts`) reads how to ask from them.
      aiGatewayModel: {
        ...input.model,
        ...(reasoning && { reasoning: omit(reasoning, ["descriptions"]) }),
      },
      createdAt: getCurrentDate(),
      finishReason: "unknown",
      modelId,
      providerId,
      sessionId: input.sessionId,
    },
    role: "assistant",
  };

  // Stamped when the request goes out, so a turn that ends by abort or error
  // can still report the time it spent generating. Absent until then: a turn
  // stopped before its request left spent none.
  let requestStartedAtMs: number | undefined;

  function msSinceRequestStart() {
    return requestStartedAtMs === undefined
      ? undefined
      : getCurrentDate().getTime() - requestStartedAtMs;
  }

  function saveAbortMessage() {
    assistantMessage.metadata.error = abortedError("Aborted", abortReason());
    assistantMessage.metadata.finishedAt = getCurrentDate();
    assistantMessage.metadata.finishReason = "aborted";
    assistantMessage.metadata.msToFinish ??= msSinceRequestStart();
    void writes.saveMessage(assistantMessage);
  }

  async function getCurrentParts() {
    const readBack = await ChatReads.transcript({
      chatId: input.chatId,
      only: new Set([assistantMessage.id]),
      sessionId: input.sessionId,
    });
    if (readBack.isErr()) {
      getWorkspaceConfig().captureException(readBack.error, {
        area: "llm-request",
        chatId: input.chatId,
        sessionId: input.sessionId,
      });
    }
    return readBack.isOk()
      ? (readBack.value.find(({ id }) => id === assistantMessage.id)?.parts ??
          [])
      : [];
  }

  const agentTools = await input.agent.getTools();

  const tools: ToolSet = {};
  for (const tool of agentTools) {
    tools[tool.name as string] = await tool.aiSDKTool({
      model: input.model,
      chatId: input.chatId,
    });
  }

  let read: ReadonlySet<StoreId.Message> | undefined;

  // A request that cannot be built fails the same way thrown or answered.
  const messagesResult = await prepareModelMessages({
    agent: input.agent,
    model: input.model,
    // Messages are ordered by id, so the reply takes its own as the history is
    // read: after every message it answers, and before any that arrives later.
    // One minted earlier would leave a message sent while a summary was
    // written standing after the reply that answered it.
    onRead: (ids) => {
      read = ids;
      assistantMessage.id = StoreId.newMessageId();
    },
    sessionId: input.sessionId,
    signal,
    chatId: input.chatId,
    // Asked with what the turn's own request is sent with, so the summary
    // reads the request's prefix from the provider's cache.
    summarize: async (messages) => {
      const workspaceConfig = getWorkspaceConfig();
      const fetched = await fetchAISDKModel({
        captureException: workspaceConfig.captureException,
        configs: workspaceConfig.getAIProviderConfigs(),
        modelCache: workspaceConfig.modelCache,
        modelRoutes: workspaceConfig.modelRoutes,
        modelURI: input.model.uri,
        workspaceServerURL: getWorkspaceServerURL(),
      });
      if (!fetched.ok) {
        return undefined;
      }
      const request = await turnRequest({
        aiSDKModel: fetched.value,
        aside: true,
        chatId: input.chatId,
        model: input.model,
        sessionId: input.sessionId,
        tools,
      });
      return summarizeBeforePriceStep({
        headers: request.headers,
        messages,
        model: fetched.value,
        providerOptions: request.providerOptions,
        signal,
        activity: {
          connection: connectionFor(
            workspaceConfig.getAIProviderConfigs(),
            input.model.params.providerConfigId,
          ),
          chatId: input.chatId,
          sessionId: input.sessionId,
        },
        tools: request.tools,
      });
    },
  }).catch((error: unknown) => err<ModelMessage[], unknown>(error));

  // Ended as a reply that failed, so the chat shows the error with a way to
  // try again or report it, and the next request leaves the reply out.
  if (messagesResult.isErr()) {
    const failure = messagesResult.error;
    const error = `Error preparing model messages: ${failure instanceof Error ? failure.message : JSON.stringify(failure)}`;
    getWorkspaceConfig().captureException(failure, {
      area: "llm-request",
      chatId: input.chatId,
      sessionId: input.sessionId,
    });
    assistantMessage.metadata.error = {
      cause: describeErrorCause(failure),
      kind: "unknown",
      message: error,
    };
    assistantMessage.metadata.finishedAt = getCurrentDate();
    await writes.saveMessage(assistantMessage);
    await writes.saveDeveloperNote({
      data: { error },
      metadata: {
        createdAt: getCurrentDate(),
        id: StoreId.newPartId(),
        messageId: assistantMessage.id,
        sessionId: input.sessionId,
      },
      type: "data-requestFailure",
    });
    return { message: assistantMessage, parts: [] };
  }

  // Read before this step's message is stored, so the turn it describes is
  // the steps already taken. See `lib/turn-note.ts`.
  const turnNote = await turnNoteFor({
    sessionId: input.sessionId,
    chatId: input.chatId,
  });
  if (turnNote !== undefined) {
    // After everything stored, and said again just before the reply on every
    // later request.
    messagesResult.value.push(requestNote(turnNote.kind, turnNote.text));
  }

  if (signal.aborted) {
    saveAbortMessage();
    return { message: assistantMessage, parts: await getCurrentParts() };
  }

  await writes.saveMessage(assistantMessage);
  live?.setMessage(assistantMessage);

  // The notes this request adds after everything stored, kept on the reply
  // it produces: a hidden part a developer reads, and which every later
  // request says again just before this reply. A note that could not be
  // saved is left out of this request too: no later one could say it again,
  // and the prefix this reply's thinking is signed over would differ from
  // theirs.
  for (const message of messagesResult.value.slice()) {
    for (const data of requestNotesIn([message])) {
      const saved = await writes.saveDeveloperNote({
        data,
        metadata: {
          createdAt: getCurrentDate(),
          id: StoreId.newPartId(),
          messageId: assistantMessage.id,
          sessionId: input.sessionId,
        },
        type: "data-requestNote",
      });
      if (!saved) {
        messagesResult.value.splice(messagesResult.value.indexOf(message), 1);
      }
    }
  }

  const abortListener = () => {
    saveAbortMessage();
  };
  const isSignalAborted = () => signal.aborted;

  signal.addEventListener("abort", abortListener);

  let currentTextPart: SessionMessagePart.TextPart | undefined;
  // xAI keeps one text block open across the searches it runs itself, and
  // closes every block only when the step finishes. Words before a search and
  // after it are separate paragraphs the model wrote, streamed back to back
  // with nothing between them, so a search ends the text part and the words
  // after it start another. A picture the model draws does the same.
  let isTextCut = false;
  const startTextPart = (
    providerMetadata: SessionMessagePart.TextPart["providerMetadata"],
  ): SessionMessagePart.TextPart => ({
    metadata: {
      createdAt: getCurrentDate(),
      id: StoreId.newPartId(),
      messageId: assistantMessage.id,
      sessionId: input.sessionId,
    },
    ...(providerMetadata !== undefined && { providerMetadata }),
    state: "streaming",
    text: "",
    type: "text",
  });
  const endTextPart = async (
    providerMetadata?: SessionMessagePart.TextPart["providerMetadata"],
  ) => {
    if (currentTextPart && currentTextPart.text.length > 0) {
      const updatedPart: SessionMessagePart.TextPart = {
        ...currentTextPart,
        metadata: {
          ...currentTextPart.metadata,
          endedAt: getCurrentDate(),
        },
        ...(providerMetadata !== undefined && { providerMetadata }),
        state: "done",
        text: currentTextPart.text.trimEnd(),
      };
      await writes.savePart(updatedPart);
    }
    currentTextPart = undefined;
  };
  /** What each file the model sent is shown as, so one sent again is not shown twice. */
  const shownFiles = new Set<string>();
  const reasoningMap: Record<string, SessionMessagePart.ReasoningPart> = {};
  let msToFirstChunk: number | undefined;
  let msToFinish: number | undefined;

  // A provider that closes a reasoning block when text starts can still leave
  // it open on a turn that goes straight from reasoning to a tool call, and
  // only end it when the whole step finishes. That leaves the part streaming
  // for the rest of the step and measures its duration against the step rather
  // than the thinking. The first part that supersedes it is where it actually
  // ended, so close it there.
  const endSupersededReasoning = async () => {
    for (const [id, reasoningPart] of Object.entries(reasoningMap)) {
      if (reasoningPart.state !== "streaming") {
        continue;
      }
      const updatedPart: SessionMessagePart.ReasoningPart = {
        ...reasoningPart,
        metadata: {
          ...reasoningPart.metadata,
          endedAt: getCurrentDate(),
        },
        state: "done",
        text: reasoningPart.text.trimEnd(),
      };
      reasoningMap[id] = updatedPart;
      await writes.savePart(updatedPart);
    }
  };

  if (isSignalAborted()) {
    saveAbortMessage();
    await live?.clear(assistantMessage.id);
    return { message: assistantMessage, parts: await getCurrentParts() };
  }

  const toolCalls: Record<string, SessionMessagePart.ToolPart> = {};
  /** The words each `send_to_user` call sends, by the call's part. */
  const sentTextParts = new Map<StoreId.Part, SessionMessagePart.TextPart>();
  /**
   * Shows what a `send_to_user` call says as words of the reply, as the call
   * is written. The part is made with the first of them, so it stands where
   * the call does among the step's others.
   */
  const saveSentText = async (call: SessionMessagePart.ToolPart) => {
    if (call.type !== "tool-send_to_user") {
      return;
    }
    const text = call.input?.message;
    // Partial input can hold any value the model has half written.
    if (typeof text !== "string" || text.trim() === "") {
      return;
    }
    const started =
      sentTextParts.get(call.metadata.id) ?? startTextPart(undefined);
    const isDone = call.state !== "input-streaming";
    const sent: SessionMessagePart.TextPart = {
      ...started,
      metadata: {
        ...started.metadata,
        ...(isDone && { endedAt: getCurrentDate() }),
        sentBy: call.metadata.id,
      },
      state: isDone ? "done" : "streaming",
      text: isDone ? text.trimEnd() : text,
    };
    sentTextParts.set(call.metadata.id, sent);
    await writes.savePart(sent);
  };
  // xAI names each page its hosted search read once as the search ends and
  // again as the answer cites it; the message keeps one source per page.
  const sourceURLs = new Set<string>();
  // Why each invalid tool call was rejected, read back when its `tool-error`
  // arrives: that part carries only the SDK's rendering of this error.
  const invalidToolCallErrors = new Map<string, unknown>();
  const toolCallInputText: Record<string, string> = {};
  // A model that falls into a loop streams it inside one step for as long as
  // it is let, so the reply's words and its thinking are each watched for
  // one, and a loop ends the request through `repetitionStop`. A tool call's
  // input is not watched: a file written through one can be as repetitive as
  // a loop on purpose, and the output limit bounds it.
  const textRepetition = new StreamDegeneration();
  const reasoningRepetition = new StreamDegeneration();
  const repetitionStop = new AbortController();
  // Reasoning with no words has nothing to compress, so a step that opens
  // part after part of it is stopped by their count instead, until the step
  // says something or calls a tool (`WORDLESS_REASONING_PARTS_MAX`).
  let reasoningPartsOpened = 0;
  const reasoningPartsWithWords = new Set<string>();
  let saidOrCalled = false;

  // The chunk timeout measures a provider's silence, so it starts over as the
  // request leaves the app's own line and is sent.
  using _leftLine = onLeftHostedLine(input.sessionId, () => {
    input.self.send({ type: "llmRequest.chunkReceived" });
  });

  try {
    // Fetch AI SDK model at the last moment before making the LLM request
    const workspaceConfig = getWorkspaceConfig();
    const aiSDKModelResult = await fetchAISDKModel({
      captureException: workspaceConfig.captureException,
      configs: workspaceConfig.getAIProviderConfigs(),
      // Bytes arriving start the chunk timeout over, so a request a provider
      // holds in its queue, sending only keep-alive comments, is not aborted
      // as one that went quiet.
      fetch: fetchWithActivity(() => {
        input.self.send({ type: "llmRequest.chunkReceived" });
      }),
      modelCache: workspaceConfig.modelCache,
      modelRoutes: workspaceConfig.modelRoutes,
      modelURI: input.model.uri,
      workspaceServerURL: getWorkspaceServerURL(),
    });

    if (!aiSDKModelResult.ok) {
      throw new Error(
        `Failed to fetch AI SDK model: ${aiSDKModelResult.error.message}`,
        { cause: aiSDKModelResult.error },
      );
    }

    const aiSDKModel = aiSDKModelResult.value;

    const request = await turnRequest({
      aiSDKModel,
      chatId: input.chatId,
      model: input.model,
      sessionId: input.sessionId,
      tools,
    });
    const nativeCallIds = new Set<string>();

    requestStartedAtMs = getCurrentDate().getTime();
    const result = streamText({
      abortSignal: AbortSignal.any([signal, repetitionStop.signal]),
      // Persisted system context rides in the message list, not only at the top.
      allowSystemInMessages: true,
      // A shell command called as though it were a tool becomes the bash call
      // the model meant. See `shellCommandFromToolName` for what that failure
      // looks like and why it is repaired here rather than prompted away.
      // An argument sent as the wrong kind of JSON value is repaired; see
      // `repairArgumentKinds`.
      repairToolCall: async ({ error, inputSchema, toolCall }) => {
        if (InvalidToolInputError.isInstance(error)) {
          const repaired = repairArgumentKinds({
            input: toolCall.input,
            schema: await inputSchema({ toolName: toolCall.toolName }),
          });
          return repaired === undefined
            ? null
            : { ...toolCall, input: repaired };
        }
        const command = shellCommandFromToolName({
          availableToolNames: Object.keys(tools),
          toolName: toolCall.toolName,
        });
        return command === undefined
          ? null
          : {
              ...toolCall,
              input: JSON.stringify({ command }),
              toolName: TOOL_NAMES.bash,
            };
      },
      headers: request.headers,
      maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
      maxRetries: 0, // Handled outside this function
      messages: messagesResult.value,
      model: aiSDKModel,
      onError: () => {
        // These are thrown and handled by the catch block
        // no-op to avoid excessive logging
      },
      providerOptions: request.providerOptions,
      telemetry: activityTelemetry({
        connection: connectionFor(
          workspaceConfig.getAIProviderConfigs(),
          input.model.params.providerConfigId,
        ),
        chatId: input.chatId,
        purpose: turnPurpose(input.chatId, input.sessionId),
        sessionId: input.sessionId,
      }),
      tools: request.tools,
    });

    let repliedWithContent = false;
    for await (const part of result.stream) {
      if (isSignalAborted() || part.type === "abort") {
        // Ensures we don't try to process any more parts
        break;
      }
      if (storageFullError !== undefined) {
        throw storageFullError;
      }
      input.self.send({ type: "llmRequest.chunkReceived" });
      if (REPLY_CONTENT_PART_TYPES.has(part.type)) {
        repliedWithContent = true;
      }
      if (
        part.type === "file" ||
        part.type === "tool-input-start" ||
        part.type === "tool-call" ||
        (part.type === "text-delta" && part.text.trim() !== "")
      ) {
        saidOrCalled = true;
      }
      if (isNativeSearchPart(part, request.ownToolNames, nativeCallIds)) {
        if (currentTextPart) {
          await endTextPart();
          isTextCut = true;
        }
        continue;
      }
      // A search Claude Code ran itself is recorded as one of ours, so it
      // shows and replays as the search it was.
      if (
        (part.type === "tool-input-start" ||
          part.type === "tool-call" ||
          part.type === "tool-result") &&
        part.providerExecuted === true &&
        part.toolName === CLAUDE_WEB_SEARCH_TOOL_NAME
      ) {
        part.toolName = TOOL_NAMES.webSearch;
      }
      if (
        part.type === "text-start" ||
        part.type === "tool-call" ||
        part.type === "tool-input-start"
      ) {
        await endSupersededReasoning();
      }
      switch (part.type) {
        case "custom": {
          // Skipped on purpose. Providers emit these only for features we do not
          // turn on (OpenAI Responses compaction, Anthropic code-execution
          // container uploads, Google Interactions processing), so there is
          // nothing to store or replay. Enabling one of those features means
          // persisting its parts, since the provider expects them back.
          break;
        }
        case "error": {
          // This blows up the whole stream for any error, but it does not have
          // to. E.g. an invalid tool call could still contain other valid tool
          // calls.
          throw part.error;
        }
        case "finish": {
          const unfinished = unfinishedReply({
            finishReason: part.finishReason,
            repliedWithContent,
            usage: part.totalUsage,
          });
          if (unfinished !== undefined) {
            throw unfinished;
          }
          msToFinish = msSinceRequestStart();
          const completionTokensPerSecond =
            part.totalUsage.outputTokens && msToFinish
              ? (part.totalUsage.outputTokens / msToFinish) * 1000
              : undefined;
          // A provider's own `raw` breakdown can run to tens of KB a step on a
          // long chat (the ChatGPT account counts every input item), and
          // nothing reads it back.
          assistantMessage.metadata.usage = omit(part.totalUsage, ["raw"]);
          assistantMessage.metadata.finishedAt = getCurrentDate();
          // `unfinishedReply` already threw for `interrupted`; the stored
          // enum leaves it out because older builds read the metadata too.
          assistantMessage.metadata.finishReason =
            part.finishReason === "interrupted" ? "other" : part.finishReason;
          assistantMessage.metadata.msToFinish = msToFinish;
          assistantMessage.metadata.msToFirstChunk = msToFirstChunk;
          assistantMessage.metadata.completionTokensPerSecond =
            completionTokensPerSecond;
          await writes.saveMessage(assistantMessage);
          break;
        }
        case "file": {
          const shown = await savedReplyFile({
            bytes: part.file.uint8Array,
            chatId: input.chatId,
            mediaType: part.file.mediaType,
          });
          if (shownFiles.has(shown)) {
            break;
          }
          shownFiles.add(shown);
          if (currentTextPart) {
            await endTextPart();
            isTextCut = true;
          }
          await endSupersededReasoning();
          await writes.savePart({
            ...startTextPart(undefined),
            state: "done",
            text: shown,
          });
          break;
        }
        case "finish-step": {
          // We only run one step, so the rest of this is covered by "finish",
          // which has no response metadata of its own to read the served model
          // from.
          //
          // Compared against the id we handed the SDK rather than stored
          // outright, because the SDK seeds this field with that same id and
          // only overwrites it if the provider reports one. An id equal to what
          // we sent therefore says nothing: it is either a provider confirming
          // our request or a provider that never mentioned the subject, and
          // Google is always the second. A difference is the only thing that
          // can only have come from the provider.
          //
          // A dated build of the model we asked for is not a difference worth
          // recording, which is what keeps a provider that resolves its own
          // aliases from reporting a substitution on every turn.
          if (!namesSameModel(aiSDKModel.modelId, part.response.modelId)) {
            assistantMessage.metadata.modelIdServed = part.response.modelId;
            assistantMessage.metadata.aiGatewayModelServed =
              findCachedModelByProviderId({
                configs: workspaceConfig.getAIProviderConfigs(),
                modelCache: workspaceConfig.modelCache,
                providerConfigId: input.model.params.providerConfigId,
                providerId: part.response.modelId,
              });
          }
          // Saved with the rest at "finish".
          const extraUsage = extraUsageOf(part.providerMetadata);
          if (extraUsage) {
            assistantMessage.metadata.extraUsage = extraUsage;
          }
          assistantMessage.metadata.planUsage = planUsageOf(
            part.providerMetadata,
          );
          break;
        }
        case "ping": {
          // Sent only when a provider is asked for keep-alives, which no
          // request here does.
          break;
        }
        case "raw": {
          throw new Error(`Unexpected raw part: ${JSON.stringify(part)}`);
        }
        case "reasoning-delta": {
          const reasoningPart = reasoningMap[part.id];
          if (reasoningPart) {
            reasoningPart.text += part.text;
            if (part.providerMetadata !== undefined) {
              reasoningPart.providerMetadata = part.providerMetadata;
            }
            // A block that keeps producing text after a later part closed it
            // was not superseded after all, so it reopens and is measured to
            // wherever it ends up ending.
            reasoningPart.state = "streaming";
            reasoningPart.metadata.endedAt = undefined;
            await writes.savePart(reasoningPart);
          }
          if (part.text.trim() !== "") {
            reasoningPartsWithWords.add(part.id);
          }
          if (reasoningRepetition.push(part.text)) {
            throw new RepetitionError();
          }
          break;
        }
        case "reasoning-end": {
          const reasoningPart = reasoningMap[part.id];
          if (reasoningPart) {
            const updatedPart: SessionMessagePart.ReasoningPart = {
              ...reasoningPart,
              metadata: {
                ...reasoningPart.metadata,
                // A superseded block already recorded where it ended; this
                // event can arrive a whole step later.
                endedAt: reasoningPart.metadata.endedAt ?? getCurrentDate(),
              },
              ...(part.providerMetadata !== undefined && {
                providerMetadata: part.providerMetadata,
              }),
              state: "done",
              text: reasoningPart.text.trimEnd(),
            };
            await writes.savePart(updatedPart);
            delete reasoningMap[part.id];
          }
          break;
        }
        case "reasoning-file": {
          // Skipped on purpose: an image a Gemini model drew while thinking. It
          // is a draft of the answer, not the answer, and the transcript has no
          // slot for it. Gemini documents the thought signatures it checks on
          // the answer parts that follow, and those are stored and replayed.
          break;
        }
        case "reasoning-start": {
          if (part.id in reasoningMap) {
            continue;
          }
          if (
            !saidOrCalled &&
            reasoningPartsOpened - reasoningPartsWithWords.size >=
              WORDLESS_REASONING_PARTS_MAX
          ) {
            throw new RepetitionError({ reasoningOnly: true });
          }
          reasoningPartsOpened++;
          const newReasoningPart: SessionMessagePart.ReasoningPart = {
            metadata: {
              createdAt: getCurrentDate(),
              id: StoreId.newPartId(),
              messageId: assistantMessage.id,
              sessionId: input.sessionId,
            },
            ...(part.providerMetadata !== undefined && {
              providerMetadata: part.providerMetadata,
            }),
            state: "streaming",
            text: "",
            type: "reasoning",
          };
          reasoningMap[part.id] = newReasoningPart;
          await writes.savePart(newReasoningPart);
          break;
        }

        case "source": {
          if (part.sourceType === "url") {
            if (sourceURLs.has(part.url)) {
              break;
            }
            sourceURLs.add(part.url);
            await writes.savePart({
              metadata: {
                createdAt: getCurrentDate(),
                id: StoreId.newPartId(),
                messageId: assistantMessage.id,
                sessionId: input.sessionId,
              },
              sourceId: part.id,
              title: part.title,
              type: "source-url",
              url: part.url,
            });
          } else {
            await writes.savePart({
              filename: part.filename,
              mediaType: part.mediaType,
              metadata: {
                createdAt: getCurrentDate(),
                id: StoreId.newPartId(),
                messageId: assistantMessage.id,
                sessionId: input.sessionId,
              },
              sourceId: part.id,
              title: part.title,
              type: "source-document",
            });
          }
          break;
        }
        case "start": {
          await writes.savePart({
            metadata: {
              createdAt: getCurrentDate(),
              id: StoreId.newPartId(),
              messageId: assistantMessage.id,
              sessionId: input.sessionId,
              stepCount: input.stepCount,
            },
            type: "step-start",
          });
          break;
        }
        case "start-step": {
          // We only run one step, so this is covered by "start"
          msToFirstChunk ??= msSinceRequestStart();
          break;
        }
        case "text-delta": {
          if (!currentTextPart && isTextCut) {
            currentTextPart = startTextPart(part.providerMetadata);
            isTextCut = false;
          }
          if (currentTextPart) {
            const textPart = currentTextPart;
            textPart.text += part.text;
            if (part.providerMetadata !== undefined) {
              textPart.providerMetadata = part.providerMetadata;
            }
            await writes.savePart(textPart);
          }
          if (textRepetition.push(part.text)) {
            throw new RepetitionError();
          }
          break;
        }
        case "text-end": {
          await endTextPart(part.providerMetadata);
          isTextCut = false;
          break;
        }
        case "text-start": {
          currentTextPart = startTextPart(part.providerMetadata);
          isTextCut = false;
          break;
        }
        case "steering-message": {
          getWorkspaceConfig().captureException(
            new Error("Unexpected steering message"),
            {
              area: "llm-request",
              chatId: input.chatId,
              data: { part },
              sessionId: input.sessionId,
            },
          );
          break;
        }
        case "tool-approval-response": {
          getWorkspaceConfig().captureException(
            new Error("Unexpected tool approval response"),
            {
              area: "llm-request",
              chatId: input.chatId,
              data: { part },
              sessionId: input.sessionId,
            },
          );
          break;
        }
        case "tool-call": {
          if (part.invalid) {
            invalidToolCallErrors.set(part.toolCallId, part.error);
          }
          const existingPart = toolCalls[part.toolCallId];
          if (existingPart?.state === "input-streaming") {
            // The part was typed by the name the model streamed, and
            // `repairToolCall` may have since routed the call to another
            // tool, which is the one that has to run.
            const toolNameResult = ToolNameSchema.safeParse(part.toolName);
            const updatedPart: SessionMessagePart.ToolPart = {
              ...existingPart,
              type: toolNameResult.success
                ? `tool-${toolNameResult.data}`
                : "tool-unavailable",
              ...(part.providerMetadata !== undefined && {
                callProviderMetadata: part.providerMetadata,
              }),
              // oxlint-disable-next-line typescript/no-unsafe-assignment -- the AI SDK types a streaming tool-call `input` as `any`
              input: part.input,
              providerExecuted: part.providerExecuted,
              state: "input-available",
            };
            toolCalls[part.toolCallId] = updatedPart;
            await writes.savePart(updatedPart);
            pendingInputParses.delete(existingPart.metadata.id);
            await saveSentText(updatedPart);
          } else if (existingPart) {
            // Unexpected state, but don't throw - just log
            getWorkspaceConfig().captureException(
              new Error("Unexpected tool call state"),
              {
                area: "llm-request",
                chatId: input.chatId,
                data: { existingPartState: existingPart.state },
                toolCallId: part.toolCallId,
                toolName: part.toolName,
              },
            );
          } else {
            // Part never created - create it now to continue functioning
            // ai-sdk-ollama@3.3.0 is the only provider that seems to do this
            const toolNameResult = ToolNameSchema.safeParse(part.toolName);
            const newPart: SessionMessagePart.ToolPart = {
              ...(part.providerMetadata !== undefined && {
                callProviderMetadata: part.providerMetadata,
              }),
              // oxlint-disable-next-line typescript/no-unsafe-assignment -- the AI SDK types a streaming tool-call `input` as `any`
              input: part.input,
              metadata: {
                createdAt: getCurrentDate(),
                id: StoreId.newPartId(),
                messageId: assistantMessage.id,
                sessionId: input.sessionId,
              },
              providerExecuted: part.providerExecuted,
              state: "input-available",
              toolCallId: StoreId.ToolCallSchema.parse(part.toolCallId),
              type: toolNameResult.success
                ? `tool-${toolNameResult.data}`
                : "tool-unavailable",
            };
            toolCalls[part.toolCallId] = newPart;
            await writes.savePart(newPart);
            await saveSentText(newPart);
          }
          break;
        }
        case "tool-error": {
          // Still happens even without execute if parameters are invalid
          const toolCall = toolCalls[part.toolCallId];
          const invalidCallError = invalidToolCallErrors.get(part.toolCallId);
          const errorText =
            invalidCallError instanceof Error
              ? bareErrorMessage(invalidCallError)
              : typeof part.error === "string"
                ? part.error
                : JSON.stringify(part.error);
          const providerMetadataProps =
            part.providerMetadata === undefined
              ? {}
              : { callProviderMetadata: part.providerMetadata };

          if (toolCall) {
            if (
              toolCall.state === "input-available" ||
              toolCall.state === "input-streaming"
            ) {
              const updatedPart: SessionMessagePart.ToolPart = {
                ...toolCall,
                errorText,
                // oxlint-disable-next-line typescript/no-unsafe-assignment -- the AI SDK types a stored tool-call `input` as `any`
                input:
                  toolCall.state === "input-streaming"
                    ? part.input
                    : toolCall.input,
                metadata: {
                  ...toolCall.metadata,
                  endedAt: getCurrentDate(),
                },
                ...providerMetadataProps,
                providerExecuted: part.providerExecuted,
                state: "output-error",
              };
              toolCalls[part.toolCallId] = updatedPart;
              await writes.savePart(updatedPart);
              pendingInputParses.delete(toolCall.metadata.id);
              continue;
            } else {
              // Unexpected state, capture exception
              getWorkspaceConfig().captureException(
                new Error("Unexpected tool error state"),
                {
                  area: "llm-request",
                  toolCallId: part.toolCallId,
                  toolName: part.toolName,
                },
              );
            }
          } else {
            await writes.savePart({
              ...providerMetadataProps,
              errorText,
              input: part.input as never,
              metadata: {
                createdAt: getCurrentDate(),
                endedAt: getCurrentDate(),
                id: StoreId.newPartId(),
                messageId: assistantMessage.id,
                sessionId: input.sessionId,
              },
              state: "output-error",
              toolCallId: part.toolCallId,
              type: "tool-unavailable",
            });
          }
          break;
        }
        case "tool-input-delta": {
          const toolCall = toolCalls[part.id];
          if (toolCall?.state === "input-streaming") {
            toolCallInputText[part.id] =
              (toolCallInputText[part.id] || "") + part.delta;
            if (inputParseDue(toolCall.metadata.id, part.delta.length)) {
              const { value: partialArgs } = await parsePartialJson(
                toolCallInputText[part.id] ?? "",
              );
              const updatedPart: SessionMessagePart.ToolPart = {
                ...toolCall,
                input: partialArgs as never,
              };
              toolCalls[part.id] = updatedPart;
              await writes.savePart(updatedPart);
              await saveSentText(updatedPart);
            }
          }
          break;
        }
        case "tool-input-end": {
          // No deltas for now
          break;
        }
        case "tool-input-start": {
          const toolNameResult = ToolNameSchema.safeParse(part.toolName);
          const newPart: SessionMessagePart.ToolPart = {
            input: undefined,
            metadata: {
              createdAt: getCurrentDate(),
              id: StoreId.newPartId(),
              messageId: assistantMessage.id,
              sessionId: input.sessionId,
            },
            providerExecuted: part.providerExecuted,
            ...(part.providerMetadata !== undefined && {
              callProviderMetadata: part.providerMetadata,
            }),
            state: "input-streaming",
            toolCallId: StoreId.ToolCallSchema.parse(part.id),
            type: toolNameResult.success
              ? `tool-${toolNameResult.data}`
              : "tool-unavailable",
          };
          toolCalls[part.id] = newPart;
          await writes.savePart(newPart);
          break;
        }
        case "tool-output-denied": {
          getWorkspaceConfig().captureException(
            new Error("Unexpected tool output denied"),
            {
              area: "llm-request",
              chatId: input.chatId,
              data: { part },
              sessionId: input.sessionId,
            },
          );
          break;
        }
        case "tool-result": {
          // Only a search Claude Code ran comes back with its result: every
          // other call is run here, and its result written where it runs.
          const toolCall = toolCalls[part.toolCallId];
          const search =
            part.providerExecuted === true &&
            toolCall?.type === `tool-${TOOL_NAMES.webSearch}`
              ? ClaudeWebSearchResultSchema.safeParse(part.output)
              : undefined;
          if (!toolCall || !search?.success) {
            throw new Error(`Unexpected tool result: ${JSON.stringify(part)}`);
          }
          const endedAt = getCurrentDate();
          const answeredPart: Extract<
            SessionMessagePart.ToolPartOutputAvailable,
            { type: `tool-${typeof TOOL_NAMES.webSearch}` }
          > = {
            ...(toolCall.callProviderMetadata !== undefined && {
              callProviderMetadata: toolCall.callProviderMetadata,
            }),
            input: { query: search.data.query },
            // Both halves arrive once the search is over, so the call is
            // dated back by the time Claude Code says it took.
            metadata: {
              ...toolCall.metadata,
              createdAt: new Date(
                endedAt.getTime() - (search.data.durationMs ?? 0),
              ),
              endedAt,
            },
            providerExecuted: true,
            toolCallId: toolCall.toolCallId,
            type: `tool-${TOOL_NAMES.webSearch}`,
            output: {
              results: {
                kind: "summary",
                sources: search.data.sources,
                text: search.data.summary,
              },
              state: "success",
            },
            state: "output-available",
          };
          toolCalls[part.toolCallId] = answeredPart;
          await writes.savePart(answeredPart);
          break;
        }
        case "tool-approval-request": {
          getWorkspaceConfig().captureException(
            new Error("Unexpected tool approval request"),
            {
              area: "llm-request",
              chatId: input.chatId,
              data: { part },
              sessionId: input.sessionId,
            },
          );
          break;
        }
        default: {
          const _exhaustiveCheck: never = part;
          throw new Error(
            `Unexpected part: ${JSON.stringify(_exhaustiveCheck)}`,
          );
        }
      }
    }
    // The stream can end on the very save that found the disk full.
    if (storageFullError !== undefined) {
      throw storageFullError;
    }
  } catch (error) {
    switch (true) {
      case error instanceof RepetitionError: {
        // Leaving the loop let go of the stream; the abort also ends the
        // request itself, so the provider stops generating.
        repetitionStop.abort();
        assistantMessage.metadata.error = {
          kind: "repetition",
          message: error.message,
          ...(error.reasoningOnly && { reasoningOnly: true }),
        };
        assistantMessage.metadata.finishReason = "error";
        break;
      }
      case isStorageFullError(error): {
        reportStorageError(error);
        assistantMessage.metadata.error = {
          kind: "disk-full",
          message: error.message,
        };
        break;
      }
      case error instanceof Error &&
        (error.name === "AbortError" || error.name === "TimeoutError"): {
        // Not sure if we hit this, I wasn't able to reproduce it. A timeout
        // thrown from below is one; an abort is ours to explain only when our
        // own signal fired.
        assistantMessage.metadata.error = abortedError(
          error.message,
          error.name === "TimeoutError"
            ? "timeout"
            : // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the request is awaited
              signal.aborted
              ? abortReason()
              : "unknown",
        );
        break;
      }
      case LoadAPIKeyError.isInstance(error): {
        // Pretty sure this is impossible, but opencode does it
        assistantMessage.metadata.error = {
          kind: "api-key",
          message: error.message,
        };
        break;
      }
      case APICallError.isInstance(error): {
        const classification = classifyProviderError(error);
        const cause = describeErrorCause(error);
        assistantMessage.metadata.error = {
          cause,
          classification: classification.kind,
          kind: "api-call",
          message: error.message,
          name: error.name,
          responseBody: error.responseBody,
          // Only a response that itself failed speaks to retrying: a 200's
          // headers were sent before a stream that dropped later, and say
          // nothing about the drop.
          ...(error.statusCode !== undefined &&
            error.statusCode >= 400 &&
            readRetryHeaders(error.responseHeaders)),
          statusCode: error.statusCode,
          url: error.url,
        };
        // A response arrived and then could not be read: a stream dropped
        // partway, or a body that would not parse. A provider's own refusal
        // carries no cause, and a request that never connected no status.
        if (error.statusCode !== undefined && cause !== undefined) {
          getWorkspaceConfig().captureException(error, {
            area: "llm-request",
            chatId: input.chatId,
            data: { classification: classification.kind },
            sessionId: input.sessionId,
          });
        }
        break;
      }
      // Should not be called now that tool-error above handles this
      case InvalidToolInputError.isInstance(error): {
        assistantMessage.metadata.error = {
          input: error.toolInput,
          kind: "invalid-tool-input",
          message: error.message,
        };
        break;
      }
      // Should not be called now that tool-error above handles this
      case NoSuchToolError.isInstance(error): {
        assistantMessage.metadata.error = {
          kind: "no-such-tool",
          message: error.message,
          toolName: error.toolName,
        };
        break;
      }
      default: {
        // A provider that fails inside a 200 stream lands here rather than in
        // the `APICallError` case above, because the request itself succeeded
        // and the failure arrived as one chunk. The classifier reads that shape
        // too, so an upstream throttle is named here instead of being reported
        // as an error nobody can identify.
        const classification = classifyProviderError(error);
        assistantMessage.metadata.error = {
          cause: describeErrorCause(error),
          classification: classification.kind,
          kind: "unknown",
          message:
            error instanceof Error ? error.message : JSON.stringify(error),
        };
        if (classification.kind === "unknown") {
          getWorkspaceConfig().captureException(error, {
            area: "llm-request",
            chatId: input.chatId,
            sessionId: input.sessionId,
          });
        }
      }
    }

    // The refused part is in the records and every later request replays it,
    // so the media this request newly carried is blamed here, and left out of
    // the next request (`lib/refused-media.ts`). Nothing to blame when it
    // newly carried no media, and the error is handled as any other. A model
    // that says it takes no images at all is sent none after this.
    if (
      refusesImageInput(error) &&
      (await carriesImage(messagesResult.value))
    ) {
      assistantMessage.metadata.refusedImageInput = true;
    } else {
      const refused = await blamedMedia({
        error,
        history: await ChatReads.history({
          chatId: input.chatId,
          sessionId: input.sessionId,
        })
          .map(({ messages }) => messages)
          .unwrapOr([]),
        messages: messagesResult.value,
        model: input.model,
      });
      if (refused.length > 0) {
        assistantMessage.metadata.refusedMedia = refused;
      }
    }

    assistantMessage.metadata.finishedAt = getCurrentDate();
    assistantMessage.metadata.msToFinish ??= msSinceRequestStart();
    await writes.saveMessage(assistantMessage);
  }

  // Remove abort listener since we've completed
  signal.removeEventListener("abort", abortListener);
  const ranOutOfRoom = assistantMessage.metadata.finishReason === "length";
  // The fragments that arrived since the last parse, so a call the turn is
  // about to let go of carries everything the model typed rather than
  // whatever the cadence last read. A call the output limit stopped in the
  // middle of is settled here rather than left arriving: nothing is coming,
  // and a result is what the next step reads.
  for (const [id, call] of Object.entries(toolCalls)) {
    if (call.state !== "input-streaming") {
      continue;
    }
    const { value: typed } = await parsePartialJson(
      toolCallInputText[id] ?? "",
    );
    await writes.savePart(
      ranOutOfRoom
        ? {
            ...call,
            errorText: CUT_OFF_CALL_TEXT,
            input: typed as never,
            metadata: { ...call.metadata, endedAt: getCurrentDate() },
            state: "output-error",
          }
        : { ...call, input: typed as never },
    );
  }
  if (ranOutOfRoom) {
    // A call the output limit cut off part way through its arguments reaches
    // the provider as malformed JSON, and the SDK's own message for that says
    // the input was invalid. The next step reads that as its own mistake and
    // rewrites arguments that were right. Say what happened instead.
    for (const part of await getCurrentParts()) {
      if (
        isToolPart(part) &&
        part.state === "output-error" &&
        invalidToolCallErrors.has(part.toolCallId)
      ) {
        await writes.savePart({ ...part, errorText: CUT_OFF_CALL_TEXT });
      }
    }
  }
  // The request is over, so what it was holding is written: every part that
  // settled is in the records already, since each write here was waited for,
  // and whatever was still arriving is written as the request left it, which
  // is how a reply cut off mid-word is still a reply the person can read.
  // Only this reply's: a request returning after its caller moved on to
  // another attempt leaves that attempt's parts arriving.
  await live?.clear(assistantMessage.id);

  const parts = await getCurrentParts();
  // Detection only, and after the turn has let go: a call still arriving at
  // this point was settled as cut off, so one that reads `input-streaming`
  // here is a leftover the turn's own ending did not cover.
  for (const part of parts) {
    if (isToolPart(part) && part.state === "input-streaming") {
      getWorkspaceConfig().captureException(
        new Error("Unhandled tool input streaming part"),
        {
          area: "llm-request",
          data: {
            assistantErrorKind: assistantMessage.metadata.error?.kind,
            inputStreamCharCount: toolCallInputText[part.toolCallId]?.length,
            partHasInput: part.input !== undefined,
            partId: part.metadata.id,
            partType: part.type,
            providerExecuted: part.providerExecuted,
          },
          messageId: assistantMessage.id,
          modelId,
          providerId,
          sessionId: input.sessionId,
          toolCallId: part.toolCallId,
        },
      );
    }
  }

  return { message: assistantMessage, parts, read };
});

/**
 * How many reasoning parts with no words a step may open before it says
 * anything or calls a tool. A ChatGPT account's GPT-6.3 Astra was seen
 * streaming about 6,400 such parts a step, around 5 KB of encrypted reasoning
 * each, for 15 minutes with nothing else. Across about 10,600 recorded steps
 * that reasoned and then replied, on every provider, none opened more than 4
 * before replying, and none more than 7 reasoning parts of any kind. A long
 * think stays one part or a few, however long it runs: reasoning text grows a
 * part, and an encrypted part grows its own content, so neither time nor
 * bytes would stop the loop without risking a long think.
 */
const WORDLESS_REASONING_PARTS_MAX = 100;

/**
 * Thrown from the stream loop when the reply has fallen into repeating
 * itself, or has opened more wordless reasoning parts than
 * `WORDLESS_REASONING_PARTS_MAX` without saying or calling anything.
 */
class RepetitionError extends Error {
  readonly reasoningOnly: boolean;

  constructor({ reasoningOnly = false }: { reasoningOnly?: boolean } = {}) {
    super(
      reasoningOnly
        ? `The reply opened ${WORDLESS_REASONING_PARTS_MAX} reasoning parts with no words and no reply, and was stopped`
        : "The reply kept repeating itself and was stopped",
    );
    this.name = "RepetitionError";
    this.reasoningOnly = reasoningOnly;
  }
}

/** What a tool call stopped part way through by the output limit answers with. */
const CUT_OFF_CALL_TEXT =
  "The output limit cut this call off before its input was complete, so it did not run. Call it again.";

/**
 * The error a reply let go of before it finished records. One the app's quit
 * stopped says the app closed, as the next launch writes on one a crash left.
 */
function abortedError(message: string, reason: SessionMessage.AbortReason) {
  return {
    ...(reason === "quit" && { appClosed: true as const }),
    kind: "aborted" as const,
    message,
    reason,
  };
}

/**
 * An error's message with every cause it embeds reduced to that cause's own
 * message. The AI SDK writes a cause into its parent's message as
 * `Name: message`, so an invalid tool call reads `AI_InvalidToolInputError:
 * Invalid input for tool read_file: AI_TypeValidationError: ...`, and this
 * text goes back to the model as the tool's result. SDK class names tell a
 * model nothing it can act on.
 */
function bareErrorMessage(error: Error): string {
  const { cause } = error;
  if (!(cause instanceof Error)) {
    return error.message;
  }
  return error.message.replace(String(cause), bareErrorMessage(cause));
}

/**
 * Whether a stream part belongs to a hosted search the provider ran inside the
 * step (`nativeSearchTools`), which is neither stored nor run here. The
 * provider marks only the call as its own, so a call is known from its first
 * part by the tool's name, and its later parts by the id that part gave.
 */
function isNativeSearchPart(
  part: TextStreamPart<ToolSet>,
  /** The tools this app runs, undefined when nothing searches natively. */
  ownToolNames: ReadonlySet<string> | undefined,
  nativeCallIds: Set<string>,
): boolean {
  if (!ownToolNames) {
    return false;
  }
  // Known by not being one of ours rather than by a list of the provider's
  // names, so a search step it adds later is skipped too.
  switch (part.type) {
    case "tool-input-start": {
      if (ownToolNames.has(part.toolName)) {
        return false;
      }
      nativeCallIds.add(part.id);
      return true;
    }
    case "tool-input-delta":
    case "tool-input-end": {
      return nativeCallIds.has(part.id);
    }
    case "tool-call": {
      // Only the provider's own calls are its searches. A call the model made
      // to a tool that does not exist goes on to be refused as one, so the
      // model hears why, though its input was skipped.
      if (!part.providerExecuted) {
        nativeCallIds.delete(part.toolCallId);
        return false;
      }
      if (!ownToolNames.has(part.toolName)) {
        nativeCallIds.add(part.toolCallId);
      }
      return nativeCallIds.has(part.toolCallId);
    }
    case "tool-error":
    case "tool-result": {
      if (part.providerExecuted && !ownToolNames.has(part.toolName)) {
        nativeCallIds.add(part.toolCallId);
      }
      return nativeCallIds.has(part.toolCallId);
    }
    default: {
      return false;
    }
  }
}
