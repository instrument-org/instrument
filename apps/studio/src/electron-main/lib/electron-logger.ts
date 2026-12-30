import { app, ipcMain } from "electron";
import log, {
  type LevelOption,
  type LogLevel,
  type Transport,
} from "electron-log";
import path from "node:path";
import { inspect } from "node:util";

import { breadcrumbLogTransport } from "./breadcrumbs";
import {
  flushDevLog,
  getDevLogFilePath,
  openDevLog,
  writeDevLogEntry,
} from "./dev-file-logger";
import { guardLogger } from "./log-guards";
import { redactLogger } from "./log-redaction";
import { createLogVolumeMeter } from "./log-volume";
import { type FreezeLogFile } from "./main-thread-freezes";
import { createRotatingLogWriter } from "./rotating-log-writer";

const IS_DEV = process.env.NODE_ENV === "development";

const LOG_LEVELS = [
  "error",
  "warn",
  "info",
  "verbose",
  "debug",
  "silly",
] as const satisfies readonly LogLevel[];

/**
 * How much reaches the terminal.
 *
 * Development shows warnings and errors only: everything else still lands in
 * the dev log file, which is where it gets read. `STUDIO_LOG_LEVEL` picks any
 * electron-log level for a session that wants the terminal noisier.
 */
function getConsoleLevel(): LevelOption {
  const requested = process.env.STUDIO_LOG_LEVEL;
  const level = LOG_LEVELS.find((candidate) => candidate === requested);
  if (level) {
    return level;
  }
  if (process.env.ELECTRON_ENABLE_CONSOLE_LOGGING === "true") {
    return "silly";
  }
  return IS_DEV ? "warn" : false;
}

// Rotation keeps exactly one archive (`main.old.log`), so retained history is
// twice this. Sized so that a session logging far more than boot timings and
// update checks still leaves weeks of history to correlate against, rather
// than days.
const MAX_LOG_FILE_BYTES = 8 * 1024 * 1024;

/**
 * Where the packaged build writes its log.
 *
 * Named rather than inlined into `resolvePathFn` so that the copy offered in
 * settings comes from the same file the transport writes to, with one rule for
 * where that is.
 */
export function getMainLogFilePath() {
  return path.join(app.getPath("userData"), "logs", "main.log");
}

/**
 * The file this process logs to and its line format, for a worker thread
 * that appends a line of its own when the main thread cannot: the dev log in
 * development, `main.log` otherwise. None while the dev log is not open.
 */
export function getLogFileForWorkers(): FreezeLogFile | undefined {
  if (!IS_DEV) {
    return { format: "text", path: getMainLogFilePath() };
  }
  const devLog = getDevLogFilePath();
  return devLog ? { format: "json", path: devLog } : undefined;
}

log.transports.file.resolvePathFn = getMainLogFilePath;

log.transports.file.level = IS_DEV ? false : "info";
log.transports.file.maxSize = MAX_LOG_FILE_BYTES;

// Bound queued bytes and rotate before each asynchronous append. Lines still
// queued when the process dies are lost.
const fileWriter = createRotatingLogWriter(
  getMainLogFilePath,
  MAX_LOG_FILE_BYTES,
);
// Whichever of the file and dev transports writes the log counts each line
// here, for the "Log volume" warnings.
const logVolume = createLogVolumeMeter({
  warn: (line) => log.scope("log").warn(line),
});
const fileTransport = log.transports.file;
log.transports.file = Object.assign((message: Parameters<Transport>[0]) => {
  const data: unknown[] = message.data;
  const text = data
    .map((part) =>
      typeof part === "string"
        ? part
        : inspect(part, {
            depth: 5,
            maxArrayLength: 100,
            maxStringLength: 64 * 1024,
          }),
    )
    .join(" ");
  const line = `[${message.date.toISOString()}] [${message.level}]${message.scope ? ` (${message.scope})` : ""} ${text}`;
  fileWriter.write(line);
  logVolume.wrote(message.scope, line.length);
}, fileTransport);

log.transports.console.level = getConsoleLevel();

/**
 * Settles once the lines logged so far are in the log file, or after
 * `withinMs` where the disk is slower than that: the file is written on
 * main's event loop, which `app.exit` ends with the last lines still queued.
 */
export async function flushLog(withinMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all([fileWriter.flush(), flushDevLog()]),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, withinMs);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Turn the console transport off for good, for a failed write to the
 * terminal the crash diagnostics are handed rather than the stream itself.
 */
export const { stopConsole: stopConsoleLogging } = guardLogger(log);

redactLogger(log);

export { default as logger } from "electron-log";

export function createScopedLogger(scope: string) {
  return log.scope(scope);
}

export function initializeElectronLogging() {
  Object.assign(console, log.functions);

  // Every line at info or above is a breadcrumb the next captured exception
  // carries. Cast for the reason the dev transport below gives.
  log.transports.breadcrumbs = Object.assign(breadcrumbLogTransport, {
    level: "info",
    transforms: [],
  }) as unknown as Transport;

  if (IS_DEV) {
    // Register a custom transport so every message flowing through electron-log
    // is also written to the NDJSON dev log file — no console swizzling needed.
    const devFileTransport = (message: {
      data: unknown[];
      level: string;
      scope?: string;
    }) => {
      const bytes = writeDevLogEntry(message.level, message.data, {
        scope: message.scope,
      });
      logVolume.wrote(message.scope, bytes);
    };
    // Cast required: Transport interface mandates `transforms` but custom
    // transports that do their own serialization don't need it.
    log.transports.devFile = Object.assign(devFileTransport, {
      level: "silly",
      transforms: [],
    }) as unknown as Transport;

    openDevLog();
    // Renderer processes can't write to the dev log directly; forward their
    // errors (uncaught, unhandled rejections, explicit logger.error) over IPC
    // and tag them with source "renderer" so they're filterable.
    ipcMain.on("renderer-log", (_event, entry: unknown) => {
      const line = rendererLogLine(entry);
      if (line) {
        writeDevLogEntry(line.level, line.args, { source: "renderer" });
      }
    });

    // Write directly to stdout so this banner never enters the log file itself.
    process.stdout.write(
      `[dev-log] Writing to ${getDevLogFilePath() ?? "unknown"}; the terminal shows warnings and errors (STUDIO_LOG_LEVEL=info for more)\n`,
    );
  } else {
    // A window's explicit warnings and errors, into the main log like any
    // other line, so the redaction every line gets covers them too.
    const rendererLog = log.scope("renderer");
    ipcMain.on("renderer-log", (_event, entry: unknown) => {
      const line = rendererLogLine(entry);
      if (line) {
        rendererLog[line.level](...line.args);
      }
    });
  }
}

/** A window's forwarded log call, when it is one (`forward-renderer-logs.ts`). */
function rendererLogLine(
  entry: unknown,
): { args: unknown[]; level: "error" | "warn" } | undefined {
  if (
    typeof entry === "object" &&
    entry !== null &&
    "level" in entry &&
    "args" in entry &&
    (entry.level === "error" || entry.level === "warn") &&
    Array.isArray(entry.args)
  ) {
    return { args: entry.args, level: entry.level };
  }
  return undefined;
}
