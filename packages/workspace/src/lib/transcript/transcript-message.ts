import {
  type ChatMessageSent,
  ChatMessageSentSchema,
} from "../../schemas/chat-message-sent";
import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import {
  HANDOFF_NOTES_FOLDER_NAME,
  isInterruptedByClosing,
  isInterruptedByRestart,
} from "../../constants";
import {
  shownName,
  withoutWww,
  MARKDOWN_EXTENSIONS,
} from "@instrument-org/shared";
import { z } from "zod";

import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type StoreId } from "../../schemas/store-id";
import { connectAppResults } from "../../tools/connect-app-output";
import { dataPartVisibility } from "../data-part-visibility";
import { defaultTaskName } from "../default-task-name";
import { isToolPart } from "../is-tool-part";
import { isUnmadeImage } from "../unmade-image";
import { isUnmadeVideo } from "../unmade-video";
import { imageModelOf } from "./image-models";
import { type StepError, stepErrorOf } from "./step-error";
import { type InstructionsChange } from "./instructions-changes";
import { projectFoldersIn } from "./project-folders";

/** Where a tool call has got to. */
type StepStatus = "done" | "failed" | "queued" | "running" | "writing";

/**
 * What a call can draw on a card: a file or picture read off the call itself,
 * or the page a shell call's browser commands drove, which its facts record
 * (`stepShowsPage`). Absent on a call with nothing to show, which keeps only
 * its row.
 */
export type StepShows =
  | {
      /** Whether the call made the file, once it has said. */
      isNew?: boolean;
      kind: "file";
      /**
       * How many lines it has so far, while a call writes whole a file no
       * card shows as it is written (`writtenFileShows`).
       */
      lines?: number;
      /** When the call last wrote the file, once it has said. */
      modifiedAt?: number;
      path: string;
      /**
       * A page's whole source so far, while the call writing it is going, so
       * a card can draw the page as it arrives. The file is read once written.
       */
      source?: string;
      /** The file's words so far, cut to a card's length. */
      words?: string;
    }
  | { kind: "generated"; modifiedAt?: number; path?: string }
  | {
      blob?: string;
      kind: "image";
      mimeType?: string;
      modifiedAt?: number;
      path?: string;
    }
  | { changesPage: boolean; kind: "page"; url?: string };

/**
 * One tool call or thought, without what it carried: enough to draw its row
 * and its card, with the command and output read only when the row is opened.
 * A transcript of long scripts and big outputs costs what its words cost.
 */
export interface StepPart {
  activity?: string;
  /**
   * A permission ask the app refused before any card went up, for a reason
   * the person reads. `inSettings` says a setting of theirs is the reason.
   */
  blocked?: { inSettings?: true; why: string };
  /** What a blocked or failed call couldn't do, which is its line. */
  couldnt?: string;
  /** The app closed on the call while it ran. */
  appClosed?: true;
  /** What went wrong in it, for the count under its reply. */
  error?: StepError;
  explanation?: string;
  /** The file a file tool's call names, whoever's it is (`personFileOf`). */
  file?: string;
  /** The images an image call made, by the model that made them. */
  imageModels?: SessionMessageDataPart.ImageModelCount[];
  /** It is only starting to arrive: nothing of it is in but its `activity`, half written. */
  isNaming?: true;
  metadata: {
    createdAt: Date;
    endedAt?: Date;
    id: StoreId.Part;
    messageId: StoreId.Message;
    sessionId: StoreId.Session;
    startedAt?: Date;
  };
  /** The command left running, by the id the process list has it under. */
  processId?: string;
  /** The projects whose folders it reached, by folder name, the chat's own among them. */
  projects?: string[];
  /** It put up a card for the person to answer, which ends the turn on it. */
  putsUpCard?: true;
  /** It read the files an iPhone saves from Apple Health. */
  readsHealth?: true;
  /** What closed on the call (`appClosed`) was chats restarting, with the app open throughout. */
  restarted?: true;
  shows?: StepShows;
  /** The sites a search came back from or a page read reached, which its row shows. */
  sites?: string[];
  status: StepStatus;
  /** The messages this call sent to other chats, each a line of its own. */
  chatMessagesSent?: ChatMessageSent[];
  /** The tasks this call sent work to, each from the message it put in its log. */
  sentTasks?: { messageId: StoreId.Message; sessionId: StoreId.Session }[];
  /** The tasks this call started, whose cards stand for it. */
  startedTasks?: StoreId.Session[];
  /**
   * A call that starts a task or sends one work, known from its command as
   * it arrives, so its card stands for it before the task exists. `name` is
   * the new task's `--name`, once that much has arrived.
   */
  startsTask?: { name?: string };
  tool: "reasoning" | SessionMessagePart.ToolPart["type"];
  type: "step";
  /** The video a call asked a provider for, which the transcript draws as a space for it. */
  video?: AskedVideo;
}

