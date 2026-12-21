import { z } from "zod";

import { ChooseQuestionSchema } from "./choose-question";
import { DeviceIdSchema } from "./device-id";
import { PrintSettingsSchema } from "./print-settings";
import { SessionMessageDataPart } from "./session/message-data-part";
import { StoreId } from "./store-id";

/**
 * What a chat waits on the person for, as its records hold it: an `ask`
 * record, written whole by the computer the ask belongs to, and `answer`
 * records from any device. Apart from `chat-state.ts` so the records can
 * name them without reaching what reads them.
 */

/** A session that asked, the chat's own or one of its tasks'. */
export const AskerSchema = z.object({
  /** The call that asked, by its part's id. */
  partId: StoreId.PartSchema.optional(),
  /** What the session said it needs the folder or app for, for the card. */
  reason: z.string().optional(),
  sessionId: StoreId.SessionSchema,
  /**
   * What the person is asked to do on a page the session waits on them in,
   * in a few words ("Sign in to Shopify"), for the card's title and the pill
   * on the page.
   */
  title: z.string().optional(),
  /**
   * A command of the session's waits on what the ask is about and carries
   * on by itself once it settles, waking the session as any command that
   * outlived its turn does, so the answer wakes it no more.
   */
  waits: z.literal(true).optional(),
});

/**
 * Which of an ask's askers a Stop took off it: the session, and when it
 * asked as the ask's computer wrote it. The pair names one asker entry, so
 * a session that asks again later is a new entry no earlier Stop names, and
 * no clock of another device's is ever compared with the ask's.
 */
const AskerEntrySchema = z.object({
  at: z.coerce.date(),
  sessionId: StoreId.SessionSchema,
});

/** A file in the chat's work folder a run card's command names, as the card went up. */
export const RunFileSchema = z.object({
  /** Its absolute path on the ask's computer. */
  path: z.string(),
  /** The sha256 of its bytes, hex. */
  sha256: z.string(),
  size: z.number().int().nonnegative(),
  /** Its text, when it is small and reads as text, for the card. */
  text: z.string().optional(),
});

export type RunFile = z.output<typeof RunFileSchema>;

/** A session on an ask, with when it asked by the ask's computer's clock. */
const AskRecordAskerSchema = AskerSchema.extend({ at: z.coerce.date() });

export type AskRecordAsker = z.output<typeof AskRecordAskerSchema>;

/** Who gave an answer, and when by their own clock: the answer's identity, never compared across devices. */
const AnswerRefSchema = z.object({
  at: z.coerce.date(),
  device: DeviceIdSchema,
});

export type AnswerRef = z.output<typeof AnswerRefSchema>;

/**
 * A permission's answer: allowed in this chat, allowed always, or not now.
 * A command to run as an administrator takes two more, neither of which
 * runs it: `without-admin`, find a way that needs no administrator, and
 * `ran-by-hand`, the person ran it themselves outside the app.
 */
export const PermissionDecisionSchema = z.enum([
  "allowed",
  "always",
  "declined",
  "ran-by-hand",
  "without-admin",
]);

export type PermissionDecision = z.output<typeof PermissionDecisionSchema>;

/** Whether a decision answers only a command to run as an administrator. */
export function isAdminOnlyDecision(decision: PermissionDecision): boolean {
  return decision === "ran-by-hand" || decision === "without-admin";
}

/**
 * Whether only the ask's own computer may give a decision to a command to
 * run as an administrator: one about running it there, by the system's
 * prompt or by hand. A no of either kind comes from any device.
 */
export function isAdminDecisionHereOnly(decision: PermissionDecision): boolean {
  return decision !== "declined" && decision !== "without-admin";
}

