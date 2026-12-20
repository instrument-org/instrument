import {
  type ExceptionEvent,
  ExceptionEventSchema,
} from "@instrument-org/shared/exceptions";
// Types alone: the worker must not load the running workspace.
import type { Action, ChatId } from "@instrument-org/workspace/electron";
import { parseRecordFileName } from "@instrument-org/workspace/record-file-names";
import { outlineSessionLog } from "@instrument-org/workspace/report-outline";
import fs from "node:fs";
import path from "node:path";
import { type Worker, type WorkerOptions } from "node:worker_threads";
import { z } from "zod";

import {
  type ChatFeedbackDescription,
  type ChatTrim,
  type FeedbackDescription,
  type FeedbackFile,
  type FeedbackItem,
  MAX_REPORT_BYTES,
  MAX_REPORT_FILES,
} from "@/shared/problem-reports";

import {
  createReportRedactor,
  type ReportKnownValues,
  type ReportRedactor,
} from "./report-redaction";

// What feedback offers, made from what main gathers: the chat read from its
// record folder, what the person did, and the diagnostics, each redacted.
// Nothing here imports Electron or the running workspace, so it runs in the
// worker `describeInWorker` starts (`feedback-description-worker.ts`), off
// main: a long chat's records take seconds to read and redact.

/** What main gathers for feedback, as plain data a worker can be handed. */
export type FeedbackSources = {
  /** What `diagnostics/about.json` says of the app and computer, the chat aside. */
  about: { app: unknown } & Record<string, unknown>;
  /** What the person did in the app, oldest first. */
  actions: readonly Action[];
  /** The chat the feedback is about, when there is one. */
  chat?: {
    /** Its record folder. */
    dir: string;
    id: ChatId;
    sessions: readonly { id: string; parentId?: string; title: string }[];
    startedWith: string | undefined;
  };
  /** The errors recorded lately, newest first, not yet redacted. */
  events: readonly ExceptionEvent[];
  /** What every report takes out; `chatId` is the chat's, added here. */
  known: Omit<ReportKnownValues, "chatId">;
  /** The end of the app's log. */
  logLines: readonly string[];
  /** What the system calls the computer, for the diagnostics' label. */
  thisComputer: string;
};

/**
 * What feedback can carry, as `describeFeedback` hands it to the dialog:
 * every part redacted with what the chat's records name, so what Show
 * details shows is what is sent.
 */
export async function describeFeedbackSources(
  sources: FeedbackSources,
): Promise<FeedbackDescription> {
  const { chat, known } = sources;
  const redactor = createReportRedactor({ ...known, chatId: chat?.id });
  const chatItem = chat
    ? chatFeedback({
        files: redactor.chatFiles(await readChatFiles(chat.dir)),
        sessions: chat.sessions,
      })
    : undefined;
  return {
    actions: actionsFeedback(sources.actions, redactor),
    chat: chatItem,
    diagnostics: diagnosticsItem(
      sources,
      chat && {
        id: chat.id,
        startedWith: chat.startedWith,
        trimmed: chatItem?.trimmed,
      },
      redactor,
    ),
    // A chat id spells out its title, which goes only with the chat.
    ...(chat && {
      diagnosticsWithoutChat: diagnosticsItem(
        sources,
        { startedWith: chat.startedWith },
        createReportRedactor(known),
      ),
    }),
  };
}

/**
 * `describeFeedbackSources` in the worker `start` makes, which ends once it
 * answers. Rejects when the worker fails or ends without an answer.
 */
export function describeInWorker(
  start: (options: WorkerOptions) => Worker,
  sources: FeedbackSources,
): Promise<FeedbackDescription> {
  return new Promise((resolve, reject) => {
    const worker = start({ name: "feedback-description", workerData: sources });
    worker.once("message", (description: FeedbackDescription) => {
      resolve(description);
      void worker.terminate();
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      reject(
        new Error(
          `The feedback worker ended with ${code.toString()} before answering`,
        ),
      );
    });
  });
}

/** A chat's record files, read from its folder. */
async function readChatFiles(dir: string): Promise<ChatFile[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  return Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isFile() && parseRecordFileName(entry.name) !== undefined,
      )
      .map(async (entry) => {
        const content = await fs.promises.readFile(
          path.join(dir, entry.name),
          "utf8",
        );
        return { content, name: entry.name };
      }),
  );
}