/** A video on its way: what its space is drawn from before there is a file. */
interface AskedVideo {
  /** Width to height, as 16:9, where the call settled one. */
  aspectRatio?: string;
  /** Asked for by one of the chat's tasks, whose chat hears of it in its place. */
  byTask?: true;
  /**
   * The call was cut off before it had the provider's answer, so whether a
   * video is on its way is for the computer's list of them, or what the chat
   * was told since, to say.
   */
  cutOff?: true;
  /** The model's name; a call that was cut off has none to give. */
  model?: string;
  /** Where the file goes. */
  path: string;
}

/**
 * What a message's row in the transcript is drawn from: its words, its notes,
 * its steps as {@link StepPart}s, and whole only the calls a person answers or
 * that a card offers a way past (`isUnmadeImage`, `isUnmadeVideo`).
 */
export type TranscriptPart =
  | SessionMessagePart.DataPart
  | SessionMessagePart.SourceDocumentPart
  | SessionMessagePart.SourceUrlPart
  | SessionMessagePart.TextPart
  | SessionMessagePart.ToolPart
  | StepPart;

/**
 * The computer a message was sent on, or a reply was written on, as its
 * records say: its name, and whether it is this one.
 */
export interface WrittenOn {
  device: string;
  here: boolean;
  name: string;
}

export type TranscriptMessage =
  | (SessionMessage.Assistant & {
      parts: TranscriptPart[];
      /** The computer that wrote it, once its records are read. */
      writtenOn?: WrittenOn;
    })
  | (SessionMessage.User & {
      /**
       * What it brought of changes to the project's and the workspace's
       * instructions (`instructionsChanges`), whose texts stay behind.
       */
      instructionsChanges?: InstructionsChange[];
      parts: TranscriptPart[];
      /**
       * Where the person sent it, once its records are read: a chat picked up
       * on another computer draws a line where it moved (`chatSeparators`).
       */
      writtenOn?: WrittenOn;
    });

/** Parts that are no row of their own, yet shape what the transcript draws. */
const READ_THOUGH_HIDDEN = new Set<SessionMessagePart.DataPart["type"]>([
  "data-attachments",
  "data-fileVersions",
  "data-intent",
  "data-linkedTabs",
  "data-listAnswer",
  "data-messageAction",
  "data-messageSend",
  "data-movedFrom",
  "data-openedByApp",
  "data-stepFacts",
  "data-summarizing",
  "data-viewContext",
  "data-workSummary",
]);

/**
 * A session's handoff notes (`handoffNotesPath`, `chats/<chat>/notes/<session>.<device>.md`),
 * which the agent writes when its context runs out. Its call draws as that
 * step, never as a file being written: the notes repeat the chat itself.
 */
const HANDOFF_NOTES_PATH = new RegExp(
  String.raw`[\\/]chats[\\/][^\\/]+[\\/]${HANDOFF_NOTES_FOLDER_NAME}[\\/]ses_[^\\/]+\.md$`,
);

export const isHandoffNotesPath = (path: string) =>
  HANDOFF_NOTES_PATH.test(path);

/** The row a call writing the handoff notes draws, whatever it called itself. */
const HANDOFF_NOTES_ACTIVITY = "Summarizing the chat so far";

/** The most of a file's words a step carries; the rest opens with the file. */
const FILE_WORDS_CHARS = 1500;
/** The longest thought sent with its row; the whole is read when it is opened. */
const THOUGHT_CHARS = 200;

/**
 * A stored message as the transcript draws it, or nothing for one it does not
 * draw. What the person sent has beside it what the rest of the records say of
 * it: the computer it was sent on, and the changed instructions it brought.
 */
