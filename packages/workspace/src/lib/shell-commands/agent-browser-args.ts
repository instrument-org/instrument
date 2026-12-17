import type { RoleFind } from "../strict-role-find";

/**
 * A model of how the agent-browser CLI reads its own argument list, so the
 * wrapper gates the command the CLI will actually run rather than a guess.
 *
 * The CLI pulls its global flags out of the argument list wherever they appear,
 * then treats the first token that survives as the subcommand. Anything that
 * scans for "the first argument that isn't a flag" instead lands on the *value*
 * of a global flag, which is how a blocked subcommand slips through as
 * `--headers '{}' close`.
 *
 * The tables mirror the CLI's own (`GLOBAL_FLAGS_WITH_VALUE` and
 * `GLOBAL_BOOL_FLAGS` in its `cli/src/flags.rs`), and a test holds them to
 * the flags the installed CLI's `--help` lists.
 */

/** Global flags that always consume the following argument as their value. */
export const GLOBAL_VALUE_FLAGS = new Set([
  "--action-policy",
  "--allowed-domains",
  "--args",
  "--ca-cert",
  "--capabilities",
  "--capture",
  "--cdp",
  "--cdp-headers",
  "--color-scheme",
  "--config",
  "--confirm-actions",
  "--device",
  "--download-path",
  "--enable",
  "--engine",
  "--executable-path",
  "--extension",
  "--headers",
  "--idle-timeout",
  "--init-script",
  "--input-mode",
  "--max-output",
  "--max-sessions",
  "--model",
  "--namespace",
  "--profile",
  "--provider",
  "--proxy",
  "--proxy-bypass",
  "--restore-check-fn",
  "--restore-check-text",
  "--restore-check-url",
  "--restore-save",
  "--screenshot-dir",
  "--screenshot-format",
  "--screenshot-quality",
  "--session",
  "--session-name",
  "--state",
  "--user-agent",
]);

/**
 * Global flags that stand alone, and swallow a following argument only when it
 * is a literal `true` or `false`.
 */
export const GLOBAL_BOOL_FLAGS = new Set([
  "--allow-file-access",
  "--annotate",
  "--auto-connect",
  "--confirm-interactive",
  "--content-boundaries",
  "--debug",
  "--fix",
  "--headed",
  "--hide-scrollbars",
  "--ignore-https-errors",
  "--json",
  "--no-auto-connect",
  "--no-auto-dialog",
  "--no-ca-cert",
  "--no-pin-tab",
  "--no-webmcp",
  "--observe",
  "--offline",
  "--pin-tab",
  "--quick",
  "--quiet",
  "--relaunch",
  "--smooth-scrolling",
  "--use-system-ca",
  "--verbose",
  "--webgpu",
]);

/** Short forms the CLI resolves to a long flag. */
const FLAG_ALIASES = new Map([
  ["-p", "--provider"],
  ["-q", "--quiet"],
  ["-v", "--verbose"],
]);

export const RESTORE_FLAG = "--restore";
const RESTORE_INLINE_PREFIX = `${RESTORE_FLAG}=`;

/**
 * Ends the options: the CLI takes no global flag from it on, and hands it and
 * what follows to the subcommand, whose own parser reads the rest as data.
 */
export const END_OF_OPTIONS = "--";

/**
 * After `wait`, `--state` is the state of the element waited for
 * (`wait <selector> --state hidden`), read by the command; anywhere else it
 * is the global flag naming a saved state file.
 */
const STATE_FLAG = "--state";
const WAIT_SUBCOMMAND = "wait";

/**
 * The long-form name a flag token carries, ignoring any inline `=value`.
 *
 * Used for gating rather than parsing: the CLI honors `--cdp <value>` but not
 * `--cdp=<value>`, so both forms resolve to the same name here and a rejection
 * covers the form the CLI ignores too.
 */
export function agentBrowserFlagName(arg: string): string {
  const equalsIndex = arg.indexOf("=");
  const base = equalsIndex > 0 ? arg.slice(0, equalsIndex) : arg;
  return FLAG_ALIASES.get(base) ?? base;
}

/**
 * Split an invocation into the global flags the CLI consumes itself and the
 * arguments its subcommand parser sees. `subArgs` carries each argument's index
 * in the original list so a caller can rewrite one in place.
 *
 * `endOfOptions` is where the `--` that ends the options is in the list, or the
 * list's length without one. A flag counts only ahead of it, so whatever looks
 * for one reads `args.slice(0, endOfOptions)`; a `--` a value flag took as its
 * value is that value, as it is to the CLI.
 */