/**
 * The diagnostics feedback offers, as one item: what app and computer it
 * came from, the errors recorded lately, and the end of the app's log,
 * redacted as the chat is.
 */
function diagnosticsItem(
  { about, events, logLines, thisComputer }: FeedbackSources,
  chat:
    | undefined
    | {
        id?: ChatId;
        startedWith: string | undefined;
        trimmed?: ChatTrim;
      },
  redactor: ReportRedactor,
): FeedbackItem {
  const { app, ...rest } = about;
  const redacted = events.map((event) => redactEvent(redactor, event));
  return feedbackItem({
    ...(redacted.length > 0 && { events: redacted }),
    files: [
      {
        content: JSON.stringify(
          {
            app,
            ...(chat && {
              chat: {
                ...(chat.id && { id: chat.id }),
                startedWith: chat.startedWith ?? null,
                // A chat cut to fit the report, so whoever reads it knows it is partial.
                ...(chat.trimmed && { trimmed: chat.trimmed }),
              },
            }),
            ...rest,
          },
          null,
          2,
        ),
        label: `About ${thisComputer} and app`,
        path: "diagnostics/about.json",
      },
      ...(logLines.length > 0
        ? [
            {
              content: redactor.log(`${logLines.join("\n")}\n`),
              label: "App log",
              path: FEEDBACK_LOG_PATH,
            },
          ]
        : []),
    ],
    id: "diagnostics",
    kind: "diagnostics",
    label: "Diagnostics",
  });
}

export function redactEvent(
  redactor: ReportRedactor,
  event: ExceptionEvent,
): ExceptionEvent {
  return ExceptionEventSchema.parse(redactor.deepLog(event));
}

/** Where the app's log goes in a feedback report. */
export const FEEDBACK_LOG_PATH = "diagnostics/app.log";

/** Where what the person did in the app goes in a feedback report. */
export const FEEDBACK_ACTIONS_PATH = "diagnostics/actions.jsonl";

/**
 * The most of what the person did that feedback carries, its newest lines:
 * small beside the chat and the log, so a report trimmed to fit never has
 * to cut it.
 */
const FEEDBACK_ACTIONS_BYTES = 256 * 1024;

/**
 * The most a chat may add to a feedback report: the report's cap, less what
 * the person did in the app, which is never cut, and room for the note, the
 * title and the diagnostics' own details.
 */
const FEEDBACK_CHAT_BYTES =
  MAX_REPORT_BYTES - FEEDBACK_ACTIONS_BYTES - 64 * 1024;

/**
 * The most files a chat may add to a feedback report, leaving room for the
 * write-up, what the person did, the diagnostics and the captures.
 */
const FEEDBACK_CHAT_FILES = MAX_REPORT_FILES - 8;

/** A name that can stand in a report's path, which a sync engine's copy (`… 2.jsonl`) cannot. */
const PLAIN_NAME = /^[A-Za-z0-9._-]+$/;

type ChatFile = { content: string; name: string };

/**
 * A chat as feedback offers it: one item, every session's log as the outline
 * has it (the chat's own first, then its tasks), then the chat's settings.
 * Each file goes as `chat/<name on disk>`, so the folder can be laid out
 * again from the report. A device's state, the notes a handoff leaves,
 * blobs, attachments and the work folder never go: the state names the pages
 * its tabs had open, and the notes are the agent's summary of what it read.
 * A chat over `maxBytes` or `maxFiles` keeps its newest records
 * (`trimmedToFit`).
 */
