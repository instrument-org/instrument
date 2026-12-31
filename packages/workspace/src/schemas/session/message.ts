import { AIGatewayModel } from "@instrument-org/ai-gateway/schemas";
import {
  ProviderErrorKindSchema,
  type SyntheticModelId,
} from "@instrument-org/shared";
import { renderDictatedForModel } from "@instrument-org/shared/dictated-text";
import { splitPastedText } from "@instrument-org/shared/pasted-text";
import {
  renderSkillMentionsAsText,
  skillMentionLabel,
} from "@instrument-org/shared/skill-mention";
import {
  type FileUIPart,
  type ModelMessage,
  type ToolSet,
  type UIMessage,
} from "ai";
import { dedent } from "radashi";
import { z } from "zod";

import { CHAT_FOLDER_NAMES } from "../../constants";
import { editedCardModelNote } from "../../model-text/notes/edited-card-model-text";
import { appEventModelNote } from "../../model-text/notes/app-event-model-text";
import { tabGroupModelNote } from "../../model-text/notes/group-layout-model-text";
import { permissionAnswerModelNote } from "../../model-text/notes/permission-answer-model-text";
import { projectMentionsModelNote } from "../../model-text/notes/project-model-text";
import { printAnswerModelNote } from "../../model-text/notes/print-answer-model-text";
import { questionAnswerModelNote } from "../../model-text/notes/question-answer-model-text";
import { pageTakeoverModelNote } from "../../model-text/notes/page-takeover-model-text";
import { scheduledRunModelNote } from "../../model-text/notes/scheduled-run-model-text";
import { openedByAppModelNote } from "../../model-text/notes/opened-by-app-model-text";
import { startedFromChatModelNote } from "../../model-text/notes/started-from-chat-model-text";
import { signedInModelNote } from "../../model-text/notes/signed-in-model-text";
import { videoEventModelNote } from "../../model-text/notes/video-event-model-text";
import { asksModelNote } from "../../model-text/notes/asks-model-text";
import { folderChangesModelNote } from "../../model-text/notes/folder-changes-model-text";
import { backgroundProcessesModelNote } from "../../model-text/notes/background-processes-model-text";
import { dateChangeModelNote } from "../../model-text/notes/date-change-model-text";
import { diskSpaceModelNote } from "../../model-text/notes/disk-space-model-text";
import { environmentChangeModelNote } from "../../model-text/context/environment-model-text";
import {
  scheduleStoppedModelNote,
  undoneChatsModelNote,
  undoneMemoriesModelNote,
  undoneProjectsModelNote,
  undoneBookmarksModelNote,
  undoneSettingsModelNote,
  restoredFileModelNote,
} from "../../model-text/notes/undone-changes-model-text";
import { branchedFromModelNote } from "../../model-text/notes/branched-from-model-text";
import { formatBytes } from "../../lib/format-bytes";
import { imageViewSize, PREVIEW_LIMITS } from "../../lib/image-view-size";
import { fromChatModelText } from "../../model-text/notes/from-chat-model-text";
import {
  withHandOffCalls,
  withHandOffResults,
} from "../../model-text/notes/hand-off-model-text";
import { isToolPart } from "../../lib/is-tool-part";
import { jobEventModelNote } from "../../model-text/notes/job-event-model-text";
import { maxStepsModelNote } from "../../model-text/notes/max-steps-model-text";
import { messageActionModelNote } from "../../model-text/notes/message-action-model-text";
import { stoppedPressModelNote } from "../../model-text/notes/stopped-press-model-text";
import {
  cardNewsOn,
  messageCardStates,
  type MessageCardStates,
} from "../../lib/message-card-states";
import { guideStepModelNote } from "../../model-text/notes/guide-step-model-text";
import { pickedFilesModelLine } from "../../model-text/notes/picked-files-model-text";
import { outputLimitModelNote } from "../../model-text/notes/output-limit-model-text";
import { memoryModelNote } from "../../model-text/notes/memory-model-text";
import { setupNewsModelNote } from "../../model-text/notes/setup-news-model-text";
import { adminAskOpenModelNote } from "../../model-text/notes/admin-command-model-text";
import { closedCardsModelNote } from "../../model-text/notes/closed-cards-model-text";
import { openQuestionsModelNote } from "../../model-text/notes/open-questions-model-text";
import { messageGapModelNote } from "../../model-text/notes/message-gap-model-text";
import { movedFromModelNote } from "../../model-text/notes/moved-from-model-text";
import { checklistTicksModelNote } from "../../model-text/notes/checklist-ticks-model-text";
import { neutralizeTags } from "../../model-text/notes/system-note";
import {
  modelAnsweredModelNote,
  modelChangeModelNote,
} from "../../model-text/notes/model-change-model-text";
import { skillChangesModelNote } from "../../model-text/notes/skill-changes-model-text";
import { actionsModelNote } from "../../model-text/notes/actions-model-text";
import { stateNotes } from "../../lib/state-notes";
import {
  withStoppedToolCallModelText,
  withUnansweredToolCallResult,
} from "../../model-text/notes/stopped-tool-call-model-text";
import { taskEventModelNote } from "../../model-text/notes/task-event-model-text";
import { workspaceHostPath } from "../../lib/workspace-relative-path";
import { TOOL_NAMES } from "../../tools/name";
import { EnvironmentSchema } from "../environment";
import { ToldAppsSchema, ToldDigestsSchema, ToldFoldersSchema } from "../told";
import { StoreId } from "../store-id";
import { SessionMessageDataPart } from "./message-data-part";
import { SessionMessagePart } from "./message-part";

/**
 * Said beside a user message that holds dictated words, which it shows in
 * `<dictated>` tags: they were heard rather than typed, so an odd word may be
 * one that sounds like the word meant.
 */
