import path from "node:path";
import { z } from "zod";

import { stateNotes } from "../../src/lib/state-notes";
import { SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { SessionMessagePart } from "../../src/schemas/session/message-part";
import { SessionMessageRelaxedPart } from "../../src/schemas/session/message-relaxed-part";
import type { BashTool } from "../../src/tools/bash";
import {
  type CommandRun,
  loggedCall,
  type LoggedPart,
  readLoggedParts,
  sessionLogs,
} from "./chat-logs.ts";

/**
 * What the agent's commands and the notes attached to them did across many
 * chats, counted from the chats' own records: how often each ran, how often it
 * failed and with what message, and what the agent did right after each note.
 *
 * Reads any folder holding `ses_*.jsonl` logs, so a workspace's
 * `.instrument/chats` and the files of a problem report both work. A report
 * replaces most text with its length and leaves out some notes, so a note it
 * never counts may only be missing from it.
 *
 * A standing picture (`state` cadence: the project, the view, the browser's
 * tabs) is stored on every message, and is counted only where `stateNotes`
 * says the model was told it, at the size of what it was told. Each log is
 * read alone, so the first picture in a task's log counts even where its
 * chat had told it the same, and so does the first in each computer's log of
 * one session. A picture told again because a rollover cut it is not counted
 * again. Every other stored note is counted as sent, though a few
 * are kept for the app alone.
 */

const CommandInputSchema = z.looseObject({ command: z.string() });
const RequestNoteSchema = z.looseObject({ kind: z.string() });

/**
 * Whether each field of a bash result is a note: something the agent is told
 * beside the command's output (`toModelOutput` in `tools/bash.ts`). The rest
 * are the result itself, or are stored for the app and never told. A field
 * the result gains has to be placed here before this compiles.
 */
const IS_RESULT_NOTE = {
  appBesides: true,
  appWaits: true,
  browserFailures: true,
  browserNews: true,
  browserSkill: true,
  connectionDrops: true,
  diskSpace: true,
  hiddenErrors: true,
  jobsEnded: true,
  pageAfter: true,
  pageDownloads: true,
  repoInstructions: true,
  screenshot: true,
  tabPlace: true,
  unshownRefusals: true,
  windowPicture: true,

  admin: false,
  backgrounded: false,
  durationMs: false,
  exitCode: false,
  logFilePath: false,
  logOmittedBytes: false,
  logWriteError: false,
  movedForMessageFrom: false,
  omittedBytes: false,
  output: false,
  pids: false,
  processId: false,
  spillFilePath: false,
  spilled: false,

  appGuides: false,
  asks: false,
  chatMessagesSent: false,
  command: false,
  commands: false,
  handOffs: false,
  pageLoads: false,
  ran: false,
  stderr: false,
} satisfies Record<
  keyof Parameters<typeof BashTool.toModelOutput>[0]["output"],
  boolean
>;

const RESULT_NOTES = Object.entries(IS_RESULT_NOTE).flatMap(([name, isNote]) =>
  isNote ? [name] : [],
);

/** The row that shows what follows any call, to read each note's row against. */
const EVERY_CALL = "(every call)";

type Step =
  | {
      at: string;
      doing: string;
      error: string | undefined;
      errored: boolean;
      key: string;
      kind: "call";
      notes: { name: string; size: number }[];
      runs: CommandRun[];
      tool: string;
    }
  | { at: string; key: string; kind: "note"; name: string; size: number }
  | { at: string; key: string; kind: "reply" | "user" };

interface Tally {
  chats: Set<string>;
  failed: number;
  refused: number;
  silent: number;
  total: number;
}

interface NoteTally {
  chats: Set<string>;
  next: Map<string, number>;
  size: number;
  total: number;
}

export interface AgentUsage {
  chats: number;
  errors: { chats: number; count: number; message: string; program: string }[];
  from: string;
  notes: {
    averageSize: number;
    chats: number;
    name: string;
    next: { share: number; step: string }[];
    total: number;
  }[];
  programs: UsageRow[];
  sessions: number;
  to: string;
  tools: UsageRow[];
}

export interface UsageRow {
  chats: number;
  /** Runs that ended in failure and said why. */
  failed: number;
  name: string;
  refused: number;
  /** Runs that ended in failure and said nothing, as a search with no match does. */
  silent: number;
  total: number;
}

/** `agent-browser click`, `instrument window`, or the first program's name. */
function whatACallDid(tool: string, input: unknown, runs: { name: string }[]) {
  if (tool !== "bash") {
    return tool;
  }
  const command = CommandInputSchema.safeParse(input).data?.command ?? "";
  const [own] = /\b(?:agent-browser|instrument)\s+[a-z]+/.exec(command) ?? [];
  return own?.replace(/\s+/, " ") ?? runs[0]?.name ?? "bash";
}

function readPart({ at, id, part }: LoggedPart): Step | undefined {
  const call = loggedCall(part);
  if (call) {
    const { failed, result, tool } = call;
    const runs = result.ran ?? [];
    return {
      at,
      doing: whatACallDid(tool, part.input, runs),
      error: part.errorText,
      errored: failed,
      // A chat branched from another carries its calls over under new ids.
      key: `${at} ${tool} ${JSON.stringify(part.input)}`,
      kind: "call",
      notes: RESULT_NOTES.flatMap((name) => {
        const value = result[name];
        return value === undefined
          ? []
          : [{ name, size: JSON.stringify(value).length }];
      }),
      runs,
      tool,
    };
  }
  if (part.type.startsWith("data-")) {
    const kind = RequestNoteSchema.safeParse(part.data).data?.kind;
    const name = part.type.slice("data-".length);
    const said = JSON.stringify(part.data ?? null);
    return {
      at,
      key: `${at} ${name} ${said}`,
      kind: "note",
      name: name === "requestNote" && kind ? `${name} ${kind}` : name,
      size: said.length,
    };
  }
  return part.type === "text"
    ? { at, key: `${at} text ${id ?? ""}`, kind: "reply" }
    : undefined;
}

/** Whether a part of this type is a standing picture, told only through `stateNotes`. */
function isPicture(type: string): boolean {
  return SessionMessageDataPart.kindOf(type)?.cadence === "state";
}

/**
 * A stored part's picture as the model is told it, or undefined for any other
 * part and for one this build cannot read, which tells the model nothing.
 */
function readPicture(part: unknown): SessionMessagePart.DataPart | undefined {
  const stored = SessionMessageRelaxedPart.Schema.safeParse(part).data;
  if (!stored?.type.startsWith("data-")) {
    return undefined;
  }
  const read = SessionMessagePart.coerce(stored);
  return "data" in read && isPicture(read.type) ? read : undefined;
}

/** A session's steps in the order they began, each as its log last wrote it. */
async function readSteps(file: string): Promise<Step[]> {
  const tell = stateNotes();
  return (await readLoggedParts(file)).flatMap((logged): Step[] => {
    const step = readPart(logged);
    if (step?.kind === "note") {
      const picture = readPicture(logged.part);
      if (picture === undefined) {
        return isPicture(logged.part.type) ? [] : [step];
      }
      const said = tell(picture);
      return said === undefined
        ? []
        : [
            {
              ...step,
              name: picture.type.slice("data-".length),
              size: said.length,
            },
          ];
    }
    if (step?.kind === "reply" && logged.role === "user") {
      return [{ at: step.at, key: step.key, kind: "user" }];
    }
    return step ? [step] : [];
  });
}

/** An error's first line with its names, addresses and numbers taken out, so the same error counts once. */
function errorShape(stderr: string): string | undefined {
  return stderr
    .split("\n")
    .map((each) => each.trim())
    .find((each) => each !== "")
    ?.replaceAll(/https?:\/\/\S+/g, "<url>")
    .replaceAll(/"[^"]*"|'[^']*'|`[^`]*`|“[^”]*”/g, "<text>")
    .replaceAll(/(?:~|\.{0,2})\/[^\s:,)]+/g, "<path>")
    .replaceAll(/@e\d+|\b(?:tab|ses|msg)_\w+/g, "<id>")
    .replaceAll(/\d+/g, "#")
    .slice(0, 160);
}

