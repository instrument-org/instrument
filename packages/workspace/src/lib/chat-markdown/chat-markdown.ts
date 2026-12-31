import { adminOutcome } from "../admin-outcome";
import { bookmarkChangeLines } from "../bookmark-change-lines";
import {
  shownName,
  APP_NAME,
  chatAddressOf,
  instrumentLinkOf,
  instrumentUrlOf,
} from "@instrument-org/shared";
import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import { renderPastedAsText } from "@instrument-org/shared/pasted-text";
import { z } from "zod";

import { type ChatId } from "../../schemas/chat-id";
import { type ChatMessageSent } from "../../schemas/chat-message-sent";
import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { TOOL_NAMES } from "../../tools/name";
import { clipLine, partCreatedAt, partEndedAt } from "../chat/call-label";
import { chatChangesByChat, chatChangesHeading } from "../chat-change-groups";
import { isAddressableChatFilePath } from "../chat-file-path";
import { chooseQuestions } from "../choose-call";
import { shownTitle } from "../chat/shown-title";
import { isToolPart } from "../is-tool-part";
import { type FoldedChat, type FoldedSession } from "../records/fold";
import { setupChangeSentence } from "../setup-change-sentence";
import { utcStamp } from "../utc-stamp";
import { videoOutcomeLine } from "../video-outcome-line";
import { sessionOf } from "../records/session-of";
import {
  inlineMarkdown,
  pageLink,
  spokenDuration,
  workFoldFacts,
  workFoldStep,
} from "./work-fold";

/**
 * A chat as Markdown, for the person to export and read in a Markdown editor,
 * keep beside their own notes, or hand to someone else.
 *
 * The same records render the same bytes, every time, on any computer: every
 * day and time is written in UTC, the front matter's as ISO 8601 and the
 * headings' as words with `UTC` after the time, and every list is ordered by
 * an id or by a time the records carry. A `Map` is only ever asked for one
 * key, never iterated.
 *
 * What the person sees in the chat stays visible: what they and the agent
 * said, what they sent, the cards they answered, a model switch. The work
 * between two visible messages folds into one `<details>` whose body is
 * Markdown, set off by blank lines so a reader that renders Markdown inside
 * HTML (GitHub, the app's own viewer and editor) draws it: each call's
 * command in a shell block, each thought as a quote.
 */

/** What a render is made from. */
export interface ChatMarkdownInput {
  /** The chat's records as they stand, its tasks' sessions included. */
  chat: FoldedChat;
  /** The chat, for the address that opens it in the app. */
  id: ChatId;
  /** The workspace, which the files the work touched are named and linked from. */
  rootDir: string;
}

/** How much of one line of reasoning or of an instruction the file keeps. */
const CLIP_LENGTH = 1000;

/** The tools whose calls the chat draws as a card of their own rather than a step of the work. */
const CARD_TOOLS = new Set<string>([
  `tool-${TOOL_NAMES.choose}`,
  `tool-${TOOL_NAMES.connectApp}`,
  `tool-${TOOL_NAMES.pickFiles}`,
]);

/**
 * Data parts no reader sees as a row of their own, which the file writes
 * where the chat shows them on what they belong to: the files, pages, apps
 * and chats in the person's message, the answer on the card that asked.
 */
const SHOWN_ON_ANOTHER = new Set<string>([
  "data-attachments",
  "data-questionAnswer",
  "data-viewContext",
]);

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** What a `connect_app` card asked for. */
const ConnectInputSchema = z.union([
  z.object({
    addresses: z
      .array(z.object({ address: z.string(), app: z.string() }))
      .optional(),
    reason: z.string().optional(),
    slugs: z.array(z.string()),
  }),
  // A call recorded before one call could name several apps.
  z.object({ reason: z.string().optional(), slug: z.string() }),
]);

/** What a `pick_files` card asked for. */
const PickInputSchema = z.object({ what: z.string() });