export function chatFeedback({
  files,
  maxBytes = FEEDBACK_CHAT_BYTES,
  maxFiles = FEEDBACK_CHAT_FILES,
  sessions,
}: {
  files: readonly ChatFile[];
  maxBytes?: number;
  maxFiles?: number;
  sessions: readonly { id: string; parentId?: string; title: string }[];
}): ChatFeedbackDescription | undefined {
  const plain = files.filter((file) => PLAIN_NAME.test(file.name));
  const logs = new Map<string, ChatFile[]>();
  for (const file of plain) {
    const record = parseRecordFileName(file.name);
    if (record?.kind === "log") {
      const session = record.session;
      logs.set(session, [...(logs.get(session) ?? []), file]);
    }
  }
  const known = new Set(sessions.map((session) => session.id));
  const ordered = [
    ...sessions,
    // A log whose session the records could not name still goes.
    ...[...logs.keys()]
      .filter((id) => !known.has(id))
      .map((id) => ({ id, parentId: id, title: id })),
  ];
  const outline: FeedbackFile[] = [];
  const taskLogs: { index: number; session: string }[] = [];
  const ownLogs: number[] = [];
  for (const session of ordered) {
    for (const file of logs.get(session.id) ?? []) {
      if (session.parentId) {
        taskLogs.push({ index: outline.length, session: session.id });
      } else {
        ownLogs.push(outline.length);
      }
      outline.push({
        content: outlineSessionLog(newestRecordsOnly(file.content)).content,
        label: session.parentId
          ? `Task: ${session.title}`
          : `“${session.title}”`,
        path: `chat/${file.name}`,
      });
    }
  }
  if (outline.length === 0) {
    return undefined;
  }
  for (const file of plain.filter(
    (each) => parseRecordFileName(each.name)?.kind === "settings",
  )) {
    outline.push({
      content: file.content,
      label: "Chat settings",
      path: `chat/${file.name}`,
    });
  }
  const own = ordered.find((session) => !session.parentId);
  const fit = trimmedToFit({
    files: outline,
    maxBytes,
    maxFiles,
    ownLogs,
    // Session ids sort by when the session started, so the oldest tasks go first.
    taskLogs: taskLogs
      .toSorted((a, b) => a.session.localeCompare(b.session))
      .map((taskLog) => taskLog.index),
  });
  return {
    item: feedbackItem({
      files: fit.files,
      id: "chat",
      kind: "chat",
      label: "This chat",
    }),
    title: own ? `“${own.title}”` : "This chat",
    ...(fit.trimmed && { trimmed: fit.trimmed }),
  };
}

/**
 * A session log with only the newest record of each message and part. A
 * streamed message or tool call writes itself again at each stage, and a
 * reader keeps only the newest of each id (`fold.ts`), so the earlier
 * copies add bytes and nothing the chat shows; leaving them out lets a long
 * chat fit a report before `trimmedToFit` drops anything a reader would see.
 */
export function newestRecordsOnly(content: string): string {
  const lines = content.split(/(?<=\n)/);
  const keys = lines.map(recordKey);
  const newest = new Map<string, number>();
  for (const [index, key] of keys.entries()) {
    if (key !== undefined) {
      newest.set(key, index);
    }
  }
  return lines
    .filter((_, index) => {
      const key = keys[index];
      return key === undefined || newest.get(key) === index;
    })
    .join("");
}

const KeyedRecordSchema = z.union([
  z.object({ message: z.object({ id: z.string() }), t: z.literal("message") }),
  z.object({
    part: z.object({ metadata: z.object({ id: z.string() }) }),
    t: z.literal("part"),
  }),
]);

/** The id a reader keeps only the newest record of, for a message or a part. */
function recordKey(line: string): string | undefined {
  let record: unknown;
  try {
    record = JSON.parse(line);
  } catch {
    return undefined;
  }
  const parsed = KeyedRecordSchema.safeParse(record);
  if (!parsed.success) {
    return undefined;
  }
  return parsed.data.t === "message"
    ? `message ${parsed.data.message.id}`
    : `part ${parsed.data.part.metadata.id}`;
}

/**
 * A chat's files cut to fit a report. Over `maxFiles`, whole task logs go,
 * oldest first. Over `maxBytes`, the oldest records go from the tasks' logs,
 * then the chat's own, each log keeping its first line, the session's
 * header, so every file is still whole records and the folder still lays
 * out as a shorter chat. `trimmed` counts what went, for the diagnostics.
 */
