import { parseAgentBrowserArgs } from "./agent-browser-args";

/**
 * `wait --fn` and `wait --text` inside a frame the agent selected with
 * `agent-browser frame <ref|selector>`.
 *
 * Upstream (agent-browser 0.45.0) evaluates both on the page's top document
 * whatever frame is selected: `handle_waitforfunction` and the `text` branch
 * of `handle_wait` in `cli/src/native/actions.rs` poll on the active page's
 * own session and never read `state.active_frame_id`, while `eval`
 * (`handle_evaluate`) and `wait <selector>` honor it. So while a frame is
 * selected the wrapper sends either wait as one `eval` of a script that polls
 * in the page, which upstream runs in the frame. Drop this module once
 * upstream's waits honor the selected frame.
 */

/**
 * Sessions whose agent-browser has a frame selected, as far as the commands
 * they ran show.
 *
 * Upstream also returns to the top document on events no command names: a
 * top-level navigation of the active page (a link click, a scripted
 * redirect, `back`), a new tab becoming the active one, and a tab replaced
 * after it stopped responding. A session listed here after one of those
 * sends its waits as an `eval`, which upstream then runs on the top
 * document, the same document its own wait would have read.
 */
const sessionsInFrame = new Set<string>();

/** How often the script checks the condition, as upstream's waits do (`poll_until_true`). */
const POLL_INTERVAL_MS = 100;

/**
 * How long `wait --fn` waits when it names no timeout: upstream's
 * `DEFAULT_TIMEOUT_MS` (`cli/src/session_settings/running.rs`). The harness
 * caps `wait --text` itself (`capWait`), so its timeout is always named by
 * the time it is read here.
 */
const UPSTREAM_WAIT_TIMEOUT_MS = 25_000;

/**
 * Notes what a finished command did to the session's selected frame, by the
 * commands upstream's `active_frame_id` changes on (`cli/src/native/actions.rs`):
 * `frame <x>` selects one (`handle_frame`) and `frame main` returns to the top
 * (`handle_mainframe`). So do `open` (`navigate_active_page`), `reload` (the
 * `Page.frameNavigated` it causes), `tab new`, `tab <id>` and `tab close`
 * (`handle_tab_new`, `handle_tab_switch`, `handle_tab_close`), `window new`
 * (`handle_window_new`), `click --new-tab` (`handle_click`) and `close`
 * (`close_active_provider_session`). A command that failed changed nothing
 * here: upstream changes the frame only once a command has done its work.
 */
export function noteFrameCommand(
  session: string,
  args: string[],
  exitCode: number,
): void {
  if (exitCode !== 0) {
    return;
  }
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  const words = subArgs.slice(1).map(({ value }) => value);
  const [first] = words[0] === "--" ? words.slice(1) : words;
  if (subcommand === "frame") {
    if (first === "main") {
      sessionsInFrame.delete(session);
    } else if (first !== undefined) {
      sessionsInFrame.add(session);
    }
    return;
  }
  if (returnsToTop(subcommand, first, words)) {
    sessionsInFrame.delete(session);
  }
}

/** Notes that the session's tab was closed for it, which leaves no frame selected. */
export function noteFrameLeft(session: string): void {
  sessionsInFrame.delete(session);
}

function returnsToTop(
  subcommand: string | undefined,
  first: string | undefined,
  words: string[],
): boolean {
  switch (subcommand) {
    case "click": {
      return words.includes("--new-tab");
    }
    case "close":
    case "exit":
    case "goto":
    case "navigate":
    case "open":
    case "quit":
    case "reload": {
      return true;
    }
    case "tab": {
      return first !== undefined && first !== "list" && first !== "keep";
    }
    case "window": {
      return first === "new";
    }
    default: {
      return false;
    }
  }
}

/** A wait sent as an `eval` because a frame is selected. */
export interface FrameWait {
  /** The invocation to run in its place. */
  args: string[];
  /** Whether the agent asked for `--json`, whose output is left as `eval` prints it. */
  json: boolean;
  kind: "fn" | "text";
  timeoutMs: number;
}