export function parseAgentBrowserArgs(args: string[]) {
  const globalFlags: {
    name: string;
    value: string | undefined;
    /** Where the value is in the list, for a flag that took one from the next argument. */
    valueIndex?: number;
  }[] = [];
  const subArgs: { index: number; value: string }[] = [];
  let endOfOptions = args.length;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === END_OF_OPTIONS) {
      endOfOptions = i;
      for (let rest = i; rest < args.length; rest++) {
        const value = args[rest];
        if (value !== undefined) {
          subArgs.push({ index: rest, value });
        }
      }
      break;
    }

    if (arg.startsWith(RESTORE_INLINE_PREFIX)) {
      globalFlags.push({
        name: RESTORE_FLAG,
        value: arg.slice(RESTORE_INLINE_PREFIX.length),
      });
      continue;
    }

    const name = FLAG_ALIASES.get(arg) ?? arg;
    const next = args[i + 1];

    if (name === STATE_FLAG && subArgs[0]?.value === WAIT_SUBCOMMAND) {
      subArgs.push({ index: i, value: arg });
      continue;
    }

    if (GLOBAL_VALUE_FLAGS.has(name)) {
      globalFlags.push({
        name,
        value: next,
        ...(next !== undefined && { valueIndex: i + 1 }),
      });
      i++;
      continue;
    }

    if (name === RESTORE_FLAG) {
      // The CLI takes the next token as the restore key only when it isn't
      // itself a subcommand; approximated by "nothing has reached subArgs yet",
      // which is enough because --restore is rejected before anyone reads this.
      const takesValue =
        subArgs.length === 0 && next !== undefined && !next.startsWith("-");
      globalFlags.push({ name, value: takesValue ? next : undefined });
      if (takesValue) {
        i++;
      }
      continue;
    }

    if (GLOBAL_BOOL_FLAGS.has(name)) {
      const explicit = next === "true" || next === "false";
      globalFlags.push({ name, value: explicit ? next : undefined });
      if (explicit) {
        i++;
      }
      continue;
    }

    subArgs.push({ index: i, value: arg });
  }

  // The CLI takes whatever survives first as the subcommand, flag-looking or
  // not -- `--raw read <url>` is an unknown command to it, not a read.
  return { endOfOptions, globalFlags, subArgs, subcommand: subArgs[0]?.value };
}

/** agent-browser's `find` actions (`FIND_ACTIONS` in its `cli/src/native/actions.rs`). */
const FIND_ACTIONS = new Set(["check", "click", "fill", "hover", "text"]);

/**
 * Roles agent-browser matches on the DOM's `role` attribute rather than the
 * accessibility tree, which leaves them out (`none`, `presentation`) or
 * folds them into another (`directory` into `list`).
 */
const DOM_MATCHED_ROLES = new Set(["directory", "none", "presentation"]);

/**
 * The `find role` an invocation runs, read where the CLI reads it
 * (`parse_find` in its `cli/src/commands.rs`): `--name <name>` and
 * `--exact` before the action or after it, a click when it names none.
 * Undefined for anything else, for a `find role` the CLI refuses before
 * looking, and for a role it matches on the DOM.
 */
export function roleFindOf(args: string[]): RoleFind | undefined {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  if (subcommand !== "find") {
    return undefined;
  }
  const words = subArgs.slice(1).map(({ value }) => value);
  const rest = words[0] === END_OF_OPTIONS ? words.slice(1) : words;
  const role = rest[1];
  if (
    rest[0] !== "role" ||
    role === undefined ||
    DOM_MATCHED_ROLES.has(role.toLowerCase())
  ) {
    return undefined;
  }
  let name: string | undefined;
  let exact = false;
  let i = 2;
  // Ahead of the action, a flag where `--name`'s value goes is a missing
  // value, which the CLI refuses.
  for (; i < rest.length; i++) {
    const word = rest[i];
    if (word === "--exact") {
      exact = true;
    } else if (word === "--name") {
      const value = rest[i + 1];
      if (value === undefined || value === "--name" || value === "--exact") {
        return undefined;
      }
      name = value;
      i++;
    } else {
      break;
    }
  }
  const action = rest[i] ?? "click";
  // After it, `--name` takes the next word whatever it is.
  for (i++; i < rest.length; i++) {
    const word = rest[i];
    if (word === "--exact") {
      exact = true;
    } else if (word === "--name") {
      const value = rest[i + 1];
      if (value === undefined) {
        return undefined;
      }
      name = value;
      i++;
    }
  }
  if (!FIND_ACTIONS.has(action)) {
    return undefined;
  }
  return { action, exact, ...(name === undefined ? {} : { name }), role };
}