function bump(map: Map<string, number>, key: string, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

function rows(tallies: Map<string, Tally>): UsageRow[] {
  return [...tallies]
    .map(([name, tally]) => ({
      chats: tally.chats.size,
      failed: tally.failed,
      name,
      refused: tally.refused,
      silent: tally.silent,
      total: tally.total,
    }))
    .sort((a, b) => b.total - a.total);
}

/** What the agent did next: its next call, its reply, or nothing before the person wrote again. */
function nextStep(steps: Step[], index: number): string {
  for (const step of steps.slice(index + 1)) {
    if (step.kind === "call") {
      return step.doing;
    }
    if (step.kind === "user") {
      return "(stopped)";
    }
  }
  return "(stopped)";
}

export async function readAgentUsage(
  folders: string[],
  { before = "9999", since = "" }: { before?: string; since?: string } = {},
): Promise<AgentUsage> {
  const files = (await Promise.all(folders.map(sessionLogs))).flat().sort();
  const seen = new Set<string>();
  const chats = new Set<string>();
  const sessions = new Set<string>();
  const tools = new Map<string, Tally>();
  const programs = new Map<string, Tally>();
  const notes = new Map<string, NoteTally>();
  const errors = new Map<
    string,
    { chats: Set<string>; count: number; message: string; program: string }
  >();
  let from = "";
  let to = "";

  const tally = (
    map: Map<string, Tally>,
    name: string,
    chat: string,
    add: Omit<Tally, "chats">,
  ) => {
    const row = map.get(name) ?? {
      chats: new Set<string>(),
      failed: 0,
      refused: 0,
      silent: 0,
      total: 0,
    };
    row.chats.add(chat);
    row.failed += add.failed;
    row.refused += add.refused;
    row.silent += add.silent;
    row.total += add.total;
    map.set(name, row);
  };
  const noted = (name: string, size: number, chat: string, next: string) => {
    const row = notes.get(name) ?? {
      chats: new Set<string>(),
      next: new Map<string, number>(),
      size: 0,
      total: 0,
    };
    row.chats.add(chat);
    row.size += size;
    row.total += 1;
    bump(row.next, next);
    notes.set(name, row);
  };

  const erred = (
    program: string,
    message: string,
    chat: string,
    count: number,
  ) => {
    const key = `${program}\n${message}`;
    const row = errors.get(key) ?? {
      chats: new Set<string>(),
      count: 0,
      message,
      program,
    };
    row.chats.add(chat);
    row.count += count;
    errors.set(key, row);
  };

  for (const file of files) {
    const chat = path.dirname(file);
    const steps = await readSteps(file);
    for (const [index, step] of steps.entries()) {
      if (step.at < since || step.at >= before || seen.has(step.key)) {
        continue;
      }
      seen.add(step.key);
      chats.add(chat);
      sessions.add(file);
      from = from === "" || step.at < from ? step.at : from;
      to = step.at > to ? step.at : to;
      if (step.kind === "note") {
        noted(step.name, step.size, chat, nextStep(steps, index));
      }
      if (step.kind !== "call") {
        continue;
      }
      tally(tools, step.tool, chat, {
        failed: step.errored ? 1 : 0,
        refused: 0,
        silent: 0,
        total: 1,
      });
      noted(EVERY_CALL, 0, chat, nextStep(steps, index));
      const said = errorShape(step.error ?? "");
      if (said !== undefined) {
        erred(step.tool, said, chat, 1);
      }
      for (const note of step.notes) {
        noted(`result ${note.name}`, note.size, chat, nextStep(steps, index));
      }
      for (const run of step.runs) {
        const ended = run.failed ?? 0;
        const message = errorShape(run.stderr ?? "");
        const failed = message === undefined ? 0 : ended;
        tally(programs, run.name, chat, {
          failed,
          refused: run.refused?.length ?? 0,
          silent: ended - failed,
          total: run.count,
        });
        if (message !== undefined && failed > 0) {
          erred(run.name, message, chat, failed);
        }
      }
    }
  }

  return {
    chats: chats.size,
    errors: [...errors.values()]
      .map((row) => ({ ...row, chats: row.chats.size }))
      .sort((a, b) => b.count - a.count),
    from,
    notes: [...notes]
      .map(([name, row]) => ({
        averageSize: Math.round(row.size / row.total),
        chats: row.chats.size,
        name,
        next: [...row.next]
          .sort((a, b) => b[1] - a[1])
          .map(([step, count]) => ({ share: count / row.total, step })),
        total: row.total,
      }))
      .sort((a, b) => b.total - a.total),
    programs: rows(programs),
    sessions: sessions.size,
    to,
    tools: rows(tools),
  };
}