const DICTATED_MODEL_NOTE =
  "The words in <dictated> tags were spoken and transcribed, so a word that doesn't fit may be one that sounds like the word the user meant.";

export namespace SessionMessage {
  // -----
  // Error
  // -----
  // What the rejection was about, as opposed to `kind`, which says which shape
  // it arrived in. Only the two kinds a provider produces carry one, and it is
  // optional because messages recorded before it existed do not have it.
  const ClassificationSchema = ProviderErrorKindSchema.optional();

  /**
   * Why a request was let go: a stop someone asked for (the user's or the
   * chat's, a newer message superseding the reply, the app quitting), its
   * chunk timeout, or nothing the session could name.
   */
  export const AbortReasonSchema = z.enum([
    "chat",
    "manual",
    "quit",
    "superseded",
    "timeout",
    "unknown",
  ]);
  export type AbortReason = z.output<typeof AbortReasonSchema>;

  const ErrorSchema = z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("api-key"),
      message: z.string(),
    }),
    z.object({
      kind: z.literal("aborted"),
      message: z.string(),
      /**
       * The app closed on the reply: written by the quit that stopped it,
       * with the reason `quit`, or by the launch after a crash, with the
       * reason `unknown`.
       */
      appClosed: z.literal(true).optional(),
      /**
       * With `appClosed`, what ended the reply was a run of the workspace's
       * host process ending while the app stayed open, which the next run's
       * sweep writes. An earlier build reads `appClosed` alone, as the app
       * closing.
       */
      restarted: z.literal(true).optional(),
      /** Absent on a reply cut off before the reason was kept. */
      reason: AbortReasonSchema.optional(),
    }),
    // A write failed because the disk has no space left.
    z.object({
      kind: z.literal("disk-full"),
      message: z.string(),
    }),
    // The reply fell into repeating itself and was cut off
    // (`logic/stream-degeneration.ts`).
    z.object({
      kind: z.literal("repetition"),
      message: z.string(),
      /**
       * What repeated was reasoning with no words, part after part, before
       * the reply said anything or called a tool (`llm-request.ts`).
       */
      reasoningOnly: z.literal(true).optional(),
      /** What repeated was the turn's steps, not a reply's words (`lib/repeated-steps.ts`). */
      repeatedSteps: z.literal(true).optional(),
    }),
    z.object({
      /** The error's `cause` chain, as `describeErrorCause` says it. */
      cause: z.string().optional(),
      classification: ClassificationSchema,
      kind: z.literal("unknown"),
      message: z.string(),
      /** The turn never started: the chat has no model, or its model or the connection it is on isn't there. */
      noModel: z.literal(true).optional(),
    }),
    z.object({
      /** The error's `cause` chain, as `describeErrorCause` says it. */
      cause: z.string().optional(),
      classification: ClassificationSchema,
      kind: z.literal("api-call"),
      message: z.string(),
      name: z.string(),
      responseBody: z.string().optional(),
      /** How long the provider asked to wait before the next attempt. */
      retryAfterMs: z.number().optional(),
      /** The provider's `x-should-retry` verdict, when it sent one. */
      shouldRetry: z.boolean().optional(),
      statusCode: z.number().optional(),
      url: z.string(),
    }),
    z.object({
      input: z.string(),
      kind: z.literal("invalid-tool-input"),
      message: z.string(),
    }),
    z.object({
      kind: z.literal("no-such-tool"),
      message: z.string(),
      toolName: z.string(),
    }),
  ]);

  // -----
  // Usage
  // -----
  const OptionalNumberOrNaNSchema = z.union([z.number(), z.nan()]).optional();

  export const UsageSchema = z.object({
    inputTokenDetails: z.object({
      cacheReadTokens: OptionalNumberOrNaNSchema,
      cacheWriteTokens: OptionalNumberOrNaNSchema,
      noCacheTokens: OptionalNumberOrNaNSchema,
    }),
    inputTokens: OptionalNumberOrNaNSchema,
    outputTokenDetails: z.object({
      reasoningTokens: OptionalNumberOrNaNSchema,
      textTokens: OptionalNumberOrNaNSchema,
    }),
    outputTokens: OptionalNumberOrNaNSchema,
    totalTokens: OptionalNumberOrNaNSchema,
  });
  export type Usage = z.output<typeof UsageSchema>;

  // --------
  // Metadata
  // --------
  const BaseMetadataSchema = z.object({
    createdAt: z.date(),
    sessionId: StoreId.SessionSchema,
  });
  const ContextMetadataSchema = BaseMetadataSchema.extend({
    /**
     * The agent that wrote the baseline. A session stored before the agents
     * were one names `main` or `instrument-one`; read for display only.
     */
    agentName: z.string(),
    /**
     * The apps the baseline told a chat's model about, on the message that
     * tells them: what a later app note is measured against. Absent on a
     * task's baseline, which lists none.
     */
    apps: ToldAppsSchema.optional(),
    /**
     * Which shape of the session baseline this message holds
     * (`SESSION_CONTEXT_VERSION`), so a release that puts something new in the
     * baseline reaches sessions that already have one stored.
     *
     * Absent on a message written before the marker existed, which reads as
     * older than any shape a build names and so is rebuilt once.
     */
    contextVersion: z.number().optional(),
    /**
     * The computer the baseline told the model about, on the message that
     * tells it. What a later environment note is measured against. Absent on
     * a baseline from before it was recorded.
     */
    environment: EnvironmentSchema.optional(),
    /**
     * The folders granted in the chat that the baseline told the model it
     * reaches: what a later folder note is measured against.
     */
    folders: ToldFoldersSchema.optional(),
    realRole: z.enum(["system", "user", "assistant"]),
    /**
     * The workspace's own skills as the baseline's catalog listed them, by
     * `skill:<name>` with a fingerprint each: what later skill news is
     * measured against.
     */
    skills: ToldDigestsSchema.optional(),
  });
  const UserMetadataSchema = BaseMetadataSchema.extend({
    /**
     * The draft this message was sent from, by its id. What makes a send
     * crash-safe: the draft's folder is taken away after the message is
     * written, so a launch that finds a message naming a draft still on disk
     * finishes that send rather than sending it again.
     *
     * Absent on a message sent from no draft: a task's, a retry, a line a
     * card asked for.
     */
    fromDraft: z.string().optional(),
    /**
     * On an edited message, each message it was before, oldest first: the
     * versions the person can look back at (`earlierVersions`).
     */
    earlierVersions: z.array(StoreId.MessageSchema).optional(),
    /**
     * On each message after the first of several the person sent while the
     * agent worked and that went to it together when its turn ended, the
     * first of them: one turn answers them all (`turnsOf` draws them as one).
     * Absent on a message that went on its own.
     */
    sentWith: StoreId.MessageSchema.optional(),
    /**
     * On the notes that start a turn asked of another computer, on that
     * computer or, with Run here, on the one that asked: that ask's id, the
     * turn begun, so it runs once.
     */
    turnAsk: z.string().optional(),
  });
  const SystemMetadataSchema = BaseMetadataSchema;
  const AssistantMetadataSchema = BaseMetadataSchema.extend({
    // What a past turn ran on, kept for display. A record this build cannot
    // parse (a provider since renamed or removed) reads as unknown rather
    // than failing the read of the whole session.
    aiGatewayModel: AIGatewayModel.Schema.optional().catch(undefined),
    /**
     * The model record the served id resolves to, snapshotted here for the
     * same reason the requested model is: a name and a provider are only
     * knowable at the moment of the request. Resolved later it would be
     * whatever answers to that id then, and nothing at all once the provider it
     * came from is disconnected.
     *
     * Absent whenever `modelIdServed` is, and also when the id named a model
     * the catalog has no record of, which is ordinary for one released between
     * two refreshes. The id is still the answer in that case.
     */
    aiGatewayModelServed: AIGatewayModel.Schema.optional().catch(undefined),
    completionTokensPerSecond: z.number().optional(),
    endedAt: z.date().optional(),
    error: ErrorSchema.optional(),
    /**
     * Set on a reply the person's Claude plan served from extra usage, paid
     * past the plan's own limit, with when the plan resets (seconds since the
     * epoch) where Claude Code said. Absent on every other reply.
     */
    extraUsage: z
      .object({ planResetsAt: z.number().optional() })
      .optional()
      .catch(undefined),
    /**
     * How much of the person's Claude plan was used as of this reply, where
     * Claude Code said: `limit` is its name for the limit ("five_hour",
     * "seven_day"), and `resetsAt` is in seconds since the epoch. Absent on a
     * reply served from extra usage.
     */
    planUsage: z
      .object({
        limit: z.string(),
        percentUsed: z.number(),
        resetsAt: z.number(),
      })
      .optional()
      .catch(undefined),
    /**
     * Digests of the media this reply's refused request newly carried, which
     * the next request leaves out, and every later one once that request is
     * accepted (`lib/refused-media.ts`). Only on a reply whose error refused
     * one file, or is a 400 nothing names.
     */
    refusedMedia: z.array(z.string()).optional(),
    /**
     * Set on a reply whose request carried an image and was refused because
     * the model takes none: later requests to that model leave them out.
     */
    refusedImageInput: z.boolean().optional(),
    finishedAt: z.date().optional(),
    finishReason: z
      .enum([
        "aborted", // request was aborted
        "stop", // model generated stop sequence
        "length", // model generated maximum number of tokens
        "content-filter", // content filter violation stopped the model
        "tool-calls", // model triggered tool calls
        "error", // model stopped because of an error
        "other", // model stopped for other reasons
        "unknown", // model stopped for other reasons
        "max-steps", // stopped at the step limit an earlier build had
      ])
      // AI SDK v6 still returns undefined sometimes, e.g. with the Vercel Gateway provider
      .catch("unknown"),
    modelId: z.custom<(string & {}) | SyntheticModelId>(
      // Custom string type to allow for TypeScript auto-completion
      (v) => typeof v === "string",
    ),
    /**
     * The provider's own id for the model it served, recorded only when that
     * is a different model from the one the request named.
     *
     * Only when it differs, because the AI SDK fills its response metadata with
     * the requested id when a provider reports nothing, so an id equal to the
     * request is not evidence that anything confirmed it. Google reports
     * nothing at all and would otherwise have every turn claiming a fact we
     * were never told. Recording only the difference makes the field mean one
     * thing: the provider named a model other than the one we asked for.
     *
     * That happens two ways, and `aiGatewayModel` is what tells them apart. A
     * request for a router such as `auto` names a decision rather than a model,
     * so a different answer is the router working. A request naming a model
     * outright and getting another back is a substitution.
     *
     * Absent on a synthetic message, which no provider served, and on one
     * aborted before its first step finished.
     */
    modelIdServed: z.string().optional(),
    msToFinish: z.number().optional(),
    msToFirstChunk: z.number().optional(),
    providerId: z.string(),
    synthetic: z.boolean().optional(), // When created by the workspace
    usage: UsageSchema.optional().catch(undefined),
  });

  export const MetadataSchema = z.union([
    SystemMetadataSchema,
    UserMetadataSchema,
    AssistantMetadataSchema,
  ]);
  export type Metadata = z.output<typeof MetadataSchema>;

  // -------
  // Message
  // -------
  const SystemSchema = z.object({
    id: StoreId.MessageSchema,
    metadata: SystemMetadataSchema,
    role: z.literal("system"),
  });
  const SystemSchemaWithParts = SystemSchema.extend({
    parts: z.array(SessionMessagePart.CoercedSchema),
  });
  export type SystemWithParts = z.output<typeof SystemSchemaWithParts>;

  const AssistantSchema = z.object({
    id: StoreId.MessageSchema,
    metadata: AssistantMetadataSchema,
    role: z.literal("assistant"),
  });
  export type Assistant = z.output<typeof AssistantSchema>;
  const AssistantSchemaWithParts = AssistantSchema.extend({
    parts: z.array(SessionMessagePart.CoercedSchema),
  });
  export type AssistantWithParts = z.output<typeof AssistantSchemaWithParts>;

  export const UserSchema = z.object({
    id: StoreId.MessageSchema,
    metadata: UserMetadataSchema,
    role: z.literal("user"),
  });

  export type User = z.output<typeof UserSchema>;
  export const UserSchemaWithParts = UserSchema.extend({
    parts: z.array(SessionMessagePart.CoercedSchema),
  });
  export type UserWithParts = z.output<typeof UserSchemaWithParts>;

  export const ContextSchema = z.object({
    id: StoreId.MessageSchema,
    metadata: ContextMetadataSchema,
    role: z.literal("session-context"),
  });
  export type Context = z.output<typeof ContextSchema>;
  export const ContextSchemaWithParts = ContextSchema.extend({
    parts: z.array(SessionMessagePart.CoercedSchema),
  });
  export type ContextWithParts = z.output<typeof ContextSchemaWithParts>;

  // -----
  // Union
  // -----
  export const Schema = z.discriminatedUnion("role", [
    UserSchema,
    SystemSchema,
    AssistantSchema,
    ContextSchema,
  ]);

  export const WithPartsSchema = z.discriminatedUnion("role", [
    UserSchemaWithParts,
    SystemSchemaWithParts,
    AssistantSchemaWithParts,
    ContextSchemaWithParts,
  ]);

  export type Type = z.output<typeof Schema>;

  export type WithParts = Type & {
    parts: SessionMessagePart.Type[];
  };

  /**
   * This computer's folders, for the notes on messages written before a path
   * was kept as the shell spelled it: where the chat's record folder keeps
   * what the person sent, as the agent spells it (an upload stored as
   * `attachments/<name>` is named to the model at its full path there, since
   * the agent's shell starts in the work folder, apart from the records).
   * A message that kept its paths is rendered from them alone.
   */
  export interface ModelNoteOptions {
    attachmentsDir?: string;
    /**
     * Where the chat's message cards stand, read from the whole of its
     * records; worked out from `messages` alone where absent, which leaves out
     * a Stop only its own record says.
     */
    cardStates?: Pick<MessageCardStates, "news">;
    /**
     * Where this computer keeps the chats apart from the workspace folder,
     * as the agent spells each: `folder` is the workspace's `.instrument/chats/`,
     * which the agent is refused, and `local` the local copy it reads. A
     * kept path under `folder` (every upload's, so an earlier build's agent
     * reads it there) is named under `local`.
     */
    chatsCopy?: { folder: string; local: string };
    /**
     * Told each note as it goes onto a user turn, for a reader that shows what
     * the model read of a part. Changes nothing about the messages.
     */
    onNote?: (note: ModelNote) => void;
    /** The name of the computer that wrote each message another one wrote. */
    onOtherComputer?: ReadonlyMap<StoreId.Message, string>;
    /**
     * The attached pictures this request sends, each file's `filePath` to a
     * `data:` URL of it. One left out is named by its path alone.
     */
    pictures?: ReadonlyMap<string, string>;
    /**
     * How a host path is spelled where the agent's shell will read it,
     * which is the same path on macOS and Linux and `/c/Users/...` for
     * `C:\Users\...` on Windows.
     *
     * Passed in rather than imported: this module is shared with the
     * renderer, which has no business knowing about shells, and a file the
     * person sent is now named to the model at its own absolute path
     * rather than at a copy inside the workspace.
     */
    shellPath?: (hostPath: string) => string;
    /**
     * The workspace's root on this computer, which a file attached from
     * inside the workspace is kept relative to (`workspace:/Notes/plan.md`)
     * and is named to the model under.
     */
    workspaceRoot?: string;
  }

  /** One note a user turn carries, and the stored part it came from. */
  export interface ModelNote {
    /** The user message it went out on, which a carried note's part isn't on. */
    carriedOn: StoreId.Message;
    /** Absent only on what dictated words add, which no part stands for. */
    part?: SessionMessagePart.DataPart;
    text: string;
  }

  export async function toModelMessages(
    messages: WithParts[],
    tools: ToolSet,
    options: ModelNoteOptions = {},
  ): Promise<ModelMessage[]> {
    // A task reads the chat's step that started it with that step's calls
    // answered for it, whatever they returned to the chat.
    const handOff = withHandOffCalls(messages);
    const uiMessages = toUIMessages(
      handOff.messages.map((message) => ({
        ...message,
        parts: message.parts.filter((part) => part.type !== "data-requestNote"),
      })),
      options,
    );
    // Loaded here, so a process that reads records without calling a model
    // (main) loads none of the AI SDK.
    const { convertToModelMessages } = await import("ai");
    return withHandOffResults(
      await convertToModelMessages(
        handOff.messages.flatMap((message, index) => [
          ...requestNotesBefore(message),
          ...(uiMessages[index] === undefined ? [] : [uiMessages[index]]),
        ]),
        { tools },
      ),
      handOff.results,
    );
  }

  /**
   * The notes a reply's request went out with, which a caller placed on the
   * reply as its `data-requestNote` parts: each said again where it was first
   * said, as a user message just before the reply, so every later request
   * opens with the bytes that request sent.
   */
  function requestNotesBefore(message: WithParts): UIMessage[] {
    return message.parts.flatMap((part) =>
      part.type === "data-requestNote"
        ? [
            {
              id: part.metadata.id,
              parts: [{ text: part.data.text, type: "text" as const }],
              role: "user" as const,
            },
          ]
        : [],
    );
  }

  /**
   * One UI message per stored message, in order, with the harness notes each
   * user turn carries. The notes depend on the turns before them, so a caller
   * converting messages one at a time maps the whole list here first.
   */
  export function toUIMessages(
    messages: WithParts[],
    {
      attachmentsDir,
      cardStates,
      chatsCopy,
      onNote,
      onOtherComputer,
      pictures,
      shellPath,
      workspaceRoot,
    }: ModelNoteOptions = {},
  ): UIMessage[] {
    const stateNote = stateNotes({ shellPath });
    // A stop at the step limit an earlier build had is recorded on the
    // assistant message where the run halted, but the note belongs on the user
    // turn that resumes it (injection only runs for user messages). Carry it
    // forward to the next user message.
    let pendingMaxStepsNote: Carried | undefined;
    // A run that kept running out of room to write is recorded the same way,
    // and carried forward for the same reason.
    let pendingOutputLimitNote: Carried | undefined;
    // Skills the agent wrote are recorded the same way, on the assistant
    // message of the turn that wrote them. Several turns can run before the
    // user speaks again, so these accumulate rather than replace: each skill is
    // announced once, and none is lost to a later turn that changed a different
    // one.
    const pendingSkillChanges = {
      created: new Set<string>(),
      parts: new Set<SessionMessagePart.DataPart>(),
      updated: new Set<string>(),
    };
    // Changes cards the person took back with Undo, and versions of files
    // they put back, each with when.
    const undoneCards = messages.flatMap((message) =>
      message.parts.flatMap(
        (
          part,
        ): {
          at: number;
          part: SessionMessagePart.DataPart;
          text: string;
        }[] => {
          if (part.type === "data-setupChanges") {
            const projects = undoneProjectsModelNote(part.data);
            const memories = undoneMemoriesModelNote(part.data);
            return [
              ...(part.data.undone && projects
                ? [
                    {
                      at: Date.parse(part.data.undone.at),
                      part,
                      text: projects,
                    },
                  ]
                : []),
              ...(part.data.memoryUndone && memories
                ? [
                    {
                      at: Date.parse(part.data.memoryUndone.at),
                      part,
                      text: memories,
                    },
                  ]
                : []),
            ];
          }
          if (part.type === "data-fileVersions") {
            const text = restoredFileModelNote(part.data, shellPath);
            return text
              ? [{ at: part.metadata.createdAt.getTime(), part, text }]
              : [];
          }
          if (part.type === "data-bookmarkChanges") {
            const text = undoneBookmarksModelNote(part.data);
            return part.data.undone && text
              ? [{ at: Date.parse(part.data.undone.at), part, text }]
              : [];
          }
          if (part.type === "data-settingChanges") {
            const text = undoneSettingsModelNote(part.data);
            return part.data.undone && text
              ? [{ at: Date.parse(part.data.undone.at), part, text }]
              : [];
          }
          if (part.type === "data-chatChanges" && part.data.by === "person") {
            const text = scheduleStoppedModelNote(part.data);
            return text
              ? [{ at: part.metadata.createdAt.getTime(), part, text }]
              : [];
          }
          if (part.type === "data-chatChanges") {
            const text = undoneChatsModelNote(part.data);
            return part.data.undone && text
              ? [{ at: Date.parse(part.data.undone.at), part, text }]
              : [];
          }
          return [];
        },
      ),
    );
    const { news } = cardStates ?? messageCardStates({ messages });
    let lastUserAt = Number.NEGATIVE_INFINITY;
    return messages.map((message) => {
      const maxStepsPart = message.parts.find(
        (
          part,
        ): part is SessionMessagePart.DataPart & { type: "data-maxSteps" } =>
          part.type === "data-maxSteps",
      );
      if (maxStepsPart) {
        pendingMaxStepsNote = {
          part: maxStepsPart,
          text: maxStepsModelNote(maxStepsPart.data),
        };
      }

      const outputLimitPart = message.parts.find(
        (
          part,
        ): part is SessionMessagePart.DataPart & {
          type: "data-outputLimit";
        } => part.type === "data-outputLimit",
      );
      if (outputLimitPart) {
        pendingOutputLimitNote = {
          part: outputLimitPart,
          text: outputLimitModelNote(outputLimitPart.data),
        };
      }

      const setupChangesPart = message.parts.find(
        (
          part,
        ): part is SessionMessagePart.DataPart & {
          type: "data-setupChanges";
        } => part.type === "data-setupChanges",
      );
      // The catalog's correction names the skills there are now; one the turn
      // removed is not in the catalog's way, so the model is not told.
      for (const item of setupChangesPart?.data.changes ?? []) {
        if (item.kind === "skill" && item.change === "added") {
          pendingSkillChanges.created.add(item.name);
          pendingSkillChanges.parts.add(
            setupChangesPart as SessionMessagePart.DataPart,
          );
        } else if (item.kind === "skill" && item.change === "changed") {
          pendingSkillChanges.updated.add(item.name);
          pendingSkillChanges.parts.add(
            setupChangesPart as SessionMessagePart.DataPart,
          );
        }
      }

      const filteredParts = message.parts
        .map((part) =>
          withUnansweredToolCallResult(part, onOtherComputer?.get(message.id)),
        )
        .filter(
          (part) =>
            // The call that sent them carries these words to the model.
            part.type !== "text" || part.metadata.sentBy === undefined,
        )
        .filter(
          (part) =>
            // A call still in input-* (one the provider ran and never
            // answered) makes the AI SDK throw in toModelMessages.
            !isToolPart(part) ||
            part.state === "output-available" ||
            part.state === "output-error",
        )
        .map((part) =>
          SessionMessagePart.toUIPart(withStoppedToolCallModelText(part)),
        );

      let parts = [...filteredParts];

      if (message.role === "user") {
        const isFromPerson = !message.parts.some(
          (part) =>
            part.type === "data-fromChat" ||
            part.type === "data-startedFromChat" ||
            part.type === "data-openedByApp",
        );
        // Skill mentions are stored in their `[$name](skill:name)` wire form so
        // the transcript can render them as chips; the model should read them as
        // the `/name` the user typed, or it quotes the wire form back verbatim.
        // The footnote below tells it what a `/name` reference means.
        // Dictated words are stored as `[words](dictated:)`; the model reads
        // them in `<dictated>` tags, with a note below saying what that means.
        // A note's tag or `<user_message>` typed or pasted is shown as
        // `&lt;...&gt;`, so it reads as quoted rather than as the app's.
        // A long paste, stored as `<pasted_text chars="N">`, is read in
        // `<pasted_text>` tags where it was pasted, its words otherwise as
        // they were.
        const hasDictation = parts.some(
          (part) =>
            part.type === "text" &&
            renderDictatedForModel(part.text) !== part.text,
        );
        parts = parts.map((part) =>
          part.type === "text"
            ? {
                ...part,
                ...(isFromPerson && {
                  providerMetadata: {
                    ...part.providerMetadata,
                    ...FROM_PERSON,
                  },
                }),
                text: splitPastedText(part.text)
                  .map((segment) =>
                    segment.type === "pasted"
                      ? `\n<pasted_text>\n${neutralizeTags(segment.text, ["pasted_text", "user_message"])}\n</pasted_text>\n`
                      : renderDictatedForModel(
                          renderSkillMentionsAsText(
                            neutralizeTags(segment.text, [
                              "pasted_text",
                              "user_message",
                            ]),
                          ),
                        ),
                  )
                  .join(""),
              }
            : part,
        );

        // Words the chat wrote to this task stand where a user's words would,
        // as the message itself rather than as a note beside someone's.
        const fromChatPart = message.parts.find(
          (
            part,
          ): part is SessionMessagePart.DataPart & {
            type: "data-fromChat";
          } => part.type === "data-fromChat",
        );
        if (fromChatPart) {
          const text = fromChatModelText(fromChatPart.data);
          parts.unshift({ text, type: "text" });
          onNote?.({ carriedOn: message.id, part: fromChatPart, text });
        }

        const injectedParts: { text: string; type: "text" }[] = [];
        const inject = (
          text: null | string | undefined,
          part?: SessionMessagePart.DataPart,
        ) => {
          if (text) {
            injectedParts.push({ text, type: "text" });
            onNote?.({
              carriedOn: message.id,
              ...(part && { part }),
              text,
            });
          }
        };

        if (hasDictation) {
          inject(DICTATED_MODEL_NOTE);
        }

        for (const note of USER_TURN_NOTES) {
          const said = note(message.parts, {
            attachmentsDir,
            chatsCopy,
            pictures,
            shellPath,
            stateNote,
            workspaceRoot,
          });
          inject(said?.text, said?.part);
        }

        const { canceled, edits } = cardNewsOn({ news }, message.id);
        for (const { action, cards, part } of canceled) {
          inject(stoppedPressModelNote(action, cards), part);
        }
        for (const { part, ...edit } of edits) {
          inject(editedCardModelNote(edit), part);
        }

        inject(pendingMaxStepsNote?.text, pendingMaxStepsNote?.part);
        pendingMaxStepsNote = undefined;
        inject(pendingOutputLimitNote?.text, pendingOutputLimitNote?.part);
        pendingOutputLimitNote = undefined;

        const skillChangesNote = skillChangesModelNote({
          created: [...pendingSkillChanges.created],
          updated: [...pendingSkillChanges.updated],
        });
        if (skillChangesNote) {
          const [firstPart, ...otherParts] = pendingSkillChanges.parts;
          inject(skillChangesNote, firstPart);
          for (const part of otherParts) {
            onNote?.({ carriedOn: message.id, part, text: skillChangesNote });
          }
          pendingSkillChanges.created.clear();
          pendingSkillChanges.parts.clear();
          pendingSkillChanges.updated.clear();
        }

        // A changes card undone since the user's last message goes on this
        // one, read from when its Undo was clicked, so a turn already sent
        // reads as it was.
        const at = message.metadata.createdAt.getTime();
        for (const card of undoneCards) {
          if (card.at > lastUserAt && card.at <= at) {
            inject(card.text, card.part);
          }
        }
        lastUserAt = at;

        // When the harness appends synthetic context (uploaded files, attached
        // folders, browser status, external changes) to a user turn, fence the
        // user's own words in <user_message> tags so the model can tell the
        // human's input apart from harness-injected metadata. Keyed on whether
        // anything was injected, not on a specific source, so new injection
        // sources are covered automatically. Skip when nothing was injected or
        // there is no model-visible user content (e.g. attachments with no
        // typed text).
        if (injectedParts.length > 0) {
          const hasVisibleUserContent = filteredParts.some(
            (part) =>
              (part.type === "text" && part.text.trim().length > 0) ||
              part.type === "file",
          );
          if (hasVisibleUserContent) {
            parts.unshift({ text: "<user_message>", type: "text" });
            parts.push({ text: "</user_message>", type: "text" });
          }
          parts.push(...injectedParts);
          parts.push(...shownPictures(message.parts, { pictures }));
        }
      }

      return {
        ...message,
        parts,
        role:
          message.role === "session-context"
            ? message.metadata.realRole
            : message.role,
      };
    });
  }
}