export function transcriptMessage(
  message: SessionMessage.WithParts,
  {
    instructionsChanges,
    writtenOn,
  }: {
    instructionsChanges?: InstructionsChange[] | undefined;
    writtenOn?: undefined | WrittenOn;
  } = {},
): TranscriptMessage | undefined {
  if (message.role !== "assistant" && message.role !== "user") {
    return undefined;
  }
  const parts = message.parts.flatMap((part) =>
    transcriptParts(part, message.parts),
  );
  return message.role === "user"
    ? {
        ...message,
        ...(instructionsChanges && { instructionsChanges }),
        parts,
        ...(writtenOn && { writtenOn }),
      }
    : { ...message, parts, ...(writtenOn && { writtenOn }) };
}

/** A thought's words: a provider that keeps them to itself leaves a marker. */
export function thoughtText(text: string): string {
  return text.replaceAll("[REDACTED]", "");
}

/**
 * A thought's opening words as the plain line a working row shows. A bold
 * heading still arriving, or cut short, loses its marks too.
 */
function thoughtLine(text: string): string {
  return stripMarkdown(thoughtText(text).slice(0, THOUGHT_CHARS))
    .replaceAll(/^\*\*(?=\S)|\*+$/gm, "")
    .trim();
}

function transcriptParts(
  part: SessionMessagePart.Type,
  siblings: readonly SessionMessagePart.Type[],
): TranscriptPart[] {
  if (isToolPart(part)) {
    if (answeredByAPerson(part)) {
      return [part];
    }
    // Its words are a text part of their own beside it.
    if (part.type === "tool-send_to_user" && part.state !== "output-error") {
      return [];
    }
    const step = toolStep(part, siblings);
    return isUnmadeImage(part) || isUnmadeVideo(part) ? [step, part] : [step];
  }
  switch (part.type) {
    case "reasoning": {
      // A thought with no words yet draws nothing: a model that keeps them to
      // itself would flash a row that goes again as the part ends.
      const words = thoughtLine(part.text);
      return words === ""
        ? []
        : [
            {
              explanation: words,
              metadata: part.metadata,
              status: part.state === "streaming" ? "running" : "done",
              tool: "reasoning",
              type: "step",
            },
          ];
    }
    case "text":
    case "source-document":
    case "source-url": {
      return [part];
    }
    case "file":
    case "step-start": {
      return [];
    }
    case "data-actions":
    case "data-adminAskOpen":
    case "data-appEvent":
    case "data-asks":
    case "data-attachments":
    case "data-backgroundProcesses":
    case "data-bookmarkChanges":
    case "data-branchedFrom":
    case "data-browserStatus":
    case "data-chatChanges":
    case "data-chatContext":
    case "data-checklistTicks":
    case "data-closedCards":
    case "data-contextRollover":
    case "data-dateChange":
    case "data-diskSpace":
    case "data-environmentChange":
    case "data-fileChanges":
    case "data-fileVersions":
    case "data-folderChanges":
    case "data-folderSkills":
    case "data-fromChat":
    case "data-groupLayout":
    case "data-guideStep":
    case "data-intent":
    case "data-jobEvent":
    case "data-layoutChanges":
    case "data-linkedTabs":
    case "data-listAnswer":
    case "data-maxSteps":
    case "data-memory":
    case "data-messageAction":
    case "data-messageGap":
    case "data-messageSend":
    case "data-modelAnswered":
    case "data-modelChange":
    case "data-movedFrom":
    case "data-openQuestions":
    case "data-openedByApp":
    case "data-outputLimit":
    case "data-pageTakeover":
    case "data-permissionAnswer":
    case "data-printAnswer":
    case "data-project":
    case "data-projectMentions":
    case "data-projects":
    case "data-questionAnswer":
    case "data-ratingCard":
    case "data-replyQuestion":
    case "data-requestFailure":
    case "data-requestNote":
    case "data-schedule":
    case "data-scheduledRun":
    case "data-settingChanges":
    case "data-setupChanges":
    case "data-setupNews":
    case "data-signedIn":
    case "data-skillMentions":
    case "data-startedFromChat":
    case "data-stepFacts":
    case "data-suggestions":
    case "data-summarizing":
    case "data-taskEvent":
    case "data-toolResultsCleared":
    case "data-turnEndLayout":
    case "data-unknown":
    case "data-videoEvent":
    case "data-viewContext":
    case "data-workSummary":
    case "data-workspaceInstructions": {
      return READ_THOUGH_HIDDEN.has(part.type) ||
        dataPartVisibility(part) === "always"
        ? [part]
        : [];
    }
  }
}

