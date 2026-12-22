import {
  HOST_WATCHDOG_NOTE,
  type HostWatchdogNote,
  HostWatchdogNoteSchema,
} from "@instrument-org/workspace/workspace-host-protocol";

/** How many of the host's last stderr lines are kept, for a report of its end. */
const LINES_KEPT = 30;

/** A stderr line longer than this is cut, as is a line that never ends. */
const LINE_CHARS = 2000;

let kept: string[] = [];

/**
 * Reads the host process's stderr line by line: each line goes to `log`,
 * and the last `LINES_KEPT` are kept for `lastHostLines`. It is where V8
 * writes when the process runs out of memory or aborts, which no logger in
 * the process lives to send, where the host's `console.error` and
 * `console.warn` land before its link to main, and where its watchdog
 * writes while the host's thread is held: each of the watchdog's notes
 * (`HOST_WATCHDOG_NOTE`) goes to `note`, and is logged and kept in words.
 */
export function followHostStderr(
  stderr: NodeJS.ReadableStream,
  {
    log,
    note,
  }: {
    log: (line: string) => void;
    note: (note: HostWatchdogNote) => void;
  },
): void {
  let partial = "";
  const take = (written: string) => {
    const noted = readNote(written);
    if (noted) {
      note(noted);
    }
    const line = noted ? describeNote(noted) : written;
    const cut =
      line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line;
    if (cut.trim() === "") {
      return;
    }
    kept = [...kept.slice(-(LINES_KEPT - 1)), cut];
    log(cut);
  };
  stderr.setEncoding("utf8");
  stderr.on("data", (chunk: string) => {
    const lines = (partial + chunk).split(/\r?\n/);
    partial = lines.pop() ?? "";
    for (const line of lines) {
      take(line);
    }
    if (partial.length > LINE_CHARS) {
      take(partial);
      partial = "";
    }
  });
  stderr.on("end", () => {
    if (partial) {
      take(partial);
      partial = "";
    }
  });
}

/** The watchdog's note a line carries, or none for any other line. */
function readNote(line: string): HostWatchdogNote | undefined {
  if (!line.startsWith(HOST_WATCHDOG_NOTE)) {
    return undefined;
  }
  try {
    const parsed = HostWatchdogNoteSchema.safeParse(
      JSON.parse(line.slice(HOST_WATCHDOG_NOTE.length)),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** A stack this slow to answer came from a thread that was not in JavaScript when asked. */
const OUT_OF_REACH_MS = 50;

/**
 * A watchdog's note in words, for the log and the report of the host's
 * end: `Host thread held for 20 s; stack: a (x.js:1:2) < b (x.js:3:4)`.
 */
export function describeNote({ heldMs, inspecting, stack }: HostWatchdogNote) {
  const held = `Host thread held for ${Math.round(heldMs / 1000)} s`;
  if (!stack) {
    return inspecting ? `${held}, with its inspector open` : held;
  }
  if ("failed" in stack) {
    return `${held}; no stack (${stack.failed})`;
  }
  const waited =
    stack.waitedMs >= OUT_OF_REACH_MS
      ? ` after ${Math.round(stack.waitedMs)}ms out of reach`
      : "";
  if (stack.frames.length === 0) {
    return `${held}; no JavaScript on the stack${waited}`;
  }
  return `${held}; stack${waited}: ${stack.frames.join(" < ")}`;
}

/** The host's last stderr lines, oldest first, across its runs. */
export function lastHostLines(): string[] {
  return kept;
}
