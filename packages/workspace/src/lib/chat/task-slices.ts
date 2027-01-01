import { shownName } from "@instrument-org/shared";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { describeMessageError } from "../describe-message-error";
import { type PersonFiles } from "../transcript/person-files";
import {
  isHealthPath,
  isStepPart,
  type StepPart,
  transcriptMessage,
} from "../transcript/transcript-message";
import { placesReached } from "../transcript/turns-of";
import { excerptOf, lastAssistantTextIn, LINE_MAX } from "./reply-excerpt";
import { latestStepIn } from "./step-label";

/**
 * The most sites a stretch names, well past what a card has marks for. Every
 * task's stretches go out again at each change to one, and a few searches
 * reach a hundred sites.
 */
const SITES_NAMED = 24;

/**
 * One stretch of a task's own log that a card in the chat stands for: from
 * the message that started it (the task's first, or one the chat sent it) up
 * to the next message from the chat, or the end. Read from the records alone,
 * and an earlier stretch reads only what was written before the next one
 * began, so it never changes once a later one has, but for what a call still
 * running at that send goes on to reach.
 */
export interface TaskSlice {
  /** The apps its calls reached, in the order they first did; absent for none. */
  apps?: string[];
  /** When its last record was written, its work summary aside. */
  endedAt: Date;
  /** Whether a model error ended it. */
  failed?: true;
  /** The names of the person's files its calls read or changed; absent for none. */
  files?: string[];
  /**
   * The chat sent the next message while its last step was still running, so
   * its work goes on in the next stretch, which covers this one as well: its
   * start and what it reached.
   */
  handedOn?: true;
  /** The message it starts at. */
  from: StoreId.Message;
  /**
   * What it came to: the error that ended it, its work summary, its last
   * words, or its last step. Absent while it has none of them.
   */
  line?: string;
  /** The projects other than the chat's own its calls reached, by folder name; absent for none. */
  projects?: string[];
  /** A call of it read what an iPhone saves from Apple Health. */
  readsHealth?: true;
  /** The first sites its calls reached, `SITES_NAMED` at most; absent for none. */
  sites?: string[];
  /** When its first message was written, or that of the first stretch handed on to it. */
  startedAt: Date;
}

/**
 * A task's own messages cut into the stretches its cards stand for, oldest
 * first. No file shows without `personFiles`, which says whose each is.
 */