/** What an answer gives, by the kind of ask it answers. */
const GivenSchema = z.discriminatedUnion("kind", [
  z.object({
    decision: PermissionDecisionSchema,
    /**
     * A yes to the whole home folder in this chat, given on a card asking
     * for one file in it, which opens that file too.
     */
    home: z.literal(true).optional(),
    kind: z.literal("permission"),
    /**
     * A no for every chat on this computer, given with the card's remember
     * box: the folder or app is set to never, which Settings undoes.
     */
    never: z.literal(true).optional(),
  }),
  z.object({
    answer: SessionMessageDataPart.QuestionCardAnswerSchema,
    kind: z.literal("question"),
  }),
  /** Not now to a sign-in: signing in happens on the ask's computer alone. */
  z.object({ decision: z.literal("declined"), kind: z.literal("sign-in") }),
  /**
   * A print card's answer, given on its own computer alone: Print with the
   * settings the card shows, Don’t print, or printed from the system Print
   * dialog (`in-dialog`), which sent its own job.
   */
  z.object({
    decision: z.enum(["declined", "in-dialog", "print"]),
    kind: z.literal("print"),
    /** What Print sends: the agent's settings, with whatever the person changed. */
    settings: PrintSettingsSchema.optional(),
  }),
  /** A run card's answer, from any device: Run, or Don’t run. */
  z.object({
    decision: z.enum(["declined", "run"]),
    kind: z.literal("run"),
  }),
]);

/**
 * What an `answer` record says: an answer, or a Stop on that device, which
 * takes the asker entries it names off the ask and answers nothing.
 */
export const AnswerGivenSchema = z.discriminatedUnion("kind", [
  ...GivenSchema.options,
  z.object({
    askers: z.array(AskerEntrySchema),
    kind: z.literal("stopped"),
  }),
]);

export type AnswerGiven = z.output<typeof AnswerGivenSchema>;

/** An `answer` record as the fold reads it, by the device whose log holds it. */
export type AskAnswer = AnswerRef & { ask: string; given: AnswerGiven };

/** An answer the ask's computer took, from whichever device gave it. */
const TakenSchema = AnswerRefSchema.and(GivenSchema);

export type Taken = z.output<typeof TakenSchema>;

/**
 * What a permission's yes waits on once given, on the ask's computer:
 * `macos-asking`, the person's answer to macOS's own prompt, which the look
 * inside waits on; `macos-refused`, macOS keeping the app out, where the
 * card offers the Mac's folder panel (a folder) and System Settings until a
 * retry gets in or the person declines; `macos-private`, a folder only its
 * own app may open, which the card says and offers no way into;
 * `windows-blocked`, Windows' ransomware protection keeping the app's
 * programs from changing the folder, where the card lets them through with
 * an administrator's yes or opens Windows Security; `admin-prompt`, the
 * system's own password or administrator prompt for a command the person
 * allowed to run as an administrator, which runs once they answer it.
 */
export const SystemWaitSchema = z.enum([
  "admin-prompt",
  "macos-asking",
  "macos-private",
  "macos-refused",
  "windows-blocked",
]);

export type SystemWait = z.output<typeof SystemWaitSchema>;

/** How an ask ended, which its askers are woken with. */
const OutcomeSchema = z.discriminatedUnion("kind", [
  z.object({
    data: SessionMessageDataPart.PermissionAnswerDataPartSchema,
    kind: z.literal("permission"),
  }),
  z.object({
    answer: SessionMessageDataPart.QuestionCardAnswerSchema,
    kind: z.literal("question"),
  }),
  /**
   * Every app on a sign-in settled: what happened to each, and for a card
   * of several apps (or one whose call named apps it could not ask for),
   * the card as it stands and those apps.
   */
  z.object({
    events: SessionMessageDataPart.AppEventDataPartSchema.shape.events,
    kind: z.literal("sign-in"),
    notOnCard: SessionMessageDataPart.NotOnCardSchema.optional(),
    signIns: SessionMessageDataPart.SignInProgressSchema.optional(),
  }),
  z.object({
    data: SessionMessageDataPart.PrintAnswerDataPartSchema,
    kind: z.literal("print"),
  }),
  z.object({
    data: SessionMessageDataPart.RunAnswerDataPartSchema,
    kind: z.literal("run"),
  }),
  /** Every asker was stopped: nobody is woken. */
  z.object({ kind: z.literal("left") }),
]);