function trimmedToFit({
  files,
  maxBytes,
  maxFiles,
  ownLogs,
  taskLogs,
}: {
  files: readonly FeedbackFile[];
  maxBytes: number;
  maxFiles: number;
  ownLogs: readonly number[];
  /** Oldest first. */
  taskLogs: readonly number[];
}): { files: FeedbackFile[]; trimmed?: ChatTrim } {
  const records = (content: string) =>
    content.split("\n").filter(Boolean).length;
  const droppedLogs = new Set(
    taskLogs.slice(0, Math.max(0, files.length - maxFiles)),
  );
  let droppedRecords = 0;
  const kept = files.map((file, index) => {
    if (droppedLogs.has(index)) {
      droppedRecords += records(file.content);
      return undefined;
    }
    return file;
  });
  let over =
    itemBytes({ files: kept.filter((file) => file !== undefined) }) - maxBytes;
  for (const index of [...taskLogs, ...ownLogs]) {
    const file = kept[index];
    if (over <= 0) {
      break;
    }
    if (!file) {
      continue;
    }
    // A line's share of the body is its own JSON escaping.
    const lines = file.content.split(/(?<=\n)/);
    let drop = 1;
    while (drop < lines.length && over > 0) {
      over -= jsonBytes(lines[drop]) - 2;
      drop += 1;
    }
    droppedRecords += drop - 1;
    kept[index] = {
      ...file,
      content: [lines[0] ?? "", ...lines.slice(drop)].join(""),
    };
  }
  return {
    files: kept.filter((file) => file !== undefined),
    ...(droppedRecords > 0 && {
      trimmed: { droppedLogs: droppedLogs.size, droppedRecords },
    }),
  };
}

function feedbackItem(item: Omit<FeedbackItem, "bytes">): FeedbackItem {
  return { ...item, bytes: itemBytes(item) };
}

/** What an item adds to a report's body: its files and events as JSON. */
function itemBytes({
  events = [],
  files,
}: Pick<FeedbackItem, "events" | "files">) {
  return (
    files.reduce(
      (sum, file) =>
        sum + jsonBytes({ content: file.content, path: file.path }) + 1,
      0,
    ) + events.reduce((sum, event) => sum + jsonBytes(event) + 1, 0)
  );
}

export function jsonBytes(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value));
}

/** What follows a name's last dot when it is an extension, lowercased: a few letters and digits, which a part of the name after a dot rarely is. */
const EXTENSION = /^[a-z0-9]{1,8}$/;

/**
 * A file or folder as feedback names it: what kind of file, never its name
 * or where it is. A name whose last dot is followed by anything but an
 * extension (`Dr. Patel records`) is named as a folder is.
 */
function pathKind(filePath: string): string {
  const name = path.basename(filePath.replace(/[\\/]+$/, ""));
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return EXTENSION.test(extension) ? `a .${extension} file` : "a folder";
}

/** A page's address as feedback names it: its site alone. */
function siteAddress(url: string): string {
  const parsed = URL.parse(url);
  return parsed && parsed.origin !== "null" ? parsed.origin : "a page";
}

/**
 * One thing the person did as feedback sends it: enough to tell how they
 * used the app and nothing about what it was used on. A file or folder is
 * its kind (`a .pdf file`, `a folder`), a page its site, a chat and a
 * task go without their titles, and an error's quoted names are taken
 * out. Apps, settings, screens and versions are the app's own words and
 * stay.
 */
export function redactedAction(action: Action): Action {
  switch (action.kind) {
    case "folder": {
      const { selected: _, ...rest } = action;
      return { ...rest, path: "a folder" };
    }
    case "file":
    case "open-with":
    case "edit":
    case "new-folder": {
      return { ...action, path: pathKind(action.path) };
    }
    case "download": {
      return {
        at: action.at,
        kind: "download",
        path: pathKind(action.path),
        ...(action.url === undefined ? {} : { url: siteAddress(action.url) }),
      };
    }
    case "move":
    case "copy": {
      return {
        ...action,
        from: "a folder",
        names: action.names.map(pathKind),
        to: "a folder",
      };
    }
    case "rename": {
      return {
        ...action,
        from: pathKind(action.from),
        to: pathKind(action.to),
      };
    }
    case "trash":
    case "put-back": {
      return { ...action, paths: action.paths.map(pathKind) };
    }
    case "change": {
      return redactedChange(action);
    }
    case "page": {
      return { at: action.at, kind: "page", url: siteAddress(action.url) };
    }
    case "chat": {
      return { ...action, id: "", title: "another chat" };
    }
    case "permission": {
      return {
        ...action,
        ...(action.id === undefined ? {} : { id: "", title: "a chat" }),
        ...(action.path === undefined ? {} : { path: "a folder" }),
      };
    }
    case "error": {
      return {
        ...action,
        message: action.message.replaceAll(/“[^”]*”|"[^"]*"/g, "“…”"),
      };
    }
    case "screen": {
      // A task's screen names the task, which is the person's own words.
      return action.name.startsWith("Tasks ›")
        ? { ...action, name: "Tasks" }
        : action;
    }
    default: {
      return action;
    }
  }
}

