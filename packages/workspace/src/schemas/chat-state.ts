import { z } from "zod";

import { BrowserTargetIdSchema } from "../types";
import { AskerSchema, PermissionDecisionSchema, SystemWaitSchema } from "./ask";
import { ChooseQuestionSchema } from "./choose-question";
import { DeviceIdSchema } from "./device-id";
import { PrintSettingsSchema } from "./print-settings";
import { SessionMessageDataPart } from "./session/message-data-part";
import { StoreId } from "./store-id";

/** A tab's id as an earlier build saved it, read as the tab's id now: the same ULID under `tab_`. */
function tabIdOfEarlierBuilds(id: string) {
  return id.replace(/^window\//, "").replace(/^ses_/, "tab_");
}

/**
 * A tab one of the chat's agents opened for its own work. It stays until
 * someone closes it; this says which tabs every session of the chat drives
 * without the agent naming them, which count toward `CHAT_HIDDEN_TAB_CAP`,
 * and which close with the chat's archiving.
 */
const OpenedTabSchema = z.object({
  id: BrowserTargetIdSchema,
  /** The session that opened it, told when the app closes it. */
  openedIn: StoreId.SessionSchema.optional(),
  /**
   * The person has used it: clicked, tapped, typed or scrolled in its page
   * (`notePersonUsedTab`). No automatic close but the chat's trashing takes
   * it from then on; an agent or the person still may.
   */
  usedByPerson: z.literal(true).optional(),
});

export type OpenedTab = z.output<typeof OpenedTabSchema>;

/**
 * How many tabs a chat may keep out of the user's sight that its agents
 * opened themselves, across its conversation and its tasks. The user's own
 * tabs never count and are never closed for it.
 */
export const CHAT_HIDDEN_TAB_CAP = 20;

/**
 * A tab an agent opened that the app closed on its own, waiting for the
 * session that worked in it to be told: its next `agent-browser` result or
 * browser note, whichever comes first, says so and takes it from here.
 */
const ClosedTabSchema = z.object({
  id: z.string().transform(tabIdOfEarlierBuilds),
  /** The session to tell; absent for the chat's own conversation. */
  session: StoreId.SessionSchema.optional(),
  /**
   * Why: the chat had more tabs it opened itself out of sight than it may
   * keep (`tabCap`), or, from builds that closed such tabs as a turn ended,
   * the chat's turn ended with nobody working in the tab and the person
   * never having used it (`turnEnd`), or the chat closed it with
   * `instrument window close` while a task was working in it (`chat`), or
   * moved it out of the chat's tab group, out of agent-browser's reach, with
   * `instrument window move` or `group` while a task was working in it
   * (`movedOut`).
   */
  reason: z.enum(["chat", "movedOut", "tabCap", "turnEnd"]),
  title: z.string().optional(),
  url: z.string(),
});

export type ClosedTab = z.output<typeof ClosedTabSchema>;

/**
 * A permission ask still up, as a reader on this device draws it on its
 * card, from where the ask stands (`askStates`).
 */
const PermissionAskSchema = z.object({
  /** The yes the person gave, kept while the ask waits on the system. */
  allowed: z.enum(["allowed", "always"]).optional(),
  /** About macOS's Automation permission for the app, apart from its data's. */
  automation: z.literal(true).optional(),
  /** One of the chat's tasks is waiting on it, which files chosen in the chat would not reach. */
  byTask: z.literal(true).optional(),
  /**
   * The answer it has: the one its computer took, or else the first fresh
   * one given, which its computer takes next. `by` names the computer that
   * gave it, and `taken` says whether the ask's computer has taken it.
   */
  answered: z
    .object({
      by: z.string(),
      decision: PermissionDecisionSchema,
      taken: z.boolean(),
    })
    .optional(),
  /**
   * Whether this device can answer it: the ask's computer always, and
   * another device while it is open, unanswered and not a tab.
   */
  answerable: z.boolean(),
  askedAt: z.coerce.date(),
  /** The sessions still on it, each with when it asked. */
  askers: z.array(AskerSchema.extend({ at: z.coerce.date() })),
  /**
   * An answer given while the ask's computer was away, which it never acts
   * on when it comes back, so the card asks again: who gave it, and what.
   */
  away: z
    .object({ by: z.string(), decision: PermissionDecisionSchema })
    .optional(),
  /** The name of the computer the ask belongs to. */
  computer: z.string(),
  device: DeviceIdSchema,
  /** A folder ask for one file directly in the home folder, which `target` names. */
  file: z.literal(true).optional(),
  /** The last answer taken that could not be carried out, and why. */
  failed: z
    .object({ decision: PermissionDecisionSchema, message: z.string() })
    .optional(),
  /** Whether the ask belongs to this computer, which alone acts on it. */
  here: z.boolean(),
  id: z.string(),
  kind: SessionMessageDataPart.PermissionOnSchema,
  page: z.object({ title: z.string(), url: z.string() }).optional(),
  /**
   * How many of this computer's other chats the person allowed the same
   * folder or app in, for the card to point at the remember box.
   */
  otherChatsAllowed: z.number().optional(),
  /** The programs Windows' ransomware protection blocked, on `windows-blocked`. */
  programs: z.array(z.string()).optional(),
  /** What it waits on: the person's answer (`open`), or the system's. */
  status: z.enum(["open", ...SystemWaitSchema.options]),
  /** The folder's absolute path, the app's name, or the page's tab id. */
  target: z.string(),
});

export type PermissionAsk = z.output<typeof PermissionAskSchema>;

/**
 * A question the chat's agent put to the person with `choose`, drawn as the
 * card under that call until they answer it, which wakes the chat with the
 * answer. Its one asker is the chat's own session, by the call's part, whose
 * id is the question's. Read from where its ask stands (`askStates`).
 */
const QuestionAskSchema = z.object({
  /**
   * The answer it has: the one its computer took, or the first fresh one
   * given, which its computer takes next. A question answered on another
   * device shows as answered, waiting for the computer that asked.
   */
  answered: z
    .object({
      answer: SessionMessageDataPart.QuestionCardAnswerSchema,
      by: z.string(),
      taken: z.boolean(),
    })
    .optional(),
  /** Whether it can be answered: open, with no answer given yet. */
  answerable: z.boolean(),
  askedAt: z.coerce.date(),
  askers: z.array(AskerSchema),
  /** An answer given while the computer that asked was away, which it never takes. */
  away: z.object({ by: z.string() }).optional(),
  /**
   * Every question with its choices, for the card by the composer; absent
   * on a question an earlier build asked, whose card is under its call.
   */
  card: z.array(ChooseQuestionSchema).optional(),
  /** The name of the computer that asked. */
  computer: z.string(),
  device: DeviceIdSchema,
  /** Asked during a turn still going, so nobody sees or answers it yet. */
  held: z.literal(true).optional(),
  /** Whether this computer asked it, and alone acts on its answer. */
  here: z.boolean(),
  id: z.string(),
  kind: z.literal("question"),
  /** The message holding the call, where its answer is written too. */
  messageId: StoreId.MessageSchema,
  /** The card's line: its question, or its first one and how many more. */
  question: z.string(),
  /** Every question on the card as the agent asked it, in order. */
  questions: z.array(z.string()),
});

export type QuestionAsk = z.output<typeof QuestionAskSchema>;

/**
 * A sign-in card the chat's agent put up with `connect_app`, as its
 * computer last wrote its rows. Signing in happens on that computer alone,
 * where its sign-ins and keys are; another device shows the card from here
 * and may say Not now to it.
 */
export const SignInAskSchema = z.object({
  /** A Not now given and not taken yet: who gave it, and whether the computer that asked has. */
  answered: z.object({ by: z.string(), taken: z.boolean() }).optional(),
  /** Whether this device can say Not now to it: open, with no answer given yet. */
  answerable: z.boolean(),
  /** Each app on the card as it stood when its computer last wrote it. */
  apps: SessionMessageDataPart.SignInProgressSchema,
  askedAt: z.coerce.date(),
  askers: z.array(AskerSchema),
  /** The name of the computer that asked, where signing in happens. */
  computer: z.string(),
  device: DeviceIdSchema,
  /** Whether this computer asked it. */
  here: z.boolean(),
  id: z.string(),
  kind: z.literal("sign-in"),
  /** The message holding the `connect_app` call, whose part's id is `partId`. */
  messageId: StoreId.MessageSchema,
  partId: StoreId.PartSchema,
});

export type SignInAsk = z.output<typeof SignInAskSchema>;

/**
 * A card the chat's agent put up with `pick_files`, asking the person to
 * choose files or photos on the computer that asked, the only one that
 * opens the picker. What they choose reaches the chat as a message of
 * theirs with the files attached, which moves the card past.
 */
const PickAskSchema = z.object({
  askedAt: z.coerce.date(),
  askers: z.array(AskerSchema),
  /** The name of the computer that asked, where the picker opens. */
  computer: z.string(),
  device: DeviceIdSchema,
  /** Whether this computer asked it, and alone opens the picker. */
  here: z.boolean(),
  id: z.string(),
  kind: z.literal("pick"),
  /** The message holding the `pick_files` call, whose part's id is `partId`. */
  messageId: StoreId.MessageSchema,
  /** The picker the card opens: the system's open panel, or the Photos library's. */
  of: z.enum(["files", "photos"]),
  partId: StoreId.PartSchema,
  /** What the person is asked to choose, as the agent wrote it. */
  what: z.string(),
  /** Why the agent asks and what it will do with them, as it wrote it. */
  why: z.string().optional(),
});

export type PickAsk = z.output<typeof PickAskSchema>;

/**
 * A print card the chat's agent put up with `instrument printers print`:
 * the file, the settings it asked for, Print and Don’t print. Only the
 * computer that asked prints, so only its card can be answered.
 */
const PrintAskSchema = z.object({
  askedAt: z.coerce.date(),
  askers: z.array(AskerSchema),
  /** The name of the computer that asked, the one that prints. */
  computer: z.string(),
  device: DeviceIdSchema,
  /** The last Print that could not be sent, and why. */
  failed: z.object({ message: z.string() }).optional(),
  /** The file to print, as an absolute path on the computer that asked. */
  file: z.string(),
  /** Whether this computer asked it, and alone prints. */
  here: z.boolean(),
  id: z.string(),
  kind: z.literal("print"),
  /** How many pages the file prints to. */
  pageCount: z.number(),
  /** Print was pressed: the job once it is sent, with what it was sent with. */
  printing: z
    .object({ job: z.string().optional(), settings: PrintSettingsSchema })
    .optional(),
  /** The settings as the agent asked. */
  settings: PrintSettingsSchema,
});

export type PrintAsk = z.output<typeof PrintAskSchema>;

/**
 * A run card the chat's agent put up with `instrument card run`: what
 * tapping its button does, the agent's line on it and the button's word.
 * Any device answers it; only the computer that asked runs it, in the
 * chat's own shell.
 */
const RunAskSchema = z.object({
  /** The button that runs it, the agent's word or two; Run when absent. */
  action: z.string().optional(),
  /** An answer given and not taken yet, or taken: who gave it and which. */
  answered: z
    .object({
      by: z.string(),
      decision: z.enum(["declined", "run"]),
      taken: z.boolean(),
    })
    .optional(),
  /** Whether this device can answer it: open, with no answer given yet. */
  answerable: z.boolean(),
  askedAt: z.coerce.date(),
  askers: z.array(AskerSchema),
  /** An answer given while the computer that asked was away, which it never takes. */
  away: z.object({ by: z.string() }).optional(),
  /** The command as the agent wrote it, which is what runs. */
  command: z.string(),
  /** The name of the computer that asked, the one that runs it. */
  computer: z.string(),
  /** What the command acts on, as the agent's Markdown, when it gave any. */
  detail: z.string().optional(),
  device: DeviceIdSchema,
  /** Whether this computer asked it, and alone runs it. */
  here: z.boolean(),
  id: z.string(),
  kind: z.literal("run"),
  reason: z.string(),
  /** Run was taken and the command runs on the computer that asked, since the answer was given. */
  running: z.object({ since: z.coerce.date() }).optional(),
  title: z.string(),
});

export type RunAsk = z.output<typeof RunAskSchema>;

/** Anything a chat is waiting on the person to answer on a card. */
export const AskSchema = z.discriminatedUnion("kind", [
  PermissionAskSchema,
  QuestionAskSchema,
  SignInAskSchema,
  PickAskSchema,
  PrintAskSchema,
  RunAskSchema,
]);

export type Ask = z.output<typeof AskSchema>;

/** What the person said of one reply with the rate button under it. */
export const ReplyRatingSchema = z.enum(["good", "bad"]);

// Where this device left off in a chat, in its own `state.<device>.json`.
// Each field that will not parse costs the chat that field alone.
export const StoredChatStateSchema = z.object({
  closedTabs: z.array(ClosedTabSchema).catch([]).default([]),
  openedTabs: z.array(OpenedTabSchema).catch([]).default([]),
  /**
   * The replies the person rated from this device, by the id of the reply's
   * last message: written once their feedback about it is sent.
   */
  ratedReplies: z.record(z.string(), ReplyRatingSchema).catch({}).default({}),
});

export type ReplyRating = z.output<typeof ReplyRatingSchema>;

export type ChatState = z.output<typeof StoredChatStateSchema>;
