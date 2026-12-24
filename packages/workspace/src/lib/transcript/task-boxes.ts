import { type TurnRow } from "./turns-of";

export type TaskRow = Extract<TurnRow, { kind: "task" }>;

/** A run of a turn's task cards, drawn as one box. */
export interface TaskBox {
  /** Its first row's, so the card of the run's first task becomes the box in place. */
  id: string;
  /** The rows it takes the place of. */
  rowIds: ReadonlySet<string>;
  /**
   * One row per task, in the order they started: the newest for a task the
   * run sent more work.
   */
  tasks: TaskRow[];
}

/**
 * The boxes a turn's rows come to: each run of task cards with nothing drawn
 * between them that reaches two tasks or more, whether one call started them
 * or several did. A task alone keeps its card. The transcript and the chat's
 * line in the sidebar both count by these.
 */
export function taskBoxesOf(rows: readonly TurnRow[]): TaskBox[] {
  const runs: TaskRow[][] = [];
  let run: TaskRow[] | undefined;
  for (const row of rows) {
    if (row.kind !== "task") {
      run = undefined;
      continue;
    }
    if (!run) {
      run = [];
      runs.push(run);
    }
    run.push(row);
  }
  return runs.flatMap((each) => {
    const [first] = each;
    const byTask = new Map<string, TaskRow>();
    for (const row of each) {
      byTask.set(row.sessionId ?? row.id, row);
    }
    return first && byTask.size > 1
      ? [
          {
            id: first.id,
            rowIds: new Set(each.map((row) => row.id)),
            tasks: [...byTask.values()],
          },
        ]
      : [];
  });
}

/** How far along a box's tasks are: "4 of 11 done". */
export function doneCount(done: number, total: number): string {
  return `${done.toString()} of ${total.toString()} done`;
}
