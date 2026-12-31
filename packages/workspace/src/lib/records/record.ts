import { ModelChoiceSchema } from "@instrument-org/ai-gateway/schemas";
import { z } from "zod";

import { ScheduleSchema } from "../../schemas/schedule";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AnswerGivenSchema, AskRecordSchema } from "../../schemas/ask";
import { ChecklistTickSchema } from "../../schemas/checklist-tick";
import { MessageCardEditSchema } from "../../schemas/message-card-edit";
import { Session } from "../../schemas/session";
import { SessionMessage } from "../../schemas/session/message";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { StopperSchema } from "../../schemas/stop-notice";
import { StoreId } from "../../schemas/store-id";
import {
  DeviceAnswerSchema,
  DeviceAskSchema,
  DeviceDoneSchema,
} from "../../schemas/device-ask";
import { DEVICE_ID_PATTERN, DeviceIdSchema } from "./device-id";
import { GENERATION_PATTERN } from "./file-names";

/**
 * The records of a chat as its files hold them: one JSON object per line,
 * `t`, `seq` and `at` first so a reader can tell a record by its prefix.
 *
 * A log (`<session>.<device>.jsonl`) holds one session's records from one
 * device and starts with a `session` header; a settings file
 * (`settings.<device>.jsonl`) holds every per-chat value one device set
 * (a session's title, star, archive, unread, project, the chat's model and
 * computer) and
 * has no header. `seq` counts up from 0 within a file. Dates are ISO strings on
 * disk and `Date`s once read, and a field that is `undefined` is left out.
 */

/** The shape of records this build writes and reads, named in each header. */
export const RECORD_FORMAT = 1;

/**
 * Which log of a session a record or a `purged` entry names: the device that
 * wrote it, with the log's number after the first.
 */
const LogStemSchema = z
  .string()
  .regex(new RegExp(`^${DEVICE_ID_PATTERN}(?:\\.(?:${GENERATION_PATTERN}))?$`));

/** How far a device had read a session: the last `seq` it had folded of each log, by stem (`ChatFold.seqsRead`). */
export const SeqsReadSchema = z.record(
  LogStemSchema,
  z.number().int().nonnegative(),
);

export const DateSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));

const envelope = {
  at: DateSchema,
  seq: z.number().int().nonnegative(),
};

const SessionHeaderSchema = z.object({
  t: z.literal("session"),
  ...envelope,
  format: z.literal(RECORD_FORMAT),
  id: StoreId.SessionSchema,
  chat: ChatIdSchema,
  /** When the session began, which every log of it repeats. */
  createdAt: DateSchema,
  /** The device that writes this log. */
  device: DeviceIdSchema,
  /** The app version that started this log. */
  app: z.string(),
  /** On a task, the session it was started from. */
  parent: StoreId.SessionSchema.optional(),
  /** On a task, the last of its parent's messages it carries on from. */
  forkedAt: StoreId.MessageSchema.optional(),
  /** On a task, its short name in the chat (`t1`). */
  handle: z.string().optional(),
  /**
   * The title the session was started with, apart from the `title` setting
   * that names it later: a task's name, or on a chat's own session the first
   * words of its opening ask (the untitled placeholder when it had none).
   */
  startedAs: z.string().optional(),
  /**
   * Every other log of the session this one's writer had read when it began,
   * by stem, with the last `seq` it read of each: what this log carries on
   * from. Absent on the log that began the session.
   */
  continues: z.record(LogStemSchema, z.number().int().nonnegative()).optional(),
});

export type SessionHeader = z.output<typeof SessionHeaderSchema>;

/**
 * The message and part schemas take their dates as `Date`s. On disk they are
 * ISO strings, so the named metadata dates are read back before those
 * schemas run; a string that is not an ISO date stays one and fails them.
 */
function withMetadataDates(keys: readonly string[]) {
  return (value: unknown) => {
    if (!isRecord(value) || !isRecord(value.metadata)) {
      return value;
    }
    const metadata = { ...value.metadata };
    for (const key of keys) {
      const raw = metadata[key];
      const date = DateSchema.safeParse(raw);
      if (typeof raw === "string" && date.success) {
        metadata[key] = date.data;
      }
    }
    return { ...value, metadata };
  };
}

const MessageSchema = z.preprocess(
  withMetadataDates(["createdAt", "endedAt", "finishedAt"]),
  SessionMessage.Schema,
);

/** What every part has to name for a fold to file it. */
const PartMetadataSchema = z.object({
  createdAt: z.date(),
  id: StoreId.PartSchema,
  messageId: StoreId.MessageSchema,
  sessionId: StoreId.SessionSchema,
});

/**
 * A part as a log holds it: today's part, with the bytes a tool returned in
 * `base64Data` moved into a blob (`part-blobs.ts`). Read through the same
 * schema the store reads parts with, so a data part this build cannot read
 * comes back as `data-unknown` while its line stays as written.
 */
