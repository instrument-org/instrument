import { ulid } from "ulid";

import { askOfKind, type DeviceAsk, type DeviceAskState } from "./device-ask";
import { type DeviceId } from "./device-id";
import { type StoreId } from "./store-id";

/**
 * A task the chat asked another of the person's computers to run: a
 * `deviceAsk` of kind `task` in the chat's own session's log, read flat
 * with where it stands. The computer it names answers it, then starts the
 * task as a session of its own with this id and handle, forked at
 * `forkedAt`, and is the only one that writes its log.
 */
export interface TaskAsk {
  /** The task's session, minted by the asking computer. */
  id: StoreId.Session;
  /** The `deviceAsk` it was asked by. */
  ask: string;
  /** The computer it runs on. */
  device: DeviceId;
  /** The computer that asked, which reports the task to the chat. */
  from: DeviceId;
  /** When it was asked. */
  at: Date;
  /** Its handle in the chat, `t2`, given when it was asked. */
  handle: string;
  /** Its title, as the chat named it. */
  title: string;
  /** What the chat asked it to do. */
  brief: string;
  /** The chat's message it carries on from. */
  forkedAt: StoreId.Message;
  /** The chat's `instrument task new` call that asked for it. */
  call?: StoreId.Part;
  /** Taken back by the asking computer before an answer came. */
  withdrawn?: boolean;
  /** Where the ask stands: the named computer's answer, or none yet. */
  status: DeviceAskState["status"];
  /** Why the named computer refused it. */
  reason?: string;
}

/** The fields an asking computer gives a task it asks another to run. */
export type TaskAskFields = Omit<
  TaskAsk,
  "ask" | "handle" | "reason" | "status" | "withdrawn"
>;

/** The task an ask's state names, when it is a task's. */
export function taskAskOf(state: DeviceAskState): TaskAsk | undefined {
  const asked = askOfKind(state.ask, "task");
  if (!asked) {
    return undefined;
  }
  const { task } = asked;
  return {
    ask: asked.id,
    at: asked.at,
    brief: task.brief,
    ...(task.call === undefined ? {} : { call: task.call }),
    device: asked.device,
    forkedAt: task.forkedAt,
    from: asked.from,
    handle: task.handle,
    id: task.session,
    status: state.status,
    title: task.title,
    ...(asked.withdrawn ? { withdrawn: true } : {}),
    ...(state.status === "refused" && state.reason !== undefined
      ? { reason: state.reason }
      : {}),
  };
}

/** The `deviceAsk` a new task ask is written as, under a fresh id. */
export function deviceAskOfTask(
  fields: TaskAskFields & { handle: string },
): DeviceAsk {
  return {
    at: fields.at,
    device: fields.device,
    from: fields.from,
    id: ulid(),
    kind: "task",
    task: {
      brief: fields.brief,
      ...(fields.call === undefined ? {} : { call: fields.call }),
      forkedAt: fields.forkedAt,
      handle: fields.handle,
      session: fields.id,
      title: fields.title,
    },
  };
}

/** The `deviceAsk` a task ask was read from, as its asking computer wrote it. */
export function deviceAskOfTaskAsk(task: TaskAsk): DeviceAsk {
  return {
    ...deviceAskOfTask(task),
    id: task.ask,
    ...(task.withdrawn ? { withdrawn: true } : {}),
  };
}
