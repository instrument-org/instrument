import { z } from "zod";

import { DeviceIdSchema } from "./device-id";
import { StoreId } from "./store-id";

/**
 * A task the chat asked another of the person's computers to run, whole, as
 * the asking computer last wrote it, in the chat's own session's log; the
 * newest record of a task stands. The computer it names starts the task as
 * a session of its own with this id and handle, forked at `forkedAt`, and
 * is the only one that writes its log. `withdrawn` takes the ask back
 * before it started: once a task's own log is there, it is a task like any
 * other, stopped the way any is.
 */
export const TaskAskSchema = z.object({
  /** The task's session, minted by the asking computer. */
  id: StoreId.SessionSchema,
  /** The computer it runs on. */
  device: DeviceIdSchema,
  /** The computer that asked, which reports the task to the chat. */
  from: DeviceIdSchema,
  /** When it was asked; one that has not started an hour on is taken back. */
  at: z.coerce.date(),
  /** Its handle in the chat, `t2`, given when it was asked. */
  handle: z.string(),
  /** Its title, as the chat named it. */
  title: z.string(),
  /** What the chat asked it to do. */
  brief: z.string(),
  /** The chat's message it carries on from. */
  forkedAt: StoreId.MessageSchema,
  /** The chat's `instrument task new` call that asked for it. */
  call: StoreId.PartSchema.optional(),
  /** Taken back before the computer started it. */
  withdrawn: z.boolean().optional(),
});

export type TaskAsk = z.output<typeof TaskAskSchema>;
