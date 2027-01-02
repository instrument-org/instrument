import { ExceptionEventSchema } from "@instrument-org/shared/exceptions";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { z } from "zod";

/** The most exception events one report carries. */
export const MAX_REPORT_EVENTS = 20;

/** The most a report's body may be, in bytes: the reports service's cap. */
export const MAX_REPORT_BYTES = 2_000_000;

/** The most a report's details may be, in characters. */
export const MAX_REPORT_DETAILS = 1_000_000;

/**
 * What a report is about, in the reports service's terms: the app ended
 * (`crash`), it stopped responding and was force-quit (`hang`), it threw
 * where the person could see (`error`), or the person told us about a chat
 * (`feedback`).
 */
const ReportKindSchema = z.enum(["crash", "hang", "error", "feedback"]);

export type ReportKind = z.output<typeof ReportKindSchema>;

/**
 * Something wrong the app found on this computer rather than an error it
 * threw: no sandbox for the programs the agent runs. A report about one
 * carries what the main process found, so it says what the app saw rather
 * than what a screen claimed.
 */
export const ConditionSchema = z.enum(["sandbox-off"]);

export type Condition = z.output<typeof ConditionSchema>;

/** The most files one report carries. */
export const MAX_REPORT_FILES = 200;

/**
 * A file's place in a report, laid out the way the folder it came from is so
 * the folder can be rebuilt from it: `chat/<name as on disk>`,
 * `diagnostics/about.json`. Plain segments only, and never `..`.
 */
const ReportFilePathSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/)
  .refine((path) => !path.split("/").includes(".."), "No `..` segments");

const ReportFileSchema = z.object({
  content: z.string(),
  path: ReportFilePathSchema,
});

/** What a person says their feedback is about, one pick in the dialog. */
export const FeedbackTagSchema = z.enum([
  "good",
  "okay",
  "bad",
  "bug",
  "slow",
  "idea",
  "polish",
  "other",
]);

export type FeedbackTag = z.output<typeof FeedbackTagSchema>;

/** The longest title a report carries. */
export const MAX_REPORT_TITLE = 300;

/** The longest note a report carries, which the dialog holds typing and dictation to. */
export const REPORT_NOTE_MAX_LENGTH = 5000;

/** One report as it is sent: the body of `POST /reports`. */
export const ReportInputSchema = z.object({
  /** Which answer the person pressed, by its id, where the app asked them a question. */
  answer: z
    .string()
    .regex(/^[a-z-]{1,40}$/)
    .optional(),
  /**
   * The id of the report this answers, when the team asked the person about
   * one: the service puts it with that report, and takes an id it doesn't
   * know as feedback of its own.
   */
  answer_to: z
    .string()
    .regex(/^[a-z2-7]{12}$/)
    .optional(),
  automatic: z.boolean(),
  /** Exactly the text the person saw under Show details. Feedback has none. */
  details: z.string().max(MAX_REPORT_DETAILS).optional(),
  /**
   * The exceptions the report is about, then the others recorded recently,
   * whole; `details` has them in readable form, and Show details has both.
   */
  events: z.array(ExceptionEventSchema).max(MAX_REPORT_EVENTS).optional(),
  /** What feedback carries besides the note: the chat's records and the diagnostics. */
  files: z
    .array(ReportFileSchema)
    .max(MAX_REPORT_FILES)
    .refine(
      (files) => new Set(files.map((file) => file.path)).size === files.length,
      "Each file's path appears once",
    )
    .optional(),
  /**
   * What makes reports of the same bug one problem: the exception's own
   * fingerprint for a report about one. Feedback has none.
   */
  fingerprint: z.string().min(1).max(128).optional(),
  kind: ReportKindSchema,
  /** The person's own words. */
  note: z.string().max(REPORT_NOTE_MAX_LENGTH).optional(),
  /** Where to answer a report sent signed out, when the person gave an address. */
  reply_to: z.email().max(254).optional(),
  /**
   * The same each time one report is sent again, so the service keeps one
   * that arrived without the app hearing so once. It reads it only from
   * someone signed in, among their own reports.
   */
  send_id: z
    .string()
    .regex(/^[0-9a-f-]{36,64}$/)
    .optional(),
  /** Where the report started: "crash", "help-menu", "route-error", ... */
  surface: z.string().regex(/^[a-z-]{1,40}$/),
  /** What the person says their feedback is about, when they picked one. */
  tag: FeedbackTagSchema.optional(),
  title: z.string().min(1).max(MAX_REPORT_TITLE),
});

export type ReportInput = z.output<typeof ReportInputSchema>;