export type Outcome = z.output<typeof OutcomeSchema>;

/**
 * Where an ask stands, as its computer last wrote it: `open` for an answer;
 * `taken`, the answer it took and is carrying out; `waiting` on the system
 * with the yes given (from an answer, or the person's own rules when the
 * ask was raised for the system alone); `closed`, with how it ended and
 * whether its askers were woken with it.
 */
const StageSchema = z.discriminatedUnion("is", [
  z.object({ is: z.literal("open") }),
  z.object({ answer: TakenSchema, is: z.literal("taken") }),
  z.object({
    allowed: z.enum(["allowed", "always"]),
    answer: AnswerRefSchema.optional(),
    is: z.literal("waiting"),
    on: SystemWaitSchema,
  }),
  z.object({
    /** The answer it closed on, if one did. */
    answer: AnswerRefSchema.optional(),
    /**
     * When it closed, by its own computer's clock, the only one that writes
     * it: a wake owed since before this process started is a note that
     * starts no turn.
     */
    closedAt: z.coerce.date().optional(),
    is: z.literal("closed"),
    outcome: OutcomeSchema,
    /**
     * Its askers hear it with a note that starts no turn: it closed on a
     * stale answer an earlier run of the app took and never carried out.
     */
    quiet: z.literal(true).optional(),
    woken: z.boolean(),
  }),
]);

const AskBaseSchema = z.object({
  askedAt: z.coerce.date(),
  /**
   * Every session waiting on the answer, the first to ask first. A session
   * that asks the same while the ask is up joins it, and one the person
   * stops leaves it.
   */
  askers: z.array(AskRecordAskerSchema),
  /** The computer the ask belongs to: the only one that writes it and acts on its answer. */
  device: DeviceIdSchema,
  /**
   * The last answer taken and not carried out, with why, so the card says
   * so and can be answered again.
   */
  failed: TakenSchema.and(z.object({ message: z.string() })).optional(),
  id: z.string(),
  /** Answers taken and given up on, which are never taken again. */
  spent: z.array(AnswerRefSchema).optional(),
  stage: StageSchema,
});

/**
 * Something a chat waits on the person for, in the chat's own session's
 * log (an `ask` record), whole each time it changes, the newest standing.
 */
