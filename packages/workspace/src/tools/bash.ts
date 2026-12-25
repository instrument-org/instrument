import { TOOL_NAMES } from "./name";
import os from "node:os";
import { filesFolderPath } from "../lib/chat/output-folder";
import { fileTouches, watchCall } from "../lib/transcript/file-changes";
import {
  openStepFacts,
  recordStepMessageSent,
  settleStepFacts,
} from "../lib/transcript/step-facts";
import { type ChatId } from "../schemas/chat-id";
import ms from "ms";
import { ok } from "neverthrow";
import path from "node:path";
import { setTimeout as setTimeoutPromise } from "node:timers/promises";
import { z } from "zod";

import { CHAT_FOLDER_NAMES } from "../constants";
import { absolutePathJoin } from "../lib/absolute-path-join";
import {
  AppGuideHandOffSchema,
  appGuidesShown,
  type RecordedAppGuide,
  withAppGuideHandOffs,
} from "../lib/apps/guide-hand-off";
import { ampersandUse } from "../lib/background-ampersand";
import { PageLoadSchema, takePageLoads } from "../lib/page-requests";
import { shellSpelledOutput } from "../lib/filter-shell-output";
import { disksAfterFailure } from "../lib/chat-disk-space";
import { appWaitLines } from "../model-text/notes/app-wait-line";
import { appBesideLines } from "../model-text/notes/app-beside-line";
import { withAppBesides } from "../lib/apps/kept-files";
import { connectionDropLine } from "../model-text/notes/connection-drop-line";
import { hiddenErrorLines } from "../model-text/notes/hidden-error-model-text";
import { UNSHOWN_REFUSALS_LEAD } from "../model-text/notes/unshown-refusals-model-text";
import { diskSpaceLine } from "../model-text/notes/disk-space-model-text";
import { AppWaitSchema } from "../schemas/app-wait";
import { ConnectionDropSchema } from "../schemas/connection-drop";
import { DiskSpaceSchema } from "../schemas/disk-space";
import {
  type BackgroundProcessInfo,
  type BackgroundRunHandle,
  markBackgroundProcessesReported,
  promoteBackgroundProcess,
  rememberForegroundPrograms,
  startBackgroundRun,
  unreportedBackgroundProcesses,
} from "../lib/background-processes";
import { jobEventOf } from "../lib/chat/job-wake";
import { pageDownloadsNote } from "../lib/chat/page-downloads";
import { jobEndedLine } from "../model-text/notes/job-event-model-text";
import { type StoreId } from "../schemas/store-id";
import { createBashDescription, createBashEnv } from "../lib/create-bash-env";
import {
  BrowserSkillSchema,
  browserSkillToDeliver,
  type BrowserSkill,
} from "../lib/browser-skill-delivery";
import { executeError } from "../lib/execute-error";
import { ignoredBuildsNote } from "../model-text/commands/ignored-builds-note";
import { lastLoadedSkillDir } from "../lib/loaded-skill";
import { isOtherSessionWorking } from "../lib/chat/activity";
import { sessionRole } from "../lib/chat/children";
import { filedProjectFolder, folderReach } from "../lib/chat/folder-reach";
import {
  FG_COMMAND,
  JOBS_COMMAND,
  KILL_COMMAND,
} from "../lib/shell-commands/background-jobs";
import {
  browserScreenshot,
  BrowserScreenshotSchema,
  imagePreview,
} from "../lib/browser-screenshot";
import { describeImageSize } from "../lib/image-preview";
import { AGENT_BROWSER_COMMAND } from "../lib/shell-commands/agent-browser";
import {
  type WindowPictures,
  withWindowPictures,
} from "../lib/shell-commands/window-pictures";
import {
  BrowserFailureSchema,
  BrowserFollowUp,
  PageAfterSchema,
  pageAfterText,
  TabPlaceSchema,
  tabPlaceText,
  withBrowserFollowUp,
} from "../lib/shell-commands/agent-browser-follow-up";
import {
  CommandRunSchema,
  CommandRuns,
  keptStderr,
  withCommandRuns,
} from "../lib/shell-commands/command-runs";
import {
  hiddenErrors,
  HiddenErrorSchema,
} from "../lib/shell-commands/hidden-errors";
import { withChatMessagesSent } from "../lib/shell-commands/chat-messages-sent";
import {
  type ChatMessageSent,
  ChatMessageSentSchema,
} from "../schemas/chat-message-sent";
import {
  type HandOff,
  HandOffSchema,
  withHandOffs,
} from "../lib/shell-commands/task-hand-off";
import { withRaisedAsks } from "../lib/shell-commands/raised-asks";
import { adminRefusedSinceTyped, recordAsk } from "../lib/chat/asks";
import {
  ADMIN_COMMAND_MAX_CHARS,
  canRunAsAdmin,
} from "../lib/permissions/run-as-admin";
import {
  ADMIN_ASKED,
  ADMIN_NEEDS_REASON,
  ADMIN_NO_CARD,
  ADMIN_NO_SUDO,
  ADMIN_REFUSED_AGAIN,
  ADMIN_UNAVAILABLE,
  adminTooLong,
} from "../model-text/notes/admin-command-model-text";
import { WINDOW_ID } from "../schemas/window-id";
import { systemNote } from "../model-text/notes/system-note";
import { sessionToolFs } from "../lib/tool-fs";
import { truncateMiddle } from "../lib/truncate-buffer";
import { writtenOnceRoom } from "../lib/records/record-writer";
import { roomToSave } from "../lib/room-wait";
import { joinedOutput } from "../lib/shell-output-spill";
import { RelativePathSchema } from "../schemas/paths";
import {
  RepoInstructionsSchema,
  repoInstructionsToDeliver,
} from "../lib/repo-instructions";
import { repoInstructionsNote } from "../model-text/notes/repo-instructions-model-text";
import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { skillInstructions } from "./load-skill";
import { workDir, writeOwnWorkFile } from "../lib/work-dir";
import {
  interruptedByUser,
  interruptibleWait,
  MESSAGE_GRACE_MS,
  MIN_YIELD_MS,
  type WaitInterrupt,
} from "../lib/wait-interrupts";
import { awakeMs } from "../lib/awake-clock";
import { appWaitsSince } from "../lib/apps/app-pace";
import { dropsBetween } from "../lib/connection-drops";
import { type Workspace } from "../lib/workspace";