export const PartSchema = z
  .preprocess(
    withMetadataDates(["createdAt", "endedAt", "startedAt"]),
    SessionMessagePart.FromStorageSchema,
  )
  .refine((part) => PartMetadataSchema.safeParse(part.metadata).success, {
    message: "A part names itself, its message, its session and its date",
  });

const LogRecordSchema = z.discriminatedUnion("t", [
  SessionHeaderSchema,
  z.object({ t: z.literal("message"), ...envelope, message: MessageSchema }),
  z.object({ t: z.literal("part"), ...envelope, part: PartSchema }),
  z.object({
    t: z.literal("retract"),
    ...envelope,
    messages: z.array(StoreId.MessageSchema).min(1),
    /**
     * The message the person edited, when that is why these went: the
     * earlier version, which the message that took its place names among its
     * `earlierVersions` and the person can still look back at.
     */
    edited: StoreId.MessageSchema.optional(),
  }),
  z.object({
    t: z.literal("rollover"),
    ...envelope,
    /** The last message before the context window was reset. */
    after: StoreId.MessageSchema,
    /** The usable window the reset was decided under, when known. */
    usableTokens: z.number().int().positive().optional(),
    /**
     * Whether the boundary holds for each model asked since, by its
     * canonical id; a later record for the same boundary carries every
     * decision so far.
     */
    windows: Session.RolloverWindowsSchema.optional(),
  }),
  z.object({
    t: z.literal("stop"),
    ...envelope,
    /** Who stopped the session's turn. */
    by: StopperSchema,
    /**
     * The message that began the turn it ended, when that turn ran on the
     * device writing it, so one that arrives after another device's turn
     * began is not read as that turn's end. None from an earlier build.
     */
    turn: StoreId.MessageSchema.optional(),
  }),
  z.object({
    t: z.literal("turnBegan"),
    ...envelope,
    /**
     * The message that began a turn of the log's device, written before its
     * first request to the model. A message can begin several turns, one
     * after another: each Try again is a turn of its own.
     */
    turn: StoreId.MessageSchema,
    /** The `turn` ask it runs for, by id, when it was asked for. */
    ask: z.string().optional(),
  }),
  z.object({
    t: z.literal("turnEnded"),
    ...envelope,
    /** The message its `turnBegan` names, whose newest turn there this ends. */
    turn: StoreId.MessageSchema,
    /**
     * How it ended (`TurnOutcome`). A plain string, so a way a newer build
     * gives still reads, as a turn that is over and did not finish. To add
     * one, add it to `TurnOutcome` and leave this a string: an enum would
     * have an older build skip the line and read the turn as under way.
     */
    how: z.string(),
  }),
  z.object({
    t: z.literal("sites"),
    ...envelope,
    /**
     * The hosts the session's browser has been on, oldest first, each once,
     * as of `at`, when it last went somewhere new: the sites a chat shows its
     * work used. The whole list each time, the newest record standing.
     */
    visited: z.array(z.string()),
  }),
  z.object({
    t: z.literal("ask"),
    ...envelope,
    /**
     * Something the chat waits on the person for, whole, as the computer it
     * belongs to last wrote it, in the chat's own session's log; the newest
     * record of an ask stands.
     */
    ask: AskRecordSchema,
  }),
  z.object({
    t: z.literal("deviceAsk"),
    ...envelope,
    /**
     * An action the asking device asks another of the person's devices to
     * carry out, whole, as it last wrote it, in the chat's own session's
     * log; the newest record of an ask stands.
     */
    ask: DeviceAskSchema,
  }),
  z.object({
    t: z.literal("deviceAnswer"),
    ...envelope,
    /** The named device's answer to a `deviceAsk`; the log's device is the one that answered. */
    ...DeviceAnswerSchema.shape,
  }),
  z.object({
    t: z.literal("deviceDone"),
    ...envelope,
    /** That the named device is done with a turn `deviceAsk` it took; its newest for an ask stands. */
    ...DeviceDoneSchema.shape,
  }),
  z.object({
    t: z.literal("answer"),
    ...envelope,
    /** The ask it answers, by id; the log's device is the one that answered. */
    ask: z.string(),
    given: AnswerGivenSchema,
  }),
  z.object({
    t: z.literal("tick"),
    ...envelope,
    /**
     * An item of a task list in one of the session's replies ticked or
     * unticked, from any device; the newest of an item stands.
     */
    ...ChecklistTickSchema.shape,
  }),
  z.object({
    t: z.literal("cardEdit"),
    ...envelope,
    /**
     * A message card in one of the session's replies edited or reverted by
     * the person, from any device; the newest of a card stands.
     */
    ...MessageCardEditSchema.shape,
  }),
  z.object({
    t: z.literal("delete"),
    ...envelope,
    /**
     * The person deleting the chat, in the chat's own session's log. The
     * `archived` line it stands on, by its `at`, for a build that does not
     * know this record and shows the chat under Archived; `wrote` is false
     * where the chat was archived already.
     */
    archived: z.object({ at: DateSchema, wrote: z.boolean() }),
    /**
     * What its device had read of the session's other logs, which its
     * header's `continues` can be past; of its own it had read what is
     * before this line (`deletion.ts`).
     */
    read: SeqsReadSchema,
  }),
  /**
   * The person putting a deleted chat back, in the chat's own session's log.
   * No delete that had not read it holds.
   */
  z.object({ t: z.literal("putBack"), ...envelope }),
]);