/**
 * Marks words the person wrote, which a Claude account's Claude Code passes
 * on as theirs when they arrive while it works (`isFromPerson` in the
 * gateway). Every other provider sends the message as the user's and leaves
 * the mark out.
 */
const FROM_PERSON = { instrument: { fromPerson: true } };

/** A note held for the next user turn, with the part it came from. */
type Carried = { part: SessionMessagePart.DataPart; text: string };

type NamedDataPart<K extends SessionMessageDataPart.Name> =
  SessionMessagePart.DataPart & {
    data: SessionMessageDataPart.DataParts[K];
    type: `data-${K}`;
  };

type NoteContext = SessionMessage.ModelNoteOptions & {
  /** This session's `state` notes so far; see `stateNotes`. */
  stateNote: (part: SessionMessagePart.DataPart) => string | undefined;
};

/**
 * The note a message's part named `name` adds to its user turn, with that part;
 * its text null or nothing when it has none to add.
 */
function noted<K extends SessionMessageDataPart.Name>(
  name: K,
  toText: (
    part: NamedDataPart<K>,
    context: NoteContext,
    /** Every part of the message. */
    parts: readonly SessionMessagePart.Type[],
  ) => null | string | undefined,
) {
  return (parts: readonly SessionMessagePart.Type[], context: NoteContext) => {
    const part = parts.find(
      (candidate): candidate is NamedDataPart<K> =>
        candidate.type === `data-${name}`,
    );
    return part === undefined
      ? undefined
      : { part, text: toText(part, context, parts) };
  };
}

