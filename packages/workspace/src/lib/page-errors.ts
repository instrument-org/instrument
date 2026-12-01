import type { Protocol } from "devtools-protocol";

import { type BrowserTargetId } from "../types";

/**
 * An error a page logged while an agent drove it: an uncaught exception, a
 * `console.error` (or failed `console.assert`), or a load the browser
 * reported failing. `at` is the page's own time for it, in ms since the
 * epoch, so entries the browser replays when a domain is enabled keep the
 * time they happened.
 */
export interface PageError {
  at: number;
  kind: "console" | "exception" | "load";
  text: string;
}

/** How many pages' errors are kept; the least recently noted go first past it. */
const KEPT_PAGES = 256;

/** How many errors are kept per page, the newest. */
const KEPT_PER_PAGE = 100;

/** The most errors a note quotes for a page the agent made, the earliest first; past that it counts them. */
const MAX_QUOTED = 5;

/**
 * The most it quotes for any other page. One is enough to tell a reason
 * the page gave (a field it refused) from a third-party script failing, and
 * the agent need not guess which command lists it: `errors` has only
 * exceptions and `console` only what the page logged.
 */
const MAX_QUOTED_ON_SITES = 1;

/** Longest an error is quoted, so one with a stack or a data URL stays a line. */
const QUOTED_CHARS = 200;

/**
 * Failed loads that are no fault of the page: a request the ad blocker
 * stopped, and one cut off by the page leaving.
 */
const NOT_A_FAULT = /net::ERR_(?:BLOCKED_BY_CLIENT|ABORTED)\b/;

const errorsByPage = new Map<BrowserTargetId, PageError[]>();

/** The error a CDP event from a page reports, or nothing for any other event. */
export function pageErrorOfEvent(
  method: string,
  params: unknown,
): PageError | undefined {
  switch (method) {
    case "Runtime.exceptionThrown": {
      const { exceptionDetails, timestamp } =
        params as Protocol.Runtime.ExceptionThrownEvent;
      const thrown = exceptionDetails.exception;
      const text =
        thrown?.description ??
        [exceptionDetails.text, thrown?.value].filter(Boolean).join(" ");
      return { at: timestamp, kind: "exception", text };
    }
    case "Runtime.consoleAPICalled": {
      const { args, timestamp, type } =
        params as Protocol.Runtime.ConsoleAPICalledEvent;
      if (type !== "error" && type !== "assert") {
        return undefined;
      }
      const text = args.map(remoteObjectText).join(" ");
      return {
        at: timestamp,
        kind: "console",
        text:
          type === "assert"
            ? `Assertion failed${text ? `: ${text}` : ""}`
            : text,
      };
    }
    case "Log.entryAdded": {
      const { entry } = params as Protocol.Log.EntryAddedEvent;
      if (
        entry.level !== "error" ||
        entry.source !== "network" ||
        NOT_A_FAULT.test(entry.text)
      ) {
        return undefined;
      }
      return {
        at: entry.timestamp,
        kind: "load",
        text: entry.url ? `${entry.text} ${entry.url}` : entry.text,
      };
    }
    default: {
      return undefined;
    }
  }
}

function remoteObjectText(arg: Protocol.Runtime.RemoteObject): string {
  if (arg.type === "string" && typeof arg.value === "string") {
    return arg.value;
  }
  if (arg.unserializableValue !== undefined) {
    return arg.unserializableValue;
  }
  if (arg.description !== undefined) {
    return arg.description;
  }
  return arg.value === undefined ? arg.type : String(arg.value);
}

/** Keeps an error a page the agent drives logged. */
export function notePageError(targetId: BrowserTargetId, error: PageError) {
  const kept = errorsByPage.get(targetId) ?? [];
  errorsByPage.delete(targetId);
  kept.push(error);
  if (kept.length > KEPT_PER_PAGE) {
    kept.splice(0, kept.length - KEPT_PER_PAGE);
  }
  errorsByPage.set(targetId, kept);
  for (const oldest of errorsByPage.keys()) {
    if (errorsByPage.size <= KEPT_PAGES) {
      break;
    }
    errorsByPage.delete(oldest);
  }
}

/** The errors a page logged at or after `since`, the earliest first. */
export function pageErrorsSince(
  targetId: BrowserTargetId,
  since: number,
): PageError[] {
  return (errorsByPage.get(targetId) ?? [])
    .filter((error) => error.at >= since)
    .toSorted((a, b) => a.at - b.at);
}

/**
 * The line a page-changing command's result ends with when the page logged
 * errors during it, or nothing when it logged none.
 *
 * Errors are quoted a line each, the rest counted with the commands that
 * list them. A page the agent made (`own`) gets five, since they are its own
 * bugs to fix, and its failed loads, a missing script or stylesheet, count
 * too. Any other page gets one of its exceptions and `console.error`s: a
 * site's errors are mostly its own business, and its failed loads (a tracker
 * refused, an ad gone) are left out entirely.
 */
export function pageErrorsNote({
  after,
  errors,
  own,
}: {
  /** The subcommand the errors came during, which the line names. */
  after: string;
  errors: readonly PageError[];
  own: boolean;
}): string | undefined {
  const counted = own ? errors : errors.filter(({ kind }) => kind !== "load");
  if (counted.length === 0) {
    return undefined;
  }
  const head = `Page logged ${counted.length} new ${counted.length === 1 ? "error" : "errors"} since \`${after}\``;
  const shown = own ? MAX_QUOTED : MAX_QUOTED_ON_SITES;
  const quoted = counted.slice(0, shown).map(({ text }) => `- ${quote(text)}`);
  const rest = counted.slice(shown);
  const restWhere = shownBy(rest);
  return `${[
    `${head}:`,
    ...quoted,
    ...(rest.length === 0
      ? []
      : [`- ${rest.length} more${restWhere ? ` (${restWhere})` : ""}`]),
  ].join("\n")}\n`;
}

/** The commands that list these errors; failed loads are in neither. */
function shownBy(errors: readonly PageError[]): string {
  const kinds = new Set(errors.map(({ kind }) => kind));
  return [
    ...(kinds.has("exception") ? ["agent-browser errors"] : []),
    ...(kinds.has("console") ? ["agent-browser console"] : []),
  ].join(", ");
}

/** An error's first line, cut to {@link QUOTED_CHARS}. */
function quote(text: string): string {
  const line = text.trim().split("\n", 1)[0]?.trim() ?? "";
  return line.length > QUOTED_CHARS
    ? `${line.slice(0, QUOTED_CHARS - 1)}…`
    : line;
}