/** How many files or photos were picked, as the line that adds them says it. */
function pickedCount(count: number, of: "files" | "photos"): string {
  const noun = of === "photos" ? "photo" : "file";
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** One line the fold holds: a call, or a thought when there is no call. */
interface WorkLine {
  at: Date;
  /** The call the line is, for the summary to count; none for a thought. */
  call?: SessionMessagePart.ToolPart;
  /** The task's handle for a task's line; empty for the chat's own agent. */
  handle: string;
  /** When the call it names ended, where the records say so; `at` otherwise. */
  endedAt: Date;
  /** Where in the records it is, so two at the same moment keep an order. */
  order: readonly [string, string];
  /** A thought's words, or a call already written as the fold's Markdown. */
  text: string;
}

/**
 * The chat as Markdown, or nothing for a record folder that names no
 * conversation of the chat's own, which is not yet a chat to read.
 */
export function renderChatMarkdown({
  chat,
  id,
  rootDir,
}: ChatMarkdownInput): string | undefined {
  const own = ownSession(chat);
  if (!own) {
    return undefined;
  }
  const blocks: string[] = [
    frontMatter(own, id),
    `[Open this chat in ${APP_NAME}](${chatAddressOf(id)})`,
  ];
  const work = workLines(chat, own.id, rootDir);
  let taken = 0;
  let day: string | undefined;
  /** Says the day of what comes next, where the file has not said it yet. */
  const onDay = (at: Date) => {
    const heading = dayHeading(at);
    if (heading !== day) {
      day = heading;
      blocks.push(`## ${heading}`);
    }
  };
  /** The work done before `until`, as one fold, if any was. */
  const foldUpTo = (until: number | undefined) => {
    const held: WorkLine[] = [];
    while (taken < work.length) {
      const next = work[taken];
      if (!next || (until !== undefined && next.at.getTime() >= until)) {
        break;
      }
      held.push(next);
      taken += 1;
    }
    const first = held[0];
    if (!first) {
      return;
    }
    onDay(first.at);
    blocks.push(details(held));
  };
  for (const message of own.messages) {
    const said = visibleBlocks(message);
    if (said.length === 0) {
      continue;
    }
    // When the message was said rather than when its turn began: a reply
    // whose words land after three minutes of work is read after the fold
    // of that work, where the person saw it.
    const at = said[0]?.at ?? message.metadata.createdAt;
    foldUpTo(at.getTime());
    onDay(at);
    blocks.push(`### ${speaker(message)} at ${timeHeading(at)}`);
    blocks.push(...said.map((block) => block.text));
  }
  foldUpTo(undefined);
  return `${blocks.join("\n\n")}\n`;
}

/** The chat's title as the chat list shows it, which an export is named by. */
export function chatTitleOf(chat: FoldedChat): string | undefined {
  const own = ownSession(chat);
  return own && titleOf(own);
}

/** The chat's title as the chat list shows it. */
function titleOf(own: FoldedSession): string {
  return shownTitle(
    sessionOf(own).title,
    own.messages.find((message) => message.role === "user"),
  );
}

/** The chat's own conversation: the session of its records with no parent. */
function ownSession(chat: FoldedChat): FoldedSession | undefined {
  return chat.sessions.find((session) => session.parent === undefined);
}

/**
 * The file's front matter: what the chat is called, which chat it is, when it
 * began, and the project it is filed under. Nothing lists its files, its pages
 * or its apps, which the app already says.
 *
 * `chat` is the chat's address, which the link in the first line of the body
 * says again as something to click. It is no `id`: this file is a render,
 * where a draft or a project carries an `id` because the app has to find it
 * again after the person moves it.
 *
 * `title` is here so a Markdown viewer's properties panel and the file's
 * thumbnail name the conversation, and so the name survives a rename of the
 * file. `project` is singular: a chat is filed under one.
 */
function frontMatter(own: FoldedSession, id: ChatId): string {
  const project = own.settings.project?.value;
  return [
    "---",
    `title: ${yamlScalar(titleOf(own))}`,
    `chat: ${chatAddressOf(id)}`,
    `created: ${utcStamp(own.createdAt)}`,
    ...(project ? [`project: ${yamlScalar(project)}`] : []),
    "---",
  ].join("\n");
}

/** Who the message is from, as the chat shows it. */
function speaker(message: SessionMessage.WithParts): string {
  return message.role === "user" &&
    !message.parts.some((part) => part.type === "data-fromChat")
    ? "You"
    : APP_NAME;
}

/** Another chat's title, which opens it. */
function linkTo({ chat, title }: { chat: ChatId; title: string }): string {
  return `[${title}](${chatAddressOf(chat)})`;
}

/**
 * What the person sees of one message, in the order its parts are in, each
 * with when it was said.
 */
function visibleBlocks(
  message: SessionMessage.WithParts,
): { at: Date; text: string }[] {
  if (message.role !== "assistant" && message.role !== "user") {
    return [];
  }
  return message.parts.flatMap((part) => {
    const text = visibleBlock(part);
    return text === undefined || text === ""
      ? []
      : [{ at: partCreatedAt(part) ?? message.metadata.createdAt, text }];
  });
}

/** The messages a shell call sent to other chats, on its output or its facts. */
function messagesSentBlock(
  sent: ChatMessageSent[] | undefined,
): string | undefined {
  return sent
    ?.map((each) => `Messaged ${linkTo(each)}:\n\n${each.text}`)
    .join("\n\n");
}

function visibleBlock(part: SessionMessagePart.Type): string | undefined {
  switch (part.type) {
    case "text": {
      return stripDictatedMarks(renderPastedAsText(part.text)).trim();
    }
    case "file": {
      return `${part.filename ?? "A file"} (${part.mediaType})`;
    }
    case "data-stepFacts": {
      return messagesSentBlock(part.data.chatMessagesSent);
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
    case "data-suggestions":
    case "data-summarizing":
    case "data-taskEvent":
    case "data-toolResultsCleared":
    case "data-turnEndLayout":
    case "data-unknown":
    case "data-videoEvent":
    case "data-viewContext":
    case "data-workSummary":
    case "data-workspaceInstructions":
    case "reasoning":
    case "source-document":
    case "source-url":
    case "step-start":
    case "tool-ask_permission":
    case "tool-bash":
    case "tool-choose":
    case "tool-connect_app":
    case "tool-edit_file":
    case "tool-generate_image":
    case "tool-generate_video":
    case "tool-load_skill":
    case "tool-offer_feedback":
    case "tool-pick_files":
    case "tool-read_file":
    case "tool-send_to_user":
    case "tool-unavailable":
    case "tool-web_fetch":
    case "tool-web_search":
    case "tool-write_file":
    default: {
      if (isDataPart(part)) {
        return dataBlock(part);
      }
      if (part.type === "tool-bash" && part.state === "output-available") {
        return messagesSentBlock(part.output.chatMessagesSent);
      }
      return isToolPart(part) && CARD_TOOLS.has(part.type)
        ? card(part)
        : undefined;
    }
  }
}

function isDataPart(
  part: SessionMessagePart.Type,
): part is SessionMessagePart.DataPart {
  return part.type.startsWith("data-");
}

/** The data parts the file writes: every kind the chat shows, and those it shows on what they belong to. */
type WrittenName =
  | SessionMessageDataPart.NameWith<{ shown: "always" }>
  | "attachments"
  | "questionAnswer"
  | "viewContext";

type DataPartOf<N extends WrittenName> = Extract<
  SessionMessagePart.DataPart,
  { type: `data-${N}` }
>;

/** A kind the chat shows that the file leaves out, and why. */
interface LeftOut {
  leftOut: string;
}

/**
 * What the file writes for each data part it writes, or why it leaves one
 * the chat shows out. A kind the chat shows that is missing here does not
 * compile.
 */
const DATA_BLOCKS: {
  [N in WrittenName]: ((part: DataPartOf<N>) => string | undefined) | LeftOut;
} = {
  appEvent: {
    leftOut:
      "the chat draws no row for it; the reply after it says what came of it",
  },
  asks: (part) =>
    part.data.asks
      .map(
        (ask) =>
          `- ${ask.file.name}, ${ask.target}: ${clipLine(ask.instruction, CLIP_LENGTH)}`,
      )
      .join("\n"),
  attachments: (part) => {
    const { picked } = part.data;
    if (picked) {
      const names = part.data.files.map((file) => file.filename);
      return names.length === 0
        ? undefined
        : `You added ${pickedCount(names.length, picked.of)}: ${names.join(", ")}`;
    }
    const sent = [
      ...part.data.files.map((file) => file.filename),
      ...(part.data.folders ?? []).map((folder) => folder.path),
    ];
    return sent.length === 0 ? undefined : `Sent: ${sent.join(", ")}`;
  },
  bookmarkChanges: (part) =>
    part.data.changes
      .flatMap((change) => bookmarkChangeLines(change))
      .join("\n"),
  branchedFrom: (part) =>
    `Branched from [${part.data.title}](${chatAddressOf(part.data.chat)})`,
  startedFromChat: (part) =>
    `Started from [${part.data.title}](${chatAddressOf(part.data.chat)})`,
  chatChanges: (part) => chatChangesBlock(part.data.changes),
  fileChanges: (part) => {
    // As the chat draws it: what a task left in `output/`, deleted files
    // aside.
    const paths = [
      ...new Set(
        part.data.files
          .filter(
            (file) =>
              file.status !== "deleted" &&
              file.filePath.startsWith("output/") &&
              isAddressableChatFilePath(file.filePath),
          )
          .map((file) => file.filePath),
      ),
    ];
    return paths.length === 0 ? undefined : `Files: ${paths.join(", ")}`;
  },
  folderChanges: (part) => {
    // A folder granted shows where it was sent or allowed; one taken back
    // shows here.
    const removed = part.data.removed.map((folder) => folder.path);
    return removed.length === 0 ? undefined : `Removed ${removed.join(", ")}`;
  },
  videoEvent: (part) =>
    part.data.videos.map((video) => videoOutcomeLine(video)).join("\n"),
  // The words of another chat; a task's messages are not written here.
  fromChat: (part) =>
    part.data.from === undefined
      ? undefined
      : `From ${linkTo(part.data.from)}:\n\n${part.data.text}`,
  modelChange: (part) => {
    const { from, to } = part.data;
    return `Switched the model from ${from.name ?? from.modelId} to ${to.name ?? to.modelId}.`;
  },
  pageTakeover: (part) => {
    const site = part.data.page.title || part.data.page.url;
    switch (part.data.stage) {
      case "taken": {
        return `You took over ${site}.`;
      }
      case "closed": {
        return `You closed ${site}.`;
      }
      // Giving the page back or continuing draws nothing.
      case "returned":
      case "continued": {
        return undefined;
      }
    }
  },
  permissionAnswer: (part) => {
    const { answer, kind, page, target } = part.data;
    if (kind === "page") {
      const site = page?.title || page?.url || "the page";
      return answer === "declined"
        ? `You skipped what Instrument waited for on ${site}.`
        : `You finished on ${site}.`;
    }
    if (kind === "admin") {
      switch (adminOutcome(part.data).is) {
        case "by-hand": {
          return `You ran: ${target}`;
        }
        case "without-admin": {
          return `Not run as administrator: ${target}`;
        }
        case "not-allowed": {
          return `Not allowed: ${target}`;
        }
        case "ran": {
          return `Ran as administrator: ${target}`;
        }
        case "failed": {
          return `Couldn't run as administrator: ${target}`;
        }
        case "unknown": {
          return `Interrupted while running as administrator: ${target}`;
        }
      }
    }
    switch (answer) {
      case "allowed": {
        return `You allowed ${target}.`;
      }
      case "always": {
        return `You allowed ${target} from now on.`;
      }
      case "declined": {
        return `You said no to ${target}.`;
      }
      // Only a command to run as an administrator is answered these ways.
      case "ran-by-hand":
      case "without-admin": {
        return undefined;
      }
    }
  },
  printAnswer: (part) => {
    const name = shownName(part.data.file);
    switch (part.data.result) {
      case "printed":
        return `Printed “${name}”${part.data.settings ? ` (${part.data.settings})` : ""}.`;
      case "in-dialog":
        return `You printed “${name}” from the Print dialog.`;
      case "declined":
        return `You chose not to print “${name}”.`;
      case "canceled":
        return `Printing “${name}” was canceled.`;
      case "interrupted":
        return `Printing “${name}” was interrupted. It may have printed.`;
      case "failed":
        return `Couldn’t print “${name}”${part.data.message ? `: ${part.data.message}` : ""}.`;
    }
  },
  questionAnswer: (part) => {
    const { answer, questions } = part.data;
    const note = answer.note === undefined ? "" : ` You added: ${answer.note}`;
    const said = (reply: SessionMessageDataPart.QuestionReply | undefined) =>
      reply === undefined || "skipped" in reply
        ? "You skipped it."
        : `You chose ${reply.picked.map((picked) => `“${picked}”`).join(", ")}.`;
    if (questions.length === 1) {
      const [reply] = answer.replies;
      return reply === undefined || "skipped" in reply
        ? `You skipped the question.${note}`
        : `${said(reply)}${note}`;
    }
    return [
      ...questions.map(
        (question, index) => `${question} ${said(answer.replies[index])}`,
      ),
      ...(answer.note === undefined ? [] : [`You added: ${answer.note}`]),
    ].join("\n");
  },
  ratingCard: {
    leftOut:
      "it asks the person how the chat went, which is no part of the chat",
  },
  // As the chat shows it: the run's name where the person's message would
  // be, and nothing for a nudge of a run that stopped.
  scheduledRun: (part) =>
    part.data.nudge === undefined
      ? `Scheduled run: ${part.data.name}`
      : undefined,
  settingChanges: (part) =>
    part.data.changes
      .map(
        ({ after, before, title }) =>
          `Changed ${title}: ${before.label} → ${after.label}`,
      )
      .join("\n"),
  setupChanges: (part) =>
    part.data.changes
      .map((change) => {
        const { after, before, label } = setupChangeSentence(change);
        return `${before}${label}${after}`;
      })
      .join("\n"),
  taskEvent: (part) => {
    // A task's news shows in the chat where the person or the app stopped
    // it; the rest of what a task did is the fold's to say.
    const stopped = part.data.events.flatMap((event) =>
      event.stoppedBy === undefined
        ? []
        : [
            `${event.stoppedBy === "person" ? "You stopped" : "The app stopped"} the task ${event.title}.`,
          ],
    );
    return stopped.length === 0 ? undefined : stopped.join("\n");
  },
  // What the person put on the message; what was only on screen is the agent's.
  viewContext: (part) => {
    const sent = (part.data.attached ?? []).flatMap(sentChipNames);
    return sent.length === 0 ? undefined : `Sent: ${sent.join(", ")}`;
  },
};

/** What a chip on the person's message names: a link where it has an address, a file by its name, a folder by its path. */
function sentChipNames(chip: SessionMessageDataPart.SentChip): string[] {
  switch (chip.kind) {
    case "chat": {
      return [pageLink(chatAddressOf(chip.id), chip.title)];
    }
    case "page": {
      return [pageLink(chip.url, chip.title)];
    }
    case "paths": {
      return chip.items.map(({ kind, path }) =>
        kind === "file" ? shownName(path) : path,
      );
    }
    case "screen": {
      // The app's own route, or an address the person put on the message.
      const url = instrumentLinkOf(chip.url)
        ? chip.url
        : instrumentUrlOf(chip.url);
      return [url === undefined ? chip.title : pageLink(url, chip.title)];
    }
  }
}

/** What the file writes for a data part: one the chat shows, or one it shows on what it belongs to. */
function dataBlock(part: SessionMessagePart.DataPart): string | undefined {
  if (
    SessionMessageDataPart.kindOf(part.type)?.shown !== "always" &&
    !SHOWN_ON_ANOTHER.has(part.type)
  ) {
    return undefined;
  }
  // The checks above leave only the names `DATA_BLOCKS` is keyed by, each
  // paired with its own part's writer, which TypeScript cannot follow
  // through a name read off the part.
  const block = DATA_BLOCKS[part.type.slice("data-".length) as WrittenName] as
    | ((part: SessionMessagePart.DataPart) => string | undefined)
    | LeftOut;
  return "leftOut" in block ? undefined : block(part);
}

/**
 * What a turn did to the person's chats, as the chat's card says it: the
 * heading, then a line for each chat it touched, which opens that chat.
 */
function chatChangesBlock(
  changes: readonly SessionMessageDataPart.ChatChange[],
): string {
  return [
    chatChangesHeading(changes),
    ...chatChangesByChat(changes).map(({ changes: ofChat, chat }) => {
      const renamed = ofChat.findLast((change) => change.field === "title");
      const made = ofChat.find((change) => change.field === "created");
      const title = renamed?.after ?? made?.title ?? "A chat";
      return `- [${title}](${chatAddressOf(chat)}): ${ofChat.map(chatChangeWords).join(", ")}`;
    }),
  ].join("\n");
}

/** What one change did to a chat, as the chat's card says it; a project by no name, which the records do not keep. */
function chatChangeWords(change: SessionMessageDataPart.ChatChange): string {
  switch (change.field) {
    case "title": {
      return `renamed from “${change.before}”`;
    }
    case "archived": {
      return change.after ? "archived" : "unarchived";
    }
    case "starred": {
      return change.after ? "starred" : "unstarred";
    }
    case "unread": {
      return change.after ? "marked as unread" : "marked as read";
    }
    case "project": {
      return change.after === null
        ? "removed from its project"
        : "moved to a project";
    }
    case "created": {
      return change.schedule === undefined
        ? "started"
        : `scheduled “${change.schedule}”`;
    }
    case "schedule": {
      if (change.after === null) {
        return "stopped scheduling";
      }
      if (change.before && change.before.paused !== change.after.paused) {
        return change.after.paused
          ? "paused its schedule"
          : "resumed its schedule";
      }
      return change.before === null
        ? `scheduled “${change.after.name}”`
        : `changed schedule to “${change.after.name}”`;
    }
  }
}

/** A card the agent put in the chat, with what it asked. */
function card(part: SessionMessagePart.ToolPart): string | undefined {
  if (part.type === `tool-${TOOL_NAMES.choose}`) {
    const questions = chooseQuestions(part.input);
    if (questions.length === 0) {
      return undefined;
    }
    return questions
      .map(({ choices, question }) =>
        [
          `Asked: ${question}`,
          ...choices.map((choice) => `- ${choice.label}`),
        ].join("\n"),
      )
      .join("\n\n");
  }
  if (part.type === `tool-${TOOL_NAMES.pickFiles}`) {
    const asked = PickInputSchema.safeParse(part.input);
    return asked.success
      ? `Asked you to choose ${asked.data.what}.`
      : undefined;
  }
  const asked = ConnectInputSchema.safeParse(part.input);
  if (!asked.success) {
    return undefined;
  }
  const { reason } = asked.data;
  const slugs = "slugs" in asked.data ? asked.data.slugs : [asked.data.slug];
  const { addresses = [] } = "slugs" in asked.data ? asked.data : {};
  return [
    ...(slugs.length === 0 ? [] : [`Asked to connect ${slugs.join(", ")}.`]),
    ...addresses.map(
      ({ address, app }) => `Asked to send the ${app} key to ${address}.`,
    ),
    ...(reason === undefined ? [] : [reason]),
  ].join(" ");
}

/**
 * The work of a stretch, as one `<details>`: how long it ran and what it did
 * in the summary, and under it each step as Markdown: a call's label in bold
 * with how it ended, its command in a shell block and what it touched or why
 * it failed under that, and a thought as a quote. A task's steps carry its
 * handle in front.
 */
function details(held: WorkLine[]): string {
  const first = held[0];
  if (!first) {
    return "";
  }
  // To the end of the last call to finish rather than to when it was made: a
  // fold whose one call ran for two minutes took two minutes.
  const ended = Math.max(...held.map((line) => line.endedAt.getTime()));
  const summary = [
    `Worked for ${spokenDuration(ended - first.at.getTime())}`,
    ...workFoldFacts(held.flatMap((line) => (line.call ? [line.call] : []))),
  ].join(" · ");
  return [
    "<details>",
    `<summary>${escaped(summary)}</summary>`,
    "",
    ...held.map(step),
    "</details>",
  ].join("\n");
}

/** One line of work as the Markdown a fold shows it in, ending in a blank line. */
function step(line: WorkLine): string {
  if (line.call) {
    return `${line.text}\n`;
  }
  const quoted = inlineMarkdown(line.text)
    .split("\n")
    .map((each) => (each.trim() === "" ? ">" : `> ${each}`));
  const who = line.handle ? [`> **${inlineMarkdown(line.handle)}**`, ">"] : [];
  return [...who, ...quoted, ""].join("\n");
}

/**
 * Every line of work the chat's sessions hold, oldest first: its own agent's
 * reasoning and calls, and each of its tasks' under its handle. Ordered by
 * when each happened, and for two at the same moment by the session and the
 * part they are, so the order never comes from how the records were read.
 */
function workLines(
  chat: FoldedChat,
  own: StoreId.Session,
  rootDir: string,
): WorkLine[] {
  const lines: WorkLine[] = [];
  for (const session of chat.sessions) {
    const handle = session.id === own ? "" : (session.handle ?? session.id);
    for (const message of session.messages) {
      if (message.role !== "assistant") {
        continue;
      }
      for (const part of message.parts) {
        const at = partCreatedAt(part) ?? message.metadata.createdAt;
        const endedAt = partEndedAt(part) ?? at;
        const order = [session.id, part.metadata.id] as const;
        if (part.type === "reasoning") {
          const text = part.text.trim();
          if (text !== "") {
            lines.push({
              at,
              endedAt,
              handle,
              order,
              text: text.slice(0, CLIP_LENGTH),
            });
          }
          continue;
        }
        if (!isToolPart(part) || CARD_TOOLS.has(part.type)) {
          continue;
        }
        lines.push({
          at,
          call: part,
          endedAt,
          handle,
          order,
          text: workFoldStep(part, rootDir, handle),
        });
      }
    }
  }
  return lines.toSorted(
    (a, b) =>
      a.at.getTime() - b.at.getTime() ||
      compare(a.order[0], b.order[0]) ||
      compare(a.order[1], b.order[1]),
  );
}

/** The day a moment falls on in UTC, as the heading says it. */
function dayHeading(at: Date): string {
  const weekday = WEEKDAYS[at.getUTCDay()] ?? "";
  const month = MONTHS[at.getUTCMonth()] ?? "";
  return `${weekday}, ${month} ${at.getUTCDate().toString()}, ${at.getUTCFullYear().toString()}`;
}

/** The time of day a moment falls at in UTC, as a heading says it. */
function timeHeading(at: Date): string {
  const hour = at.getUTCHours();
  const minute = at.getUTCMinutes();
  const half = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve.toString()}:${minute.toString().padStart(2, "0")} ${half} UTC`;
}

/** A name as a YAML scalar, quoted where plain text would read as something else. */
function yamlScalar(value: string): string {
  return /^[\w ][\w ().-]*$/.test(value) && value.trim() === value
    ? value
    : `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** A line of work as HTML text, so nothing in it is read as markup. */
function escaped(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function compare(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