/** A `state` part says what its session's sequence of notes lets it say. */
function stated(
  part: SessionMessagePart.DataPart,
  { stateNote }: NoteContext,
): string | undefined {
  return stateNote(part);
}

/**
 * The memory note a message adds: its whole note when it has one, which a
 * rollover adds beside the note of changes the message was sent with and
 * says everything that one does.
 */
function memoryNote(parts: readonly SessionMessagePart.Type[]) {
  const notes = parts.filter(
    (part): part is NamedDataPart<"memory"> => part.type === "data-memory",
  );
  const part = notes.find((note) => note.data.tells === "whole") ?? notes.at(0);
  return part === undefined
    ? undefined
    : { part, text: memoryModelNote(part.data) };
}

/**
 * The tab group's layout and what changed in it, said as one note: the
 * changes where there are some, the whole layout where there is nothing to
 * change from (`tabGroupModelNote`).
 */
function tabGroupNote(parts: readonly SessionMessagePart.Type[]) {
  const layout = parts.find(
    (part): part is NamedDataPart<"groupLayout"> =>
      part.type === "data-groupLayout",
  );
  const changes = parts.find(
    (part): part is NamedDataPart<"layoutChanges"> =>
      part.type === "data-layoutChanges",
  );
  const part = changes ?? layout;
  return part === undefined
    ? undefined
    : {
        part,
        text: tabGroupModelNote({
          ...(changes && { changes: changes.data }),
          ...(layout && { layout: layout.data }),
        }),
      };
}

