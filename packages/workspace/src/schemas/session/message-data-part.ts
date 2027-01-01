import { AIProviderTypeSchema } from "@instrument-org/shared";
import { z } from "zod";

import { BookmarkChangeSchema } from "../bookmark-change";

import { ChatIdSchema } from "../chat-id";
import { ChatMessageSentSchema } from "../chat-message-sent";
import { DeviceIdSchema } from "../device-id";
import { DiskSpaceSchema } from "../disk-space";
import { EnvironmentChangeSchema } from "../environment";
import { LayoutChangeSchema, LayoutSnapshotSchema } from "../group-layout";
import {
  AbsolutePathSchema,
  InWorkspacePathSchema,
  RelativePathSchema,
} from "../paths";
import { ScheduleSchema } from "../schedule";
import { StopperSchema } from "../stop-notice";
import { StoreId } from "../store-id";
import { SkillTextChangeSchema } from "../text-edit";
import { ToldAppsSchema, ToldDigestsSchema, ToldFoldersSchema } from "../told";

/** A site that set cookies in the window's browser while a sign-in was under way, and how many: the site alone, never a cookie. */
export const SignInCookieSiteSchema = z.object({
  cookies: z.number().int().positive(),
  site: z.string(),
});

export type SignInCookieSite = z.output<typeof SignInCookieSiteSchema>;

export namespace SessionMessageDataPart {
  export const NameSchema = z.enum([
    "actions",
    "adminAskOpen",
    "closedCards",
    "openQuestions",
    "appEvent",
    "asks",
    "folderChanges",
    "folderSkills",
    "permissionAnswer",
    "pageTakeover",
    "printAnswer",
    "questionAnswer",
    "attachments",
    "backgroundProcesses",
    "branchedFrom",
    "bookmarkChanges",
    "browserStatus",
    "chatChanges",
    "checklistTicks",
    "contextRollover",
    "dateChange",
    "diskSpace",
    "environmentChange",
    "fileChanges",
    "fileVersions",
    "fromChat",
    "groupLayout",
    "guideStep",
    "intent",
    "linkedTabs",
    "turnEndLayout",
    "jobEvent",
    "layoutChanges",
    "settingChanges",
    "setupChanges",
    "setupNews",
    "signedIn",
    "videoEvent",
    "skillMentions",
    "stepFacts",
    "suggestions",
    "listAnswer",
    "summarizing",
    "maxSteps",
    "memory",
    "messageGap",
    "movedFrom",
    "messageAction",
    "messageSend",
    "modelAnswered",
    "modelChange",
    "outputLimit",
    "taskEvent",
    "toolResultsCleared",
    "chatContext",
    "project",
    "projects",
    "projectMentions",
    "ratingCard",
    "requestFailure",
    "requestNote",
    "schedule",
    "scheduledRun",
    "startedFromChat",
    "openedByApp",
    "unknown",
    "viewContext",
    "replyQuestion",
    "workSummary",
    "workspaceInstructions",
  ]);

  export type Name = z.output<typeof NameSchema>;

  /**
   * How often a part says something new, which is what decides whether
   * sending it again can repeat a fact the session already has.
   *
   * - `event`: something that happened on this turn. A repeat is impossible
   *   by construction.
   * - `diff`: what changed since the session was last told. Self-limiting:
   *   no change, no part. What it was last told is read from its history
   *   (`last-told.ts`): the baseline's metadata and the notes since, each
   *   carrying what it brought the model up to.
   * - `state`: the whole current picture, stored on every message whose
   *   writer could read it, an empty picture included once the session's
   *   history has had something in it (`goesUnsaid`): before that, an empty
   *   one and a missing one both say nothing. `stateNotes` is the one place
   *   that decides what of it the model hears: nothing when it reads as the
   *   last note said, and nothing for an empty picture before anything was
   *   said. A card's answer or a task's report carries none of them, so a
   *   rollover keeps the newest of each wherever it was said
   *   (`withStandingNotes`).
   * - `unwritten`: nothing writes it. `fileChanges` and `chatContext` are
   *   retired, `summarizing` lives in a running turn's memory alone, and
   *   `unknown` is what an unreadable payload becomes.
   */
  export type Cadence = "diff" | "event" | "state" | "unwritten";

  /**
   * Who wrote a message that carries the part, as far as the part says:
   *
   * - `person`: the person's, who sent it with their message or as all of it.
   * - `chat`: the chat's, writing to one of its tasks.
   * - `app`: the app's, telling the agent what happened. What the person did
   *   on a card or a page reaches the agent this way too: they acted, and
   *   the app wrote it down, so it is no message of theirs.
   * - `any`: nothing, since it goes along on whatever message is written.
   */
  export type Author = "any" | "app" | "chat" | "person";

  /**
   * Who sees the part in the chat.
   *
   * - `always`: everyone, as a card or a line of its own.
   * - `dev`: developer mode alone, and it counts as no content.
   * - `hidden`: nobody; the model or a row that reads it has it.
   */
  export type Shown = "always" | "dev" | "hidden";

  /**
   * What a rollover does with a kind's parts on the messages from before its
   * cut (`apply-context-rollover.ts`). The newest of those messages keeps
   * everything on it, but for a memory note told again:
   *
   * - `carried`: stays on every message that is carried, counted against the
   *   budget the message's words are: what a person or the chat sent or
   *   answered, and a note of changes that is measured against every one
   *   before it, so nothing after the cut says it again.
   * - `newest`: only the newest part stands, and it stays on the message it
   *   was said on, whether or not that message's words are carried.
   * - `picks`: what the person picked to go with a message stays on it. The
   *   rest, what was on screen, stays on the newest alone.
   * - `run`: stays for the run of a schedule the cut falls in, and as a date
   *   over the carried replies of an earlier one.
   * - `retold`: dropped, and said whole again as the cut is made.
   * - `baseline`: dropped, since the baseline a cut writes again says it.
   * - `dropped`: it described a moment that has passed.
   */
  export type AtCut =
    | "baseline"
    | "carried"
    | "dropped"
    | "newest"
    | "picks"
    | "retold"
    | "run";

  interface Kind {
    atCut: AtCut;
    author: Author;
    cadence: Cadence;
    shown: Shown;
  }