export type LogRecord = z.output<typeof LogRecordSchema>;

function settingSchema<F extends string, V extends z.ZodType>(
  field: F,
  value: V,
) {
  return z.object({
    t: z.literal("set"),
    ...envelope,
    session: StoreId.SessionSchema,
    field: z.literal(field),
    value,
    /** The device whose settings file holds the line. */
    device: DeviceIdSchema,
  });
}

const SettingRecordSchema = z.discriminatedUnion("field", [
  settingSchema(
    "title",
    z.object({
      text: z.string(),
      /** Whether the app may still rename it: true until the person names it or the app settles it. */
      auto: z.boolean(),
    }),
  ),
  settingSchema("starred", z.boolean()),
  settingSchema("archived", z.boolean()),
  /**
   * Unread: `new` clears when the person looks at the chat, `marked` is the
   * person's and does not. `null` is read.
   */
  settingSchema("unread", z.enum(["marked", "new"]).nullable()),
  /** The project id the chat is filed under; `null` is none. */
  settingSchema("project", z.string().nullable()),
  /**
   * The model every session of the chat runs on, as the whole model URI,
   * set on the chat's own session. Kept as written: a URI this build cannot
   * parse is the reader's to pass over, not a line to skip. `account` is who
   * the connection it names is signed in to (`accountFingerprint`), for a
   * computer where that account is another connection.
   */
  settingSchema("model", z.string().min(1)).extend({
    account: z.string().optional(),
  }),
  /** What the person chose for that model; `null` is its defaults. */
  settingSchema("choice", ModelChoiceSchema.nullable()),
  /**
   * When the chat runs by itself, set on the chat's own session; `null` is
   * no schedule.
   */
  settingSchema("schedule", ScheduleSchema.nullable()),
  /**
   * The computer the person picked for the chat's messages, set on the
   * chat's own session; `null` is whichever computer the chat is open on.
   * It counts only on the device that wrote it.
   */
  settingSchema("computer", DeviceIdSchema.nullable()),
]);

export type SettingRecord = z.output<typeof SettingRecordSchema>;

export type SettingField = SettingRecord["field"];

/** A record as the line its file holds, newline included. */
export function recordLine(record: LogRecord | SettingRecord): string {
  const { at, seq, t, ...rest } = record;
  return `${JSON.stringify({ t, seq, at, ...rest }, finiteNumbers)}\n`;
}

/** The line of the same record at another `seq`, which comes before anything the record holds. */
export function lineWithSeq(line: string, seq: number): string {
  return line.replace(/"seq":\d+/, `"seq":${seq}`);
}

/**
 * The message as a log keeps it: what reading its line back gives, so a field
 * its schema does not list, which no reader would see, takes no room in the
 * file. One that would not read back is left as it is, for the writer to
 * refuse.
 */
export function messageToRecord(
  message: SessionMessage.Type,
): SessionMessage.Type {
  const line: unknown = JSON.parse(JSON.stringify(message, finiteNumbers));
  const read = MessageSchema.safeParse(line);
  return read.success ? read.data : message;
}

/** The record a log's line holds, or nothing for a line that is not one. */
export function parseLogLine(text: string): LogRecord | undefined {
  return parseLine(text, LogRecordSchema);
}

/**
 * The setting a settings file's line holds, or nothing for a line that is not
 * one. A line from a build that called a project a topic names its field
 * `topic`, and reads as the `project` it is.
 */
export function parseSettingLine(text: string): SettingRecord | undefined {
  return parseLine(text, SettingRecordSchema, (value) =>
    isRecord(value) && value.field === "topic"
      ? { ...value, field: "project" }
      : value,
  );
}

function parseLine<S extends z.ZodType>(
  text: string,
  schema: S,
  prepare: (value: unknown) => unknown = (value) => value,
): z.output<S> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = schema.safeParse(prepare(value));
  return parsed.success ? parsed.data : undefined;
}

/**
 * JSON has no `NaN` or `Infinity` and writes `null` for them, which a schema
 * that allows `NaN` then refuses. Usage counts the AI SDK reports as `NaN`
 * mean "not reported", which an absent field says as well.
 */
function finiteNumbers(_key: string, value: unknown): unknown {
  return typeof value === "number" && !Number.isFinite(value)
    ? undefined
    : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
