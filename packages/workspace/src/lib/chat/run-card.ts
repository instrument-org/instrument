import { createHash } from "node:crypto";
import path from "node:path";
import ms from "ms";

import { type RunFile } from "../../schemas/ask";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type StoreId } from "../../schemas/store-id";
import { lastLoadedSkillDir } from "../loaded-skill";
import { openOwnFileToRead } from "../own-file";
import { pageOfTab, tabsActedInBy } from "../tab-activity";
import { truncateMiddle } from "../truncate-buffer";
import { workDir, workFoldersRoot } from "../work-dir";
import { getWorkspaceConfig } from "../workspace-config";
import { hostPathOf } from "../workspace-fs-layout";
import { folderReach } from "./folder-reach";

/**
 * What a run card does on the computer that asked: reads the files in the
 * chat's work folder its command names when it goes up, and on Run checks
 * them again and runs the command in the chat's own shell, as the agent's
 * bash would.
 */

/** The longest command a run card carries, as a command run as an administrator. */
export const RUN_COMMAND_MAX_CHARS = 8000;

/** How long a run goes before it is stopped: the bash tool's longest wait. */
const RUN_LIMIT_MS = ms("10 minutes");

/** The most files a card keeps of the ones its command names. */
const MAX_FILES = 8;

/** A file past this is named on no card: hashing it would hold the card up. */
const MAX_FILE_BYTES = 16 * 1024 * 1024;

/** A file's text is kept for the card up to this. */
const MAX_TEXT_BYTES = 32 * 1024;

/** What a run keeps of what the command printed, head and tail each. */
const OUTPUT_KEPT_BYTES = 8 * 1024;

/**
 * The words of a command that could name a file: each word, unquoted, and
 * the value of a `--flag=value`. Not a shell parser: a word it misreads names
 * no file, and the run reads the file again either way.
 */
function commandWords(command: string): string[] {
  const words: string[] = [];
  for (const match of command.matchAll(
    /'([^']*)'|"((?:[^"\\]|\\.)*)"|([^\s;&|<>()`'"]+)/gu,
  )) {
    const word = match[1] ?? match[2]?.replaceAll(/\\(.)/gu, "$1") ?? match[3];
    if (word === undefined || word === "") {
      continue;
    }
    words.push(word);
    const value = /^--?[\w-]+=(.+)$/u.exec(word)?.[1];
    if (value !== undefined) {
      words.push(value);
    }
  }
  return words;
}

/** Where a word of the command leads in the work folder, or undefined when it leads out of it. */
function inWorkFolder(folder: string, word: string): string | undefined {
  const named = word.replace(/^\$\{?INSTRUMENT_WORK\}?(?=\/|$)/u, folder);
  if (named.startsWith("~") || named.includes("$")) {
    return undefined;
  }
  // The shell spells an absolute path as `/c/Users/...` on Windows.
  const absolute = named.startsWith("/")
    ? hostPathOf(named)
    : path.isAbsolute(named)
      ? named
      : path.join(folder, named);
  const relative = path.relative(folder, path.resolve(absolute));
  return relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
    ? undefined
    : path.join(folder, relative);
}

