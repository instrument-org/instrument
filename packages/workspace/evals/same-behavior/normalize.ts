// What makes two runs of the same scenario comparable: every value a run
// mints or measures (ids, times, durations, ports, this run's folders and
// device) masked to a stable token, so what is left differs only where the
// code behaved differently. Ids are numbered by first appearance, so a value
// written in two places still reads as the same value.

import { createHash } from "node:crypto";

export interface Masks {
  /** This run's device id, written into records and file names. */
  deviceId: string;
  /**
   * Paths and names this run made up (its folders, its chats), each with the
   * token that stands for it.
   */
  places: { path: string; token: string }[];
}

/** An id with a prefix (`ses_`, `msg_`), or a bare ULID. */
const ULID = /\b(?:[a-z]+_)?[0-9A-HJKMNP-TV-Z]{26}\b/g;
/** A tool call id as providers mint them. */
const CALL_ID = /\b(?:call|toolu|tooluse)_[A-Za-z0-9_-]{6,}\b/g;
const ISO_TIME =
  /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g;
/** A time of day as the agent is told it: "6:55 PM". */
const CLOCK_TIME = /\b\d{1,2}:\d{2} ?(?:AM|PM)\b/g;
/** A content hash, which covers what a run makes up anew (a memory's file holds its chat). */
const SHA1 = /\b[0-9a-f]{40}\b/g;
const LOOPBACK_PORT = /\b(127\.0\.0\.1|localhost):\d{2,5}\b/g;
const PROCESS_ID = /\b(pid|process id|PID)( |=|: )\d+\b/g;
/** A field that carries process ids, as a background job's output lists them. */
const PID_KEY = /^pids?$/;
/** A field that carries a time, a length of time, or a speed. */
const TIME_KEY =
  /(?:At|Ms|Time|time|Seconds|Duration|duration|PerSecond|^ms(?:[A-Z].*)?|^ts|^at|^when|^date|mtime|ctime|birthtime)$/;
/** Epoch milliseconds from 2001 to 2286. */
const EPOCH_MS = 1_000_000_000_000;

export class Masker {
  readonly #ids = new Map<string, string>();
  readonly #masks: Masks;

  constructor(masks: Masks) {
    this.#masks = {
      deviceId: masks.deviceId,
      // Longest first, so a folder inside another is masked as itself.
      places: [...masks.places].sort((a, b) => b.path.length - a.path.length),
    };
  }

  /** A string with every minted or local value in it masked. */
  text(value: string): string {
    let masked = value;
    for (const { path, token } of this.#masks.places) {
      masked = masked.split(path).join(token);
    }
    if (this.#masks.deviceId) {
      masked = masked.split(this.#masks.deviceId).join("<device>");
    }
    return masked
      .replace(ISO_TIME, "<time>")
      .replace(CLOCK_TIME, "<clock>")
      .replace(SHA1, "<sha>")
      .replace(LOOPBACK_PORT, "$1:<port>")
      .replace(PROCESS_ID, "$1$2<pid>")
      .replace(ULID, (id) => this.#idToken(id))
      .replace(CALL_ID, (id) => this.#idToken(id));
  }

  /** A parsed JSON value with its strings masked and its times blanked. */
  value(value: unknown, key = ""): unknown {
    if (typeof value === "string") {
      return this.text(value);
    }
    if (typeof value === "number") {
      if (PID_KEY.test(key)) {
        return "<pid>";
      }
      return TIME_KEY.test(key) || value >= EPOCH_MS ? "<time>" : value;
    }
    if (value instanceof Date) {
      return "<time>";
    }
    if (Array.isArray(value)) {
      return value.map((each) => this.value(each, key));
    }
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([entryKey, entry]) => [
          this.text(entryKey),
          this.value(entry, entryKey),
        ]),
      );
    }
    return value;
  }

  /** One line of a record log: JSON masked field by field, anything else as text. */
  line(line: string): string {
    try {
      return JSON.stringify(this.value(JSON.parse(line)));
    } catch {
      return this.text(line);
    }
  }

  #idToken(id: string): string {
    const prefix = id.match(/^([a-z]+)_/)?.[1] ?? "id";
    let token = this.#ids.get(id);
    if (token === undefined) {
      token = `<${prefix}:${this.#ids.size + 1}>`;
      this.#ids.set(id, token);
    }
    return token;
  }
}

export const hashOf = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/** What a log's lines break: a line written twice, and one from a device that is not this run's. */
export interface LogFindings {
  duplicates: string[];
  foreignDevice: string[];
}

/**
 * A log line without what each append numbers or stamps anew (`seq`, `at`),
 * so the same record appended twice reads as the same.
 */
function recordOf(line: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return line;
  }
  return parsed !== null && typeof parsed === "object"
    ? JSON.stringify(
        Object.entries(parsed).filter(([key]) => key !== "at" && key !== "seq"),
      )
    : line;
}

/**
 * Checks one device log as written, before masking: no record appended
 * twice (a second writer or a second copier send shows up this way), and nothing
 * in a log this run's device owns that names another device as its writer.
 */
export function logFindings(
  lines: readonly string[],
  { deviceId }: { deviceId: string },
): LogFindings {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const foreignDevice: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") continue;
    const record = recordOf(line);
    if (seen.has(record)) duplicates.push(line);
    seen.add(record);
    const written = line.match(/"(?:device|deviceId)":"(dev_[0-9A-Z]+)"/)?.[1];
    if (written !== undefined && written !== deviceId) foreignDevice.push(line);
  }
  return { duplicates, foreignDevice };
}