/** A card the person answers. A refused one is the agent's to fix, and a step. */
function answeredByAPerson(part: SessionMessagePart.ToolPart): boolean {
  switch (part.type) {
    case "tool-choose": {
      return part.state !== "input-streaming" && part.state !== "output-error";
    }
    case "tool-connect_app": {
      return (
        part.state === "output-available" &&
        connectAppResults(part.output).some(
          (result) => result.state !== "failure",
        )
      );
    }
    case "tool-offer_feedback": {
      return (
        part.state === "output-available" &&
        part.output.offered &&
        // A suggestion turned down leaves nothing behind.
        !(part.output.suggestion && part.output.outcome === "dismissed")
      );
    }
    case "tool-ask_permission":
    case "tool-bash":
    case "tool-edit_file":
    case "tool-generate_image":
    case "tool-generate_video":
    case "tool-load_skill":
    case "tool-pick_files":
    case "tool-read_file":
    case "tool-send_to_user":
    case "tool-unavailable":
    case "tool-web_fetch":
    case "tool-web_search":
    case "tool-write_file":
    default: {
      return false;
    }
  }
}

/**
 * Why the app refused a permission ask before any card went up. An ask that
 * gives the person no reason is the agent's own mistake, and a failed step.
 */
function blockedOf(
  part: SessionMessagePart.ToolPart,
): StepPart["blocked"] | undefined {
  if (
    part.type !== "tool-ask_permission" ||
    part.state !== "output-available" ||
    part.output.state !== "refused" ||
    part.output.why === undefined
  ) {
    return undefined;
  }
  return {
    ...(part.output.inSettings && { inSettings: true }),
    why: part.output.why,
  };
}

/** What a blocked or failed call couldn't do, by the thing's own name. */
function couldntOf(part: SessionMessagePart.ToolPart): string | undefined {
  if (part.state !== "output-available") {
    return undefined;
  }
  if (part.type === "tool-ask_permission" && blockedOf(part)) {
    return part.input.kind === "app"
      ? `Couldn’t use ${part.input.target}`
      : `Couldn’t open ${shownName(part.input.target)}`;
  }
  return part.type === "tool-read_file" &&
    part.output.state === "does-not-exist"
    ? `Couldn’t find ${shownName(part.output.filePath)}`
    : undefined;
}

/**
 * The fields a row or card reads off a call's input. The input may still be
 * arriving, when any of them can be missing or half written.
 */
const StepInputSchema = z
  .object({
    activity: z.string(),
    command: z.string(),
    content: z.string(),
    explanation: z.string(),
    filePath: z.string(),
    url: z.string(),
  })
  .partial();

/** What a finished call says of itself, whichever tool it was. */
const StepOutputSchema = z
  .looseObject({
    asks: z.array(z.string()),
    blob: z.string(),
    chatMessagesSent: z.array(ChatMessageSentSchema),
    exitCode: z.number(),
    filePath: z.string(),
    handOffs: z.array(
      z.looseObject({
        kind: z.string(),
        messageId: z.string().optional(),
        sessionId: z.string(),
      }),
    ),
    images: z.array(
      z.looseObject({
        filePath: z.string(),
        modifiedAt: z.number().optional(),
      }),
    ),
    isNewFile: z.boolean(),
    mimeType: z.string(),
    modelId: z.string(),
    modelIdServed: z.string(),
    modifiedAt: z.number(),
    processId: z.string(),
    results: z.looseObject({
      sources: z.array(z.looseObject({ url: z.string() })),
    }),
    state: z.string(),
    url: z.string(),
  })
  .partial();

type StepInput = z.output<typeof StepInputSchema>;
type StepOutput = z.output<typeof StepOutputSchema>;