export const AskRecordSchema = z.discriminatedUnion("kind", [
  AskBaseSchema.extend({
    /**
     * About macOS's Automation permission for the app, which a Mac app whose
     * data has a privacy setting of its own (Photos) needs apart from it to
     * be controlled by its scripts (Photos' search).
     */
    automation: z.literal(true).optional(),
    /**
     * A folder ask whose target is one file directly in the home folder,
     * which no card asks for whole: a yes opens that file alone.
     */
    file: z.literal(true).optional(),
    kind: z.literal("permission"),
    on: SessionMessageDataPart.PermissionOnSchema,
    /** The waited-on page as it was when the agent asked, for the card and the note that answers it. */
    page: z.object({ title: z.string(), url: z.string() }).optional(),
    /**
     * The programs Windows' ransomware protection kept out of the folder,
     * by their paths, which the card's Allow lets through.
     */
    programs: z.array(z.string()).optional(),
    /** The folder's absolute path, the app's name, the page's tab id, or the command as the agent wrote it. */
    target: z.string(),
  }),
  AskBaseSchema.extend({
    /**
     * Every question on the card with its choices, as the call asked them,
     * so any device can put the card up from the ask alone. Absent on an ask
     * an earlier build wrote, whose card draws under its call.
     */
    card: z.array(ChooseQuestionSchema).optional(),
    /**
     * Asked during a turn still going: nobody answers it until its computer
     * writes it again without this once the session is at rest.
     */
    held: z.literal(true).optional(),
    kind: z.literal("question"),
    /** The message holding the `choose` call, whose part's id is `partId`. */
    messageId: StoreId.MessageSchema,
    partId: StoreId.PartSchema,
    /** Every question on the card as the agent asked it, in order. */
    questions: z.array(z.string()).min(1),
    /**
     * The questions the session asked in one turn share a set, by the id of
     * the first of them: the person goes through them together once the
     * turn is over, and their answers wake the session once.
     */
    set: z.string().optional(),
  }),
  AskBaseSchema.extend({
    /** Each app on the card as it stood when its computer last wrote the ask. */
    apps: SessionMessageDataPart.SignInProgressSchema,
    kind: z.literal("sign-in"),
    /** The message holding the `connect_app` call, whose part's id is `partId`. */
    messageId: StoreId.MessageSchema,
    /** The apps the call named that could not be asked, with why. */
    notOnCard: SessionMessageDataPart.NotOnCardSchema.optional(),
    partId: StoreId.PartSchema,
    /**
     * Where what the person writes starts moving past it, when not the
     * call's own message: a card waited on again after they wrote past it
     * (`waitInChat`) waits from then.
     */
    since: StoreId.MessageSchema.optional(),
  }),
  AskBaseSchema.extend({
    kind: z.literal("pick"),
    /** The message holding the `pick_files` call, whose part's id is `partId`. */
    messageId: StoreId.MessageSchema,
    /** The picker the card opens: the system's open panel, or the Photos library's. */
    of: z.enum(["files", "photos"]),
    partId: StoreId.PartSchema,
    /** What the person is asked to choose, as the agent wrote it, for the card. */
    what: z.string(),
    /** Why the agent asks and what it will do with them, for the card; absent on asks from earlier builds. */
    why: z.string().optional(),
  }),
  AskBaseSchema.extend({
    /** The file to print, as an absolute path on the ask's computer. */
    file: z.string(),
    /**
     * The job Print sent, with the settings it went with, while it prints:
     * a launch that finds one watches it rather than sending again.
     */
    job: z
      .object({
        /** What it was sent with as one line, for the note that wakes the agent. */
        line: z.string(),
        /** What the person changed on the card, in the card's words. */
        changed: z.array(z.string()),
        id: z.string(),
        settings: PrintSettingsSchema,
      })
      .optional(),
    kind: z.literal("print"),
    /**
     * The Print answer whose job is on its way to the printer, written just
     * before it is sent. A launch that finds it with no `job` can't tell
     * whether the job went, so it never sends that answer again.
     */
    sending: AnswerRefSchema.optional(),
    /** How many pages the file prints to, for the card's strip. */
    pageCount: z.number().int().nonnegative(),
    /** The settings as the agent asked, which the card starts from. */
    settings: PrintSettingsSchema,
  }),
  AskBaseSchema.extend({
    /** The command as the agent wrote it, which is what runs. */
    command: z.string(),
    /**
     * The files in the chat's work folder the command names, as they were
     * when the card went up: the run is refused if one changed or is gone.
     */
    files: z.array(RunFileSchema).optional(),
    kind: z.literal("run"),
    /** One line on what the command does, as the agent wrote it. */
    reason: z.string(),
    /**
     * The Run answer whose run started, written just before it starts. A
     * launch that finds it with the ask still taken knows the app quit
     * while it ran, and never runs it again.
     */
    running: AnswerRefSchema.optional(),
    /** What tapping Run does, as the agent wrote it, for the card's title. */
    title: z.string(),
  }),
]);

export type AskRecord = z.output<typeof AskRecordSchema>;

export type PermissionAskRecord = Extract<AskRecord, { kind: "permission" }>;

export type PrintAskRecord = Extract<AskRecord, { kind: "print" }>;

export type RunAskRecord = Extract<AskRecord, { kind: "run" }>;