/**
 * What the window showed as feedback started: each side of the tab group on
 * screen by the kind of tab it had up (`page`, `chat`, `file`,
 * `settings/storage`), and which side had the keyboard when there were two.
 * Kinds alone, never a name, site or path, which is why it goes with the
 * diagnostics, the part every report carries.
 */
export const OnScreenSchema = z.object({
  focused: z.enum(["left", "right"]).optional(),
  sides: z
    .array(z.string().regex(/^[a-z0-9-]{1,40}(\/[a-z0-9-]{1,40})?$/))
    .min(1)
    .max(2),
});

export type OnScreen = z.output<typeof OnScreenSchema>;

/** A file of a feedback item: what it sends, and what the dialog calls it. */
const FeedbackFileSchema = ReportFileSchema.extend({
  /** What the dialog names the file by; never sent. */
  label: z.string().optional(),
});

export type FeedbackFile = z.output<typeof FeedbackFileSchema>;

/**
 * One part of what a feedback report carries: the chat, what the person did
 * in the app before it, the diagnostics, or the agent's write-up. `files` and
 * `events` are what it sends, exactly as the main process read them, and
 * `bytes` is what they add to the report.
 */
export const FeedbackItemSchema = z.object({
  bytes: z.number().int().min(0),
  events: z.array(ExceptionEventSchema).max(MAX_REPORT_EVENTS).optional(),
  files: z.array(FeedbackFileSchema),
  id: z.string(),
  kind: z.enum(["actions", "chat", "diagnostics", "writeup"]),
  label: z.string(),
});

export type FeedbackItem = z.output<typeof FeedbackItemSchema>;

/** How far back feedback looks at what the person did in the app. */
export const FEEDBACK_ACTIONS_MS = 30 * 60_000;

/** Said when the chat is more than one report may carry. */
export const FEEDBACK_TOO_LARGE =
  "This chat is too big to send with your feedback.";

/** What a chat cut to fit a report left out: whole task logs, and records in all. */
export type ChatTrim = { droppedLogs: number; droppedRecords: number };

/** The chat a feedback report is about: the outline of its records, its title in quotes, and what fitting it left out. */
export type ChatFeedbackDescription = {
  item: FeedbackItem;
  title: string;
  trimmed?: ChatTrim;
};

/** What a feedback report can carry, for the dialog to offer. */
export type FeedbackDescription = {
  /**
   * What the person did in the app in the half hour before, when they did
   * anything; a part they may take out, as they may the chat.
   */
  actions?: FeedbackItem;
  /** The chat the feedback is about. */
  chat?: ChatFeedbackDescription;
  diagnostics: FeedbackItem;
  /**
   * The diagnostics for feedback that leaves the chat out: no chat id, and
   * the chat's title taken out as another chat's is.
   */
  diagnosticsWithoutChat?: FeedbackItem;
};

/**
 * A problem waiting in Help until it is sent or dismissed: a crash or hang,
 * or an error the person could not have seen (`reportUnseenError`). Repeats
 * of one fingerprint are counted rather than listed.
 */
export const PendingProblemSchema = z.object({
  count: z.number().int().min(1),
  details: z.string(),
  events: z.array(ExceptionEventSchema).optional(),
  fingerprint: z.string(),
  firstAt: z.number(),
  /** Whether only the workspace's host process ended, the app running on. */
  hostOnly: z.boolean().optional(),
  kind: z.enum(["crash", "error", "hang"]),
  lastAt: z.number(),
  /** Whether the report went on its own, so Help offers no way to send one. */
  sent: z.boolean().optional(),
  /** What Help says of an `error`, which can name a chat and is never sent. */
  shown: z
    .object({
      body: z.string(),
      /** The chat to look at, which Help offers to open. */
      chatId: ChatIdSchema.optional(),
      /** The chat it is about, named on a line of its own under the title. */
      chatTitle: z.string().optional(),
      /** Whether it helps the person once the report went on its own: something to do, or to not be caught out by. */
      evenIfSent: z.boolean().optional(),
      /** What is wrong until it works again, when Help drops it (`clearProblemsUntil`). */
      until: z.enum(["chats-sync"]).optional(),
      title: z.string(),
    })
    .optional(),
  /** Whether the app only slowed down, running on. */
  slowOnly: z.boolean().optional(),
  title: z.string(),
  /** Whether the app stopped before it opened, rather than in use. */
  whileStarting: z.boolean().optional(),
  /** Whether only a window crashed, the app running on. */
  windowOnly: z.boolean().optional(),
  /** The build the problem happened in, which a report names in place of this one. */
  version: z.string().optional(),
});

export type PendingProblem = z.output<typeof PendingProblemSchema>;
