import {
  failedRequestsModelNote,
  loadingRequestsModelNote,
} from "../../model-text/notes/page-requests-model-text";
import { type StoreId } from "../../schemas/store-id";
import { type BrowserConfig } from "../../types";
import {
  endPageRequestHold,
  holdForPageRequests,
  takeFailedPageRequests,
  watchPageRequests,
} from "../page-requests";
import { parseAgentBrowserArgs } from "./agent-browser-args";
import {
  changesWhatPageShows,
  type BrowserFollowUp,
  opensAnotherPage,
  pageEffect,
} from "./agent-browser-follow-up";
import { isEval } from "./agent-browser-running-script";
import { waitOf } from "./agent-browser-wait";

/** Pointer moves, which open menus and cards on some pages. */
const POINTER_MOVES = new Set(["hover", "mouse"]);

/**
 * Notes the requests a command starts in the page, for the next read of it to
 * wait for, when the command is one that acts in the page, opens another or
 * runs a script there. Returns what to call once it has run.
 */
export function watchRequestsOf(
  args: string[],
  sessionId: StoreId.Session,
): (() => void) | undefined {
  const { subcommand = "" } = parseAgentBrowserArgs(args);
  if (isEval(args)) {
    return watchPageRequests(sessionId, {
      after: subcommand,
      mayOnlyRead: true,
    });
  }
  return POINTER_MOVES.has(subcommand) || changesWhatPageShows(args)
    ? watchPageRequests(sessionId, {
        after: subcommand,
        opensPage: opensAnotherPage(args),
      })
    : undefined;
}

/**
 * Ends the hold when a wait the agent named was met: it said what it was
 * waiting for, and that came.
 */
export function noteMetWait(args: string[], sessionId: StoreId.Session): void {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  const wait = waitOf(args);
  if (
    (wait !== undefined && wait.kind !== "networkidle") ||
    (subcommand === "wait" && subArgs.some(({ value }) => value === "--fn"))
  ) {
    endPageRequestHold(sessionId);
  }
}

/** Whether a command reads what is on the page, so waits for what the command before it asked for. */
export function readsWhatPageShows(args: string[]): boolean {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  return (
    pageEffect(args) === "reads" ||
    subcommand === "is" ||
    (subcommand === "get" && subArgs[1]?.value === "count")
  );
}

/**
 * Holds a read until the requests the command before it started have
 * finished and the page has drawn, and keeps what it went ahead without for
 * the read's result. Whether the page went to another document meanwhile,
 * which then has its own loading to wait for.
 */
export async function holdReadForRequests({
  browser,
  followUp,
  sessionId,
  signal,
}: {
  browser: Pick<BrowserConfig, "sendCommand">;
  /** The bash call's, where there is one, to carry the lines to the end of it. */
  followUp: BrowserFollowUp | undefined;
  sessionId: StoreId.Session;
  signal: AbortSignal | undefined;
}): Promise<{ leftPage: boolean; notes: () => string[] }> {
  const { leftPage, loading } = await holdForPageRequests({
    browser,
    sessionId,
    ...(signal ? { signal } : {}),
  });
  return {
    leftPage,
    // Taken once the read has run, so a request that failed under it counts.
    notes: () => {
      // Each is told once, so a stopped call, whose output nobody reads,
      // leaves them for the next.
      const failed = signal?.aborted ? [] : takeFailedPageRequests(sessionId);
      const stillLoading =
        loading.length === 0 ? undefined : loadingRequestsModelNote(loading);
      const notes =
        failed.length === 0 ? [] : [failedRequestsModelNote(failed)];
      if (followUp === undefined) {
        return [
          ...notes,
          ...(stillLoading === undefined ? [] : [stillLoading]),
        ];
      }
      // At the end of the bash call, where neither a pipe nor a file the
      // read's output went to can hide them.
      for (const note of notes) {
        followUp.noteNews(note);
      }
      followUp.noteStillLoading(stillLoading);
      return [];
    },
  };
}