/**
 * The `eval` to run in place of `wait --fn` or `wait --text` while the
 * session has a frame selected, or undefined for any other invocation, or
 * when no frame is. `args` are the wait as the harness runs it, its own
 * timeout added (`capWait`). The wait is read the way upstream reads it:
 * `--url` and `--load` come before `--fn`, which comes before `--text`.
 */
export function frameWait(
  session: string,
  args: string[],
): FrameWait | undefined {
  if (!sessionsInFrame.has(session)) {
    return undefined;
  }
  const { globalFlags, subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand !== "wait") {
    return undefined;
  }
  const words = subArgs.slice(1).map(({ value }) => value);
  const flag = (...names: string[]) => {
    const index = words.findIndex((word) => names.includes(word));
    return index === -1 ? undefined : { value: words[index + 1] };
  };
  // `--state` with either is an error upstream reports itself.
  if (flag("--url", "-u") || flag("--load", "-l") || flag("--state")) {
    return undefined;
  }
  const timeout = flag("--timeout");
  if (timeout && !/^\d+$/.test(timeout.value ?? "")) {
    return undefined;
  }
  const fn = flag("--fn", "-f");
  const text = fn ? undefined : flag("--text", "-t");
  const condition = fn?.value ?? text?.value;
  if (condition === undefined) {
    return undefined;
  }
  const kind = fn ? "fn" : "text";
  const timeoutMs = timeout?.value
    ? Number(timeout.value)
    : UPSTREAM_WAIT_TIMEOUT_MS;
  const expression =
    kind === "fn"
      ? condition
      : `(document.body.innerText || '').includes(${JSON.stringify(condition)})`;
  const waitArgs = new Set(subArgs.map(({ index }) => index));
  return {
    args: [
      ...args.filter((_, index) => !waitArgs.has(index)),
      "eval",
      pollingScript(expression, timeoutMs),
    ],
    json: globalFlags.some(
      (global) => global.name === "--json" && global.value !== "false",
    ),
    kind,
    timeoutMs,
  };
}

/**
 * A script that checks `expression` until it is truthy and returns its value,
 * as `wait --fn` prints it, or fails at the timeout with upstream's own
 * words. A check that throws counts as false, as it does upstream. The
 * expression is the script's first argument, so it sees none of the
 * script's own names, and sits on lines of its own, so a trailing `//`
 * comment in it ends there.
 */
function pollingScript(expression: string, timeoutMs: number): string {
  return `((check) => (async () => {
  const deadline = Date.now() + ${timeoutMs};
  for (;;) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    if (Date.now() >= deadline) throw new Error(${JSON.stringify(timedOut(timeoutMs))});
    await new Promise((resolve) => setTimeout(resolve, ${POLL_INTERVAL_MS}));
  }
})())(() => (
${expression}
))`;
}

/** What upstream's waits fail with at their timeout (`poll_until_true`). */
function timedOut(timeoutMs: number) {
  return `Wait timed out after ${timeoutMs}ms`;
}

/**
 * The `eval`'s result as the wait's own would read: `✓ Done` for found text
 * (`wait --fn` prints the expression's value, as the `eval` does), and
 * upstream's `✗ Wait timed out after <n>ms` for a timeout in place of the
 * `eval`'s evaluation error, which the harness's timeout message
 * (`cappedWaitResult`) then replaces as it does for a wait. Output the agent
 * asked for as `--json` and any other failure pass through as they are.
 */
export function frameWaitResult<
  R extends { exitCode?: number | undefined; stderr: string; stdout: string },
>(wait: FrameWait, result: R): R {
  if (wait.json) {
    return result;
  }
  if (result.exitCode === 0) {
    return wait.kind === "text" ? { ...result, stdout: "✓ Done\n" } : result;
  }
  const message = timedOut(wait.timeoutMs);
  return `${result.stderr}\n${result.stdout}`.includes(message)
    ? { ...result, stderr: `✗ ${message}\n`, stdout: "" }
    : result;
}
