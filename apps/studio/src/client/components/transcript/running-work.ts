import { clipName } from "@/client/lib/clip-name";
import {
  type ChildTask,
  type StoreId,
  taskBoxesOf,
  type TurnRow,
  type VideoInTheMaking,
} from "@instrument-org/workspace/client";

import { type CommandFacts } from "./surface";

/** A task of the chat's that is working, a command it or a task left running, or a video being made for it. */
export type RunningItem =
  | {
      kind: "task";
      id: StoreId.Session;
      startedAt: Date;
      /** What it is doing now. */
      step: string;
      stoppable: boolean;
      title: string;
    }
  | {
      command: string;
      /** When a command that starts by sleeping, as a timer does, is due. */
      dueAt?: number;
      kind: "command";
      id: string;
      sessionId: StoreId.Session;
      startedAt: Date;
      title: string;
    }
  | {
      kind: "video";
      id: string;
      /** The model making it. */
      model: string;
      startedAt: Date;
      title: string;
    };

/** When a command that starts by sleeping a number of seconds, as a timer does, is due. */
function dueAt({
  command,
  startedAt,
}: Pick<CommandFacts, "command" | "startedAt">): number | undefined {
  const seconds = /^\s*sleep\s+(\d+)(?=[\s;&|]|$)/.exec(command)?.[1];
  return seconds === undefined
    ? undefined
    : startedAt.getTime() + Number(seconds) * 1000;
}

const byStart = (a: RunningItem, b: RunningItem) =>
  a.startedAt.getTime() - b.startedAt.getTime();

/**
 * What of a chat still runs: its working tasks, the videos being made for it,
 * then the commands still going, each oldest first. A finished task and an ended command are left out,
 * and so is a command of a task that is working, which its task stands for
 * until the task finishes and leaves it running.
 */
export function runningWorkOf(
  tasks: readonly ChildTask[],
  commands: readonly CommandFacts[],
  videos: readonly VideoInTheMaking[],
): RunningItem[] {
  // A task's clock is its last stretch's, from the message that sent it the
  // work it is doing now.
  const working = tasks.flatMap((task): RunningItem[] =>
    task.working
      ? [
          {
            id: task.id,
            kind: "task",
            startedAt: task.slices.at(-1)?.startedAt ?? task.createdAt,
            step: task.step ?? "Starting",
            stoppable: task.stoppable,
            title: task.title,
          },
        ]
      : [],
  );
  const workingIds = new Set(working.map((item) => item.id));
  const going = commands.flatMap((command): RunningItem[] => {
    if (command.ranMs !== undefined || workingIds.has(command.sessionId)) {
      return [];
    }
    const due = dueAt(command);
    return [
      {
        command: command.command,
        ...(due !== undefined && { dueAt: due }),
        id: command.id,
        kind: "command",
        sessionId: command.sessionId,
        startedAt: command.startedAt,
        title: command.explanation ?? command.command,
      },
    ];
  });
  const making = videos.map(
    ({ id, label, model, startedAt }): RunningItem => ({
      id,
      kind: "video",
      model: model.name,
      startedAt,
      title: clipName({ explanation: label, otherwise: label }),
    }),
  );
  return [working, making, going].flatMap((each) => each.toSorted(byStart));
}

/** Where each video's space is in the transcript, by the call that asked for it. */
export type VideoSpacePlaces = ReadonlyMap<
  string,
  { isInLastReply: boolean; turn: StoreId.Message }
>;

/**
 * What the line at the chat's end lists: all of what still runs, less the
 * tasks when the chat ends on a working task's card, or on a box of tasks with
 * one working, which already shows a task at work there, and less the videos whose spaces are in the chat's last
 * reply. It goes by the chat's end alone, never by what is on screen.
 */
export function runningLineItems(
  running: readonly RunningItem[],
  lastRows: readonly TurnRow[],
  videoSpaces: VideoSpacePlaces,
): readonly RunningItem[] {
  const items = running.filter(
    (item) => item.kind !== "video" || !videoSpaces.get(item.id)?.isInLastReply,
  );
  const lastRow = lastRows.at(-1);
  const lastTasks =
    lastRow?.kind === "task"
      ? (taskBoxesOf(lastRows).find((box) => box.rowIds.has(lastRow.id))
          ?.tasks ?? [lastRow])
      : [];
  const endsOnWorkingTask = items.some(
    (item) =>
      item.kind === "task" &&
      lastTasks.some((task) => task.sessionId === item.id),
  );
  return endsOnWorkingTask
    ? items.filter((item) => item.kind !== "task")
    : items;
}

/** "1 task", "3 commands", or "a task" beside the other kind. */
function counted(count: number, noun: string, isAlone: boolean): string {
  if (count !== 1) {
    return `${count.toString()} ${noun}s`;
  }
  return isAlone ? `1 ${noun}` : `a ${noun}`;
}

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * What still runs, in a few words: "2 tasks and a command running", or for
 * videos alone "Making a video".
 */
export function runningWorkLabel(items: readonly RunningItem[]): string {
  const kinds = (["task", "video", "command"] as const).flatMap((kind) => {
    const count = items.filter((item) => item.kind === kind).length;
    return count === 0 ? [] : [{ count, kind }];
  });
  const isAlone = kinds.length === 1;
  if (isAlone && kinds[0]?.kind === "video") {
    return `Making ${counted(kinds[0].count, "video", false)}`;
  }
  return `${LIST.format(kinds.map(({ count, kind }) => counted(count, kind, isAlone)))} running`;
}