/**
 * The longest failure sent to the model as an error. Claude Code cuts the
 * middle out of an error past about 10,000 characters and leaves ordinary
 * text whole, so a longer one goes as text, its exit code on the first line.
 */
const MAX_ERROR_LENGTH = 10_000;

/**
 * Long enough that a build, an install or a loop over a few dozen things ends
 * inside the call that started it, where a shorter wait hands back a process id
 * that costs a second call to wait out.
 */
const DEFAULT_YIELD_MS = ms("2 minutes");
/**
 * Beyond this, holding a tool call open is worse than polling. Chosen to still
 * cover a cold dependency install inline, the longest thing a foreground call
 * routinely does.
 */
const MAX_YIELD_MS = ms("10 minutes");
/**
 * The tool-call machine cancels a call that outlives its own timeout, which
 * would abort the run before this tool can promote it. That timeout is derived
 * from `yieldMs` plus this slack so promotion always wins the race.
 */
const YIELD_TIMEOUT_SLACK_MS = ms("30 seconds");

function bashToolCallTimeoutMs(yieldMs: number) {
  return clampYieldMs(yieldMs) + YIELD_TIMEOUT_SLACK_MS;
}

function clampYieldMs(yieldMs: number) {
  return Math.min(MAX_YIELD_MS, Math.max(MIN_YIELD_MS, yieldMs));
}

function formatBytes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Resolves with the run's outcome, with `"still-running"` once `yieldMs` has
 * passed, or with `"interrupted"` when `interrupt` fires first. The run is
 * never cancelled here: a command that outlives its yield window is promoted
 * rather than killed, because the work it has already done is worth more than
 * a tidy tool result.
 */