function toolStep(
  part: SessionMessagePart.ToolPart,
  siblings: readonly SessionMessagePart.Type[],
): StepPart {
  const parsedInput = StepInputSchema.safeParse(part.input);
  const input = parsedInput.success ? parsedInput.data : {};
  const parsedOutput =
    part.state === "output-available"
      ? StepOutputSchema.safeParse(part.output)
      : undefined;
  const output = parsedOutput?.success ? parsedOutput.data : {};
  const writesNotes =
    (part.type === "tool-write_file" || part.type === "tool-edit_file") &&
    isHandoffNotesPath(input.filePath ?? output.filePath ?? "");
  const activity = writesNotes
    ? HANDOFF_NOTES_ACTIVITY
    : isStillArriving(part, "activity")
      ? undefined
      : input.activity?.trim();
  const explanation = writesNotes ? undefined : input.explanation?.trim();
  const file = stepFile(part, input, output);
  const startedTasks = (output.handOffs ?? []).flatMap((handOff) =>
    handOff.kind === "created" ? [handOff.sessionId as StoreId.Session] : [],
  );
  // A send recorded before sends named their message draws no card.
  const sentTasks = (output.handOffs ?? []).flatMap((handOff) =>
    handOff.kind === "sent" && handOff.messageId !== undefined
      ? [
          {
            messageId: handOff.messageId as StoreId.Message,
            sessionId: handOff.sessionId as StoreId.Session,
          },
        ]
      : [],
  );
  const status = stepStatus(part, siblings, output);
  const shows = writesNotes
    ? undefined
    : stepShows(part.type, input, output, status);
  const sites = stepSites(part.type, input, output, status);
  const imageModels = stepImageModels(part.type, output, status);
  const putsUpCard =
    (part.type === "tool-ask_permission" && output.state === "asked") ||
    (part.type === "tool-pick_files" && output.state === "asked") ||
    (part.type === "tool-bash" && (output.asks?.length ?? 0) > 0);
  const startsTask =
    part.type === "tool-bash" && input.command !== undefined
      ? taskCallOf(input.command)
      : undefined;
  const blocked = blockedOf(part);
  const couldnt = couldntOf(part);
  const error = stepErrorOf(part, {
    blocked: blocked !== undefined,
    failed: status === "failed",
  });
  const video = askedVideoOf(part);
  const projects = stepProjects(part.type, input, status, file);
  return {
    ...(activity && { activity }),
    ...(output.chatMessagesSent &&
      output.chatMessagesSent.length > 0 && {
        chatMessagesSent: output.chatMessagesSent,
      }),
    ...(blocked && { blocked }),
    ...(couldnt !== undefined && { couldnt }),
    ...(error && { error }),
    ...(explanation && { explanation }),
    ...(file !== undefined && { file }),
    ...(imageModels && { imageModels }),
    ...(isNaming(part) && { isNaming: true as const }),
    metadata: part.metadata,
    ...(output.processId && { processId: output.processId }),
    ...(part.state === "output-error" &&
      isInterruptedByClosing(part.errorText) && { appClosed: true as const }),
    ...(projects.length > 0 && { projects }),
    ...(putsUpCard && { putsUpCard }),
    ...(readsHealth(part.type, input, output, status) && {
      readsHealth: true as const,
    }),
    ...(part.state === "output-error" &&
      isInterruptedByRestart(part.errorText) && { restarted: true as const }),
    ...(sentTasks.length > 0 && { sentTasks }),
    ...(shows && { shows }),
    ...(sites.length > 0 && { sites }),
    ...(startedTasks.length > 0 && { startedTasks }),
    ...(startsTask && { startsTask }),
    status,
    tool: part.type,
    type: "step",
    ...(video && { video }),
  };
}

/** The video a call has asked for, from its answer or, where it was cut off, from what it asked. */
function askedVideoOf(
  part: SessionMessagePart.ToolPart,
): AskedVideo | undefined {
  if (part.type !== "tool-generate_video") {
    return undefined;
  }
  if (part.state === "output-available" && part.output.state === "started") {
    const { byTask, filePath, settings, videoModel } = part.output;
    return {
      ...(settings.aspectRatio !== undefined && {
        aspectRatio: settings.aspectRatio,
      }),
      ...(byTask === true && { byTask }),
      model: videoModel.name,
      path: filePath,
    };
  }
  if (part.state !== "output-error") {
    return undefined;
  }
  const input = CutOffVideoSchema.safeParse(part.input);
  return input.success
    ? {
        ...(input.data.aspectRatio !== undefined && {
          aspectRatio: input.data.aspectRatio,
        }),
        cutOff: true,
        path: `${input.data.filePath}.mp4`,
      }
    : undefined;
}

/** What a video call that was cut off had asked for, as far as its space reads it. */
const CutOffVideoSchema = z.object({
  aspectRatio: z.string().optional(),
  filePath: z.string(),
});

