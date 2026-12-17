import { parseAgentBrowserArgs } from "./agent-browser-args";
import { opensNewTab } from "./agent-browser-tab-ids";

/**
 * Whether keyboard input with no element named can still be sent in a bash
 * call, read from each agent-browser invocation's words and exit code alone,
 * never from the page.
 *
 * A chain like `click @e6; press Meta+a; keyboard inserttext 'query'; press
 * Enter` assumes the click put focus in the search box. When the click fails
 * (a stale ref, a missing element) the chain goes on and the text and Enter
 * land wherever focus was, which has posted a search to a public channel as
 * the user. So once an invocation that acts on the page fails, focus is
 * unknown until one that focuses a named element succeeds, and until then a
 * key or text sent to whatever has focus is skipped.
 */

/** Commands that act on a named element and leave focus on it. */
const FOCUSES_ELEMENT = new Set([
  "check",
  "click",
  "dblclick",
  "fill",
  "focus",
  "select",
  "tap",
  "type",
  "uncheck",
]);

/**
 * Commands that act on the page or move to another, whose failure leaves
 * focus somewhere the commands after it did not expect: the interactions,
 * the navigations and `wait`. A read, a scroll or a setting is none of these.
 */
const ACTS_ON_PAGE = new Set([
  ...FOCUSES_ELEMENT,
  "back",
  "download",
  "drag",
  "forward",
  "goto",
  "hover",
  "key",
  "keyboard",
  "keydown",
  "keyup",
  "navigate",
  "open",
  "press",
  "pushstate",
  "reload",
  "upload",
  "wait",
]);

/** The `find` actions that act on what it finds, and of them the ones that focus it. */
const FIND_ACTIONS = new Set(["check", "click", "fill", "hover"]);
const FIND_FOCUSES = new Set(["check", "click", "fill"]);

/** The commands that press a key at the current focus. */
const KEY_PRESSES = new Set(["key", "keydown", "press"]);

/** Longest an invocation is quoted, so a `fill` with a page of text stays short. */
const DESCRIBED_CHARS = 40;

/** A command's words after its subcommand, a leading `--` passed over as the CLI does. */
function operandsOf(args: string[]) {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  const rest = subArgs.slice(1).map(({ value }) => value);
  return { rest: rest[0] === "--" ? rest.slice(1) : rest, subcommand };
}

/**
 * The action a `find` takes: the word after its locator's value (two values
 * for `nth`), with `--name <name>` and `--exact` taken out, and a click when
 * it names none.
 */
function findAction(rest: string[]): string {
  const words: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i];
    if (word === "--name") {
      i++;
    } else if (word !== undefined && word !== "--exact") {
      words.push(word);
    }
  }
  return words[words[0] === "nth" ? 3 : 2] ?? "click";
}

/** Whether a failure of this invocation leaves focus unknown. */
function failureLosesFocus(args: string[]): boolean {
  const { rest, subcommand } = operandsOf(args);
  if (subcommand === undefined) {
    return false;
  }
  if (subcommand === "find") {
    return FIND_ACTIONS.has(findAction(rest));
  }
  if (subcommand === "tab") {
    return rest.length > 0 && rest[0] !== "list";
  }
  return ACTS_ON_PAGE.has(subcommand);
}

/**
 * Whether a success of this invocation puts focus on an element it names.
 * A navigation does not: the page it loads puts focus where it likes, which
 * is no more where a following key expects than before. Neither does
 * `click --new-tab`, which leaves the clicked page for the tab it opens.
 */
function successPlacesFocus(args: string[]): boolean {
  const { rest, subcommand } = operandsOf(args);
  if (subcommand === "find") {
    return FIND_FOCUSES.has(findAction(rest));
  }
  return (
    subcommand !== undefined &&
    FOCUSES_ELEMENT.has(subcommand) &&
    !opensNewTab(args)
  );
}

/**
 * Whether this invocation sends keys or text to whatever has focus, and so
 * is skipped while focus is unknown. Escape is not, since it is how a dialog
 * in the way is dismissed; nor is `keyup`, which only lets go of a key.
 */
export function sendsToFocus(args: string[]): boolean {
  const { rest, subcommand } = operandsOf(args);
  if (subcommand === "keyboard") {
    return rest[0] === "type" || rest[0] === "inserttext";
  }
  if (subcommand === "clipboard") {
    return rest[0] === "paste";
  }
  if (subcommand !== undefined && KEY_PRESSES.has(subcommand)) {
    return !/^esc(?:ape)?$/i.test(rest[0] ?? "");
  }
  return false;
}

/**
 * The invocation focus was lost at after one that ran, or undefined while
 * focus is where the agent put it: the latest failure that loses focus, kept
 * until a success places it.
 */
export function focusLostAfter(
  lostAt: string | undefined,
  args: string[],
  exitCode: number,
): string | undefined {
  if (exitCode !== 0) {
    return failureLosesFocus(args) ? describeInvocation(args) : lostAt;
  }
  return successPlacesFocus(args) ? undefined : lostAt;
}

/** An invocation as the agent would recognize it, from its subcommand on. */
export function describeInvocation(args: string[]): string {
  const words = parseAgentBrowserArgs(args)
    .subArgs.map(({ value }) => value)
    .join(" ");
  return words.length > DESCRIBED_CHARS
    ? `${words.slice(0, DESCRIBED_CHARS)}…`
    : words;
}