export function taskSlices(
  messages: SessionMessage.WithParts[],
  personFiles?: PersonFiles,
): TaskSlice[] {
  const runs: SessionMessage.WithParts[][] = [];
  for (const message of messages) {
    const current = runs.at(-1);
    if (current && !sentByTheChat(message)) {
      current.push(message);
    } else {
      runs.push([message]);
    }
  }
  const light = messages.flatMap((message) => transcriptMessage(message) ?? []);
  const runOf = new Map(
    runs.flatMap((run, index) => run.map(({ id }) => [id, index] as const)),
  );
  const steps = light.flatMap(({ id, parts }) =>
    parts
      .filter(isStepPart)
      .map((step) => ({ run: runOf.get(id) ?? 0, step, ...ranOver(step) })),
  );
  // The first of the runs handed on to the one being read.
  let since = 0;
  return runs.flatMap((run, index) => {
    const [first] = run;
    if (!first) {
      return [];
    }
    // A step in flight when the chat sent goes on writing into the message
    // it began in, which sorts before the send. What it wrote after the send
    // is the next stretch's.
    const next = runs[index + 1]?.[0]?.metadata.createdAt.getTime();
    const cut = next ?? Infinity;
    const kept = run.map((message) => ({
      ...message,
      parts: message.parts.filter(
        (part) => part.metadata.createdAt.getTime() <= cut,
      ),
    }));
    const last = run.findLast((message) => message.role === "assistant");
    const finishedInIt = (finishedAtOf(last) ?? Infinity) <= cut;
    // The model finishes a message before the calls it made have run.
    const ranPast = steps.some(
      (each) => each.run === index && each.began <= cut && each.ended > cut,
    );
    // An error the step in flight met after the send ended the next stretch.
    const ending = endingOf(kept, finishedInIt);
    const handedOn =
      next !== undefined && !ending.failed && (!finishedInIt || ranPast);
    const start = runs[since]?.[0] ?? first;
    const firstRun = since;
    if (!handedOn) {
      since = index + 1;
    }
    const from = start.metadata.createdAt.getTime();
    const { readsHealth, ...reached } = placesReached(
      steps
        .filter(
          (each) =>
            each.began <= cut &&
            each.run <= index &&
            (each.run >= firstRun || each.ended > from),
        )
        .map(({ step }) => step),
      light,
      personFiles,
    );
    const { apps, projects, sites } = reached;
    // Its heart stands for these, and a name alone no longer says which they are.
    const files = readsHealth
      ? reached.files.filter((path) => !isHealthPath(path))
      : reached.files;
    return [
      {
        ...(apps.length > 0 && { apps }),
        endedAt: new Date(Math.min(cut, Math.max(...kept.map(lastWrittenAt)))),
        ...(ending.failed && { failed: true as const }),
        ...(files.length > 0 && {
          files: files.map((path) => shownName(path)),
        }),
        ...(projects.length > 0 && { projects }),
        ...(readsHealth && { readsHealth }),
        from: first.id,
        ...(handedOn && { handedOn: true as const }),
        ...(ending.line !== undefined && { line: ending.line }),
        ...(sites.length > 0 && { sites: sites.slice(0, SITES_NAMED) }),
        startedAt: start.metadata.createdAt,
      },
    ];
  });
}

/** When a call began and ended, which one still going has not. */
function ranOver({ metadata, status }: StepPart) {
  const began = metadata.createdAt.getTime();
  const isGoing =
    status === "queued" || status === "running" || status === "writing";
  return {
    began,
    ended: isGoing ? Infinity : (metadata.endedAt?.getTime() ?? began),
  };
}

/** A message the chat sent into the task after it started (`task send`). */
function sentByTheChat(message: SessionMessage.WithParts): boolean {
  return (
    message.role === "user" &&
    message.parts.some(
      (part) => part.type === "data-fromChat" && part.data.kind === "message",
    )
  );
}

function finishedAtOf(
  message: SessionMessage.WithParts | undefined,
): number | undefined {
  return message?.role === "assistant"
    ? message.metadata.finishedAt?.getTime()
    : undefined;
}

/** How a run ended, its last step's error counted only where `endedInIt`. */
function endingOf(
  run: SessionMessage.WithParts[],
  endedInIt: boolean,
): {
  failed: boolean;
  line?: string;
} {
  const last = run.findLast((message) => message.role === "assistant");
  const error = last?.role === "assistant" ? last.metadata.error : undefined;
  if (error && error.kind !== "aborted" && endedInIt) {
    return { failed: true, line: describeMessageError(error).summary };
  }
  const summary = last?.parts.find((part) => part.type === "data-workSummary")
    ?.data.words;
  if (summary !== undefined) {
    return { failed: false, line: summary };
  }
  const said = lastAssistantTextIn(run);
  const line = said ? excerptOf(said, LINE_MAX) : latestStepIn(run);
  return { failed: false, ...(line !== undefined && { line }) };
}

/**
 * When a message's work was last written. Its work summary is left out: a
 * separate call writes it after the turn, and the work ended before that.
 */
function lastWrittenAt(message: SessionMessage.WithParts): number {
  const times = [
    message.metadata.createdAt.getTime(),
    finishedAtOf(message) ?? 0,
  ];
  for (const part of message.parts) {
    if (part.type === "data-workSummary") {
      continue;
    }
    times.push(part.metadata.createdAt.getTime());
    const { endedAt } = part.metadata;
    if (endedAt instanceof Date) {
      times.push(endedAt.getTime());
    }
  }
  return Math.max(...times);
}