/**
 * Whether a field of a call's input may still be half written: the input is
 * arriving and nothing after the field has begun. A field arrives whole only
 * once the next one starts, since a call's input is written in order.
 */
export function isStillArriving(
  part: SessionMessagePart.ToolPart,
  field: string,
): boolean {
  return (
    part.state === "input-streaming" &&
    typeof part.input === "object" &&
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- a streaming input is the model's partial JSON as parsed so far
    part.input !== null &&
    Object.keys(part.input).at(-1) === field
  );
}

/** Whether a call's input is arriving with nothing after `activity`, which comes first. */
function isNaming(part: SessionMessagePart.ToolPart): boolean {
  return (
    part.state === "input-streaming" &&
    Object.keys(part.input ?? {}).every((field) => field === "activity")
  );
}

function stepStatus(
  part: SessionMessagePart.ToolPart,
  siblings: readonly SessionMessagePart.Type[],
  output: StepOutput,
): StepStatus {
  switch (part.state) {
    case "input-streaming": {
      return "writing";
    }
    case "input-available": {
      return part.metadata.startedAt !== undefined ||
        isNextInLine(part, siblings)
        ? "running"
        : "queued";
    }
    case "output-error": {
      return "failed";
    }
    case "output-available": {
      return part.preliminary === true
        ? "running"
        : didNotWork(output) || refusedAsk(part)
          ? "failed"
          : "done";
    }
  }
}

/** Whether every call ahead of this one in its message has finished. */
function isNextInLine(
  part: SessionMessagePart.ToolPart,
  siblings: readonly SessionMessagePart.Type[],
): boolean {
  for (const other of siblings) {
    if (other.metadata.id === part.metadata.id) {
      return true;
    }
    if (
      isToolPart(other) &&
      other.state !== "output-available" &&
      other.state !== "output-error"
    ) {
      return false;
    }
  }
  return false;
}

function refusedAsk(part: SessionMessagePart.ToolPart): boolean {
  return (
    part.type === "tool-ask_permission" &&
    part.state === "output-available" &&
    part.output.state === "refused"
  );
}

/** A call that returned, and says in its answer that it could not do it. */
function didNotWork({ exitCode, state }: StepOutput): boolean {
  return (
    (exitCode !== undefined && exitCode !== 0) ||
    state === "does-not-exist" ||
    state === "failure" ||
    state === "not-found"
  );
}

function stepShows(
  tool: SessionMessagePart.ToolPart["type"],
  input: StepInput,
  output: StepOutput,
  status: StepStatus,
): StepShows | undefined {
  switch (tool) {
    case "tool-write_file": {
      const path = input.filePath ?? output.filePath;
      if (path === undefined) {
        return undefined;
      }
      const words = wordsOnACard(input.content, status);
      const shown = writtenFileShows(path);
      const source =
        status === "done" || shown !== "page" ? undefined : input.content;
      const lines =
        status === "done" ||
        input.content === undefined ||
        shown === "page" ||
        shown === "words"
          ? undefined
          : linesOf(input.content);
      return {
        ...(output.isNewFile !== undefined && { isNew: output.isNewFile }),
        kind: "file",
        ...(lines !== undefined && { lines }),
        ...(output.modifiedAt !== undefined && {
          modifiedAt: output.modifiedAt,
        }),
        path,
        ...(source !== undefined && { source }),
        ...(words !== undefined && { words }),
      };
    }
    case "tool-read_file": {
      return output.state === "image"
        ? {
            ...(output.blob !== undefined && { blob: output.blob }),
            kind: "image",
            ...(output.mimeType !== undefined && {
              mimeType: output.mimeType,
            }),
            ...(output.modifiedAt !== undefined && {
              modifiedAt: output.modifiedAt,
            }),
            ...(output.filePath !== undefined && { path: output.filePath }),
          }
        : undefined;
    }
    case "tool-generate_image": {
      const image = output.images?.[0];
      return {
        kind: "generated",
        ...(image?.filePath !== undefined && { path: image.filePath }),
        ...(image?.modifiedAt !== undefined && {
          modifiedAt: image.modifiedAt,
        }),
      };
    }
    case "tool-ask_permission":
    case "tool-bash":
    case "tool-choose":
    case "tool-connect_app":
    case "tool-edit_file":
    case "tool-generate_video":
    case "tool-load_skill":
    case "tool-offer_feedback":
    case "tool-pick_files":
    case "tool-send_to_user":
    case "tool-unavailable":
    case "tool-web_fetch":
    case "tool-web_search":
    default: {
      return undefined;
    }
  }
}

