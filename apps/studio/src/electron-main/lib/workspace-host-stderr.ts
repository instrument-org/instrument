/** How many of the host's last stderr lines are kept, for a report of its end. */
const LINES_KEPT = 30;

/** A stderr line longer than this is cut, as is a line that never ends. */
const LINE_CHARS = 2000;

let kept: string[] = [];

/**
 * Reads the host process's stderr line by line: each line goes to `log`,
 * and the last `LINES_KEPT` are kept for `lastHostLines`. It is where V8
 * writes when the process runs out of memory or aborts, which no logger in
 * the process lives to send, and where the host's `console.error` and
 * `console.warn` land.
 */
export function followHostStderr(
  stderr: NodeJS.ReadableStream,
  log: (line: string) => void,
): void {
  let partial = "";
  const take = (line: string) => {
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

/** The host's last stderr lines, oldest first, across its runs. */
export function lastHostLines(): string[] {
  return kept;
}
