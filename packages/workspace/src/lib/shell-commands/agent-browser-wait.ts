import { parseAgentBrowserArgs } from "./agent-browser-args";

/**
 * How long `wait --load networkidle` waits when the agent names no timeout.
 *
 * A page with nothing in flight goes quiet in about a second, and a page that
 * holds a beacon, a long poll or a stream open never does. Upstream then waits
 * out its 25-second default and fails. Every Amazon search and product page
 * measured never went quiet, nor did most news and shop pages, and on none of
 * them did the wait change what a read of the page found.
 */
const NETWORK_IDLE_TIMEOUT_MS = 5000;

/**
 * How long `wait --text`, `wait --url` and `wait <selector>` wait when the
 * agent names no timeout.
 *
 * In the app's history every one of these that succeeded did so within about
 * three seconds, page load and the step before it included, and every one that
 * reached upstream's 25-second default had been waiting for something that
 * never came. Ten seconds leaves a slower machine or network more than three
 * times the slowest success.
 */
const NAMED_WAIT_TIMEOUT_MS = 10_000;

/** The longer wait suggested to an agent whose named wait gave up sooner. */
const LONGER_TIMEOUT_MS = 30_000;

/** What the agent reads when the capped network-idle wait gives up. */
export const NETWORK_IDLE_GAVE_UP = `The network did not go quiet within ${NETWORK_IDLE_TIMEOUT_MS / 1000} seconds. A page that keeps a connection open never goes quiet, but this one has loaded, so act on it, or wait for what you need with \`wait --text\`, \`wait <selector>\` or \`wait --url\`.\n`;

/**
 * A `wait --text`, `wait --url` or `wait <selector>`, and the timeout the
 * agent named, if it named one.
 */
type NamedWait = { agentTimeoutMs?: number; condition: string } & (
  | { kind: "selector"; state: string | undefined }
  | { kind: "text" }
  | { kind: "url" }
);

/**
 * A wait whose timeout the harness answers for. `--fn` is left alone: its use
 * here is a document preview's readiness check, which takes as long as the
 * document takes to lay out.
 */
export type Wait = NamedWait | { kind: "networkidle" };

/**
 * The wait an invocation runs, read the way upstream reads `wait`'s arguments:
 * `--timeout` and `--state` come out first, each with its value, then `--url`,
 * `--load`, `--fn`, `--text`, `--download`, a selector or a number of
 * milliseconds is what it waits for. Undefined for a wait the harness leaves
 * alone, `--load networkidle` with the agent's own `--timeout` among them, and
 * for a `--timeout` upstream does not take: it refuses one with no number
 * after it, and reads `--timeout=<ms>` as a word like any other.
 */
export function waitOf(args: string[]): undefined | Wait {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand !== "wait") {
    return undefined;
  }
  const words = subArgs.slice(1).map(({ value }) => value);
  if (words.some((word) => word.startsWith("--timeout="))) {
    return undefined;
  }
  const flag = (...names: string[]) => {
    const index = words.findIndex((word) => names.includes(word));
    return index === -1 ? undefined : { index, value: words[index + 1] };
  };
  const takeOut = (name: string) => {
    const found = flag(name);
    if (found) {
      words.splice(found.index, 2);
    }
    return found;
  };

  const timeout = takeOut("--timeout");
  if (timeout && !/^\d+$/.test(timeout.value ?? "")) {
    return undefined;
  }
  const agentTimeoutMs = timeout && Number(timeout.value);
  const state = takeOut("--state")?.value;

  const url = flag("--url", "-u");
  if (url) {
    return url.value === undefined
      ? undefined
      : { agentTimeoutMs, condition: url.value, kind: "url" };
  }
  const load = flag("--load", "-l");
  if (load) {
    return load.value === "networkidle" && agentTimeoutMs === undefined
      ? { kind: "networkidle" }
      : undefined;
  }
  if (flag("--fn", "-f")) {
    return undefined;
  }
  const text = flag("--text", "-t");
  if (text) {
    return text.value === undefined
      ? undefined
      : { agentTimeoutMs, condition: text.value, kind: "text" };
  }
  if (flag("--download", "-d")) {
    return undefined;
  }
  const [selector] = words;
  if (
    selector === undefined ||
    selector.startsWith("-") ||
    /^\d+$/.test(selector)
  ) {
    return undefined;
  }
  return { agentTimeoutMs, condition: selector, kind: "selector", state };
}

/** The invocation with the harness's timeout added to a wait that names none. */
export function capWait(args: string[], wait: undefined | Wait) {
  if (!wait) {
    return args;
  }
  if (wait.kind === "networkidle") {
    return [...args, "--timeout", String(NETWORK_IDLE_TIMEOUT_MS)];
  }
  return wait.agentTimeoutMs === undefined
    ? [...args, "--timeout", String(NAMED_WAIT_TIMEOUT_MS)]
    : args;
}

/** How long a named wait waits: the agent's timeout, else the harness's. */
function namedWaitTimeoutMs(wait: NamedWait): number {
  return wait.agentTimeoutMs ?? NAMED_WAIT_TIMEOUT_MS;
}

/** What the agent reads when a named wait gives up. */
export function namedWaitGaveUp(wait: NamedWait): string {
  const [missed, what] =
    wait.kind === "text"
      ? [`The text "${wait.condition}" did not appear`, "text"]
      : wait.kind === "url"
        ? [`The page address did not match "${wait.condition}"`, "pattern"]
        : wait.state
          ? [`"${wait.condition}" did not become ${wait.state}`, "selector"]
          : [`Nothing on the page matched "${wait.condition}"`, "selector"];
  const timeoutMs = namedWaitTimeoutMs(wait);
  const seconds = timeoutMs / 1000;
  const longer =
    timeoutMs < LONGER_TIMEOUT_MS
      ? `, such as \`--timeout ${LONGER_TIMEOUT_MS}\``
      : "";
  return `${missed} within ${seconds} ${seconds === 1 ? "second" : "seconds"}, so the last step may not have done what you expected. Take a snapshot to see what the page shows now, and check the ${what} you waited for. If the page is only slow, wait again with a longer \`--timeout\`${longer}.\n`;
}

/**
 * The wait's result as the agent sees it.
 *
 * A network-idle timeout becomes a success that says the network stayed busy.
 * The page is as ready as a longer wait would make it (`open` already waited
 * for the load event), and a failure would end the `&&` chain the agent wrote
 * to read that page.
 *
 * A named wait's timeout stays a failure, since the next step in the chain
 * would act on a page that is not the one the agent expected, and its message
 * says what to do next instead of upstream's bare `Wait timed out`.
 *
 * Either counts only when the timeout upstream names is the one the wait was
 * given. Anything else reaches the agent as upstream printed it.
 */
export function waitResult(
  wait: Wait,
  result: { exitCode: number; stderr: string; stdout: string },
) {
  if (result.exitCode === 0) {
    return result;
  }
  const stderr = result.stderr.trim();
  if (wait.kind === "networkidle") {
    const gaveUp =
      stderr ===
      `✗ Timed out after ${NETWORK_IDLE_TIMEOUT_MS}ms waiting for load state 'networkidle'`;
    return gaveUp
      ? { exitCode: 0, stderr: "", stdout: NETWORK_IDLE_GAVE_UP }
      : result;
  }
  const gaveUp =
    stderr === `✗ Wait timed out after ${namedWaitTimeoutMs(wait)}ms`;
  return gaveUp ? { ...result, stderr: namedWaitGaveUp(wait) } : result;
}