function raceYield<T>(
  promise: Promise<T>,
  yieldMs: number,
): Promise<"still-running" | T>;
function raceYield<T>(
  promise: Promise<T>,
  yieldMs: number,
  interrupt: AbortSignal,
): Promise<"interrupted" | "still-running" | T>;
async function raceYield<T>(
  promise: Promise<T>,
  yieldMs: number,
  interrupt?: AbortSignal,
): Promise<"interrupted" | "still-running" | T> {
  let timer: NodeJS.Timeout | undefined;
  let onInterrupt: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<"still-running">((resolve) => {
        timer = setTimeout(() => {
          resolve("still-running");
        }, yieldMs);
      }),
      new Promise<"interrupted">((resolve) => {
        onInterrupt = () => {
          resolve("interrupted");
        };
        if (interrupt?.aborted) {
          onInterrupt();
        }
        interrupt?.addEventListener("abort", onInterrupt, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onInterrupt) {
      interrupt?.removeEventListener("abort", onInterrupt);
    }
  }
}

/** The longest a trailing `&` waits for its command to start a program. */
const AMPERSAND_START_MS = 1000;
/**
 * How long a started program gets to fail on the spot (a missing script, a
 * port in use) before the call returns, so that failure is answered here.
 */
const AMPERSAND_SETTLE_MS = 300;

/** What a call using `&` other than at its very end is told. Nothing ran. */
const AMPERSAND_REFUSAL = `Nothing ran: \`&\` sends a command to the background only at the very end of a call, as in \`pnpm dev &\` or \`cd app && pnpm dev &\`. Start each background command in a call of its own ending in \`&\`, then run the rest; \`${JOBS_COMMAND.name} -l\` lists them and \`wait\` waits for them.`;

/**
 * Resolves with the run's outcome if it ends soon after starting, and with
 * `"still-running"` once its first program has had a moment, or the shell
 * has run that long without starting one.
 */
async function startedOrDone(handle: BackgroundRunHandle) {
  const done = new AbortController();
  const after = (delay: number) =>
    setTimeoutPromise(delay, "still-running" as const, {
      signal: done.signal,
    }).catch(() => "still-running" as const);
  try {
    return await Promise.race([
      handle.completion,
      handle.started.then(() => after(AMPERSAND_SETTLE_MS)),
      after(AMPERSAND_START_MS),
    ]);
  } finally {
    done.abort();
  }
}

const bashOutputSchema = z.object({
  /**
   * A call with `admin`: `asked` once its card is up, whose answer reaches
   * the agent as a note, or `refused`, with why in `output`.
   */
  admin: z.enum(["asked", "refused"]).optional(),
  /**
   * The apps whose guides the call's `app` commands handed the model whole,
   * each with a digest of the guide as it was (`guide-hand-off.ts`).
   */
  appGuides: z.array(AppGuideHandOffSchema).optional(),
  /** Set when a trailing `&` sent the command to the background. */
  backgrounded: z.boolean().optional(),
  /**
   * The `agent-browser` skill's instructions, set on the first result in the
   * model's view of the session that ran the command.
   */
  browserSkill: BrowserSkillSchema.optional(),
  command: z.string(),
  commands: z.array(z.string()),
  durationMs: z.number().default(0),
  /**
   * The disks the chat writes to, named beside a call that exited non-zero
   * when one was nearly full or its output said a disk was full.
   */
  diskSpace: z.array(DiskSpaceSchema).optional(),
  /**
   * When this computer had no network connection while a call that exited
   * non-zero ran, so the failure reads as the connection's.
   */
  connectionDrops: z.array(ConnectionDropSchema).optional(),
  /** The app calls that waited before they were sent while the command ran. */
  appWaits: z.array(AppWaitSchema).optional(),
  /** Absent when the command was still running when the call returned. */
  exitCode: z.number().optional(),
  /** The cards the call's commands raised for the person to answer, by their ids. */
  asks: z.array(z.string()).optional(),
  /** The tasks the call's `task` commands handed work to, when any did. */
  handOffs: z.array(HandOffSchema).optional(),
  /** The messages the call's commands sent to other chats, when any did. */
  chatMessagesSent: z.array(ChatMessageSentSchema).optional(),
  /**
   * What answered each command the shell ran, and under which sandbox; for
   * the session log, never the model. A promoted command's is what it had
   * run when the call returned.
   */
  ran: z.array(CommandRunSchema).optional(),
  /**
   * The start and end of what a call that exited non-zero wrote to stderr,
   * whatever wrote it; for the session log, never the model, which reads `output`.
   */
  stderr: z.string().optional(),
  /**
   * Refusals the app's rules gave the call's commands that its output does
   * not show, as after `2>/dev/null` or a pipe.
   */
  unshownRefusals: z.array(z.string()).optional(),
  /**
   * The call's other commands that failed where its output does not show
   * their error, and how many more failed past those.
   */
  hiddenErrors: z
    .object({ failed: z.array(HiddenErrorSchema), more: z.number().int() })
    .optional(),
  /**
   * What the call's apps sent besides the data they answered with, where its
   * output does not show it: files saved here, words beside a structured
   * result, and a guide the model had not read.
   */
  appBesides: z.array(z.string()).optional(),
  /**
   * The call's agent-browser commands that failed where its output does not
   * show their error, and how many more failed past those.
   */
  browserFailures: z
    .object({
      failed: z.array(BrowserFailureSchema),
      more: z.number().int(),
    })
    .optional(),
  /** The instructions of a repository the call worked in, where it is the first to. */
  repoInstructions: RepoInstructionsSchema.optional(),
  /**
   * What the call's agent-browser commands had to say past their own output,
   * where the call's output does not show it: who else used a tab, a popup a
   * page opened, a check only the user can complete.
   */
  browserNews: z.array(z.string()).optional(),
  /**
   * The background processes the session left running that ended on their
   * own since it was last told, one line each.
   */
  jobsEnded: z.array(z.string()).optional(),
  /**
   * Downloads the session's pages started, or finished, since it was last
   * told, one line each: a call that never drove the browser still hears of
   * them.
   */
  pageDownloads: z.array(z.string()).optional(),
  /**
   * The page after the call's agent-browser commands changed it, when
   * nothing in the call read it afterwards.
   */
  pageAfter: PageAfterSchema.optional(),
  /**
   * How long pages went on loading after the commands that changed them, in
   * this call and in any that moved to the background before it; for the
   * session log, never the model.
   */
  pageLoads: z.array(PageLoadSchema).optional(),
  /**
   * Where the tab the call's agent-browser commands last put a page in
   * stands in the user's window when the call ended, and whether they see it.
   */
  tabPlace: TabPlaceSchema.optional(),
  /**
   * The last screenshot the call's agent-browser commands took, shown to a
   * model that takes images as part of the result.
   */
  screenshot: BrowserScreenshotSchema.optional(),
  /** The picture of the user's window the call's commands last took, blanked where the chat may not read. */
  windowPicture: BrowserScreenshotSchema.optional(),
  /** Set when the command was promoted; holds its bounded process log. */
  logFilePath: RelativePathSchema.optional(),
  logOmittedBytes: z.number().optional(),
  logWriteError: z.string().optional(),
  /**
   * Set when a message arriving mid-call, rather than `yieldMs`, moved the
   * command to the background: who wrote it.
   */
  movedForMessageFrom: z.enum(["other", "user"]).optional(),
  /** Output dropped because a promoted command outpaced the pending buffer. */
  omittedBytes: z.number().default(0),
  output: z.string(),
  /** The real pids of what a promoted command was running when it moved. */
  pids: z.array(z.number()).optional(),
  /** Set when the command outlived `yieldMs` and is still running. */
  processId: z.string().optional(),
  spillFilePath: RelativePathSchema.optional(),
  /**
   * Set where the shell wrote the output to `spillFilePath` itself, it being
   * too large to send whole: the counts of the whole output, of which
   * `output` is the head and tail.
   */
  spilled: z
    .object({
      keptHeadBytes: z.number(),
      keptTailBytes: z.number(),
      omittedLines: z.number(),
      totalBytes: z.number(),
      totalLines: z.number(),
    })
    .optional(),
});

/** Starts a look at the folders a chat's programs write in. */
async function watchChatFolders(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
  command: string,
) {
  return watchCall({
    command,
    filesFolder: filesFolderPath(),
    home: os.homedir(),
    isWorkFolderShared: isOtherSessionWorking(workspace, chatId, sessionId),
    projectFolder: await filedProjectFolder(chatId),
    workFolder: workDir(chatId),
  });
}

/**
 * Puts a command the agent marked `admin` on a card for the person, or says
 * why it can't go up. Nothing runs here: the person's yes runs it on this
 * computer, behind the system's own prompt (`drive-asks.ts`).
 */
async function askToRunAsAdmin({
  chatId,
  command,
  partId,
  reason,
  sessionId,
  signal,
}: {
  chatId: ChatId;
  command: string;
  partId: StoreId.Part;
  reason: string | undefined;
  sessionId: StoreId.Session;
  signal: AbortSignal;
}): Promise<z.output<typeof bashOutputSchema>> {
  const result = (
    admin: "asked" | "refused",
    output: string,
    asks?: string[],
  ) => ({
    admin,
    ...(asks && { asks }),
    command,
    commands: [],
    durationMs: 0,
    omittedBytes: 0,
    output,
  });
  const refusal =
    chatId === WINDOW_ID
      ? ADMIN_NO_CARD
      : !canRunAsAdmin()
        ? ADMIN_UNAVAILABLE
        : /(?:^|[\s;&|(`])sudo(?:\s|$)/u.test(command)
          ? ADMIN_NO_SUDO
          : reason === undefined
            ? ADMIN_NEEDS_REASON
            : command.length > ADMIN_COMMAND_MAX_CHARS
              ? adminTooLong(command.length, ADMIN_COMMAND_MAX_CHARS)
              : (await adminRefusedSinceTyped(chatId, command))
                ? ADMIN_REFUSED_AGAIN
                : undefined;
  if (refusal !== undefined) {
    return result("refused", refusal);
  }
  const askId = await recordAsk(
    { chatId, partId, ...(reason && { reason }), sessionId, signal },
    "admin",
    command,
  );
  return result("asked", "", [askId]);
}

const bashCapability = defineCapability({
  input: z.object({
    admin: z.boolean().optional().meta({
      description:
        "Run the command as an administrator, outside the sandbox: only for a change only an administrator can make (the time zone, a system setting, installing for every user). The user sees the exact command on a card, allows it, then answers the system's own password prompt. Your turn ends with the call, and their answer wakes you. Never put sudo in the command or ask for a password.",
    }),
    command: z.string().meta({ description: "The bash command to run" }),
    yieldMs: z
      .number()
      .optional()
      .default(DEFAULT_YIELD_MS)
      .meta({
        description: [
          "How long to wait for the command before the call returns.",
          "A command that finishes sooner returns its output as usual; one that",
          "does not is NOT killed -- it keeps running and you get a process id",
          `to follow with the \`${FG_COMMAND.name}\` command.`,
          `Default ${DEFAULT_YIELD_MS}; range ${MIN_YIELD_MS}-${MAX_YIELD_MS}.`,
          "Leave it unset for ordinary commands. Raise it to cover a command",
          "you know runs longer than the default. Start a server or watcher",
          "with a trailing `&`, which returns its id at once.",
        ].join(" "),
      }),
    reason: z.string().trim().max(300).optional().meta({
      description:
        "With `admin`, one line to the user saying what the command changes, shown on the card: 'Changes the time zone to Eastern Time.'",
    }),
  }),
  name: "shell.run",
  summary: "Runs a bash command in the chat's shell.",
  surfaces: {
    tool: {
      description: () => createBashDescription(),
      async execute(
        { input, messageId, model, partId, sessionId, signal, chatId },
        services,
      ) {
        if (input.admin === true) {
          return ok(
            await askToRunAsAdmin({
              chatId,
              command: input.command,
              partId,
              reason: input.reason?.trim() || undefined,
              sessionId,
              signal,
            }),
          );
        }
        const ampersand = ampersandUse(input.command);
        if (ampersand === "refused") {
          return ok({
            command: input.command,
            commands: [],
            durationMs: 0,
            exitCode: 2,
            omittedBytes: 0,
            output: AMPERSAND_REFUSAL,
          });
        }
        // A message for the session is heard at the agent's next step, which a
        // foreground command would hold back for the rest of its window. It never
        // ends the command: the command moves to the background and keeps
        // running, and the call returns so the message is heard now. Listened for
        // from here, so one that comes while the command is being set up counts.
        using interrupt = interruptibleWait(sessionId);
        const folders = await folderReach(chatId);
        const yieldMs = clampYieldMs(input.yieldMs);
        const watch = await watchChatFolders(
          services.workspace,
          chatId,
          sessionId,
          input.command,
        );
        // What the call touched goes on record once it is over, which for one
        // moved to the background is when its process ends.
        const settleFacts = async (output = "") => {
          const touched = await fileTouches(watch, {
            command: input.command,
            output,
          }).catch(() => ({}));
          settleStepFacts(partId, touched);
        };
        const startedAt = performance.now();
        // The awake clock reads the wall clock, so the duration the result
        // reports starts from it.
        const startedOnClock = Date.now();
        // The chat's own commands are its conversation's: a task of the chat's
        // runs in the same folder with a task's shell.
        const role = sessionRole(chatId, sessionId) ?? "task";
        const bash = await createBashEnv({
          folders,
          callPartId: partId,
          loadedSkillDir: await lastLoadedSkillDir({ chatId, sessionId }),
          role,
          // `fg` waits inside this call, so what is left of the window is its
          // ceiling. Measured from here rather than from the race below, which only
          // makes it return sooner than it strictly has to.
          remainingYieldMs: () => yieldMs - (performance.now() - startedAt),
          services,
          sessionId,
          chatId,
          model: model.canonicalId,
        });
        openStepFacts({
          chatId,
          messageId,
          sessionId,
          step: partId,
        });
        // Interpreter metadata, only available once the run finishes. A promoted
        // command reports none, which is what the empty default stands for.
        let commands: string[] = [];
        const browserFollowUp = new BrowserFollowUp();
        const handOffs: HandOff[] = [];
        const chatMessagesSent: ChatMessageSent[] = [];
        // The result holds the messages sent before it, and the call's facts
        // those sent after the command moved to the background.
        let hasMoved = false;
        const onChatMessageSent = (message: ChatMessageSent) => {
          if (hasMoved) {
            recordStepMessageSent(partId, message);
          } else {
            chatMessagesSent.push(message);
          }
        };
        /** For a call whose output is never written: one that ends in an error, or was stopped. */
        const keepMessagesInFacts = () => {
          for (const sent of chatMessagesSent) {
            recordStepMessageSent(partId, sent);
          }
        };
        const endInError = async (message: string) => {
          keepMessagesInFacts();
          await settleFacts();
          return executeError(message);
        };
        const asks: string[] = [];
        const appGuides: RecordedAppGuide[] = [];
        const appBesides: string[] = [];
        const commandRuns = new CommandRuns();
        const told = new Set<string>();
        /**
         * What failed in the call where `printed`, all it printed, does not
         * show it. Each is said once, in the call's result or, for what fails
         * after the command moved to the background, at the end of the
         * process's output.
         */
        const takeFailures = (printed: string) => {
          const rows = commandRuns.rows();
          const unshownRefusals = [
            ...new Set(rows.flatMap((row) => row.refused ?? [])),
          ].filter(
            (refusal) => !told.has(refusal) && !printed.includes(refusal),
          );
          for (const refusal of unshownRefusals) {
            told.add(refusal);
          }
          const hidden = hiddenErrors(rows, printed, told);
          const browserFailures = browserFollowUp.takeFailures(printed);
          return {
            ...(unshownRefusals.length > 0 ? { unshownRefusals } : {}),
            ...(hidden.failed.length > 0 ? { hiddenErrors: hidden } : {}),
            ...(browserFailures.failed.length > 0 ? { browserFailures } : {}),
          };
        };
        /** What its agent-browser commands had to say that `shown`, its output as the model reads it, does not show. */
        const takeNews = (shown: string) => {
          const browserNews = browserFollowUp.takeNews(shown);
          return browserNews.length > 0 ? { browserNews } : {};
        };
        const pageLoads = () => {
          const loads = takePageLoads(sessionId);
          return loads.length > 0 ? { pageLoads: loads } : {};
        };
        const windowPictures: WindowPictures = {};
        let stderr = "";
        const ran = () => {
          const rows = commandRuns.rows();
          return rows.length > 0 ? { ran: rows } : {};
        };

        // Where output too long to show whole is kept. The shell writes it
        // there itself where it is too large to send (`spillLargeOutput`).
        const toolOutputFile = RelativePathSchema.parse(
          path.posix.join(CHAT_FOLDER_NAMES.toolOutput, `${partId}.log`),
        );
        const spillTo = absolutePathJoin(workDir(chatId), toolOutputFile);

        const handle = startBackgroundRun({
          callerSignal: signal,
          command: input.command,
          explanation: input.explanation,
          linesAfter: (output, live) =>
            unshownLines({
              ...takeFailures(`${shellSpelledOutput(live)}\n${output}`),
              ...takeNews(truncateMiddle(output).content),
            }),
          run: async ({ signal: runSignal }) => {
            try {
              const result = await withCommandRuns(commandRuns, () =>
                withHandOffs(handOffs, () =>
                  withChatMessagesSent(onChatMessageSent, () =>
                    withRaisedAsks(asks, () =>
                      withAppGuideHandOffs(appGuides, () =>
                        withAppBesides(appBesides, () =>
                          withBrowserFollowUp(browserFollowUp, () =>
                            withWindowPictures(windowPictures, () =>
                              bash.exec(input.command, {
                                joinOutput: true,
                                signal: runSignal,
                                spillTo,
                              }),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              );
              commands = Array.isArray(result.metadata?.commands)
                ? result.metadata.commands.filter(
                    (command): command is string => typeof command === "string",
                  )
                : [];
              stderr = keptStderr(
                `${result.joinedStderr ?? ""}${result.stderr}`,
              );
              return {
                exitCode: result.exitCode,
                output: result.spilled ? result.stdout : joinedOutput(result),
                ...(result.spilled && {
                  spilled: result.spilled,
                  spillFile: { absolute: spillTo, path: toolOutputFile },
                }),
              };
            } catch (error) {
              if (runSignal.aborted) {
                throw error;
              }
              // just-bash surfaces some filesystem failures (e.g. a redirect into a
              // read-only mount) as thrown errors instead of exit codes. Report them
              // like a failed command so the agent adjusts its command instead of
              // treating the tool itself as broken.
              const output =
                error instanceof Error ? error.message : String(error);
              stderr = keptStderr(output);
              return { exitCode: 1, output };
            }
          },
        });

        const promotedResult = (
          info: BackgroundProcessInfo,
          movedForMessageFrom?: WaitInterrupt["from"],
        ) => {
          hasMoved = true;
          const { omittedBytes, text } = handle.buffer.drain();
          // What the command collected before it moved: a card it raised
          // ends the turn, a hand-off counts, as for a call that finished.
          const unshown = {
            ...takeFailures(shellSpelledOutput(text)),
            ...takeNews(truncateMiddle(text).content),
          };
          void handle.completion.then(
            () => settleFacts(text),
            () => settleFacts(text),
          );
          return ok({
            ...(ampersand === "trailing" ? { backgrounded: true } : {}),
            ...(asks.length > 0 ? { asks: [...asks] } : {}),
            ...unshown,
            command: input.command,
            commands: [],
            durationMs: awakeMs(startedOnClock, Date.now()),
            ...(handOffs.length > 0 ? { handOffs: [...handOffs] } : {}),
            ...(chatMessagesSent.length > 0
              ? { chatMessagesSent: [...chatMessagesSent] }
              : {}),
            logFilePath: info.logFilePath,
            logOmittedBytes: info.logOmittedBytes,
            ...(info.logWriteError
              ? { logWriteError: info.logWriteError }
              : {}),
            ...(movedForMessageFrom ? { movedForMessageFrom } : {}),
            omittedBytes,
            output: text,
            pids: info.pids,
            processId: info.id,
            ...ran(),
          });
        };

        // A trailing `&` asks for the background now: the call returns once the
        // command has started its program, or failed before it could.
        if (ampersand === "trailing") {
          const early = await startedOrDone(handle);
          if (early === "still-running") {
            const promoted = promoteBackgroundProcess({
              handle,
              sessionId,
              chatId,
            });
            if ("error" in promoted) {
              handle.abort();
              return await endInError(promoted.error);
            }
            return promotedResult(promoted.info);
          }
        }

        let outcome = await raceYield(
          handle.completion,
          yieldMs,
          interrupt.signal,
        );
        if (outcome === "interrupted") {
          const windowLeftMs = () =>
            Math.max(0, yieldMs - (performance.now() - startedAt));
          outcome = await raceYield(
            handle.completion,
            Math.min(MESSAGE_GRACE_MS, windowLeftMs()),
          );
          if (outcome === "still-running") {
            const promoted = promoteBackgroundProcess({
              handle,
              sessionId,
              chatId,
            });
            if ("info" in promoted) {
              return promotedResult(
                promoted.info,
                interruptedByUser(interrupt.signal) ? "user" : "other",
              );
            }
            // One that cannot move to the background (the cap, a closing
            // session) stays in the foreground for the rest of its window, as if
            // no message had come.
            outcome = await raceYield(handle.completion, windowLeftMs());
          }
        }
        const durationMs = awakeMs(startedOnClock, Date.now());
        if (outcome !== "still-running") {
          // What its programs left running in their groups is still the agent's.
          rememberForegroundPrograms(sessionId, handle);
        }

        if (outcome === "still-running") {
          const promoted = promoteBackgroundProcess({
            handle,
            sessionId,
            chatId,
          });
          if ("error" in promoted) {
            handle.abort();
            return await endInError(promoted.error);
          }
          return promotedResult(promoted.info);
        }

        if ("errorMessage" in outcome) {
          return await endInError(
            outcome.errorMessage ||
              "The command was stopped before it finished.",
          );
        }

        if (signal.aborted) {
          keepMessagesInFacts();
        }
        await settleFacts(outcome.output);

        // What the model reads of a snapshot the call printed whole has its
        // closed selects folded, as the snapshot a call ends with does. Output
        // the shell spilled is already in its file, as it was printed, and is
        // cut to what the model reads.
        const { spilled } = outcome;
        const output = spilled
          ? outcome.output
          : browserFollowUp.foldOwnSnapshots(outcome.output);
        const { content: shownOutput, truncated } = spilled
          ? { content: output, truncated: true }
          : truncateMiddle(output);

        let spillFilePath: undefined | z.output<typeof RelativePathSchema>;
        if (spilled) {
          spillFilePath = toolOutputFile;
        } else if (truncated) {
          spillFilePath = toolOutputFile;
          // The command has run, so a full disk is waited out: failing the
          // call over this would have the agent run it again.
          await writtenOnceRoom(
            () => writeOwnWorkFile(spillTo, output, { signal }),
            (error) => roomToSave(chatId, sessionId, error),
          );
        }

        const failures = takeFailures(outcome.output);
        const [pageAfter, tabPlace] = await Promise.all([
          browserFollowUp.take(signal, shownOutput),
          browserFollowUp.takePlace(signal),
        ]);
        const screenshotPath = browserFollowUp.takeScreenshot();
        const screenshot =
          screenshotPath !== undefined && model.features.includes("inputImage")
            ? await browserScreenshot({
                files: await sessionToolFs({
                  chatId,
                  partId,
                  sessionId,
                  signal,
                }),
                hostPath: screenshotPath,
                signal,
              })
            : undefined;
        const windowPicture =
          windowPictures.last === undefined
            ? undefined
            : await imagePreview(windowPictures.last, signal);
        const news = takeNews(shownOutput);
        const browserSkill =
          commands.includes(AGENT_BROWSER_COMMAND.name) ||
          browserFollowUp.scripted
            ? await browserSkillToDeliver({
                failed: outcome.exitCode !== 0,
                wanted: browserFollowUp.wantsGuide,
                sessionId,
                chatId,
                model: model.canonicalId,
              })
            : undefined;
        const repoInstructions = await repoInstructionsToDeliver({
          call: { chatId, messageId, model, partId, sessionId },
          paths: commandRuns.usedPaths(),
          output: shownOutput,
        });
        const guidesShown = appGuidesShown(appGuides, outcome.output);
        const jobsEnded = endedJobsOf(sessionId);
        const pageDownloads =
          pageDownloadsNote({ sessionId })?.trimEnd().split("\n") ?? [];
        const diskSpace =
          outcome.exitCode === 0
            ? []
            : await disksAfterFailure(chatId, outcome.output);
        const connectionDrops =
          outcome.exitCode === 0
            ? []
            : dropsBetween(startedOnClock, Date.now());
        const appWaits = appWaitsSince(sessionId, startedOnClock);
        const unshownBesides = [...new Set(appBesides)].filter(
          (line) => !outcome.output.includes(line),
        );

        return ok({
          ...(guidesShown.length > 0 ? { appGuides: guidesShown } : {}),
          ...failures,
          ...news,
          ...(browserSkill ? { browserSkill } : {}),
          command: input.command,
          commands,
          ...(diskSpace.length > 0 ? { diskSpace } : {}),
          ...(connectionDrops.length > 0 ? { connectionDrops } : {}),
          ...(appWaits.length > 0 ? { appWaits } : {}),
          ...(unshownBesides.length > 0 ? { appBesides: unshownBesides } : {}),
          durationMs,
          exitCode: outcome.exitCode,
          ...(handOffs.length > 0 ? { handOffs } : {}),
          ...(chatMessagesSent.length > 0 ? { chatMessagesSent } : {}),
          ...(asks.length > 0 ? { asks } : {}),
          ...(jobsEnded.length > 0 ? { jobsEnded } : {}),
          omittedBytes: 0,
          ...(pageDownloads.length > 0 ? { pageDownloads } : {}),
          output,
          ...(pageAfter ? { pageAfter } : {}),
          ...pageLoads(),
          ...ran(),
          ...(outcome.exitCode !== 0 && stderr ? { stderr } : {}),
          ...(repoInstructions ? { repoInstructions } : {}),
          ...(screenshot ? { screenshot } : {}),
          spillFilePath,
          ...(spilled ? { spilled } : {}),
          ...(tabPlace ? { tabPlace } : {}),
          ...(windowPicture ? { windowPicture } : {}),
        });
      },
      readOnly: false,
      timeoutMs: ({ input }) => bashToolCallTimeoutMs(input.yieldMs),
      toModelOutput: ({ output }) => {
        // What the card's answer brings arrives as a note, so this stays as
        // it was when the call returned.
        if (output.admin === "asked") {
          return { type: "text", value: ADMIN_ASKED };
        }
        if (output.admin === "refused") {
          return { type: "error-text", value: output.output };
        }
        const text = bashOutputText(output);
        const images = [
          {
            image: output.screenshot,
            lead: `The screenshot the call took, as \`${TOOL_NAMES.readFile}\` would show it`,
          },
          {
            image: output.windowPicture,
            lead: "The user's window, as it looked when the call ran",
          },
        ].flatMap(({ image, lead }) => (image ? [{ image, lead }] : []));
        if (images.length === 0 || text.type === "error-text") {
          return text;
        }
        return {
          type: "content",
          value: images.flatMap(({ image, lead }, index) => [
            {
              text: `${index === 0 ? `${text.value}\n\n` : ""}${lead}${describeImageSize(image)}:`,
              type: "text" as const,
            },
            {
              data: { data: image.base64Data, type: "data" as const },
              mediaType: image.mimeType,
              type: "file" as const,
            },
          ]),
        };
      },
      name: "bash",
      output: bashOutputSchema,
    },
  },
});

export const BashTool = modelTool(bashCapability);

/**
 * The lines for what the session left running that ended on its own and it
 * has not been told of, each marked told as it is read: a turn that goes on
 * working hears of a crashed server at its next call, not as the turn ends.
 */
function endedJobsOf(sessionId: StoreId.Session): string[] {
  const ended = unreportedBackgroundProcesses(sessionId);
  markBackgroundProcessesReported(
    sessionId,
    ended.map((process) => process.id),
  );
  return ended.map((process) => jobEndedLine(jobEventOf(process)));
}

/** The call's result as text: its output, and what the browser attached. */
function bashOutputText(output: z.output<typeof bashOutputSchema>): {
  type: "error-text" | "text";
  value: string;
} {
  {
    const {
      content,
      keptHeadBytes,
      keptTailBytes,
      omittedLines,
      totalBytes,
      totalLines,
      truncated,
    } = output.spilled
      ? { content: output.output, truncated: true, ...output.spilled }
      : truncateMiddle(output.output);

    const displayOutput = truncated ? content : output.output;

    let truncationNotice = "";
    if (truncated) {
      const headKB = formatBytes(keptHeadBytes);
      const tailKB = formatBytes(keptTailBytes);
      const stats =
        `showing first ${headKB} and last ${tailKB} of ${formatBytes(totalBytes)}` +
        ` (${totalLines} lines total, ${omittedLines} omitted)`;
      // Not "full": a native binary's output reaches this bounded by the shim's
      // stream collector, which keeps a head and a tail and marks the gap. The
      // file is longer than what is shown and says where it was cut.
      const spillLine = output.spillFilePath
        ? `\nOutput saved to: ${output.spillFilePath}`
        : "";
      truncationNotice = `[Output truncated: ${stats}.${spillLine}]\n`;
    }

    const durationLine = `Duration: ${ms(output.durationMs, { long: true })}`;

    if (output.processId) {
      const promotedSkippedBuilds = ignoredBuildsNote(displayOutput);
      const dropNotice =
        output.omittedBytes > 0
          ? `[${formatBytes(output.omittedBytes)} of earlier output was dropped: the command wrote faster than this call could hold, and this happened before the log file existed, so it is gone. A command started with a trailing \`&\` has its log from the start.]\n`
          : "";
      const logNotice = output.logWriteError
        ? `[The process log could not be written: ${output.logWriteError}]\n`
        : (output.logOmittedBytes ?? 0) > 0
          ? `[The bounded process log omitted ${formatBytes(output.logOmittedBytes ?? 0)}.]\n`
          : "";
      const after = ms(output.durationMs, { long: true });
      // A shell's own announcement of a job: its number, then its pids.
      const why = output.backgrounded
        ? `[${output.processId.replace("bg_", "")}] ${[output.processId, ...(output.pids ?? [])].join(" ")}`
        : output.movedForMessageFrom === "user"
          ? `The user sent you a message while this was running, so it moved to the background after ${after} for you to read the message. It was not stopped and is still running.`
          : output.movedForMessageFrom === "other"
            ? `A message arrived for you while this was running, so it moved to the background after ${after} for you to read the message. It was not stopped and is still running.`
            : `Still running after ${after}, so it moved to the background.`;
      return {
        type: "text",
        value: [
          why,
          ...(output.backgrounded
            ? []
            : [
                `Process id: ${output.processId}${output.pids?.length ? ` (pid ${output.pids.join(", ")})` : ""}`,
              ]),
          "",
          displayOutput
            ? `Live subprocess output so far:\n\n${(dropNotice + logNotice + truncationNotice + displayOutput).replace(/\n+$/, "")}`
            : "No output yet.",
          // Spread rather than defaulted to "", which would join into a stray
          // blank line. Keyed on the text alone: the interpreter only reports
          // which commands ran once it finishes, and this call returns before
          // that.
          ...(promotedSkippedBuilds ? [promotedSkippedBuilds] : []),
          ...unshownLines(output),
          systemNote`
            ${output.processId} is still running. Follow it with \`${FG_COMMAND.name} ${output.processId}\`, which prints what it has written since your last read and exits with its exit code once it finishes, and stop it with \`${KILL_COMMAND.name} ${output.processId}\`. \`${JOBS_COMMAND.name}\` lists everything still running. Its bounded process log is at ${output.logFilePath}.
            Do not start a second copy of a process that is already running. A process you leave running stays running after your turn ends, so kill anything the user does not need -- but leave a server running if they still want to reach it.
          `,
        ].join("\n"),
      };
    }

    const hasErrors = output.exitCode !== 0;
    const exitLine = `Exit code: ${output.exitCode ?? "unknown"}`;
    const failuresSection = [
      ...unshownLines(output),
      ...(output.jobsEnded ? ["", ...output.jobsEnded] : []),
      ...(output.pageDownloads ? ["", ...output.pageDownloads] : []),
      ...(output.diskSpace ? ["", ...output.diskSpace.map(diskSpaceLine)] : []),
      ...(output.connectionDrops
        ? ["", connectionDropLine(output.connectionDrops)]
        : []),
      ...(output.appBesides ? ["", ...appBesideLines(output.appBesides)] : []),
      ...(output.appWaits ? ["", ...appWaitLines(output.appWaits)] : []),
    ];
    // Ahead of the page, since whether the user sees it is what a reply
    // about it turns on.
    const pageAfterSection = [
      ...(output.tabPlace ? ["", tabPlaceText(output.tabPlace)] : []),
      ...(output.pageAfter ? ["", pageAfterText(output.pageAfter)] : []),
    ];
    const instructionsSection = [
      ...(output.repoInstructions
        ? [repoInstructionsNote(output.repoInstructions)]
        : []),
      ...(output.browserSkill
        ? ["", browserSkillText(output.browserSkill)]
        : []),
    ];

    // Say that the command printed nothing rather than leaving a gap where the
    // output would be. Silence otherwise reads as a swallowed result, and the
    // usual next move is to run something else to find out which it was.
    if (!hasErrors && !displayOutput) {
      return {
        type: "text",
        value: [
          exitLine,
          "",
          "The command produced no output on stdout or stderr.",
          ...failuresSection,
          "",
          durationLine,
          ...pageAfterSection,
          ...instructionsSection,
        ].join("\n"),
      };
    }

    const outputParts: string[] = [
      "Command output:",
      "",
      (truncationNotice + displayOutput).replace(/\n+$/, ""),
    ];

    const skippedBuilds = output.commands.includes("pnpm")
      ? ignoredBuildsNote(displayOutput)
      : undefined;
    if (skippedBuilds) {
      outputParts.push(skippedBuilds);
    }

    const value = [
      exitLine,
      "",
      ...outputParts,
      ...failuresSection,
      "",
      durationLine,
      ...pageAfterSection,
      ...instructionsSection,
    ].join("\n");
    return {
      type:
        hasErrors && value.length <= MAX_ERROR_LENGTH ? "error-text" : "text",
      value,
    };
  }
}

/**
 * What failed in a call, and what its agent-browser commands had to say, where
 * its output does not show it: beside the output of a call that finished or
 * moved to the background, and at the end of a background process's.
 */
function unshownLines({
  browserFailures,
  browserNews,
  hiddenErrors: hidden,
  unshownRefusals,
}: Pick<
  z.output<typeof bashOutputSchema>,
  "browserFailures" | "browserNews" | "hiddenErrors" | "unshownRefusals"
>): string[] {
  return [
    ...(unshownRefusals ? ["", UNSHOWN_REFUSALS_LEAD, ...unshownRefusals] : []),
    ...(hidden ? ["", ...hiddenErrorLines(hidden)] : []),
    ...(browserFailures
      ? [
          "",
          ...browserFailures.failed.map(
            ({ command, error }) => `\`${command}\` failed: ${error}`,
          ),
          ...(browserFailures.more > 0
            ? [`${browserFailures.more} more agent-browser commands failed.`]
            : []),
        ]
      : []),
    ...(browserNews ? ["", ...browserNews] : []),
  ];
}

/**
 * The skill's instructions after the command that brought them, led by a note
 * saying why they are here, so the model reads them as the skill it would
 * otherwise have loaded rather than as something the command printed. A
 * pointer (`earlier`) says where the guide went and how to see it again.
 */
function browserSkillText(skill: BrowserSkill) {
  if (skill.earlier) {
    return systemNote`
      You were given the \`${AGENT_BROWSER_COMMAND.name}\` guide earlier in this session, in turns no longer shown here. Keep working the way you were; \`${TOOL_NAMES.loadSkill}\` with \`${skill.name}\` shows it again if you need it.
    `.trim();
  }
  const truncation = skill.contentTruncated
    ? ` Only the beginning of the guide fits here. Run \`${AGENT_BROWSER_COMMAND.name} skills get core\` for the rest before relying on it.`
    : "";
  const references = `\`${AGENT_BROWSER_COMMAND.name} skills get core --full\` prints the references it links to.`;
  return [
    systemNote`
      The \`${AGENT_BROWSER_COMMAND.name}\` guide comes once a session, with the output below. Follow it for the rest of your browser work; there is no need to load it. ${references}${truncation}
    `.trim(),
    "",
    skillInstructions({
      content: skill.content,
      name: skill.name,
    }),
  ].join("\n");
}