/** A file a browser draws as a page, which a card draws as one too. */
export const isPagePath = (path: string) => /\.html?$/i.test(path);

/** The files the app draws as they look, a drawing, which a card shows by their picture. */
const PICTURED_EXTENSIONS = new Set(["svg"]);

/** The files written for a person to read as they stand: prose, in Markdown or plain text. */
const READ_EXTENSIONS = new Set([
  ...MARKDOWN_EXTENSIONS,
  "adoc",
  "asciidoc",
  "org",
  "rst",
  "text",
  "txt",
]);

/**
 * What a card shows of a file a call writes whole: a page as it draws, a
 * drawing by its picture, words as they are typed. Anything else,
 * code and data above all, has nothing: its source going by is not worth
 * watching.
 */
export function writtenFileShows(
  path: string,
): "page" | "picture" | "words" | undefined {
  if (isPagePath(path)) {
    return "page";
  }
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  return PICTURED_EXTENSIONS.has(extension)
    ? "picture"
    : READ_EXTENSIONS.has(extension)
      ? "words"
      : undefined;
}

/** How many lines `content` has so far, its last line counted however far it has got. */
function linesOf(content: string): number {
  let count = content === "" || content.endsWith("\n") ? 0 : 1;
  for (const character of content) {
    if (character === "\n") {
      count += 1;
    }
  }
  return count;
}

/**
 * What a card shows of a file: the end of what has arrived while the model is
 * writing it, since that is where the words are appearing, and its start once
 * it is whole.
 */
function wordsOnACard(content: string | undefined, status: StepStatus) {
  if (content === undefined) {
    return undefined;
  }
  if (status !== "writing") {
    return content.slice(0, FILE_WORDS_CHARS);
  }
  if (content.length <= FILE_WORDS_CHARS) {
    return content;
  }
  return tailOnACard(content);
}

/** A line that opens or closes a Markdown code fence, and its marker. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The end of a file being written, from the first paragraph outside a code
 * fence in its last `FILE_WORDS_CHARS`. As the file grows that start moves a
 * whole paragraph at a time, so Markdown drawn from it keeps every paragraph
 * it has drawn as it was, and never reads a fence's closing line as an
 * opening one. With no such paragraph, from the first whole line, its fence's
 * opening line put back in front when it starts inside one.
 */
function tailOnACard(content: string): string {
  const from = content.length - FILE_WORDS_CHARS;
  let fence: { line: string; marker: string } | undefined;
  let lineCut: { at: number; fence: string | undefined } | undefined;
  let isAfterBlank = false;
  let start = 0;
  while (start < content.length) {
    const newline = content.indexOf("\n", start);
    const end = newline === -1 ? content.length : newline;
    const line = content.slice(start, end);
    if (start >= from) {
      if (!fence && isAfterBlank) {
        return content.slice(start);
      }
      lineCut ??= { at: start, fence: fence?.line };
    }
    const marker = FENCE.exec(line)?.[1];
    if (marker !== undefined) {
      if (!fence) {
        fence = { line, marker };
      } else if (
        marker[0] === fence.marker[0] &&
        marker.length >= fence.marker.length &&
        line.trim() === marker
      ) {
        fence = undefined;
      }
    }
    isAfterBlank = line.trim() === "";
    start = end + 1;
  }
  if (!lineCut) {
    return content.slice(from);
  }
  const tail = content.slice(lineCut.at);
  return lineCut.fence === undefined ? tail : `${lineCut.fence}\n${tail}`;
}

/**
 * The sites a call reached, each once and in order: where a search's results
 * came from, or the page a read fetched. A call that failed reached none.
 */
function stepSites(
  tool: SessionMessagePart.ToolPart["type"],
  input: StepInput,
  output: StepOutput,
  status: StepStatus,
): string[] {
  if (status === "failed") {
    return [];
  }
  const urls =
    tool === "tool-web_search"
      ? (output.results?.sources ?? []).map((source) => source.url)
      : tool === "tool-web_fetch"
        ? [input.url ?? output.url].filter((url) => url !== undefined)
        : [];
  return [...new Set(urls.flatMap((url) => siteOf(url) ?? []))];
}

