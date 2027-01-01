import { type RPCOutput } from "@/client/rpc/client";
import { type StoreId } from "@instrument-org/workspace/client";

import { type TaskCardFacts } from "./surface";

type ChildTask = RPCOutput["workspace"]["chats"]["tasks"][number];

/**
 * What a task's card says, from its stretch of the task's log: the one from
 * `from`, the message a send put there, or the task's first without one. Only
 * the task's last stretch is live: an earlier one ended at the next message
 * the chat sent, and reads as it ended there whatever the task has done since.
 * One the chat sent more work mid-step did not end there, so its card goes by
 * the stretch that work went on in.
 */
export function taskCardFacts(
  task: ChildTask,
  from?: StoreId.Message,
): TaskCardFacts {
  let index =
    from === undefined
      ? 0
      : task.slices.findIndex((slice) => slice.from === from);
  while (task.slices[index]?.handedOn && index < task.slices.length - 1) {
    index += 1;
  }
  const slice = task.slices[index];
  const span = slice && {
    ranMs: slice.endedAt.getTime() - slice.startedAt.getTime(),
    startedAt: slice.startedAt,
  };
  const reached = {
    ...(slice?.apps && { apps: slice.apps }),
    ...(slice?.files && { files: slice.files }),
    ...(slice?.projects && { projects: slice.projects }),
    ...(slice?.readsHealth && { readsHealth: true as const }),
    ...(slice?.sites && { sites: slice.sites }),
  };
  const facts = {
    ...(task.computer !== undefined && { computer: task.computer }),
    title: task.title,
  };
  if (span && index < task.slices.length - 1) {
    return {
      ...reached,
      ...(slice.line !== undefined && { ended: slice.line }),
      failed: slice.failed === true,
      ...span,
      stoppable: false,
      ...facts,
      working: false,
    };
  }
  // A send the list has not read yet is newer than every stretch it has, and
  // nothing of the task's own is known of it but that it was sent.
  if (index === -1) {
    return {
      failed: false,
      stoppable: false,
      ...facts,
      working: true,
    };
  }
  return {
    ...reached,
    ended: task.status.summary ?? task.status.line,
    failed: task.status.kind === "failed",
    ...(task.status.kind === "waiting" && { waiting: true }),
    ...(!task.working && ranMs(task, span?.ranMs)),
    ...(span && { startedAt: span.startedAt }),
    ...(task.step && { step: task.step }),
    stoppable: task.stoppable,
    // A stop retires at the next turn, so one still standing ended this one.
    ...(!task.working &&
      task.status.kind === "done" &&
      task.stoppedBy !== undefined && { stopped: true }),
    ...facts,
    ...(task.unstarted && { unstarted: true }),
    working: task.working,
  };
}

/**
 * How long a task that is not working ran, or nothing for one that never
 * started: one with no log here, or one whose computer could not start it,
 * whose log ends with nothing it ran.
 */
function ranMs(
  task: ChildTask,
  sliceMs: number | undefined,
): { ranMs: number } | undefined {
  const ms = sliceMs ?? task.updatedAt.getTime() - task.createdAt.getTime();
  return task.unstarted || ms === 0 ? undefined : { ranMs: ms };
}
