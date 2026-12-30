import { z } from "zod";

import { ScheduleSchema } from "../schedule";
import { StopperSchema } from "../stop-notice";

import { StoreId } from "../store-id";
import { SessionMessage } from "./message";

export namespace Session {
  /**
   * Whether the rollover boundary holds for each model asked since it was
   * drawn, by the model's canonical id: decided the first time a model with
   * a known window is asked, from that window against the one the boundary
   * was drawn under, and kept, so the history a request sends never turns on
   * what this process happens to know about a window (a reported window is
   * held in memory and gone after a restart). Kept with the boundary, and
   * dropped by the next one.
   */
  export const RolloverWindowsSchema = z.record(
    z.string(),
    z.object({
      /** The boundary does not hold: the model is sent the whole history. */
      lifted: z.boolean(),
      /** The usable window the decision was made under. */
      usableTokens: z.number().int().positive(),
    }),
  );
  export type RolloverWindows = z.output<typeof RolloverWindowsSchema>;

  /** What a chat's own session and a task's both carry. */
  const RowSchema = z.object({
    createdAt: z.date(),
    id: StoreId.SessionSchema,
    /**
     * The last message of the conversation before its context window was reset.
     *
     * Everything up to and including it stays on disk and stays in the
     * transcript; assembly stops sending the model's half of it. Absent on a
     * session that has never rolled over, which is the overwhelming majority.
     * A single id is enough for repeated rollovers because each boundary sits
     * after the last, so the newest one already describes every earlier reset.
     */
    rolledOverAfterMessageId: StoreId.MessageSchema.optional(),
    /**
     * The usable window in force when that boundary was drawn.
     *
     * Recorded so the boundary can be retired when it stops applying: a reset
     * taken because a small model had no room says nothing about a large one,
     * and without the window it was decided under there is no way to tell that
     * the constraint has gone. Stored as the usable window rather than the
     * model's full one because that is the number the decision was actually
     * made against, reserve already subtracted.
     *
     * Absent on a boundary drawn before this was kept, and on one drawn for a
     * model whose window was never reported. Both mean the same thing to a
     * reader: this boundary cannot be judged, so it stands.
     */
    rolledOverUnderUsableTokens: z.number().int().positive().optional(),
    /** Whether that boundary holds for each model asked since; see {@link RolloverWindowsSchema}. */
    rolloverWindows: RolloverWindowsSchema.optional(),
    /**
     * Who ended the session's last turn with a stop: the person, from the
     * task or the chat's Stop, the chat's agent with `instrument task stop`,
     * or the app, which quit while it worked. Absent when the turn ended on
     * its own, or a turn has started since.
     */
    stoppedBy: StopperSchema.optional(),
    title: z.string(),
    /**
     * Whether the title's words are a name the app gave rather than one the
     * user typed. Read from the settings, never written.
     */
    titleByApp: z.boolean().optional(),
    /**
     * When the title stopped being the app's to change: a chat's one
     * automatic rename, once its first exchange settled, or the user naming
     * it, by hand or from the conversation. After it, only the user renames
     * it.
     */
    titleSettledAt: z.date().optional(),
    updatedAt: z.date().optional(),
  });

  /** The chat's own conversation: the session whose header names no parent. */
  export const ChatSchema = RowSchema.extend({
    /** When the chat was put away; absent while it is in the inbox. */
    archivedAt: z.date().optional(),
    /** A chat's own session has no parent: what tells it from a task's. */
    parentId: z.undefined().optional(),
    /**
     * The project this chat is filed under, by project id. On the chat's own
     * record so the chat list is one read and a filter is a predicate over
     * it.
     */
    project: z.string().optional(),
    /** When the chat runs by itself; absent when it has no schedule. */
    schedule: ScheduleSchema.optional(),
    /** When the user starred the chat; absent while it is not starred. */
    starredAt: z.date().optional(),
    /** The title its log's header started it as: its opening ask's first words, or an untitled chat's. */
    startedAs: z.string().optional(),
    /**
     * Since when the chat has had something the user has not looked at: set
     * as the chat settles (a reply, a question, or a turn that ended in an
     * error) and by the user marking it unread, and taken off once they have
     * looked. Absent while the chat is read.
     */
    unreadAt: z.date().optional(),
    /**
     * Whether the user marked the chat unread themselves. Such a mark holds
     * while they stay on the chat it was set from, and clears only when they
     * come back to it; a mark the chat set clears as soon as it is seen.
     */
    unreadByUser: z.boolean().optional(),
  });

  /** A task: a session the chat started, its parent the chat's own. */
  export const TaskSchema = RowSchema.extend({
    /**
     * The last of its parent's messages it carries on from. Its history is
     * read rather than copied: the parent's messages up to and including
     * this one, then its own, so its first request sends the prefix the
     * parent's last request did. Absent on a task started before it was
     * kept.
     */
    forkedAtMessageId: StoreId.MessageSchema.optional(),
    /**
     * Its short name in its chat, `t1`, `t2`, … in the order the chat
     * started them: what the `task` command takes. Given once, when the task
     * is started, and never changed. Absent on a task started before handles.
     */
    handle: z.string().optional(),
    /** The session it was started from: its chat's conversation. */
    parentId: StoreId.SessionSchema,
  });

  export const Schema = z.union([TaskSchema, ChatSchema]);

  export type Chat = z.output<typeof ChatSchema>;
  export type Task = z.output<typeof TaskSchema>;
  export type Type = Chat | Task;

  export const WithMessagesAndPartsSchema = z.union([
    TaskSchema.extend({ messages: z.array(SessionMessage.WithPartsSchema) }),
    ChatSchema.extend({ messages: z.array(SessionMessage.WithPartsSchema) }),
  ]);

  export type WithMessagesAndParts = z.output<
    typeof WithMessagesAndPartsSchema
  >;
}