/**
 * The notes a user turn carries after the user's words, in this order. The
 * order is part of the text every earlier turn is sent as, and so of the
 * prefix a provider caches: a new note is added where it reads best, and the
 * others stay where they are.
 */
const USER_TURN_NOTES = [
  noted("attachments", ({ data }, options) => {
    if (data.files.length === 0) {
      return undefined;
    }
    const attachmentDescriptions = data.files.map(
      (file) =>
        `- \`${neutralizeTags(file.agentPath === undefined ? attachmentPathForModel(file.filePath, options) : inLocalCopy(file.agentPath, options), ["uploaded_files"])}\` (${formatBytes(file.size)})${shownAt(file, options)}`,
    );
    if (data.files.some((file) => pictureOf(file, options) !== undefined)) {
      attachmentDescriptions.push(
        "You can already see each picture marked as shown below, unless a line in its place says it was left out. Read a picture you can see only to zoom in with `region`.",
      );
    }
    const intro = data.picked
      ? pickedFilesModelLine(data.picked)
      : "The user uploaded these files with this message. They are now available at the paths listed below.";
    return dedent`
      <uploaded_files>
      ${intro} Assume they are directly relevant to the user's request.
      ${attachmentDescriptions.join("\n")}
      </uploaded_files>
    `;
  }),
  noted("dateChange", ({ data }) => dateChangeModelNote(data)),
  noted("diskSpace", ({ data }) => diskSpaceModelNote(data)),
  noted("environmentChange", ({ data }) => environmentChangeModelNote(data)),
  noted("movedFrom", ({ data }) => movedFromModelNote(data)),
  noted("messageGap", ({ data }) => messageGapModelNote(data)),
  noted("backgroundProcesses", ({ data }) =>
    backgroundProcessesModelNote(data),
  ),
  noted("browserStatus", stated),
  noted("folderChanges", ({ data }) => folderChangesModelNote(data)),
  noted("skillMentions", ({ data: { names } }) => {
    const mentions = names
      .map(
        (name) =>
          `\`${skillMentionLabel(name)}\` (the installed skill "${name}")`,
      )
      .join(", ");
    const plural = names.length > 1;
    const loadLine = plural
      ? `Load the ones the request needs with \`${TOOL_NAMES.loadSkill}\` before relying on them, and don't describe a skill from its name alone.`
      : `Load it with \`${TOOL_NAMES.loadSkill}\` before relying on it, and don't describe a skill from its name alone.`;
    return `Skill ${plural ? "references" : "reference"} in the message above: ${mentions}. ${loadLine}`;
  }),
  noted("projectMentions", ({ data }) => projectMentionsModelNote(data)),
  noted("intent", ({ data }) => data.text),
  noted("taskEvent", ({ data }) => taskEventModelNote(data)),
  noted("jobEvent", ({ data }) => jobEventModelNote(data)),
  noted("scheduledRun", ({ data, metadata }) =>
    scheduledRunModelNote(data, metadata.createdAt),
  ),
  noted("startedFromChat", ({ data }) => startedFromChatModelNote(data)),
  noted("openedByApp", openedByAppModelNote),
  noted("appEvent", ({ data }, _context, parts) =>
    appEventModelNote(data, {
      inRun: parts.some((part) => part.type === "data-scheduledRun"),
    }),
  ),
  noted("permissionAnswer", ({ data }) => permissionAnswerModelNote(data)),
  noted("pageTakeover", ({ data }) => pageTakeoverModelNote(data)),
  noted("printAnswer", ({ data }) => printAnswerModelNote(data)),
  noted("questionAnswer", ({ data }) => questionAnswerModelNote(data)),
  noted("messageAction", ({ data }) => messageActionModelNote(data)),
  noted("messageSend", ({ data }) =>
    messageActionModelNote({ action: "Send", messages: [data] }),
  ),
  noted("guideStep", ({ data }) => guideStepModelNote(data)),
  noted("signedIn", ({ data }) => signedInModelNote(data)),
  noted("videoEvent", ({ data }) => videoEventModelNote(data)),
  noted("adminAskOpen", ({ data }) => adminAskOpenModelNote(data)),
  noted("closedCards", ({ data }) => closedCardsModelNote(data)),
  noted("openQuestions", ({ data }) => openQuestionsModelNote(data)),
  noted("viewContext", stated),
  tabGroupNote,
  noted("actions", ({ data }) => actionsModelNote(data)),
  noted("asks", ({ data }) => asksModelNote(data)),
  noted("workspaceInstructions", stated),
  noted("project", stated),
  noted("projects", stated),
  noted("folderSkills", stated),
  noted("schedule", stated),
  memoryNote,
  noted("setupNews", ({ data }) => setupNewsModelNote(data)),
  noted("modelChange", ({ data }) => modelChangeModelNote(data)),
  noted("modelAnswered", ({ data }) => modelAnsweredModelNote(data)),
  noted("checklistTicks", ({ data }) => checklistTicksModelNote(data)),
  noted("branchedFrom", ({ data }, { shellPath }) =>
    branchedFromModelNote(data, shellPath),
  ),
];