  /**
   * What is true of every part of a kind: who wrote the message it is on,
   * what of it survives a rollover, how often it says something new, and who
   * sees it. Every reader of those takes them from here, so a kind added
   * without all four does not compile, and none of them can be answered two
   * ways.
   */
  export const KINDS = {
    // What the user did in the app before the message, which they know better
    // than the model does: a developer's peek, like the gap note.
    actions: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // The card to run a command as an administrator was still up when the
    // person wrote: the card is theirs to see, the note the agent's.
    adminAskOpen: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    closedCards: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    appEvent: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // The chat's questions still open as a wake reached it: the card is the
    // person's to see, the note the agent's.
    openQuestions: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // The places the user marked in their files, as the pills they sent.
    asks: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "always",
    },
    attachments: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "hidden",
    },
    // Deliberately not "always". This part is a persisted record of what was
    // running when the turn began, and a card in the transcript saying "2 still
    // running" is wrong the moment one stops -- the same staleness that kept live
    // status out of tool results. The header pill is the live surface; this is
    // context for the model, and a debug peek for us.
    backgroundProcesses: {
      author: "any",
      atCut: "carried",
      cadence: "diff",
      shown: "dev",
    },
    // The line after a branch's copied conversation naming the chat it came
    // from; the folders it names are for the agent.
    branchedFrom: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    browserStatus: {
      author: "any",
      atCut: "newest",
      cadence: "state",
      shown: "dev",
    },
    // What the turn's `bookmarks` commands changed, with Undo.
    bookmarkChanges: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // What the turn's `chats` commands did to the person's chats, with Undo.
    chatChanges: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // The task list items the person ticked or unticked in the replies since
    // the agent was last told; the ticks themselves are the person's copy.
    checklistTicks: {
      author: "any",
      atCut: "carried",
      cadence: "diff",
      shown: "dev",
    },
    // What the agent is told about the chats around this one: the other
    // chats at the moment this one opened, and the project this one is filed
    // under. Context for the model; the head of the chat is the user's copy.
    chatContext: {
      author: "any",
      atCut: "dropped",
      cadence: "unwritten",
      shown: "dev",
    },
    // Developer-mode only, deliberately. What happens here is a rollover, not a
    // compaction: assembly stops sending the model's own earlier turns and
    // carries the user's across verbatim, with nothing summarized. Any wording
    // faithful to that is a wording about our request assembly, which is not a
    // thing to hand a reader mid-task, and the familiar word for it promises a
    // summary that does not exist. The user-facing treatment belongs with the
    // summarizing compaction it would be describing.
    contextRollover: {
      author: "any",
      atCut: "carried",
      cadence: "event",
      shown: "dev",
    },
    dateChange: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    diskSpace: {
      author: "any",
      atCut: "carried",
      cadence: "diff",
      shown: "dev",
    },
    environmentChange: {
      author: "any",
      atCut: "baseline",
      cadence: "diff",
      shown: "dev",
    },
    // Retired, and shown to everyone rather than to developers, which is the
    // opposite of where it ended up before it was deleted. It was demoted to
    // "dev" because it was a live change card nobody wanted; what it is now is
    // the only record a pre-fence conversation has of what a turn produced, and
    // the person who wants that is the person whose task it is.
    fileChanges: {
      author: "any",
      atCut: "dropped",
      cadence: "unwritten",
      shown: "always",
    },
    // On the message the app opened a scheduled chat with, which says what its
    // runs do: the agent's word that nobody typed it.
    openedByApp: {
      author: "app",
      atCut: "carried",
      cadence: "event",
      shown: "dev",
    },
    // The files a reply handed over as its turn left them, which the reply's
    // cards are drawn from once a later turn changes one.
    fileVersions: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    folderChanges: {
      author: "any",
      atCut: "baseline",
      cadence: "diff",
      shown: "always",
    },
    folderSkills: {
      author: "any",
      atCut: "newest",
      cadence: "state",
      shown: "dev",
    },
    // Words the chat wrote to one of its tasks: the assignment a fork starts
    // on, and what it sent later. Shown in the task's transcript, where they
    // are the reason for everything that follows.
    fromChat: {
      author: "chat",
      atCut: "carried",
      cadence: "event",
      shown: "always",
    },
    // The chat's tab group as the message went: context for the model, and a
    // developer's peek, since the person sees the group itself.
    groupLayout: {
      author: "any",
      atCut: "newest",
      cadence: "diff",
      shown: "dev",
    },
    // Where a request a guide wrote into the box came from, for the agent to
    // link back to the guide; the quote card over the words shows the person.
    guideStep: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "dev",
    },
    intent: { author: "any", atCut: "dropped", cadence: "event", shown: "dev" },
    // The reason a session woke when a command it left running ended. Like a
    // task's finish in the chat, the reply that follows says what came of it,
    // so the note itself is a developer's peek.
    jobEvent: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // What changed in the chat's tab group since the agent last heard: context
    // for the model, and a developer's peek, since the person made or watched
    // every change in the window.
    layoutChanges: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // The pages of the tabs a reply linked, which its links are drawn from.
    linkedTabs: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    // The chat's tab group as its turn ended, for the line that offers its
    // tabs again when the chat comes back without them.
    turnEndLayout: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    // Written by builds whose turns stopped at a number of steps; this one
    // only reads it.
    maxSteps: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // What the agent is told it remembers about the user. Context for the
    // model; the user's copy is the Memory section of Settings.
    memory: { author: "any", atCut: "retold", cadence: "diff", shown: "dev" },
    // The same treatment the date correction gets, and for the same reason: a
    // note telling the model how long the user was away, which the user knows
    // better than the model does.
    messageGap: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // The computer the message was on before this one's turn for it.
    movedFrom: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // The message card the person pressed Send on, for the agent to send: the
    // card reads it to show it is being sent, and the person's words beside
    // it are all the transcript shows of it.
    messageAction: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "hidden",
    },
    messageSend: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "hidden",
    },
    // Which model wrote the last reply, which the reply's own footer shows.
    modelAnswered: {
      author: "any",
      atCut: "dropped",
      cadence: "diff",
      shown: "dev",
    },
    // Shown to everyone, unlike the rollover above it. The model a task runs on
    // is the user's own choice, so naming the moment it changed describes
    // something they did rather than something our assembly did.
    modelChange: {
      author: "any",
      atCut: "dropped",
      cadence: "diff",
      shown: "always",
    },
    // For now, a developer's peek at the note the next
    // turn carries. What a reader of a chat gets is the reply stopping mid-word,
    // which is not enough; the card that says so is still to design.
    outputLimit: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    // Take over draws the paused line with Continue; Continue draws nothing.
    pageTakeover: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    permissionAnswer: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // The line the print card folds to once it is answered.
    printAnswer: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    project: { author: "any", atCut: "newest", cadence: "state", shown: "dev" },
    projects: {
      author: "any",
      atCut: "newest",
      cadence: "state",
      shown: "dev",
    },
    // The card the question was asked on shows the answer.
    questionAnswer: {
      author: "app",
      atCut: "carried",
      cadence: "event",
      shown: "hidden",
    },
    // The card asking how the chat went, for the person alone.
    ratingCard: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // A request that failed before any reply was saved, for the margins too.
    requestFailure: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    // What one request went out with, kept for the margins and said again just
    // before its reply on every later request; nobody reads it in the column.
    requestNote: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    // The schedule the chat runs on. Context for the model; the person's copy
    // is over the chat's box and in the side panel.
    schedule: {
      author: "any",
      atCut: "newest",
      cadence: "state",
      shown: "dev",
    },
    // A run of a scheduled chat: the line that opens the turn in place of a
    // message, saying when it was due or that the person started it.
    scheduledRun: {
      author: "app",
      atCut: "run",
      cadence: "event",
      shown: "always",
    },
    // On the message a chat's agent opened another chat with, which chat that
    // was: the line over the message, and the agent's word that nobody typed it.
    startedFromChat: {
      author: "any",
      atCut: "carried",
      cadence: "event",
      shown: "always",
    },
    // What the turn's `settings` commands set in the app, with Undo.
    settingChanges: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // What the turn did to the person's skills, apps and memories, from its own
    // writes; see `setup-changes.ts`.
    setupChanges: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // What changed in skills and apps since the session last heard, for the
    // agent: the person was told by the chat that made each change.
    setupNews: {
      author: "any",
      atCut: "baseline",
      cadence: "diff",
      shown: "dev",
    },
    // The card that asked for it says who signed in.
    signedIn: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    skillMentions: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "dev",
    },
    projectMentions: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "dev",
    },
    // What a shell call did, and the line a turn folds to: the transcript reads
    // both to draw its rows, and neither is a row of its own.
    stepFacts: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    // What a finished reply waits on the person for, which the chat's row and
    // its notification say.
    replyQuestion: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    // The next messages suggested under the reply when the person sent theirs,
    // and which one they pressed: a record of uptake the model never hears,
    // and a developer's peek.
    suggestions: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "dev",
    },
    // The list in a reply the person answered with its button: the list reads
    // it to stand as answered. The message's own words say it to the agent.
    listAnswer: {
      author: "person",
      atCut: "carried",
      cadence: "event",
      shown: "hidden",
    },
    // A summary being written, which the working line names while it is; only
    // ever held in a running turn's memory.
    summarizing: {
      author: "any",
      atCut: "dropped",
      cadence: "unwritten",
      shown: "hidden",
    },
    // Shown for the same reason the folder note is: the change was made in a
    // conversation the reader of this transcript is not looking at, and it is
    // usually what the task had stopped and waited for.
    // The reason a chat woke, shown so a reply that follows nothing the
    // user typed has a visible cause.
    taskEvent: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    // Developer-mode only, like the rollover: what the model is sent of old tool
    // results is our request assembly, and the transcript still shows them.
    toolResultsCleared: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "dev",
    },
    unknown: {
      author: "any",
      atCut: "dropped",
      cadence: "unwritten",
      shown: "dev",
    },
    // The line saying a video the chat asked for is made, and with what, or
    // that it couldn't be: it comes minutes after the reply that asked.
    videoEvent: {
      author: "app",
      atCut: "dropped",
      cadence: "event",
      shown: "always",
    },
    viewContext: {
      author: "any",
      atCut: "picks",
      cadence: "state",
      shown: "dev",
    },
    workSummary: {
      author: "any",
      atCut: "dropped",
      cadence: "event",
      shown: "hidden",
    },
    workspaceInstructions: {
      author: "any",
      atCut: "newest",
      cadence: "state",
      shown: "dev",
    },
  } satisfies Record<Name, Kind>;

  /** The names of the kinds that answer as `K` does. */
  export type NameWith<K extends Partial<Kind>> = {
    [N in Name]: (typeof KINDS)[N] extends K ? N : never;
  }[Name];

  /** What is true of a part by its type; nothing for a part that is no data part, or one this build does not know. */
  export function kindOf(type: string): Kind | undefined {
    const kinds: Record<string, Kind | undefined> = KINDS;
    return type.startsWith("data-")
      ? kinds[type.slice("data-".length)]
      : undefined;
  }

  // Folders granted in the chat or taken back on this computer since the
  // session last heard -- attached to the user message that starts the next
  // turn so the model knows of a folder granted mid-conversation and stops
  // relying on one that has gone. The standing folder
  // list lives in the session context, which is written once and rebuilt at
  // most hourly, so this is what gets a change to the model the same turn.
  const ChangedFolderSchema = z.object({
    /**
     * The folder as the agent's shell spelled it when the note was written,
     * which is what the model is told. Absent on a note written before it
     * was kept.
     */
    agentPath: z.string().optional(),
    /**
     * The computer whose grant this is, on a folder added; see `ToldFolders`.
     * Absent on a note written before it was kept.
     */
    device: DeviceIdSchema.optional(),
    path: z.string(),
  });
  const FolderChangesDataPartSchema = z.object({
    added: z.array(ChangedFolderSchema),
    removed: z.array(ChangedFolderSchema),
  });

  export type FolderChangesDataPart = z.output<
    typeof FolderChangesDataPartSchema
  >;

  const FileAttachmentDataPartSchema = z.object({
    /**
     * Where the file was when the message was written, as the agent's shell
     * spelled it then, which is what the model is told: the same words on
     * every later request, wherever the chat is read. A file that has moved
     * since is found from the environment notes that follow. Absent on a
     * message written before it was kept.
     */
    agentPath: z.string().optional(),
    filename: z.string(),
    // A file the person attached is the file itself, so the agent reads and
    // edits what they pointed at: one in the workspace by its place there
    // (`workspace:/Notes/plan.md`), which holds on every computer the record
    // syncs to, and one outside it at its own absolute path. An absolute path
    // into the workspace is what earlier builds wrote, and is read as it is.
    // A relative path is a copy in the chat's `attachments/`, which is where
    // pasted bytes land.
    filePath: z.union([
      AbsolutePathSchema,
      InWorkspacePathSchema,
      RelativePathSchema,
    ]),
    mimeType: z.string(),
    // Attachments written before this field existed have none, and it is a
    // cache-buster for the asset URL: 0 costs those files nothing, since they
    // are not the ones being rewritten. Without a default the whole part fails
    // to read and the turn's uploads vanish from the transcript.
    modifiedAt: z.number().default(0),
    /**
     * The picture's own size, on one the message shows the model beside its
     * path. Kept rather than worked out from the path, so a message is sent
     * the same way for as long as it is replayed.
     */
    shown: z.object({ height: z.number(), width: z.number() }).optional(),
    size: z.number(),
  });

  export type FileAttachmentDataPart = z.output<
    typeof FileAttachmentDataPartSchema
  >;

  // A folder the user sent with the message, shown with it. Each is granted
  // to the chat as it is sent, and the agent is told of it by the folder
  // changes note, so the model reads nothing from this.
  const SentFolderDataPartSchema = z.object({ path: z.string() });

  export type SentFolderDataPart = z.output<typeof SentFolderDataPartSchema>;

  /**
   * The card the files were picked on, for a message the person sent by
   * choosing files on one rather than writing: the ask, by its id, whether it
   * was the agent's card asking for files (`pick`) or a folder's card, where
   * they chose files from it in place of opening it (`folder`), and which
   * picker it opened. The files are copies in the chat's `attachments/`. An
   * older build strips the field and draws the message as any with
   * attachments.
   */
  export const PickedFilesSchema = z.object({
    ask: z.string(),
    card: z.enum(["folder", "pick"]),
    of: z.enum(["files", "photos"]),
  });

  export type PickedFiles = z.output<typeof PickedFilesSchema>;

  export const FileAttachmentsDataPartSchema = z.object({
    files: z.array(FileAttachmentDataPartSchema),
    folders: z.array(SentFolderDataPartSchema).optional(),
    picked: PickedFilesSchema.optional(),
  });

  /**
   * What this session still has running at the start of a turn.
   *
   * The registry is in memory and the transcript is not, so without this the
   * only record of `bg_1` is a tool result from an earlier turn that said it was
   * running then. A turn twenty minutes later cannot tell whether that is still
   * true, and after a restart it is definitely false -- which is why `ended`
   * exists rather than the part simply going absent.
   */
  const BackgroundProcessesDataPartSchema = z.object({
    /**
     * Ones another of the person's computers said it had running, which this
     * one can neither read nor stop.
     */
    elsewhere: z
      .array(
        z.object({
          command: z.string(),
          computer: z.string(),
          device: z.string(),
          id: z.string(),
        }),
      )
      .optional(),
    /** Ids the session was told about that are no longer there. */
    ended: z.array(z.object({ command: z.string(), id: z.string() })),
    running: z.array(
      z.object({
        command: z.string(),
        id: z.string(),
        runningForMs: z.number(),
      }),
    ),
  });

  export type BackgroundProcessesDataPart = z.output<
    typeof BackgroundProcessesDataPartSchema
  >;

  /** A session of the chat, by its task's handle (`t1`); without one, the chat's own. */
  const SessionRefSchema = z.object({
    handle: z.string().optional(),
    session: z.string(),
  });

  /**
   * The tabs of the user's chat, every session's to drive, each by the id
   * `agent-browser tab` takes, with where each stands and who opened and
   * works in it. Earlier builds also wrote what each page cost (`cpuPercent`,
   * `memoryMb`, `sharedWith`), which is dropped as the part is read.
   */
  const BrowserStatusDataPartSchema = z.object({
    /** Tabs the app closed since the session was last told, and why. */
    closed: z
      .array(
        z.object({
          id: z.string(),
          reason: z.enum(["chat", "movedOut", "tabCap", "turnEnd"]),
          title: z.string().optional(),
          url: z.string(),
        }),
      )
      .optional(),
    status: z.literal("tabs"),
    tabs: z.array(
      z.object({
        /** Its page stopped drawing until the next command or the user looking. */
        asleep: z.boolean().optional(),
        id: z.string(),
        /** Whether the user's window draws it now. */
        onScreen: z.boolean().optional(),
        /** `task` for a tab an agent of the chat opened; `handed` only in notes earlier builds wrote. */
        openedBy: z.enum(["handed", "task"]).optional(),
        /** With `openedBy`: the session that opened it, by its task's handle (`t1`); without one, the chat's own. */
        openedIn: SessionRefSchema.optional(),
        /** A page an agent opened with no tab in the window, out of the user's sight until it gets one. */
        tabless: z.literal(true).optional(),
        title: z.string().optional(),
        /** The tab is open with its page unloaded, which loads again from `url` when the tab is used. */
        unloaded: z.boolean().optional(),
        /** Minutes until its page is unloaded unless it is used: only in notes earlier builds wrote, and no longer told. */
        unloadsInMin: z.number().optional(),
        url: z.string(),
        /**
         * The session that last sent it commands since the app started, by
         * its task's handle (`t1`), without one the chat's own; `working`
         * for a task at work now.
         */
        workedIn: SessionRefSchema.extend({
          working: z.boolean().optional(),
        }).optional(),
      }),
    ),
    /**
     * The chat's tab group as the window read it, on a task's first message:
     * what is on screen, and the tabs in it that are not pages.
     */
    group: LayoutSnapshotSchema.optional(),
  });

  export type BrowserStatusDataPart = z.output<
    typeof BrowserStatusDataPartSchema
  >;

  /**
   * The point where assembly stopped sending the turns before it.
   *
   * Written on the message the boundary sits after, at the moment the boundary
   * is recorded, so it marks the same message assembly cuts at. It is the only
   * durable sign a rollover happened: the warning that precedes one is derived
   * per request and never persisted, and the boundary itself is a single id on
   * the session that nothing else records.
   *
   * `retainedUserMessages` is how many of the user's messages carried across;
   * `droppedMessages` is everything before the boundary that did not, all of
   * which is still on disk. Both are counts of what the request carries, so they belong to
   * developer mode and to a recorded session rather than to the transcript: a
   * rollover is not a compaction, nothing is summarized, and there is no
   * faithful way to describe it to a reader mid-task that is not a description
   * of our request assembly. That treatment waits for the summarizing
   * compaction it would actually be about.
   *
   * `carriedReplyCharacters` is how much of the model's own replies the
   * window is sent beside them (`carriedReply`). Absent on a mark from a build
   * that carried none, whose window goes on without them.
   *
   * `datesRuns` is whether the window says when each run of the chat's
   * schedule started, before the replies it carries of it. Absent on a mark
   * from a build that dated none, whose window stays as it was first sent.
   *
   * `keepsStanding` is whether the window has the newest of each note that
   * still stands wherever it was said, and what the person picked for each
   * message (`withStandingNotes`). Absent on a mark from a build that kept
   * them on the newest message alone, whose window stays as it was first sent.
   *
   * `freshStart` marks one drawn as a run of the chat's schedule began, for a
   * chat grown long that sat idle (`runStartsFresh`), rather than for room.
   * Its window has the last run's newest steps too (`lastRunSteps`).
   *
   * `summary` is the model's own account of the conversation before the
   * boundary, on a rollover taken to keep a request under its model's price
   * step (`summarizeBeforePriceStep`): sent with the handoff notes on every
   * request after it, and `summaryUsage` what writing it took, its charge in
   * `raw` as the provider reported it. Both absent on a rollover taken
   * because the window was full. A fresh start hands on the summary of the
   * window it replaces, with no usage of its own.
   */
  const ContextRolloverDataPartSchema = z.object({
    carriedReplyCharacters: z.number().int().nonnegative().optional(),
    datesRuns: z.literal(true).optional(),
    droppedMessages: z.number().int().nonnegative(),
    freshStart: z.literal(true).optional(),
    keepsStanding: z.literal(true).optional(),
    retainedUserMessages: z.number().int().nonnegative(),
    summary: z.string().optional(),
    summaryUsage: z
      .object({
        cacheReadTokens: z.number().optional(),
        cacheWriteTokens: z.number().optional(),
        inputTokens: z.number().optional(),
        outputTokens: z.number().optional(),
        raw: z.unknown().optional(),
      })
      .optional(),
  });

  export type ContextRolloverDataPart = z.output<
    typeof ContextRolloverDataPartSchema
  >;

  /**
   * The point up to which assembly sends a placeholder for each tool result
   * rather than the result, and, unless `inputsWhole`, clears the long strings
   * of each call's input too (`lib/tool-result-clearing.ts`): every call in a
   * message up to and including `through`. Written on the newest message when
   * the clearing is decided, and read back by every later request, so the
   * history sent is the same until the next one. `results` is how many calls
   * were cleared, for the developer card.
   */
  const ToolResultsClearedDataPartSchema = z.object({
    /**
     * Set where the calls' inputs are still sent whole. Absent where their long
     * strings were cleared too, as in every record from before the field.
     */
    inputsWhole: z.boolean().optional(),
    results: z.number().int().nonnegative(),
    through: StoreId.MessageSchema,
  });

  /**
   * The turn where this session started asking a different model, and the two
   * windows either side of the change.
   *
   * A session's model is a per-request choice, so nothing in the transcript
   * otherwise says when it moved. Every consequence of a move is then a fact
   * with no visible cause: an answer in a different register, a different
   * refusal, and a context budget measured against a window that changed under
   * it. Recording the move is what makes those legible, and it is the one piece
   * of context-window behavior that can be described to a reader without
   * reaching for a word we have not earned -- the model changed, and here is
   * what it changed from.
   *
   * The windows travel with it because they are what the change actually
   * costs. They are also the fact a later trigger needs: a move to a smaller
   * window is the case worth acting on, and it cannot be recognized from the
   * ids alone. Absent where the provider never reported one.
   *
   * The display name travels with it for the same reason the window does: it is
   * known now and only now. Resolving an id to a name at read time would show
   * whatever currently answers to that id, or nothing once a provider is
   * disconnected, which is exactly when a reader most wants to know what
   * answered. Optional, because a message recorded before this existed has no
   * name to recover; the id is the fallback and is always present.
   *
   * Diff cadence, so a session that never switches carries none of these, and a
   * session that switches once carries one rather than one per later turn.
   */
  const ModelChangeSideSchema = z.object({
    contextLength: z.number().int().positive().optional(),
    // The model line behind a name of ours, and who makes the model.
    family: z.string().optional(),
    maker: z.string().optional(),
    modelId: z.string(),
    name: z.string().optional(),
    // Who served it, so a move between two providers of one model reads as
    // a move at all, and the provider's mark it is drawn with.
    provider: AIProviderTypeSchema.optional(),
    // The id the provider knows it by, which also says whether it is a router.
    providerId: z.string().optional(),
    providerName: z.string().optional(),
  });
  const ModelChangeDataPartSchema = z.object({
    from: ModelChangeSideSchema,
    to: ModelChangeSideSchema,
  });

  export type ModelChangeDataPart = z.output<typeof ModelChangeDataPartSchema>;

  /**
   * The model that wrote the session's last reply, where its provider reported
   * another id than the one asked: a router's pick, or the model behind one of
   * our own names. Known only once a reply is in, so it is recorded on the
   * message after, and only when it differs from the last one recorded since
   * the model was switched.
   */
  const ToldTickSchema = z.object({
    checked: z.boolean(),
    item: z.string(),
    part: z.string(),
  });

  const ChecklistTicksDataPartSchema = z.object({
    /** Each item whose state or note moved since the session was last told, as it stands now. */
    items: ToldTickSchema.extend({
      /** What the person wrote on it, where they did. */
      note: z.string().optional(),
    }).array(),
  });

  /**
   * The items of the task lists in the session's replies the person ticked or
   * unticked since the agent was last told, recorded on the message after.
   */
  export type ChecklistTicksDataPart = z.output<
    typeof ChecklistTicksDataPartSchema
  >;

  const ModelAnsweredDataPartSchema = z.object({
    modelId: z.string(),
    providerName: z.string().optional(),
  });

  export type ModelAnsweredDataPart = z.output<
    typeof ModelAnsweredDataPartSchema
  >;

  // Attached to the synthetic assistant message written when a run stops after
  // reaching the max unattended step count. Hidden from the chat UI (the
  // "Resume the agent" alert is the visible affordance); surfaced to the model
  // as a system note on the next user turn so it knows the prior run was cut
  // off at the cap rather than finished.
  /**
   * A note for the agent beside the user's own words, which the transcript
   * shows only to developers: what the session machine adds to a message sent
   * while a turn was running (`withNote`).
   */
  export const IntentDataPartSchema = z.object({
    text: z.string().trim().min(1).max(2000),
  });

  /**
   * Places in files the user marked and what they want changed at each,
   * gathered on the file before sending and carried beside their words, so
   * the request reads as a list of targets rather than quotes pasted into
   * the message. Each names the file by its path (and the path the
   * agent reaches it by, when a granted folder covers it), where in the file
   * in a reader's words, the words or source at that place, and what the
   * user typed for it, which may be nothing.
   */
  export const AsksDataPartSchema = z.object({
    asks: z
      .array(
        z.object({
          /** What the surface knows about the place that its text alone does not say: that a script makes it, say. */
          context: z.string().optional(),
          excerpt: z.string().optional(),
          file: z.object({
            mount: z.string().optional(),
            name: z.string(),
            path: z.string(),
          }),
          instruction: z.string(),
          /** Where in the file: "lines 12-14", "page 3", "Sales!A2:C3", "whole file". */
          target: z.string(),
        }),
      )
      .min(1),
  });

  export type AsksDataPart = z.output<typeof AsksDataPartSchema>;

  /**
   * One thing about a project a command set, with what it was before: its
   * name, its mark, its color, its line about what goes there, whether it is
   * retired. `null` is none.
   */
  export const ProjectFieldChangeSchema = z.discriminatedUnion("field", [
    z.object({
      after: z.string(),
      before: z.string(),
      field: z.literal("name"),
    }),
    z.object({
      after: z.string().nullable(),
      before: z.string().nullable(),
      field: z.enum(["about", "color", "emoji", "icon"]),
    }),
    z.object({
      after: z.boolean(),
      before: z.boolean(),
      field: z.literal("retired"),
    }),
  ]);

  export type ProjectFieldChange = z.output<typeof ProjectFieldChangeSchema>;

  /** What a project's mark is drawn from: its name, and the mark and color it has. */
  export const ProjectLookSchema = z.object({
    color: z.string().optional(),
    emoji: z.string().optional(),
    icon: z.string().optional(),
    name: z.string(),
  });

  export type ProjectLook = z.output<typeof ProjectLookSchema>;

  /**
   * A project a command changed or made, by its id, as it looked before the
   * turn (absent for one the turn made) and as the turn left it.
   */
  export const ChangedProjectLooksSchema = z.object({
    after: ProjectLookSchema,
    before: ProjectLookSchema.optional(),
    id: z.string(),
  });

  export type ChangedProjectLooks = z.output<typeof ChangedProjectLooksSchema>;

  /**
   * That the person took a changes card's changes back with its Undo: when
   * (an ISO time), and how many changes stayed because the person had changed
   * them since. Written onto the card's own part, so every device and every
   * reload shows it undone, and the next message the person sends tells the
   * agent.
   */
  export const CardUndoneSchema = z.object({
    at: z.iso.datetime({ offset: true }),
    skipped: z.number().int().nonnegative(),
  });

  /**
   * What a turn did to the person's setup: the skills, apps and memories it
   * added, changed or removed, read off the turn's own writes
   * (`setup-changes.ts`), so each is the turn's doing and none is another
   * chat's or the person's. Attached to the turn's last assistant message,
   * where the chat tells the person, and where the skill catalog's
   * correction for the model comes from.
   */
  export const SetupChangesDataPartSchema = z.object({
    changes: z
      .array(
        z.object({
          change: z.enum(["added", "changed", "removed"]),
          /**
           * What a command changed about a project, field by field, each
           * with its value from before the turn. Absent where the change
           * was a write to its file, which says only that it changed.
           */
          fields: z.array(ProjectFieldChangeSchema).min(1).optional(),
          /**
           * The other folders a command gave a project or took out of it, as
           * the shell spelled them on the computer that did.
           */
          folders: z
            .object({
              added: z.array(z.string()),
              removed: z.array(z.string()),
            })
            .optional(),
          /** A project's id, or an app's slug. Absent in a part from before it was recorded. */
          id: z.string().optional(),
          /** Set where the turn wrote to a project's instructions file. */
          instructions: z.literal(true).optional(),
          /** `instructions` is the workspace's own, which every chat follows. */
          kind: z.enum(["app", "instructions", "memory", "skill", "project"]),
          name: z.string(),
          /**
           * A project a command changed or made, as it looked on either side
           * of the turn. Absent where only its file was written to, and in
           * a part from before it was recorded.
           */
          project: ChangedProjectLooksSchema.optional(),
          /**
           * A memory `instrument memory` saved or forgot: its text before
           * the turn and as the turn left it, `null` for none. Absent where
           * its file was written by hand, and in a part from before it was
           * recorded.
           */
          memory: z
            .object({
              after: z.string().nullable(),
              before: z.string().nullable(),
            })
            .optional(),
          /** Absent for a skill removed, and in a part from before it was recorded. */
          skill: SkillTextChangeSchema.optional(),
        }),
      )
      .min(1),
    /** Set once the person took the project changes back with their card's Undo. */
    undone: CardUndoneSchema.optional(),
    /** Set once the person took the memory changes back with their card's Undo. */
    memoryUndone: CardUndoneSchema.optional(),
    /**
     * What the agent now knows of each app, memory and skill it changed, so
     * the next message's notes do not tell it what it did itself: an app by
     * its id, a memory by its name, a skill as `skill:<name>`, `null` for one
     * it took away. Instructions it wrote are as it left them
     * (`instructionsDigest`), a project's by its id and the workspace's own,
     * so the card under the next message does not tell the person of them as
     * news. Absent where the turn changed none.
     */
    told: z
      .object({
        apps: z.record(z.string(), ToldAppsSchema.valueType.nullable()),
        memory: z.record(z.string(), z.string().nullable()),
        projects: z.record(z.string(), z.string()),
        skills: z.record(z.string(), z.string().nullable()),
        workspaceInstructions: z.string(),
      })
      .partial()
      .optional(),
  });

  export type SetupChangesDataPart = z.output<
    typeof SetupChangesDataPartSchema
  >;

  /**
   * One thing a turn's `chats` command set on a chat: the field, what it
   * held before and what it holds after. A title is the record's own, a
   * placeholder for a chat not named yet, and a project is by its id, `null`
   * for none.
   */
  export const ChatChangeSchema = z.discriminatedUnion("field", [
    z.object({
      after: z.string(),
      before: z.string(),
      chat: ChatIdSchema,
      field: z.literal("title"),
    }),
    z.object({
      after: z.boolean(),
      before: z.boolean(),
      chat: ChatIdSchema,
      field: z.enum(["archived", "starred", "unread"]),
    }),
    z.object({
      after: z.string().nullable(),
      before: z.string().nullable(),
      chat: ChatIdSchema,
      field: z.literal("project"),
    }),
    z.object({
      after: ScheduleSchema.nullable(),
      before: ScheduleSchema.nullable(),
      chat: ChatIdSchema,
      field: z.literal("schedule"),
    }),
    z.object({
      after: z.literal(true),
      before: z.literal(false),
      chat: ChatIdSchema,
      /** The chat itself, made by the turn; Undo archives it. */
      field: z.literal("created"),
      /** The device its schedule was made to run on; none from a build before this field. */
      runsOn: DeviceIdSchema.optional(),
      /** The name of the schedule it was made with. */
      schedule: z.string().optional(),
      /** That schedule whole; absent on records written before it was kept. */
      wholeSchedule: ScheduleSchema.optional(),
      title: z.string(),
    }),
  ]);

  export type ChatChange = z.output<typeof ChatChangeSchema>;

  /**
   * What a turn did to the person's chats through the `chats` command: the
   * titles, archive and unread marks, stars and projects it set, each with the value
   * from before. Attached to the turn's last assistant message, where the
   * chat tells the person and offers to undo it.
   */
  export const ChatChangesDataPartSchema = z.object({
    /** Set when the person made the change in the app, not the agent: a schedule's Stop. */
    by: z.literal("person").optional(),
    changes: z.array(ChatChangeSchema).min(1),
    /** Set once the person took the changes back with the card's Undo. */
    undone: CardUndoneSchema.optional(),
  });

  export type ChatChangesDataPart = z.output<typeof ChatChangesDataPartSchema>;

  const SettingValueSchema = z.object({ label: z.string(), value: z.string() });

  /** One of the app's settings a turn set, with its value on either side of the turn. */
  export const SettingChangeSchema = z.object({
    after: SettingValueSchema,
    before: SettingValueSchema,
    id: z.string(),
    /** The setting's address in the app, where it has a row in Settings. */
    link: z.string().optional(),
    title: z.string(),
    /** Set where the value from before can't be set again, so Undo leaves it. */
    undoable: z.literal(false).optional(),
  });

  export type SettingChange = z.output<typeof SettingChangeSchema>;

  /**
   * What a turn set in the app through the `settings` command, each with the
   * value from before, shown as a card that offers to undo it.
   */
  export const SettingChangesDataPartSchema = z.object({
    changes: z.array(SettingChangeSchema).min(1),
    /** The computer they were set on, the only one that can undo those the workspace's computers don't share. */
    device: DeviceIdSchema.optional(),
    /** Set once the person took the changes back with the card's Undo. */
    undone: CardUndoneSchema.extend({
      /** The settings, by id, Undo left as the turn set them: some of what `skipped` counts, the rest being what the person had changed since. */
      left: z.array(z.string()).optional(),
    }).optional(),
  });

  export type SettingChangesDataPart = z.output<
    typeof SettingChangesDataPartSchema
  >;

  /**
   * What a turn changed among the person's bookmarks through the `bookmarks`
   * command, shown as a card that offers to undo it. The bookmarks are the
   * workspace's, so any device can.
   */
  export const BookmarkChangesDataPartSchema = z.object({
    changes: z.array(BookmarkChangeSchema).min(1),
    /** Set once the person took the changes back with the card's Undo. */
    undone: CardUndoneSchema.optional(),
  });

  export type BookmarkChangesDataPart = z.output<
    typeof BookmarkChangesDataPartSchema
  >;

  /**
   * The workspace's skills that changed since this session last heard, by
   * anyone: another chat, the person, a program. Carried on the user's
   * message so the agent works from what is there now: its skill catalog was
   * written when the session began. Apps have their own (`data-appEvent`). A change the session's own
   * turn made is not repeated here; `setupChanges` told it already.
   */
  export const SetupNewsDataPartSchema = z.object({
    changes: z
      .array(
        z.object({
          // A removal is not news: calling for what is gone comes back not
          // found, beside what there is.
          change: z.enum(["added", "changed"]),
          kind: z.enum(["skill"]),
          name: z.string(),
        }),
      )
      .min(1),
    /** Every workspace skill the session now knows, by `skill:<name>` with its fingerprint. */
    told: ToldDigestsSchema,
  });

  export type SetupNewsDataPart = z.output<typeof SetupNewsDataPartSchema>;

  /**
   * Skills the user named in their message. Recorded so the model is told what
   * the mention syntax means and can decide which, if any, to load; loading
   * them automatically would make a message that names several skills drag all
   * of them into context whether or not they bear on the request.
   */
  export const SkillMentionsDataPartSchema = z.object({
    names: z.array(z.string()).min(1),
  });

  /**
   * The next messages suggested under the reply when the person sent theirs,
   * likeliest first, three at most, and `picked`, the index of the one they
   * sent by pressing it; absent when they wrote their own. Written only when
   * suggestions were showing at the send, and never told to the model.
   */
  export const SuggestionsDataPartSchema = z.object({
    lines: z.array(z.string()).min(1),
    picked: z.number().int().nonnegative().optional(),
  });

  export type SuggestionsDataPart = z.output<typeof SuggestionsDataPartSchema>;

  /**
   * A list in a reply the person answered by pressing its button: the list by
   * its reply's text part and its title, and each of its lines, by its words
   * without Markdown, as it stood at the press. Never told to the model, which
   * reads the message the press wrote.
   */
  export const ListAnswerDataPartSchema = z.object({
    lines: z
      .array(
        z.object({
          checked: z.boolean(),
          item: z.string(),
          /** What the person wrote on the line. */
          note: z.string().optional(),
        }),
      )
      .min(1),
    list: z.object({ partId: StoreId.PartSchema, title: z.string() }),
  });

  export type ListAnswerDataPart = z.output<typeof ListAnswerDataPartSchema>;

  /**
   * The message card in a reply the person pressed Send on, written before a
   * card's buttons were the agent's to name (`messageAction`), for the agent
   * to send for them: the card by its reply's part and its place among that
   * part's message fences, and its words as the card showed them at the
   * press, which is what the agent sends. `kind` is the card's, among the
   * kinds the agent can send; `via` where the card says it goes; `cc` and
   * `bcc` an email's copies, written as `to` is. `done` is what the card
   * said had come of an earlier press, where this one goes on from that.
   */
  export const MessageSendDataPartSchema = z.object({
    bcc: z.string().optional(),
    body: z.string(),
    /** What the agent calls it, where that is more than its kind. */
    called: z.string().optional(),
    card: z.object({
      fence: z.number().int().nonnegative(),
      messageId: StoreId.MessageSchema,
      partId: StoreId.PartSchema,
    }),
    cc: z.string().optional(),
    done: z.object({ as: z.string(), link: z.string().optional() }).optional(),
    /** The account it goes from, absent where the card names none and from builds before cards did. */
    from: z.string().optional(),
    kind: z.enum(["email", "text", "chat", "post", "comment", "other"]),
    subject: z.string().optional(),
    to: z.string().optional(),
    via: z.string().optional(),
  });

  export type MessageSendDataPart = z.output<typeof MessageSendDataPartSchema>;

  /**
   * A button the person pressed on a message card in a reply, for the agent
   * to do what it says: `action` is the button's words, and `messages` each
   * message it is for, by its card and with its words as the card showed them
   * at the press. A button for a whole set has every message of the set the
   * agent has not already done, in order.
   */
  export const MessageActionDataPartSchema = z.object({
    action: z.string().min(1),
    messages: z.array(MessageSendDataPartSchema).min(1),
  });

  export type MessageActionDataPart = z.output<
    typeof MessageActionDataPartSchema
  >;

  /**
   * A message card in a reply as the person edited it: the card by its
   * reply's part and its place among that part's message fences, its kind
   * (a prompt card's included), and its words and recipients as it now reads.
   */
  export const EditedMessageSchema = z.object({
    bcc: z.string().optional(),
    body: z.string(),
    card: z.object({
      fence: z.number().int().nonnegative(),
      partId: StoreId.PartSchema,
    }),
    cc: z.string().optional(),
    /** Absent where the card names no account, and from builds before cards did. */
    from: z.string().optional(),
    kind: z.enum([...MessageSendDataPartSchema.shape.kind.options, "prompt"]),
    subject: z.string().optional(),
    to: z.string().optional(),
  });

  export type EditedMessage = z.output<typeof EditedMessageSchema>;

  /**
   * The guide step a message's request came from, as the app read the
   * guide's file on disk when it was sent: the guide's title and `file://`
   * address, the step by its id, and every step of the guide in order, each
   * by its id and title. A step's place in the page is `#step-<id>`.
   * `files` names the files the guide gave the message, absent when it gave
   * none.
   */
  export const GuideStepDataPartSchema = z.object({
    files: z.array(z.string()).optional(),
    guide: z.object({ title: z.string(), url: z.string() }),
    step: z.string(),
    steps: z.array(z.object({ id: z.string(), title: z.string() })),
  });

  export type GuideStepDataPart = z.output<typeof GuideStepDataPartSchema>;

  /**
   * Where a project's primary folder is, as a message names it: absent on
   * a part stored before builds named it, which read it as `Projects/<name>`
   * in the workspace.
   */
  const ProjectFolderFields = {
    /**
     * Its primary folder, as the shell spelled it on the computer that sent
     * the message; absent where that computer has none recorded.
     */
    folder: z.string().optional(),
    /** The file its instructions were read from where that is not `AGENTS.md`. */
    instructionsFile: z.string().optional(),
    /**
     * Its instructions file was there and could not be read for the message,
     * as one still downloading from the cloud.
     */
    instructionsNotRead: z.literal(true).optional(),
    /** Set where its primary folder was not on the computer that sent the message. */
    missing: z.literal(true).optional(),
  };

  /**
   * Projects the user named in their message other than the one the chat is
   * filed under, with their instructions as they stood when it was sent, so
   * the agent works this message by them without the chat moving.
   */
  export const ProjectMentionsDataPartSchema = z.object({
    projects: z
      .array(
        z.object({
          emoji: z.string().optional(),
          ...ProjectFolderFields,
          id: z.string(),
          instructions: z.string().optional(),
          name: z.string(),
        }),
      )
      .min(1),
  });

  export type ProjectMentionsDataPart = z.output<
    typeof ProjectMentionsDataPartSchema
  >;

  const MaxStepsDataPartSchema = z.object({
    maxStepCount: z.number(),
  });

  export type MaxStepsDataPart = z.output<typeof MaxStepsDataPartSchema>;

  /**
   * A turn that ran out of room to write, as many times in a row as it was
   * given. `continuations` is how many replies the turn spent before it
   * stopped, so the note the next turn carries can say the model was cut off
   * again rather than once.
   */
  const OutputLimitDataPartSchema = z.object({
    continuations: z.number(),
  });

  export type OutputLimitDataPart = z.output<typeof OutputLimitDataPartSchema>;

  /** How many images one image model made. */
  export const ImageModelCountSchema = z.object({
    count: z.number(),
    /** The model's id, as the image tool's output names it. */
    model: z.string(),
  });

  export type ImageModelCount = z.output<typeof ImageModelCountSchema>;

  /**
   * What a shell call did, measured rather than asked of the agent: the apps
   * it called, the sites its tabs reached, the files it touched and
   * the images it made. Recorded for the person's view and never sent to the
   * model. While the call runs it stays unsettled, held by the turn in
   * memory so its icons arrive on screen, and it is written when the call ends,
   * and before that as each of `chatMessagesSent` is sent. `step` is the
   * call's part.
   */
  export const StepFactsDataPartSchema = z.object({
    apps: z.array(
      z.object({
        app: z.string(),
        calls: z.number(),
        failed: z.number(),
        ms: z.number(),
        /** The tool's name, or the HTTP method of a request to an API app. */
        tool: z.string(),
      }),
    ),
    /**
     * The messages it sent to other chats that its output does not hold:
     * those sent once it had moved to the background, and any where it ended
     * in an error, which has no output. Absent where there are none, and on
     * facts an earlier build wrote.
     */
    chatMessagesSent: z.array(ChatMessageSentSchema).optional(),
    /** Written empty. An older build reads a part without it as unknown. */
    counts: z.array(z.object({ count: z.number(), label: z.string() })),
    /**
     * Each file the call touched. `disk` is what the disk says changed during
     * the call, and `command` what the command's words name, which is the only
     * sign of a read and is a guess.
     */
    files: z.array(
      z.object({
        change: z.enum(["changed", "created", "deleted", "read"]),
        path: z.string(),
        /**
         * False for a page the call wrote whose styles or scripts are on a
         * website (`pageStandsAlone`), one saved from the web; left out for
         * any other file.
         */
        standsAlone: z.literal(false).optional(),
        via: z.enum(["command", "disk"]),
      }),
    ),
    /** How many more files it touched than `files` lists. */
    moreFiles: z.number().optional(),
    hosts: z.array(z.string()),
    /**
     * The images its script made (`instrument.images.generate`), by the model
     * that made them: the one served where an alias named another. Absent
     * where it made none, and on facts an earlier build wrote.
     */
    imageModels: z.array(ImageModelCountSchema).optional(),
    /**
     * The call drove a page in the browser, as the browser bridge told at
     * each of its commands' start: whether any changed what the page shows,
     * and the address the latest one went to. Absent where it drove none, and
     * on facts an earlier build wrote.
     */
    page: z
      .object({ changesPage: z.boolean(), url: z.string().optional() })
      .optional(),
    settled: z.boolean(),
    step: StoreId.PartSchema,
  });

  export type StepFactsDataPart = z.output<typeof StepFactsDataPartSchema>;

  /**
   * The line a side call wrote for a finished turn's folded row, kept on its
   * last message so a reload reads the same words. Never sent to the model.
   */
  export const WorkSummaryDataPartSchema = z.object({
    words: z.string().trim().min(1).max(300),
  });

  /**
   * The question a finished reply put to the person in its own words, with the
   * work they asked for waiting on the answer, as a side call read it
   * (`reply-check.ts`). Kept on that reply. Never sent to the model.
   */
  export const ReplyQuestionDataPartSchema = z.object({
    question: z.string().trim().min(1).max(300),
  });

  /**
   * A summary of the conversation being written before the next request
   * (`summarizeBeforePriceStep`), on the session's newest message. Held in
   * the running turn's memory and never written: it marks that the turn is
   * at it, for the working line, and goes once the summary has landed or
   * come to nothing. Never sent to the model.
   */
  export const SummarizingDataPartSchema = z.object({});

  /**
   * The files a reply handed over, as they were when its turn ended: each
   * one's contents by hash, and where a copy of them is kept on the computer
   * that ran the turn (`turn-file-versions.ts`). A card reads it to show the
   * file as its turn left it once a later turn changed it. Never sent to the
   * model.
   */
  export const FileVersionsDataPartSchema = z.object({
    device: DeviceIdSchema,
    files: z.array(
      z.object({
        /**
         * Set as the chat is read for the screen, never stored: `device` is
         * another computer and has the copy, which `copy` then leaves out
         * (`withCopiesHere`).
         */
        away: z.boolean().optional(),
        /** Where the copy is, on `device`; absent for a file too big to keep. */
        copy: AbsolutePathSchema.optional(),
        /** For a `restored` version, the number of the version it put back. */
        from: z.number().int().positive().optional(),
        /** The file's contents, as sha256 hex. */
        hash: z.string(),
        /** Where the file is, read on `device` when the turn ended. */
        hostPath: AbsolutePathSchema,
        /**
         * Which version of the file it is in the chat, from 1, the oldest
         * (`version-records.ts`); absent from what an earlier build wrote,
         * whose numbers are worked out from the order of the records.
         */
        number: z.number().int().positive().optional(),
        /**
         * On an `original` record, another turn of the chat's was at work and
         * had changed the file, so what this has may be that turn's work
         * partway and not an edit of the person's.
         */
        otherTurnAtWork: z.literal(true).optional(),
        /** The line of the reply's files fence that named it. */
        path: z.string(),
        size: z.number(),
      }),
    ),
    /**
     * Set when no reply handed the files over: `original` for a file as it
     * was before a tool first changed it in the turn, `restored` for a
     * version the person put back, and `before-restore` for what that
     * replaced. Each is written only for contents no earlier record has,
     * but `restored`. A card never draws one; it only learns the file's
     * newest contents and number from it.
     */
    kind: z.enum(["before-restore", "original", "restored"]).optional(),
    /**
     * On an `original` record, the files outside the work folder a write
     * of the turn made where nothing was, so a later write to one is known
     * for a change to the chat's own file (`keepOriginal`).
     */
    made: z.array(AbsolutePathSchema).optional(),
    /**
     * The message the person last wrote in the chat's own session when the
     * turn kept these, which every turn it led to shares, a task's and a
     * wake's included: a reply's version of a file is one per round, a
     * later turn's taking its number (`keepVersion`). Absent from a restore,
     * and from what an earlier build wrote, whose round is the reply's own.
     */
    round: StoreId.MessageSchema.optional(),
  });

  /**
   * The web pages the tabs a reply linked were on when its turn ended, by the
   * tab's id (`turn-linked-tabs.ts`): a tab's id means nothing once it is
   * closed for good, or on another computer, where the link opens the page.
   * Never sent to the model.
   */
  export const LinkedTabsDataPartSchema = z.object({
    tabs: z.array(
      z.object({
        id: z.string(),
        title: z.string().optional(),
        url: z.string(),
      }),
    ),
  });

  export type LinkedTabsDataPart = z.output<typeof LinkedTabsDataPartSchema>;

  export type FileVersionsDataPart = z.output<
    typeof FileVersionsDataPartSchema
  >;

  /**
   * Tasks a chat created that finished a turn since it last heard.
   *
   * The one way work comes back to the chat: a child never speaks in
   * this conversation, so its completion has to arrive as something the
   * chat reads on a turn of its own. Written on a user message with no
   * text, which starts that turn, so the model reads it as a note from the
   * harness rather than as something the user said.
   *
   * Event cadence: one part per wake. Several children finishing inside the
   * same moment are one part naming all of them, never one part for the newest,
   * because a wake that names only the last finisher loses the rest.
   */
  export const TaskEventDataPartSchema = z.object({
    /**
     * On the note that wakes the chat once a box of tasks is through, the
     * handles of those that finished before it, each told in a quiet note the
     * chat has not been woken for: the answer to give covers them too. On a
     * launch's note (`foundAtLaunch`) as well, which is answered in its place.
     */
    earlier: z.array(z.string()).optional(),
    /**
     * Written as the app launched, for tasks that ended just before it
     * closed, which kept the chat from being told. Such a note is `quiet`
     * too, which is all an earlier build reads of it: it starts no turn. The
     * transcript shows it, since no reply says what it does.
     */
    foundAtLaunch: z.literal(true).optional(),
    /**
     * Written without waking the chat: others in the task's box are still
     * working (`stillWorking`), the task ended on a folder card, which
     * tells the person itself, or a launch found it (`foundAtLaunch`). It
     * starts no turn; any turn begun meanwhile reads it.
     */
    quiet: z.literal(true).optional(),
    /** The handles of the tasks in the same box still working as it was written. */
    stillWorking: z.array(z.string()).optional(),
    events: z
      .array(
        z.object({
          /** How long the child's agent has been at work in total. */
          activeMs: z.number().nonnegative().optional(),
          /**
           * How many of the input tokens were cache reads, which cost a
           * fraction of the rest. Without it a long task's total reads as
           * money spent at full price.
           */
          cachedTokens: z.number().nonnegative().optional(),
          /**
           * The questions on the chat's own cards still open as the turn
           * ended, which the person has not answered: what the chat already
           * asked, whatever the task's words say of it. Only on events an
           * earlier build wrote: `data-openQuestions` beside the event says
           * it.
           */
          chatQuestions: z.array(z.string()).optional(),
          /**
           * How the turn ended when it ended without words, in the line the
           * task list shows for it: what it was stopped in the middle of, the
           * step limit it hit, or what the model error was. Absent when the
           * task said something, and on an overdue event.
           */
          ended: z.string().optional(),
          /**
           * The files the task named in the files fence of its last message,
           * in the paths the chat can open. What the task said it
           * made, not a reading of what its tools did: the card draws them as
           * chips, and the note carries the message itself.
           */
          files: z.array(z.string()).optional(),
          /**
           * The task's handle in its chat, `t1`, which the `task` command
           * takes. Absent on an event written before tasks had one, which
           * names the task by its session alone.
           */
          handle: z.string().optional(),
          /**
           * The step running as an overdue note is composed, in one line:
           * how long the turn has run, when it last called a tool, and what
           * it is doing this moment (writing with no tool call, or which tool
           * is running and for how long). What tells a step that is working
           * apart from one that will never end on its own.
           */
          inFlight: z.string().optional(),
          /**
           * What the child said it cannot go on without, one line each, read
           * from the needs fence of its last message. Present only when the
           * turn ended on one: the task is waiting on the chat or the user,
           * not finished.
           */
          needs: z.array(z.string()).optional(),
          /**
           * What the task called this turn that was refused because it is a
           * task, by what it called (`choose`, `instrument task new`): the
           * app's account of those calls, beside the task's own. Absent
           * when nothing was, and on an overdue event.
           */
          refused: z.array(z.string()).optional(),
          /**
           * Whether sending the task on picks its turn up again: true when
           * the step limit, the output limit, a model error, or a timeout
           * ended it, which nobody decided. Absent for a stop.
           */
          resumable: z.boolean().optional(),
          /**
           * What the child left running in the background as its turn ended:
           * a server it started on purpose, or a scan it never stopped. Absent
           * when nothing was, and on an overdue event, whose turn is still
           * going.
           */
          running: z
            .array(
              z.object({
                command: z.string(),
                id: z.string(),
                runningForMs: z.number().nonnegative(),
              }),
            )
            .optional(),
          /**
           * When this computer slept during the span the event reports, as
           * epoch ms, so the note can say why its time is short of the clock.
           */
          slept: z
            .array(z.object({ end: z.number(), start: z.number() }))
            .optional(),
          /**
           * Done and error end a turn, error being a model error rather than
           * a stop; overdue is a task still at work that has stalled, with
           * no tool call finished or running within its wait for minutes;
           * unstarted is one another computer was asked to run and has not
           * started, `ended` saying how long and whether it was taken back.
           */
          status: z.enum(["done", "error", "overdue", "unstarted"]),
          /**
           * On an unstarted event, that the other computer took the ask and
           * so starts the task there, even when the ask was taken back here
           * before its answer arrived.
           */
          taken: z.literal(true).optional(),
          /**
           * For a task another computer was asked to run, what came of it
           * there that the note's line names, with that computer's name:
           * it runs there after the ask was taken back here, a stop asked
           * of it stopped it before it started, found it already finished,
           * or was not carried out. Kept whatever a newer build writes.
           */
          elsewhere: z
            .object({
              computer: z.string(),
              outcome: z.string(),
            })
            .optional(),
          /**
           * Set when the turn did not finish because something stopped it.
           * `person`: the person stopped the task, from its page or the
           * chat's task list, and it is not the chat's to start again unless
           * they ask. `app`: the app quit while the task worked, which ended
           * its turn and everything it had running in the background; that
           * note is written as the app quits and starts no turn. A stop the
           * chat's agent made itself wakes nothing.
           */
          stoppedBy: StopperSchema.exclude(["agent"]).optional(),
          /**
           * With `stoppedBy` `app`, what ended the turn was a run of the
           * workspace's host process ending while the app stayed open. An
           * earlier build reads `app` alone, as the app quitting. On a
           * launch's note (`foundAtLaunch`), what kept the chat from being
           * told was such a run ending, once the turn had.
           */
          restarted: z.literal(true).optional(),
          /**
           * The activities the child's agent set this turn, oldest first and
           * capped to the latest few. On an overdue event, so the conversation
           * reads where the task has been going rather than one snapshot.
           */
          steps: z.array(z.string()).optional(),
          /** What the child last said, shortened. Absent when it said nothing. */
          summary: z.string().optional(),
          /**
           * The window's tabs the child held that are still open as its turn
           * ended, by the id `tab` takes and the address each shows: where
           * a result that lives on a page is, so the chat can put that
           * page in front of the user rather than point at the task. Absent
           * when none are, and on an overdue event.
           */
          tabs: z
            .array(
              z.object({
                id: z.string(),
                /** Only in events earlier builds wrote. */
                openedBy: z.enum(["handed", "task"]).optional(),
                /** The user's own tab, which no agent of the chat opened. */
                theirs: z.literal(true).optional(),
                url: z.string().optional(),
              }),
            )
            .optional(),
          /** The task, by its session in the chat's store. */
          sessionId: StoreId.SessionSchema,
          title: z.string(),
          /** Input and output tokens the child has spent in total. */
          tokens: z.number().nonnegative().optional(),
        }),
      )
      .min(1),
  });

  export type TaskEventDataPart = z.output<typeof TaskEventDataPartSchema>;

  /**
   * Background processes a session started that ended on their own while it
   * was not working: what woke it, so the agent can say what came of a
   * command it left running when its turn ended. Written on a user message
   * with no text, like a task event, and only for an ending nobody asked for
   * (an exit, a failure, the age cap), never for a stop.
   *
   * Event cadence: one part per wake, naming every process that ended in the
   * same moment.
   */
  export const JobEventDataPartSchema = z.object({
    events: z
      .array(
        z.object({
          command: z.string(),
          durationMs: z.number().nonnegative(),
          /** Absent for a process that ended without reporting one. */
          exitCode: z.number().optional(),
          /** The process id `fg`, `jobs` and `kill` take, `bg_1`. */
          id: z.string(),
          /** Chat-folder-relative, holding everything it wrote. */
          logFilePath: z.string(),
          /**
           * When this computer slept during the span the event reports, as
           * epoch ms, so the note can say why its time is short of the clock.
           */
          slept: z
            .array(z.object({ end: z.number(), start: z.number() }))
            .optional(),
          status: z.enum([
            "exited",
            "expired",
            "failed",
            "killed",
            "termination-uncertain",
          ]),
        }),
      )
      .min(1),
  });

  export type JobEventDataPart = z.output<typeof JobEventDataPartSchema>;

  /**
   * Words a chat's agent wrote to one of its tasks, or to another chat
   * (`from`), rather than the user's: the assignment a fork starts on
   * (`assignment`), and what `instrument task send` or `instrument chats
   * send` passes on later (`message`). Written on a user message with no text, so
   * the record says who spoke, and the transcript can draw it as one agent
   * writing to another. The model reads it as the text it carries, with the
   * fork's standing note ahead of an assignment.
   */
  export const FromChatDataPartSchema = z.object({
    /**
     * On an assignment, the chat's call that started the task (the `bash`
     * part `instrument task new` ran in) and the handle it was given: the
     * task's history runs through that call's step, which it reads with
     * that call answered as its own start and the step's other calls as
     * the chat's (`handOffResults`). Absent on an assignment no call
     * started, and on one written before tasks read their start.
     */
    call: z
      .object({ handle: z.string(), partId: StoreId.PartSchema })
      .optional(),
    /**
     * On a message `instrument chats send` brought, the user's other chat
     * whose agent wrote it, and its title then. Absent on words a chat wrote
     * to its own task.
     */
    from: z.object({ chat: ChatIdSchema, title: z.string() }).optional(),
    kind: z.enum(["assignment", "message"]),
    /**
     * On a message sent with `--answer`, the chat's card the person last
     * answered and their answer, copied by the app from the card's ask
     * rather than written by the chat, so the task reads the person's own
     * words.
     */
    answer: z
      .object({
        answer: z.lazy(() => QuestionCardAnswerSchema),
        card: z.array(
          z.object({
            choices: z.array(
              z.object({
                description: z.string().optional(),
                label: z.string(),
              }),
            ),
            question: z.string(),
          }),
        ),
      })
      .optional(),
    text: z.string().trim().min(1),
  });

  export type FromChatDataPart = z.output<typeof FromChatDataPartSchema>;

  /**
   * The chat a branch was copied from, and where that chat's things are:
   * written as the branch's last message, a user message with no text, so
   * the agent reads it as a note rather than something to answer, and the
   * transcript draws it as one quiet line after the copied conversation.
   * `folder` and `records` are kept by their place in the workspace like
   * any path the app writes (`part-paths.ts`); `work` is this computer's,
   * which is where that chat's work folder is.
   */
  export const BranchedFromDataPartSchema = z.object({
    /** The chat's id, which the line links to. */
    chat: z.string().min(1),
    /** Its own folder under `Chats/`, from a build that gave each chat one; none since. */
    folder: z.string().optional(),
    records: z.string().min(1),
    title: z.string(),
    work: z.string().min(1),
  });

  export type BranchedFromDataPart = z.output<
    typeof BranchedFromDataPartSchema
  >;

  /**
   * Where each app on a sign-in card the agent put up stands, as the card
   * draws it: connected (as an account, when one is named), declined by the
   * user, a sign-in that ended without connecting, or still waiting. Written
   * when the note is, so the note reads the same on every later turn.
   */
  export const SignInProgressSchema = z
    .array(
      z.object({
        account: z.string().optional(),
        /**
         * Set as the card was asked: one more account of a service that has
         * one connected here, with nothing yet to say whose (`AskedApp`).
         */
        another: z.literal(true).optional(),
        /**
         * For a row asking whether an app's saved key may go to further
         * addresses of its service, those addresses, each an origin: it
         * stands by where the key may go, the app being connected already.
         */
        hosts: z.array(z.string()).optional(),
        name: z.string(),
        /**
         * For an X app's row asking for the Grok plan its search runs on,
         * which stands by that plan rather than by the app's connection.
         */
        plan: z.literal("grok").optional(),
        slug: z.string(),
        standing: z.enum(["connected", "declined", "failed", "waiting"]),
        /** What tells the app from another account of its service, where that was known as the card was asked (`appTitle`). */
        title: z.string().optional(),
      }),
    )
    .min(1);

  export type SignInProgress = z.output<typeof SignInProgressSchema>;

  /**
   * Apps the `connect_app` call behind a card named that never reached the
   * card (no folder, an unwritten guide), each with why, as the call told it.
   */
  export const NotOnCardSchema = z
    .array(z.object({ reason: z.string(), slug: z.string() }))
    .min(1);

  export type NotOnCard = z.output<typeof NotOnCardSchema>;

  /**
   * An app the user acted on outside the conversation: a sign-in finished in
   * the browser, a key saved on a card, a decline, a disconnect from the
   * app's page. Like a task event, it wakes the chat on a text-less
   * user message, so the agent learns without anyone typing, and it draws as
   * a product-event line in the transcript.
   */
  export const AppEventDataPartSchema = z
    .object({
      /** The sign-in ask it answers, by id: a session holds one note per ask. */
      ask: z.string().optional(),
      /**
       * Carried on a message the user wrote, for changes made outside the
       * conversation since the agent's last turn, rather than waking the chat.
       */
      carried: z.boolean().optional(),
      /**
       * What the session was last told of the apps' connections was read on
       * another computer, so this tells each app's connection on this one, from
       * `apps`, as where things stand here rather than as changes.
       */
      otherComputer: z.literal(true).optional(),
      events: z.array(
        z.object({
          /** The account the app is signed in as, when it is named. */
          account: z.string().optional(),
          /**
           * For an app reached by HTTP requests (`instrument app request`),
           * which has no tools to list.
           */
          api: z.literal(true).optional(),
          /** A line of detail: how many tools, what went wrong. */
          detail: z.string().optional(),
          event: z.enum([
            "added",
            "changed",
            "connected",
            "declined",
            "disconnected",
            "failed",
            "removed",
          ]),
          /**
           * That what the user allowed (`connected`) or turned down
           * (`declined`) is the app's saved key going to these further
           * addresses of its service, never the app's connection.
           */
          hosts: z.array(z.string()).optional(),
          /**
           * For a web app that connected, that its card asked for a key and
           * the person signed in on its site in place of giving one.
           */
          insteadOfKey: z.literal(true).optional(),
          name: z.string(),
          /**
           * For an app that connected with no account of a service to name:
           * one that runs on this computer, or takes no sign-in or key.
           */
          noAccount: z.literal(true).optional(),
          /**
           * For an X app, that what connected or was turned down is the
           * Grok plan its search runs on, never its site.
           */
          plan: z.literal("grok").optional(),
          /**
           * For a sign-in of the app's own that connected, where its page was
           * opened: the window's own browser, or the user's.
           */
          signedInFrom: z.enum(["app", "external"]).optional(),
          /**
           * For a sign-in that connected in the window's browser, the other
           * sites that set cookies there while it was under way.
           */
          signInCookieSites: z.array(SignInCookieSiteSchema).optional(),
          /**
           * For a sign-in of the app's own that did not connect: how it
           * ended, and the service's site, where signing in on the web is
           * the next step.
           */
          signIn: z
            .object({
              ended: z.enum(["canceled", "expired", "failed", "refused"]),
              web: z.string().optional(),
            })
            .optional(),
          slug: z.string(),
          /**
           * For an app that connected, the other apps of its service with
           * no account named whose service can say who they are signed in
           * as, by slug: only their accounts tell them apart.
           */
          unnamedSiblings: z.array(z.string()).optional(),
          /**
           * For an app that connected and the directory doesn't list, that
           * the chat may offer to suggest it.
           */
          suggest: z.literal(true).optional(),
          /** For a web app, the site the work happens on. */
          web: z.string().optional(),
        }),
      ),
      /** Every app as the chat's agent knows them once told this. */
      apps: ToldAppsSchema,
      /**
       * For a wake about an app asked for on a card with others, every app
       * on that card as it stands. The card wakes the chat once, when no app
       * on it is waiting, or early for a sign-in that did not connect.
       */
      signIns: SignInProgressSchema.optional(),
      /**
       * For a wake about a card, the apps its call named that never reached
       * the card, so the reply can say they were not connected.
       */
      notOnCard: NotOnCardSchema.optional(),
    })
    .refine((data) => data.events.length > 0 || data.otherComputer === true, {
      message: "An app note tells an event, or the apps on another computer",
    });

  export type AppEventDataPart = z.output<typeof AppEventDataPartSchema>;

  /**
   * What a permission card is about: a folder, a Mac app, a page of the
   * chat's own the agent waits on the person to finish something in
   * (`instrument window wait`), which Done hands back, or a command the
   * agent asked to run as an administrator (`bash` with `admin`), which
   * only the computer that asked runs, behind the system's own prompt, or
   * the person's location (`instrument location`), which only
   * the computer that looked it up answers for.
   */
  export const PermissionOnSchema = z.enum([
    "admin",
    "app",
    "folder",
    "location",
    "page",
  ]);

  /**
   * The person's answer to a card the agent's work raised: a folder that asks
   * first, an app it may not use, or a page it waited on them in (`allowed`
   * is Done there, `declined` Skip). Like an app event, it wakes the session
   * that ran into it, or joins its turn if it is still going.
   */
  export const PermissionAnswerDataPartSchema = z.object({
    /** The ask it answers, by id: a session holds one note per ask. */
    ask: z.string().optional(),
    /**
     * As the ask's `decision`: `without-admin` and `ran-by-hand` answer only
     * a command to run as an administrator, and nothing ran for either.
     */
    answer: z.enum([
      "allowed",
      "always",
      "declined",
      "ran-by-hand",
      "without-admin",
    ]),
    /**
     * With `allowed` on a page: nobody pressed Done, and the app closed the
     * card once the human check the page was had been passed. An older build
     * reads it as Done.
     */
    checkPassed: z.literal(true).optional(),
    /** The folder ask was for one file directly in the home folder, which `target` names. */
    file: z.literal(true).optional(),
    /**
     * With `declined`: the person allowed the folder, and macOS keeps it to
     * its own app (`macos-private`), so they could only dismiss the card.
     * An older build reads it as a plain no.
     */
    macosPrivate: z.literal(true).optional(),
    /**
     * The folders the yes granted the chat, each with the computer that
     * granted it. This note tells the agent of them, so the next message's
     * folder diff counts them as told (`lastToldFolders`).
     */
    folders: ToldFoldersSchema.optional(),
    /** The yes was to the whole home folder, the file asked for included. */
    home: z.literal(true).optional(),
    kind: PermissionOnSchema,
    /**
     * The waited-on tab was gone when answered, so `page` is where it stood
     * when the ask went up.
     */
    closed: z.literal(true).optional(),
    /** A waited-on page as it stood when answered. */
    page: z.object({ title: z.string(), url: z.string() }).optional(),
    /** How a command allowed to run as an administrator went. */
    run: z
      .discriminatedUnion("is", [
        z.object({
          exitCode: z.number().int(),
          is: z.literal("ran"),
          /** What it printed, stdout and stderr together, head and tail kept. */
          output: z.string(),
        }),
        /** The person canceled the system's prompt: nothing ran. */
        z.object({ is: z.literal("canceled") }),
        /** The system could not run it. */
        z.object({ is: z.literal("failed"), message: z.string() }),
        /** The app closed while it waited on the system: it may have run. */
        z.object({ is: z.literal("unknown") }),
      ])
      .optional(),
    /** The folder's path, the app's name, the page's tab id, or the command. */
    target: z.string(),
    /**
     * Where the yes went when it was not to Instrument's own rules: Windows'
     * ransomware protection, which now lets the app's programs change the
     * folder, or macOS's own prompt, which lets the app into one of the
     * Mac's apps for every chat.
     */
    through: z.enum(["macos", "windows-protection"]).optional(),
  });

  export type PermissionAnswerDataPart = z.output<
    typeof PermissionAnswerDataPartSchema
  >;

  /**
   * How a print card the agent put up with `instrument printers print`
   * ended: printed with the settings the person left or changed on it, Don’t
   * print, printed from the system Print dialog with settings of their own,
   * canceled while it printed, or failed. Wakes the session that asked.
   */
  export const PrintAnswerDataPartSchema = z.object({
    /** The ask it answers, by id: a session holds one note per ask. */
    ask: z.string(),
    /** What the person changed on the card, in the card's words ("pages 1–3", "two-sided"). */
    changed: z.array(z.string()).optional(),
    /** The file asked to print, as an absolute path. */
    file: z.string(),
    /** The print job the card sent, as the printer names it. */
    job: z.string().optional(),
    /** Why it failed. */
    message: z.string().optional(),
    /**
     * How it ended. `interrupted`: the app quit while sending the job, so
     * it may or may not have printed.
     */
    result: z.enum([
      "canceled",
      "declined",
      "failed",
      "in-dialog",
      "interrupted",
      "printed",
    ]),
    /** The settings it printed with, as one line. */
    settings: z.string().optional(),
  });

  export type PrintAnswerDataPart = z.output<typeof PrintAnswerDataPartSchema>;

  /**
   * The person took a page the chat was working in away from it with Take
   * over, which stopped the chat (`taken`, a note that starts no turn), or
   * gave it back with Continue (`returned`, which wakes the chat), or closed
   * the page (`closed`), which stopped the chat, and then pressed Continue
   * (`continued`, which wakes it). The page
   * is as it stood at that moment.
   */
  export const PageTakeoverDataPartSchema = z.object({
    page: z.object({ title: z.string(), url: z.string() }),
    stage: z.enum(["taken", "returned", "closed", "continued"]),
    /** The chat's tab, by its id. */
    tab: z.string(),
  });

  export type PageTakeoverDataPart = z.output<
    typeof PageTakeoverDataPartSchema
  >;

  /**
   * What starts a run of a scheduled chat, as a turn with no message from
   * the person: which run it is, from the schedule as it was then. A nudge
   * is the app starting a run again that stopped before it finished.
   */
  export const ScheduledRunDataPartSchema = z.object({
    /** Who started it: the schedule's own time, or the person's Run Now. */
    by: z.enum(["schedule", "person"]),
    /**
     * Set only in the window a rollover leaves, never stored: the note says
     * when the run started and nothing else, above the replies carried of it.
     */
    dateOnly: z.literal(true).optional(),
    /** The run time it was for, in epoch ms; absent for one the person started. */
    due: z.number().optional(),
    /** What the schedule says each run is to do, as it said then. */
    instructions: z.string().optional(),
    /** The name it ran under: its date's own title, else the schedule's name. */
    name: z.string(),
    /** Which nudge of a run that stopped this is, from 1; absent on the run itself. */
    nudge: z.number().int().positive().optional(),
    /** Run times that passed without a run since the last one, in epoch ms. */
    skipped: z.array(z.number()).optional(),
    /** The schedule's time zone, which its times read in. */
    timeZone: z.string(),
  });

  export type ScheduledRunDataPart = z.output<
    typeof ScheduledRunDataPartSchema
  >;

  /**
   * The chat whose agent started this one with `instrument chats new`, on the
   * message it wrote to open it.
   */
  export const StartedFromChatDataPartSchema = z.object({
    chat: ChatIdSchema,
    /** That chat's title when it did. */
    title: z.string(),
    /** Set where the message starts no turn: the chat's schedule runs it. */
    waits: z.literal(true).optional(),
  });

  export type StartedFromChatDataPart = z.output<
    typeof StartedFromChatDataPartSchema
  >;

  /** On the message the app opened a chat with, which starts no turn: the chat's schedule runs it. */
  export const OpenedByAppDataPartSchema = z.object({});

  /**
   * What the session waited on is connected: the person signed in to
   * Instrument for an image nothing connected could make, or connected a
   * provider that makes videos for a video. Like a permission answer, it
   * wakes the session that asked.
   */
  export const SignedInDataPartSchema = z.object({
    /** What the session was waiting to do. */
    waitedFor: z.enum(["image", "video"]),
  });

  export type SignedInDataPart = z.output<typeof SignedInDataPartSchema>;

  /** What came of one video the chat asked a provider for. */
  export const VideoOutcomeSchema = z.object({
    /**
     * Where the call asked for the file, when it was saved elsewhere: that
     * name was taken by then, or its folder closed to the chat.
     */
    askedPath: z.string().optional(),
    /** The call that asked for it. */
    id: StoreId.PartSchema,
    /** The model and its connection as the person knew them when it was asked for. */
    model: z.object({ connection: z.string(), name: z.string() }),
    /** The file once it is made, else where it was to go: as the file tools name one. */
    path: z.string(),
    /** Why there is none, for `failed`: the provider's words where it had any. */
    reason: z.string().optional(),
    /** `unknown`: the app closed as it was asked for, so it may have been started, and charged for. */
    status: z.enum(["failed", "made", "unknown"]),
  });

  export type VideoOutcome = z.output<typeof VideoOutcomeSchema>;

  /**
   * Videos the chat asked for that are finished, one way or another. They are
   * made in the background, so like the end of a command this wakes the
   * chat's own session, a video one of its tasks asked for included.
   */
  export const VideoEventDataPartSchema = z.object({
    videos: VideoOutcomeSchema.array().min(1),
  });

  export type VideoEventDataPart = z.output<typeof VideoEventDataPartSchema>;

  const QuestionNoteSchema = z.string().trim().min(1).optional();

  /**
   * One question's answer on a card: what the person picked (a choice's
   * label, or their own words), or that they skipped it.
   */
  export const QuestionReplySchema = z.union([
    z.object({ skipped: z.literal(true) }),
    z.object({ picked: z.array(z.string().trim().min(1)).min(1) }),
  ]);

  export type QuestionReply = z.output<typeof QuestionReplySchema>;

  /**
   * The person's answer to a `choose` card: a reply per question, in the
   * order they were asked, and the one note they wrote with them.
   */
  export const QuestionCardAnswerSchema = z.object({
    note: QuestionNoteSchema,
    replies: z.array(QuestionReplySchema).min(1),
  });

  export type QuestionCardAnswer = z.output<typeof QuestionCardAnswerSchema>;

  /** An answer as earlier builds wrote it, to a card's one question. */
  const OneQuestionAnswerSchema = z.union([
    z.object({ declined: z.literal(true), note: QuestionNoteSchema }),
    z.object({
      note: QuestionNoteSchema,
      selectedChoice: z.string().trim().min(1),
    }),
  ]);

  function fromOneQuestionAnswer(
    answer: z.output<typeof OneQuestionAnswerSchema>,
  ): QuestionCardAnswer {
    return {
      ...(answer.note === undefined ? {} : { note: answer.note }),
      replies: [
        "declined" in answer
          ? { skipped: true }
          : { picked: [answer.selectedChoice] },
      ],
    };
  }

  /** A card's answer as stored, read in the current shape whichever build wrote it. */
  export const StoredQuestionCardAnswerSchema = z.union([
    QuestionCardAnswerSchema,
    OneQuestionAnswerSchema.transform(fromOneQuestionAnswer),
  ]);

  const QuestionAnswerContextSchema = z.object({
    /** The ask it answers, by id: a session holds one note per ask. */
    ask: z.string().optional(),
    /** The `choose` call it answers, by its part's id. */
    partId: StoreId.PartSchema,
    /**
     * The apps on the chat's sign-in cards that still wait on the person,
     * with the rest of each card as it stands, so the agent knows where the
     * sign-ins are without saying so.
     */
    signIns: SignInProgressSchema.optional(),
  });

  /**
   * What the person answered on a card the chat's agent put up with
   * `choose`. Like a permission answer, it wakes the chat, or joins its turn
   * if it is still going. Earlier builds wrote one question's answer, which
   * reads as a card of one.
   */
  export const QuestionAnswerDataPartSchema = z.union([
    QuestionAnswerContextSchema.extend({
      answer: QuestionCardAnswerSchema,
      /** The card's questions, in the order the replies answer them. */
      questions: z.array(z.string()).min(1),
    }),
    QuestionAnswerContextSchema.extend({
      answer: OneQuestionAnswerSchema,
      question: z.string(),
    }).transform(({ answer, question, ...rest }) => ({
      ...rest,
      answer: fromOneQuestionAnswer(answer),
      questions: [question],
    })),
  ]);

  export type QuestionAnswerDataPart = z.output<
    typeof QuestionAnswerDataPartSchema
  >;

  /** The task at work in a tab, stamped when the message is stored. */
  const TabHolderSchema = z.object({ id: z.string(), title: z.string() });

  /** The page the window's browser shows: its address and title, what is selected on it, and where the cursor is. */
  const ViewedPageSchema = z.object({
    /** Where the user's cursor is on the page: the focused text field, described. */
    focus: z.string().optional(),
    selection: z.string().optional(),
    /** The tab on screen, by its id. */
    tab: z.string().optional(),
    /**
     * Whether that tab is the person's own, outside the chat's tab group:
     * one it acts in only when asked.
     */
    theirs: z.boolean().optional(),
    /** The chat's other tabs, on screen or not. */
    tabs: z
      .array(
        z.object({
          heldBy: TabHolderSchema.optional(),
          id: z.string(),
          title: z.string(),
          url: z.string(),
        }),
      )
      .optional(),
    title: z.string(),
    url: z.string(),
  });

  const ViewedTaskSchema = z.object({
    id: z.string(),
    status: z.enum(["working", "done"]),
    /** What the task is doing this moment, in its agent's own label. */
    step: z.string().optional(),
    title: z.string(),
  });

  /**
   * One chip the composer showed over the words as they were sent, which the
   * transcript draws again over the message: a page, a screen of the app's
   * (an app's front, a folder by its route), files and folders by path, or
   * another chat the user had open.
   */
  const SentChipSchema = z.discriminatedUnion("kind", [
    z.object({ id: z.string(), kind: z.literal("chat"), title: z.string() }),
    z.object({ kind: z.literal("page"), title: z.string(), url: z.string() }),
    z.object({
      kind: z.literal("screen"),
      title: z.string(),
      url: z.string(),
    }),
    z.object({
      items: z
        .array(z.object({ kind: z.enum(["file", "folder"]), path: z.string() }))
        .min(1),
      kind: z.literal("paths"),
    }),
  ]);

  export type SentChip = z.output<typeof SentChipSchema>;

  /**
   * What the window had on screen when the message was sent: which screen,
   * and what was on it. One record for every screen, written by the screen
   * itself, so "this", "here" and "these" in the message can be resolved
   * against what the user was actually looking at and nothing else.
   */
  export const ViewContextDataPartSchema = z.object({
    /**
     * The chips over the words as they were sent, in their order; for the
     * transcript, not the agent. Each is something the person added or took,
     * so a file or folder among them is granted to the chat as the message is
     * sent.
     */
    attached: z.array(SentChipSchema).optional(),
    /**
     * Another chat the user had open, by its id and title: named and nothing
     * more, since its pages and tabs are that chat's own.
     */
    chat: z.object({ id: z.string(), title: z.string() }).optional(),
    /** The app whose page is up on the Apps screen, and where it stands. */
    app: z
      .object({
        name: z.string(),
        /** The service's origin, for its icon. */
        site: z.string().optional(),
        /**
         * The record open in the page's inspector, as the read that fetches
         * it again: a pointer the agent can follow, never the record itself.
         */
        reading: z
          .object({ args: z.string(), title: z.string(), tool: z.string() })
          .optional(),
        slug: z.string(),
        /** Connected, or what is missing, in the words the Apps screen uses. */
        standing: z.string(),
      })
      .optional(),
    /**
     * Files and folders the person picked to go with the message by name,
     * from a menu or a button over them, rather than by having them on
     * screen: each by its path, and by its path again as `mount` when a
     * granted folder covers it, which is what the chat lists as sent.
     */
    chosen: z
      .array(
        z.object({
          /** Its path as the agent's shell spelled it when the message was stored, which the model is told. */
          agentPath: z.string().optional(),
          kind: z.enum(["file", "folder"]),
          mount: z.string().optional(),
          name: z.string(),
          path: z.string(),
        }),
      )
      .optional(),
    /**
     * The files open in the chat's tab group, by path: part of the
     * conversation as long as they are there, so each is granted to the chat
     * as the message is sent, as a file sent with it is.
     */
    groupFiles: z.array(z.string()).optional(),
    /**
     * Web pages, apps and other chats the person put on the message by their
     * addresses: the record of what they named, opened in no tab.
     */
    links: z
      .array(z.object({ title: z.string().optional(), url: z.string() }))
      .optional(),
    /** A file open on This Mac, as the person writes its path. */
    file: z
      .object({
        /** Its path as the agent's shell spelled it when the message was stored, which the model is told. */
        agentPath: z.string().optional(),
        /** Its path when a granted folder covers it, which the chat lists as sent. */
        mount: z.string().optional(),
        name: z.string(),
        path: z.string(),
      })
      .optional(),
    /** The folder on screen on This Mac, or the folder a file on screen sits in. */
    folder: z
      .object({
        /** As the person writes it: `~/Documents/Instrument`. */
        display: z.string(),
        /** Its path when a granted folder covers it, which the chat lists as sent. */
        mount: z.string().optional(),
        /** The names selected in it, a folder's with a trailing slash. */
        selected: z.array(z.string()).default([]),
      })
      .optional(),
    /**
     * Message cards in the agent's replies that the person edited in place
     * and has not sent, each by its reply part and its place among that
     * part's message fences, as it now reads.
     */
    editedMessages: z.array(EditedMessageSchema).optional(),
    /**
     * The checklist items the person moved and took out of the message, as
     * they stood: the agent is not told of them.
     */
    ticksLeftOut: ToldTickSchema.array().optional(),
    page: ViewedPageSchema.optional(),
    /**
     * The question on show on the chat's card over the reply box, which the
     * message may answer by a choice's number or words: its words, its
     * choices in their numbered order, and which of the card's questions it
     * is (`at` of `of`, from 1).
     */
    question: z
      .object({
        at: z.number().int().min(1),
        choices: z.array(z.string()),
        of: z.number().int().min(1),
        text: z.string(),
      })
      .optional(),
    /** Every tab the window has open, on screen or not, for `tab` to name; the strip's order. */
    tabs: z
      .array(
        z.object({
          /** A page's address, a file's path, or a screen's route. */
          at: z.string(),
          heldBy: TabHolderSchema.optional(),
          /** The tab's id, which `tab` names it by. */
          id: z.string().optional(),
          title: z.string(),
        }),
      )
      .optional(),
    /** The screen up in the window, by the name the sidebar gives it. */
    screen: z.enum([
      "apps",
      "browser",
      // Another chat, which `chat` names.
      "chat",
      "computer",
      // The chat's own conversation, with nothing else in view beside it.
      "conversation",
      "file",
      // Instrument's own Help page, where the person asks about the app.
      "help",
      "home",
      // No screen is called this; messages already stored may still name it.
      "skills",
      "task",
      "tasks",
    ]),
    /** The one task open on the Tasks screen. */
    task: ViewedTaskSchema.optional(),
    /** The tasks listed on the Tasks screen. */
    tasks: z.array(ViewedTaskSchema).optional(),
    /** The screen's address in the window, the way a browser has one. */
    url: z.string().optional(),
  });

  export type ViewContextDataPart = z.output<typeof ViewContextDataPartSchema>;

  /**
   * The tab group the chat works in: its sides, their tabs in order with the
   * one up on each, which side has the keyboard, and which tab is this chat,
   * with where every other tab stood. Written on the chat's own session,
   * ahead of a person's message or with a wake, only when it reads
   * differently from the last one written (`layoutParts`).
   */
  export const GroupLayoutDataPartSchema = LayoutSnapshotSchema;

  export type GroupLayoutDataPart = z.output<typeof GroupLayoutDataPartSchema>;

  /**
   * The tab group the chat works in as the chat's own turn ended, on its
   * reply, where it changed since the last layout its log has
   * (`turn-end-layout.ts`): what the chat had open beside it when the person
   * left, tabs Instrument opened during the turn included. Never sent to the
   * model, and no baseline for what the agent is told changed
   * (`data-groupLayout` is), so changes the person makes while a turn runs
   * still reach the agent with the next send.
   */
  export const TurnEndLayoutDataPartSchema = LayoutSnapshotSchema;

  /**
   * What changed in the tab group the chat works in since the layout before,
   * by tab. Written beside a layout that has one before it, when something
   * changed.
   */
  export const LayoutChangesDataPartSchema = z.object({
    changes: z.array(LayoutChangeSchema).min(1),
  });

  export type LayoutChangesDataPart = z.output<
    typeof LayoutChangesDataPartSchema
  >;

  /**
   * The local calendar date a session moved onto, as `yyyy-MM-dd`, written to
   * the first user message sent on a later day than the one the session context
   * records. The session context is a startup snapshot and is never rewritten,
   * so this is how a session that runs past midnight learns what day it is
   * without invalidating everything cached behind that snapshot. Recorded at
   * send time from a single clock read; no timer watches for the rollover.
   */
  const DateChangeDataPartSchema = z.object({
    date: z.string(),
  });

  export type DateChangeDataPart = z.output<typeof DateChangeDataPartSchema>;

  /**
   * The disks the chat works on whose free space crossed a line since the
   * session was last told, measured when the message was sent: one that fell
   * low (`isLowOnSpace`), or one told low that has room again. Each at what it
   * had then; `low` is which way it crossed.
   */
  const DiskSpaceDataPartSchema = z.object({
    disks: z.array(DiskSpaceSchema.extend({ low: z.boolean() })).min(1),
  });

  export type DiskSpaceDataPart = z.output<typeof DiskSpaceDataPartSchema>;

  /**
   * On the notes a computer's turn begins with, when another computer was on
   * the message before: that computer's name, and how far it had got as the
   * records then said.
   */
  const MovedFromDataPartSchema = z.object({
    computer: z.string(),
    standing: z.enum(["finished", "stopped", "working"]),
  });

  export type MovedFromDataPart = z.output<typeof MovedFromDataPartSchema>;

  /**
   * The facts about the computer that differ from what the session was last
   * told, each at its new value, written to the user message sent after the
   * change: the chat moved to another computer, the OS updated, the time zone
   * or a folder moved. Never rewrites the baseline that told the old values.
   */
  const EnvironmentChangeDataPartSchema = EnvironmentChangeSchema;

  /**
   * The commands whose cards to run them as an administrator were still up
   * when the person sent this message, which they may be asking about.
   */
  const AdminAskOpenDataPartSchema = z.object({
    commands: z.array(z.string()).min(1),
  });

  export type AdminAskOpenDataPart = z.output<
    typeof AdminAskOpenDataPartSchema
  >;

  /**
   * The chat's own cards this message closed unanswered, since a card goes
   * once the person writes instead of pressing its buttons: what each was
   * for, with the title of one that handed them a page.
   */
  const ClosedCardsDataPartSchema = z.object({
    cards: z
      .array(
        z.object({
          for: z.enum(["app", "files", "folder", "location", "page"]),
          /** The app's name, the folder's path, the page's tab id, or what they were asked to choose. */
          target: z.string(),
          title: z.string().optional(),
        }),
      )
      .min(1),
  });

  export type ClosedCardsDataPart = z.output<typeof ClosedCardsDataPartSchema>;

  /**
   * The questions on the chat's own cards the person had not answered as a
   * wake about something else reached it, each by its ask's id, which the
   * agent takes one down by.
   */
  const OpenQuestionsDataPartSchema = z.object({
    questions: z
      .array(z.object({ ask: z.string(), question: z.string() }))
      .min(1),
  });

  export type OpenQuestionsDataPart = z.output<
    typeof OpenQuestionsDataPartSchema
  >;

  /**
   * Whole minutes since the user last wrote in this chat, written to a
   * message they sent after a long enough silence to mean they went away and
   * came back.
   *
   * The date correction above is the only other thing that says time has
   * passed, and it answers a different question: it fires on a calendar
   * rollover, so a session running through midnight gets one after two minutes
   * and a session idle from morning to night gets none. This is the gap itself,
   * measured only against messages the user actually sent -- a task finishing
   * three minutes ago is the app talking to itself and would otherwise mask a
   * day of silence.
   *
   * Stored as the number rather than as words or as the timestamp to subtract
   * from: the wording is the renderer's to change, and a duration fixed at send
   * time cannot drift the way `now - then` would every time the transcript is
   * rebuilt.
   */
  const MessageGapDataPartSchema = z.object({
    minutes: z.number(),
  });

  export type MessageGapDataPart = z.output<typeof MessageGapDataPartSchema>;

  /**
   * What the user did in the app before a message they typed, as the kinds
   * of things done and, apart from apps, never what they were done to
   * (`lib/actions/`): a row per run of one kind, how many in it, and the
   * whole minutes before the message of the newest. A kind is an action's,
   * or for an app or a permission, what was done with it. The names and
   * paths stay in the log on this computer, which `instrument activity`
   * reads, since the chat's records sync and go into feedback reports.
   */
  const ActionsDataPartSchema = z.object({
    rows: z
      .array(
        z.object({
          /** The apps of an app row, by name, each once; absent on a row stored before rows named them. */
          apps: z.array(z.string()).optional(),
          /** Things done in the run: files moved for a move, actions for the rest. */
          count: z.number().int().min(1),
          kind: z.enum([
            "account",
            "app-disconnected",
            "app-removed",
            "app-sign-in-failed",
            "app-signed-in",
            "change-bookmarks",
            "change-browsing-data",
            "change-chat",
            "change-extension",
            "change-memory",
            "change-project",
            "change-workspace",
            "chat",
            "copy",
            "download",
            "edit",
            "error",
            "file",
            "folder",
            "move",
            "new-folder",
            "open-with",
            "page",
            "permission-allowed-app",
            "permission-allowed-folder",
            "permission-refused-app",
            "permission-refused-folder",
            "put-back",
            "rename",
            "setting",
            "trash",
            "update",
          ]),
          minutes: z.number().int().min(0),
        }),
      )
      .min(1),
  });

  export type ActionsDataPart = z.output<typeof ActionsDataPartSchema>;

  /**
   * The user's other chats at the moment a new chat opened, newest first:
   * each one's title, projects, latest line, and when it last moved, on the
   * root message of a chat an earlier build opened. Nothing writes it and
   * the model is not shown it; the agent reads earlier chats' records itself
   * when the user refers to earlier work.
   * Kept so those stored messages still parse, and shown only on the
   * developer view of the transcript.
   */
  const ChatContextDataPartSchema = z.object({
    chats: z.array(
      z.object({
        at: z.number(),
        /** The chat's id, which a link to the chat carries; a session id on a note stored before chats had ids of their own, and absent on one stored before the agent could link one. */
        id: z.string().optional(),
        latest: z.string().optional(),
        title: z.string(),
        /** Project names, since the agent reads names and never ids, under the key the builds that wrote this part called them by. */
        topics: z.array(z.string()),
      }),
    ),
    sentAt: z.number(),
  });

  /**
   * What the conversation's agent remembers about the user, on a chat's
   * user message when memory changed since the chat was last told: the
   * whole of it the first time, and after that only what was saved,
   * corrected, or forgotten since. Each memory is its text on one line, the
   * chat it was learned in, and when. Diff cadence: attached only on a change.
   * `sentAt` is what "when" is measured from.
   */
  const MemoryDataPartSchema = z.object({
    /** Names forgotten since the chat was last told; only on a change. */
    forgotten: z.array(z.string()).default([]),
    /**
     * The memories a whole note shows, or, on a change, only the
     * memories saved or corrected since the chat was last told.
     */
    memories: z.array(
      z.object({
        at: z.number(),
        /** The title of the chat it was learned in, when a chat saved it. */
        from: z.string().optional(),
        name: z.string(),
        /** The memory on one line: whole, or its start where a whole note has no room for it or the file is longer than a save allows. */
        text: z.string(),
      }),
    ),
    /** How many memories a whole note does not show. Their names are in `told`. */
    more: z.number().int().nonnegative().default(0),
    sentAt: z.number(),
    /** Whether the note carries the whole of memory or the change since the chat was last told. */
    tells: z.enum(["whole", "changes"]).default("whole"),
    /** What memory held when the note was written, a digest per name (`memoryDigests`): what the chat now knows. */
    told: ToldDigestsSchema,
  });

  export type MemoryDataPart = z.output<typeof MemoryDataPartSchema>;

  /**
   * The user's projects, retired ones left out, on every user message sent in
   * a chat. State cadence, so the list is told once and again whenever a
   * project is added, renamed, removed, or changes its line or its folder.
   */
  const ProjectsDataPartSchema = z.object({
    names: z.array(z.string()),
    /**
     * The same projects with what says what each is for: its line on what
     * goes in it, and its folder as the shell spelled it on the computer that
     * sent the message. Absent on a part stored before it was recorded.
     */
    projects: z
      .array(
        z.object({
          about: z.string().optional(),
          folder: z.string().optional(),
          name: z.string(),
        }),
      )
      .optional(),
  });

  export type ProjectsDataPart = z.output<typeof ProjectsDataPartSchema>;

  /**
   * The project the chat is filed under, on every user message sent in a chat:
   * its name, mark, and the line saying what goes there, or `null` for none.
   * State cadence, so a chat filed once is told once.
   */
  const ProjectDataPartSchema = z.object({
    project: z
      .object({
        about: z.string().optional(),
        emoji: z.string().optional(),
        ...ProjectFolderFields,
        /** The paths of the project's other folders in the chat. */
        folders: z.array(z.string()).optional(),
        /** The project's id, which a rename of its folder keeps; absent on a part stored before it was recorded. */
        id: z.string().optional(),
        /** The project's instructions as they stood when the message was sent. */
        instructions: z.string().optional(),
        name: z.string(),
      })
      .nullable(),
    /**
     * What the session was last told of a project since renamed, moved or
     * deleted, on the first message after it. Absent on one an older build
     * wrote, and where the user filed the chat elsewhere.
     */
    was: z
      .object({
        /** Its primary folder then, where that is no longer its folder and its place is on this computer. */
        folder: z.string().optional(),
        /** Set where nothing is at `folder` any more. */
        folderGone: z.literal(true).optional(),
        name: z.string(),
      })
      .optional(),
  });

  export type ProjectDataPart = z.output<typeof ProjectDataPartSchema>;

  /**
   * Retired, and read anyway.
   *
   * The directory watcher that wrote this is gone, and so is the change card it
   * fed: what a reply hands over is now what the reply names in its ` ```files `
   * fence. Nothing writes this part, and nothing should.
   *
   * It is still parsed because tasks from before the fence hold it, and it is
   * the only record those conversations have of what a turn produced. Dropping
   * the schema does not delete the payload -- it survives in `chat.db` either
   * way -- it just makes the part unreadable, which costs those transcripts
   * their file links for no gain.
   *
   * Deliberately narrower than what was written. The payload also carried
   * `filename`, `mimeType`, `modifiedAt` and `size`; the first two come from the
   * path and the last two were the freshness machinery this replaced, so they
   * are dropped on read and this schema says how much of the idea survives.
   *
   * Parsed element-wise so one malformed entry costs that entry rather than the
   * whole part: this is old data, written by code nobody is fixing.
   *
   * **Safe to delete once tasks predating the fence are not worth reading.**
   * Added 2026-08-11; revisit in a couple of months. Deleting it means deleting
   * this schema, its `NameSchema` member, and the renderer's case -- all three
   * of which the exhaustiveness checks will point at.
   */
  const RetiredFileChangeSchema = z.object({
    filePath: RelativePathSchema,
    status: z.enum(["added", "deleted", "modified"]),
  });

  const FileChangesDataPartSchema = z.object({
    files: z
      .array(z.unknown())
      .transform((entries) =>
        entries.flatMap((entry) => {
          const parsed = RetiredFileChangeSchema.safeParse(entry);
          return parsed.success ? [parsed.data] : [];
        }),
      )
      .catch([]),
  });

  /**
   * What a data part becomes when it cannot be read as the type it claims.
   *
   * Two ways in, both of them a chat outliving a schema: a type this build has
   * no schema for at all (a part a retired feature wrote), and a payload
   * written before a field the schema now describes. The part is kept rather
   * than dropped, because `attachments` is a data part too and silently
   * losing a turn's uploads is a worse answer than a row saying something
   * could not be read.
   *
   * Nothing writes one. It exists only on the way out of the store.
   */
  const UnknownDataPartSchema = z.object({
    originalType: z.string(),
    reason: z.string(),
  });

  /**
   * The skills in the chat's folders, its project's and the ones attached to
   * it, as the note lists them: within the catalog's budget, so the part
   * stays bounded however many a folder has. State cadence, so they are told
   * again when a folder or its skills change.
   */
  const FolderSkillsDataPartSchema = z.object({
    /** Each skill listed, by the name `load_skill` takes, with its description as shown. */
    skills: z.array(z.object({ description: z.string(), name: z.string() })),
    /** Each folder some of whose skills were left out of `skills` to fit, as the shell spells it, and how many. */
    more: z
      .array(z.object({ count: z.number(), folder: z.string() }))
      .optional(),
    /** How many listed descriptions were shortened to fit. */
    shortened: z.number().optional(),
  });

  export type FolderSkillsDataPart = z.output<
    typeof FolderSkillsDataPartSchema
  >;

  /** The chat's own schedule as a message was sent, or null for none. */
  const ScheduleDataPartSchema = z.object({
    schedule: z
      .object({
        name: z.string(),
        /** The coming runs, in epoch ms, soonest first; empty when none is left. */
        next: z.array(z.number()),
        paused: z.boolean(),
        /** Set while the person's own Pause stands. */
        pausedBy: z.literal("person").optional(),
        /** When it runs, in words: "Every day at 8:00 PM". */
        times: z.string(),
        timeZone: z.string(),
      })
      .nullable(),
  });

  export type ScheduleDataPart = z.output<typeof ScheduleDataPartSchema>;

  /** The root AGENTS.md snapshot for this turn, bounded before it is stored. */
  const WorkspaceInstructionsDataPartSchema = z.object({
    file: z.string(),
    /** Absent when the file is missing or empty, including after removal. */
    instructions: z.string().optional(),
    /**
     * The file is there and wasn't on this computer to read in time (a cloud
     * service still bringing it down), so what it says is not known.
     */
    notAtHand: z.literal(true).optional(),
  });

  export type WorkspaceInstructionsDataPart = z.output<
    typeof WorkspaceInstructionsDataPartSchema
  >;

  /**
   * The card asking the person how a chat went, which the app adds after a
   * reply (`lib/chat/rating-card.ts`). `outcome` is what they did with it,
   * absent while it waits. The model never reads it, and answering wakes
   * nothing.
   */
  export const RatingCardDataPartSchema = z.object({
    outcome: z.enum(["dismissed", "sent"]).optional(),
  });

  /**
   * A request that failed while it was being built, before any reply was saved
   * to hold its error: kept on the session's last message, for a developer, and
   * read by no request.
   */
  const RequestFailureDataPartSchema = z.object({
    /** What the failure said, as the request's assembly reported it. */
    error: z.string(),
  });

  /**
   * An instruction a request added after everything stored: its kind and
   * exact text, captured where it was added (`requestNote`), on the reply
   * that request produced. Every later request says it again just before
   * that reply, so what was sent stays sent; a developer reads it as what
   * steered the step. A rollover notice is added again only under a new
   * boundary, and a time notice, or a late run's note, when its status
   * changes. `budget` is a note earlier builds sent when the window was
   * filling: read, never written.
   */
  const RequestNoteDataPartSchema = z.object({
    kind: z.enum([
      "budget",
      "correction",
      "cut-off",
      "late-run",
      "output-limit",
      "repeated-steps",
      "rollover",
      "skill",
      "time",
      "turn",
    ]),
    /**
     * Which of its kind the note is, which says when to record the next: a
     * time notice's wait and since when, or how late a late run was and for
     * which run time.
     */
    status: z.string().optional(),
    text: z.string(),
  });

  export type RequestNoteDataPart = z.output<typeof RequestNoteDataPartSchema>;

  const DataPartsSchema = z.object({
    [NameSchema.enum.actions]: ActionsDataPartSchema,
    [NameSchema.enum.appEvent]: AppEventDataPartSchema,
    [NameSchema.enum.asks]: AsksDataPartSchema,
    [NameSchema.enum.folderChanges]: FolderChangesDataPartSchema,
    [NameSchema.enum.folderSkills]: FolderSkillsDataPartSchema,
    [NameSchema.enum.pageTakeover]: PageTakeoverDataPartSchema,
    [NameSchema.enum.adminAskOpen]: AdminAskOpenDataPartSchema,
    [NameSchema.enum.closedCards]: ClosedCardsDataPartSchema,
    [NameSchema.enum.openQuestions]: OpenQuestionsDataPartSchema,
    [NameSchema.enum.permissionAnswer]: PermissionAnswerDataPartSchema,
    [NameSchema.enum.printAnswer]: PrintAnswerDataPartSchema,
    [NameSchema.enum.questionAnswer]: QuestionAnswerDataPartSchema,
    [NameSchema.enum.attachments]: FileAttachmentsDataPartSchema,
    [NameSchema.enum.backgroundProcesses]: BackgroundProcessesDataPartSchema,
    [NameSchema.enum.branchedFrom]: BranchedFromDataPartSchema,
    [NameSchema.enum.browserStatus]: BrowserStatusDataPartSchema,
    [NameSchema.enum.chatChanges]: ChatChangesDataPartSchema,
    [NameSchema.enum.chatContext]: ChatContextDataPartSchema,
    [NameSchema.enum.project]: ProjectDataPartSchema,
    [NameSchema.enum.schedule]: ScheduleDataPartSchema,
    [NameSchema.enum.projects]: ProjectsDataPartSchema,
    [NameSchema.enum.ratingCard]: RatingCardDataPartSchema,
    [NameSchema.enum.requestFailure]: RequestFailureDataPartSchema,
    [NameSchema.enum.requestNote]: RequestNoteDataPartSchema,
    [NameSchema.enum.scheduledRun]: ScheduledRunDataPartSchema,
    [NameSchema.enum.startedFromChat]: StartedFromChatDataPartSchema,
    [NameSchema.enum.openedByApp]: OpenedByAppDataPartSchema,
    [NameSchema.enum.contextRollover]: ContextRolloverDataPartSchema,
    [NameSchema.enum.dateChange]: DateChangeDataPartSchema,
    [NameSchema.enum.diskSpace]: DiskSpaceDataPartSchema,
    [NameSchema.enum.environmentChange]: EnvironmentChangeDataPartSchema,
    [NameSchema.enum.fileChanges]: FileChangesDataPartSchema,
    [NameSchema.enum.fileVersions]: FileVersionsDataPartSchema,
    [NameSchema.enum.fromChat]: FromChatDataPartSchema,
    [NameSchema.enum.groupLayout]: GroupLayoutDataPartSchema,
    [NameSchema.enum.guideStep]: GuideStepDataPartSchema,
    [NameSchema.enum.intent]: IntentDataPartSchema,
    [NameSchema.enum.linkedTabs]: LinkedTabsDataPartSchema,
    [NameSchema.enum.turnEndLayout]: TurnEndLayoutDataPartSchema,
    [NameSchema.enum.jobEvent]: JobEventDataPartSchema,
    [NameSchema.enum.layoutChanges]: LayoutChangesDataPartSchema,
    [NameSchema.enum.maxSteps]: MaxStepsDataPartSchema,
    [NameSchema.enum.memory]: MemoryDataPartSchema,
    [NameSchema.enum.messageGap]: MessageGapDataPartSchema,
    [NameSchema.enum.movedFrom]: MovedFromDataPartSchema,
    [NameSchema.enum.messageAction]: MessageActionDataPartSchema,
    [NameSchema.enum.messageSend]: MessageSendDataPartSchema,
    [NameSchema.enum.modelAnswered]: ModelAnsweredDataPartSchema,
    [NameSchema.enum.checklistTicks]: ChecklistTicksDataPartSchema,
    [NameSchema.enum.modelChange]: ModelChangeDataPartSchema,
    [NameSchema.enum.outputLimit]: OutputLimitDataPartSchema,
    [NameSchema.enum.bookmarkChanges]: BookmarkChangesDataPartSchema,
    [NameSchema.enum.settingChanges]: SettingChangesDataPartSchema,
    [NameSchema.enum.setupChanges]: SetupChangesDataPartSchema,
    [NameSchema.enum.setupNews]: SetupNewsDataPartSchema,
    [NameSchema.enum.signedIn]: SignedInDataPartSchema,
    [NameSchema.enum.videoEvent]: VideoEventDataPartSchema,
    [NameSchema.enum.skillMentions]: SkillMentionsDataPartSchema,
    [NameSchema.enum.projectMentions]: ProjectMentionsDataPartSchema,
    [NameSchema.enum.stepFacts]: StepFactsDataPartSchema,
    [NameSchema.enum.suggestions]: SuggestionsDataPartSchema,
    [NameSchema.enum.listAnswer]: ListAnswerDataPartSchema,
    [NameSchema.enum.summarizing]: SummarizingDataPartSchema,
    [NameSchema.enum.taskEvent]: TaskEventDataPartSchema,
    [NameSchema.enum.toolResultsCleared]: ToolResultsClearedDataPartSchema,
    [NameSchema.enum.unknown]: UnknownDataPartSchema,
    [NameSchema.enum.viewContext]: ViewContextDataPartSchema,
    [NameSchema.enum.replyQuestion]: ReplyQuestionDataPartSchema,
    [NameSchema.enum.workSummary]: WorkSummaryDataPartSchema,
    [NameSchema.enum.workspaceInstructions]:
      WorkspaceInstructionsDataPartSchema,
  });
  export type DataParts = z.output<typeof DataPartsSchema>;

  /**
   * Reads a stored payload as the type its part claims, or says why it cannot.
   *
   * This is the only place a persisted data payload meets the schema that
   * describes it. Everything downstream is handed the parsed value, so a field
   * added since the part was written arrives with the default the schema already
   * gives it rather than as undefined behind a type that promises otherwise.
   */
  export function parseDataPayload(
    name: string,
    data: unknown,
  ): { ok: false; reason: string } | { ok: true; value: unknown } {
    // `unknown` is a name like any other here, and deliberately so: parts are
    // coerced on the way out of the store and again by the rpc output schema, so
    // an already-wrapped part meets this twice. Excluding it would re-wrap the
    // wrapper on the second pass and lose the type it was reporting.
    const parsed = NameSchema.safeParse(name);
    if (!parsed.success) {
      return { ok: false, reason: `no schema for data-${name}` };
    }

    const result = DataPartsSchema.shape[parsed.data].safeParse(data);

    return result.success
      ? { ok: true, value: result.data }
      : { ok: false, reason: z.prettifyError(result.error) };
  }
}
