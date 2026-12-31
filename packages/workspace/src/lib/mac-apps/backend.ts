import { execFile } from "node:child_process";
import os from "node:os";

import { type ComputerBackend } from "../computer-settings/backend";
import * as callList from "./call-list";
import * as mailAttachments from "./mail-attachments";
import type * as mailSource from "./mail-source";
import * as messagesHistory from "./messages-history";
import * as safariLibrary from "./safari-library";
import * as voiceMemosLibrary from "./voice-memos-library";

/** What one run of the helper or of a script answered. */
export interface RunResult {
  exitCode: number;
  stderr: string;
  stdout: string;
  /** Stopped for taking too long, so what it started may still go through. */
  timedOut?: true;
}

/** The languages `osascript` runs a script in, by its own names for them. */
export type ScriptLanguage = "AppleScript" | "JavaScript";

/**
 * What the Mac apps' tools run on: the Swift helper's JSON commands, for
 * Calendar, Reminders and Contacts, and the app's own AppleScript, for Mail,
 * Notes and Messages. A test or an eval hands the server one of its own.
 */
export interface MacAppBackend {
  /** The Mac's call list, which Phone's tools read directly. */
  callHistoryDatabase: string;
  /** The reads of that list, taken from here as Messages' are. */
  callList: typeof callList;
  /** What the computer settings' tools run on, given only to their server. */
  computer?: ComputerBackend;
  /** One helper command, or undefined in a build without the helper. */
  helper?: (args: string[], signal?: AbortSignal) => Promise<RunResult>;
  /**
   * What Mail's tools do with the files Mail saves. They need Node's
   * built-ins, and the client bundle reaches the tools' definitions, so the
   * tools take them from here.
   */
  mailAttachments: typeof mailAttachments;
  /**
   * The reader of a message's source, loaded when a message needs it: its HTML
   * parser stays out of what the app loads to start (`check-startup-bundle.ts`).
   */
  mailSource: () => Promise<typeof mailSource>;
  /** Messages' history database, which Messages' tools read directly. */
  messagesDatabase: string;
  /**
   * The reads of that database. They need Node's built-ins, and the client
   * bundle reaches the tools' definitions, so the tools take them from here.
   */
  messagesHistory: typeof messagesHistory;
  /** The reads of Safari's bookmarks and history, taken from here as Messages' are. */
  safari: typeof safariLibrary;
  /** The folder Safari keeps them in. */
  safariFolder: string;
  /**
   * One of the app's scripts, with the values it reads as `on run argv`, or
   * as `run(argv)` in JavaScript. AppleScript where no language is named.
   */
  script: (
    script: string,
    values: string[],
    signal?: AbortSignal,
    language?: ScriptLanguage,
  ) => Promise<RunResult>;
  /** The reads of Voice Memos' library, taken from here as Messages' are. */
  voiceMemos: typeof voiceMemosLibrary;
  /** The folder of Voice Memos' recordings and the database that lists them. */
  voiceMemosRecordings: string;
}

/**
 * Where macOS keeps it. Not bundled: it ships with every Mac, and the Apple
 * Events it sends are attributed to the app that started it, which is what
 * the system asks the person about.
 */
const OSASCRIPT_PATH = "/usr/bin/osascript";

/** What a program needs of the server's environment. */
const PASSED_ENV: ReadonlySet<string> = new Set([
  "HOME",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "USER",
]);

/** Enough for a long list of messages or notes. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * How long one run of the helper or a script may take before it is stopped.
 * An hour: the helper gives up on any one photo itself once its download
 * stops moving, so this only stops a run that is stuck past that, and an
 * export of many large originals from iCloud still finishes within it.
 */
const RUN_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * Starts `file` as a plain child of this process, which is a child of the
 * app: nothing here disclaims responsibility, so macOS holds the app
 * responsible for it, and its prompts and its grants are Instrument's. Only
 * what a program needs of the environment goes along.
 */
function run(
  file: string,
  args: string[],
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<RunResult> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name, value]) => value !== undefined && PASSED_ENV.has(name),
    ),
  );
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd: os.tmpdir(),
        encoding: "utf8",
        env,
        maxBuffer: MAX_OUTPUT_BYTES,
        signal,
        timeout: timeoutMs,
      },
      (error, stdout, stderr) => {
        // Killed by this process with no abort asked for: the timeout.
        if (error?.killed === true && signal?.aborted !== true) {
          resolve({
            exitCode: 1,
            stderr: `Stopped after ${Math.round(timeoutMs / 60_000)} minutes without an answer. Try fewer at a time.`,
            stdout: "",
            timedOut: true,
          });
          return;
        }
        const code =
          error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        resolve({
          exitCode: code,
          stderr: stderr || (error && code === 1 ? error.message : ""),
          stdout,
        });
      },
    );
  });
}

/**
 * The backend the server runs on in the app: the helper at `helperPath`
 * where the build carries it, and `osascript -e <script> -- <values>`,
 * past whose `--` nothing reads as an option, with `-l <language>` first
 * for a script in a named language.
 */
export function systemBackend(
  helperPath: string | undefined,
  timeoutMs = RUN_TIMEOUT_MS,
): MacAppBackend {
  return {
    callHistoryDatabase: callList.CALL_HISTORY_DATABASE,
    callList,
    ...(helperPath !== undefined && {
      helper: (args, signal) => run(helperPath, args, signal, timeoutMs),
    }),
    mailAttachments,
    mailSource: () => import("./mail-source"),
    messagesDatabase: messagesHistory.MESSAGES_DATABASE,
    messagesHistory,
    safari: safariLibrary,
    safariFolder: safariLibrary.SAFARI_LIBRARY,
    script: (script, values, signal, language) =>
      run(
        OSASCRIPT_PATH,
        [
          ...(language === undefined ? [] : ["-l", language]),
          "-e",
          script,
          "--",
          ...values,
        ],
        signal,
        timeoutMs,
      ),
    voiceMemos: voiceMemosLibrary,
    voiceMemosRecordings: voiceMemosLibrary.VOICE_MEMOS_RECORDINGS,
  };
}