/** The `data:` URL a request sends an attached picture as, if it sends it. */
function pictureOf(
  file: SessionMessageDataPart.FileAttachmentDataPart,
  { pictures }: SessionMessage.ModelNoteOptions,
): string | undefined {
  return file.shown && pictures?.get(file.filePath);
}

/**
 * What an attached file's line adds when the request sends the picture: the
 * size the model is shown it at, which is the pixel space `read_file` takes a
 * `region` in.
 */
function shownAt(
  file: SessionMessageDataPart.FileAttachmentDataPart,
  options: SessionMessage.ModelNoteOptions,
): string {
  if (!file.shown || pictureOf(file, options) === undefined) {
    return "";
  }
  const { height, width } = file.shown;
  const view = imageViewSize({ height, limits: PREVIEW_LIMITS, width });
  return `, shown below at ${view.width}x${view.height}${view.width === width && view.height === height ? "" : `, scaled down from ${width}x${height} on disk`}`;
}

/** The attached pictures a request sends with a message, in the order its note lists them. */
function shownPictures(
  parts: readonly SessionMessagePart.Type[],
  options: SessionMessage.ModelNoteOptions,
): FileUIPart[] {
  return parts.flatMap((part) =>
    part.type === "data-attachments"
      ? part.data.files.flatMap((file) => {
          const url = pictureOf(file, options);
          return url === undefined
            ? []
            : [
                {
                  mediaType: url.slice("data:".length, url.indexOf(";")),
                  type: "file" as const,
                  url,
                },
              ];
        })
      : [],
  );
}