/**
 * A change to one of the app's own things without the person's names for
 * them: a chat's, project's, memory's, workspace's or bookmark's name
 * becomes its kind, the name a project had before a rename is dropped, the
 * folder a workspace moved to becomes `a folder`, and the project a folder
 * was added to or removed from `a project`.
 * An extension, what browsing data was cleared, how many bookmarks and a
 * model are no one's own words and stay.
 */
function redactedChange(action: Extract<Action, { kind: "change" }>): Action {
  // Each thing and what was done to it is listed, with no default, so a new
  // one does not compile until it is said here which of its words are the
  // person's.
  switch (action.thing) {
    case "chat": {
      switch (action.did) {
        case "undone": {
          return { ...action, name: "a chat" };
        }
        case "renamed": {
          const { from: _from, ...rest } = action;
          return { ...rest, id: "", name: "a chat" };
        }
        case "moved": {
          return {
            ...action,
            id: "",
            name: "a chat",
            ...(action.to === undefined ? {} : { to: "a project" }),
          };
        }
        case "archived":
        case "model changed":
        case "put back":
        case "trashed":
        case "unarchived": {
          return { ...action, id: "", name: "a chat" };
        }
      }
    }
    case "bookmark": {
      switch (action.did) {
        case "added":
        case "removed": {
          return { ...action, name: "a bookmark" };
        }
      }
    }
    case "memory": {
      switch (action.did) {
        case "forgotten":
        case "put back":
        case "undone": {
          return { ...action, name: "a memory" };
        }
      }
    }
    case "project": {
      switch (action.did) {
        case "renamed": {
          const { from: _from, ...rest } = action;
          return { ...rest, name: "a project" };
        }
        case "created":
        case "removed":
        case "restored":
        case "undone": {
          return { ...action, name: "a project" };
        }
      }
    }
    case "workspace": {
      switch (action.did) {
        case "moved": {
          return { ...action, name: "a workspace", to: "a folder" };
        }
        case "created":
        case "opened":
        case "removed": {
          return { ...action, name: "a workspace" };
        }
      }
    }
    case "folder": {
      switch (action.did) {
        case "added": {
          return { ...action, name: "a folder", to: "a project" };
        }
        case "removed": {
          return {
            ...action,
            name: "a folder",
            ...(action.from === undefined ? {} : { from: "a project" }),
          };
        }
        case "loaded": {
          return { ...action, name: "a folder" };
        }
      }
    }
    case "bookmarks": {
      switch (action.did) {
        case "added":
        case "removed":
        case "undone": {
          return action;
        }
      }
    }
    case "browsing data": {
      return action satisfies { did: "cleared" };
    }
    case "extension": {
      switch (action.did) {
        case "added":
        case "removed":
        case "turned off":
        case "turned on": {
          return action;
        }
      }
    }
  }
}

/**
 * What the person did in the app as one item of feedback, a JSON line per
 * action, each with its names and places taken out (`redactedAction`) and
 * then redacted as the rest of the report is: the newest that fit
 * `FEEDBACK_ACTIONS_BYTES`, or nothing when they did nothing.
 */
export function actionsFeedback(
  actions: readonly Action[],
  redactor: Pick<ReportRedactor, "deep">,
): FeedbackItem | undefined {
  const lines: string[] = [];
  let bytes = 0;
  for (const action of actions.toReversed()) {
    const line = `${JSON.stringify(redactor.deep(redactedAction(action)))}\n`;
    bytes += Buffer.byteLength(line);
    if (bytes > FEEDBACK_ACTIONS_BYTES) {
      break;
    }
    lines.push(line);
  }
  if (lines.length === 0) {
    return undefined;
  }
  return feedbackItem({
    files: [
      {
        content: lines.toReversed().join(""),
        label: "Your activity",
        path: FEEDBACK_ACTIONS_PATH,
      },
    ],
    id: "actions",
    kind: "actions",
    label: "Your activity",
  });
}