/** The folder an iPhone saves Apple Health in, in a path, its space escaped or not. */
const HEALTH_FOLDER = /\/Apple\\? Health(?=[/"'\s]|$)/;

/** Whether a path is of a file an iPhone saves from Apple Health. */
export function isHealthPath(path: string): boolean {
  return HEALTH_FOLDER.test(path.replaceAll("\\", "/"));
}

/**
 * Whether a finished call read what an iPhone saves from Apple Health: a
 * command or a file read that names its folder. Never by what came back,
 * which can name it with nothing read. A script saved earlier and run by its
 * own name is missed.
 */
function readsHealth(
  tool: SessionMessagePart.ToolPart["type"],
  input: StepInput,
  output: StepOutput,
  status: StepStatus,
): boolean {
  if (status !== "done") {
    return false;
  }
  return tool === "tool-bash"
    ? HEALTH_FOLDER.test(input.command ?? "")
    : tool === "tool-read_file" &&
        isHealthPath(output.filePath ?? input.filePath ?? "");
}

/**
 * The projects a finished call reached: those its command names a folder of,
 * or the one its file is in. What came back is never read for them.
 */
function stepProjects(
  tool: SessionMessagePart.ToolPart["type"],
  input: StepInput,
  status: StepStatus,
  file: string | undefined,
): string[] {
  if (status !== "done") {
    return [];
  }
  return projectFoldersIn(
    tool === "tool-bash"
      ? (input.command ?? "")
      : (file ?? "").replaceAll("\\", "/"),
  );
}

/**
 * The file a call to a file tool names, once its path has arrived whole. A
 * call that failed reached none, and neither did one that listed a folder,
 * which a name with no extension may be until the call says.
 */
function stepFile(
  part: SessionMessagePart.ToolPart,
  input: StepInput,
  output: StepOutput,
): string | undefined {
  if (
    (part.type !== "tool-edit_file" &&
      part.type !== "tool-read_file" &&
      part.type !== "tool-write_file") ||
    part.state === "output-error" ||
    didNotWork(output) ||
    output.state === "is-directory" ||
    isStillArriving(part, "filePath")
  ) {
    return undefined;
  }
  const { filePath } = input;
  return (
    output.filePath ??
    (part.state === "output-available" ||
    (filePath && /\.[^./\\]+$/.test(filePath))
      ? filePath
      : undefined)
  );
}

/** The images a finished image call made, by the model that made them. */
function stepImageModels(
  tool: SessionMessagePart.ToolPart["type"],
  { images = [], modelId, modelIdServed }: StepOutput,
  status: StepStatus,
): SessionMessageDataPart.ImageModelCount[] | undefined {
  return tool === "tool-generate_image" &&
    status === "done" &&
    modelId !== undefined &&
    images.length > 0
    ? [
        {
          count: images.length,
          model: imageModelOf({ modelId, modelIdServed }),
        },
      ]
    : undefined;
}

function siteOf(url: string): string | undefined {
  try {
    const { hostname, protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:"
      ? withoutWww(hostname)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A command that starts a task or sends one work, and the new task's name. */
const TASK_CALL = /^\s*(?:instrument\s+)?task\s+(new|send)\b/;
const TASK_NAME = /\s--name(?:=|\s+)(?:'([^']*)'|"([^"]*)"|([^\s'"]+))/;
/** The words a heredoc hands its program, once its closing line has come. */
const HEREDOC_WORDS = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n\s*\2\b/;

/**
 * Whether a command starts a task or sends one work, with the name a new one
 * is given: its `--name`, or else what it is told to do, cut as the task
 * command cuts it (`defaultTaskName`).
 */
function taskCallOf(command: string): { name?: string } | undefined {
  const call = TASK_CALL.exec(command);
  if (!call) {
    return undefined;
  }
  if (call[1] !== "new") {
    return {};
  }
  const named = TASK_NAME.exec(command);
  const told = HEREDOC_WORDS.exec(command)?.[3];
  const name =
    (named?.[1] ?? named?.[2] ?? named?.[3])?.trim() ||
    (told === undefined
      ? undefined
      : defaultTaskName(stripMarkdown(told).trim()));
  return name ? { name } : {};
}

/** Whether a part is one of a transcript message's steps. */
export function isStepPart(part: TranscriptPart): part is StepPart {
  return part.type === "step";
}