/** A kept path in the workspace folder's chats, named where this computer keeps them (`chatsCopy`). */
function inLocalCopy(
  agentPath: string,
  { chatsCopy }: SessionMessage.ModelNoteOptions,
): string {
  return chatsCopy !== undefined && agentPath.startsWith(`${chatsCopy.folder}/`)
    ? chatsCopy.local + agentPath.slice(chatsCopy.folder.length)
    : agentPath;
}

/**
 * A stored attachment path as the model reads it, for a message written
 * before the path was kept as the shell spelled it (`agentPath`): an upload, stored relative
 * to the chat as `attachments/<message>/<name>` (`attachments/<name>` before), at its full path in the record folder
 * when that folder is given; a file kept by its place in the workspace, under
 * the workspace's root on this computer; a file attached where it lay in the
 * work folder as stored, relative to where the shell starts.
 */
function attachmentPathForModel(
  filePath: string,
  { attachmentsDir, shellPath, workspaceRoot }: SessionMessage.ModelNoteOptions,
): string {
  const bare = filePath.startsWith("./") ? filePath.slice(2) : filePath;
  const prefix = `${CHAT_FOLDER_NAMES.attachments}/`;
  if (attachmentsDir !== undefined && bare.startsWith(prefix)) {
    return `${attachmentsDir}/${bare.slice(prefix.length)}`;
  }
  const hostPath =
    workspaceRoot === undefined
      ? filePath
      : (workspaceHostPath(filePath, workspaceRoot) ?? filePath);
  // A file read where the person keeps it is named at its own path, which
  // on Windows is theirs to spell rather than the shell's.
  return shellPath === undefined ? hostPath : shellPath(hostPath);
}