/** A file's bytes, read as the app reads its own files in the work folder; undefined when it is not one. */
async function readWorkFile(file: string): Promise<Buffer | undefined> {
  try {
    const handle = await openOwnFileToRead({ file, folder: workFoldersRoot() });
    try {
      if ((await handle.stat()).size > MAX_FILE_BYTES) {
        return undefined;
      }
      return await handle.readFile();
    } finally {
      await handle.close();
    }
    // oxlint-disable-next-line studio/no-read-error-as-missing -- nothing writes back: an unread file goes uncaptured, or refuses the run
  } catch {
    return undefined;
  }
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Text a card can show: small, and no NUL or broken UTF-8. */
function shownText(bytes: Buffer): string | undefined {
  if (bytes.length > MAX_TEXT_BYTES || bytes.includes(0)) {
    return undefined;
  }
  const text = bytes.toString("utf8");
  return Buffer.byteLength(text, "utf8") === bytes.length &&
    !text.includes("\uFFFD")
    ? text
    : undefined;
}

/**
 * The files in the chat's work folder `command` names, as they are now: a
 * script it runs, a list it reads. Nothing on the way may be a link, so a
 * card never shows a file from outside the folder the app read for it.
 */
export async function filesOfCommand(
  chatId: ChatId,
  command: string,
): Promise<RunFile[]> {
  const folder = workDir(chatId);
  const files: RunFile[] = [];
  for (const word of commandWords(command)) {
    const file = inWorkFolder(folder, word);
    if (file === undefined || files.some((one) => one.path === file)) {
      continue;
    }
    const bytes = await readWorkFile(file);
    if (bytes === undefined) {
      continue;
    }
    const text = shownText(bytes);
    files.push({
      path: file,
      sha256: sha256(bytes),
      size: bytes.length,
      ...(text !== undefined && { text }),
    });
    if (files.length === MAX_FILES) {
      break;
    }
  }
  return files;
}

/** The first of a card's files that changed or is gone since it went up. */
export async function changedFile(
  files: readonly RunFile[],
): Promise<string | undefined> {
  for (const file of files) {
    const bytes = await readWorkFile(file.path);
    if (bytes === undefined || sha256(bytes) !== file.sha256) {
      return file.path;
    }
  }
  return undefined;
}

/**
 * The page the chat's own session last drove, when it shows a
 * human-verification check now: its tab and host.
 */
export async function humanCheckShown(
  sessionId: StoreId.Session,
): Promise<{ host: string; tab: string } | undefined> {
  const { browser } = getWorkspaceConfig();
  for (const tab of tabsActedInBy(sessionId)) {
    const targetId = pageOfTab(tab);
    if (targetId === undefined || browser.humanCheck === undefined) {
      continue;
    }
    const check = await browser.humanCheck(targetId).catch(() => undefined);
    const page = check === undefined ? null : URL.parse(check.url);
    if (check?.reason === "challenge" && page !== null) {
      return { host: page.host, tab };
    }
  }
  return undefined;
}

/** Whether a command, or a file it names, drives the agent's browser. */
export function drivesBrowser(
  command: string,
  files: readonly RunFile[],
): boolean {
  const drives = /agent-browser|instrument\.browser\b/u;
  return (
    drives.test(command) ||
    files.some((file) => file.text !== undefined && drives.test(file.text))
  );
}

type Ran = Pick<
  SessionMessageDataPart.RunAnswerDataPart,
  "exitCode" | "message" | "output" | "result"
>;

/** What a run printed, head and tail kept. */
function kept(output: string): string {
  return truncateMiddle(output, {
    headBytes: OUTPUT_KEPT_BYTES,
    tailBytes: OUTPUT_KEPT_BYTES,
  }).content;
}

/**
 * Runs a card's command in the chat's own shell, as the chat's agent's bash
 * would: its folders and rules, the skill it loaded last, the work folder
 * to start in. `stop` stops it from the card; past {@link RUN_LIMIT_MS} it
 * is stopped too. Never throws: a failure is a run that says why.
 */
export async function runCardCommand({
  chatId,
  command,
  limitMs = RUN_LIMIT_MS,
  sessionId,
  stop,
}: {
  chatId: ChatId;
  command: string;
  limitMs?: number;
  sessionId: StoreId.Session;
  stop: AbortSignal;
}): Promise<Ran> {
  const limit = AbortSignal.timeout(limitMs);
  const signal = AbortSignal.any([stop, limit]);
  const ended = (): Ran["result"] =>
    stop.aborted ? "stopped" : limit.aborted ? "timed-out" : "ran";
  let bash: Awaited<
    ReturnType<typeof import("../create-bash-env").createBashEnv>
  >;
  try {
    // Loaded here: the shell's commands reach the asks this module serves.
    const { createBashEnv } = await import("../create-bash-env");
    bash = await createBashEnv({
      chatId,
      folders: await folderReach(chatId),
      loadedSkillDir: await lastLoadedSkillDir({ chatId, sessionId }),
      role: "chat",
      sessionId,
    });
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : String(error),
      result: "failed",
    };
  }
  try {
    const result = await bash.exec(command, { signal });
    return {
      exitCode: result.exitCode,
      output: kept([result.stdout, result.stderr].filter(Boolean).join("\n")),
      result: ended(),
    };
  } catch (error) {
    if (signal.aborted) {
      return { result: ended() };
    }
    // just-bash throws for some filesystem failures instead of exiting
    // non-zero, as the bash tool reports them.
    return {
      exitCode: 1,
      output: kept(error instanceof Error ? error.message : String(error)),
      result: "ran",
    };
  }
}
