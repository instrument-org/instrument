import {
  bringsBack,
  entryText,
  placeOf as placeOfAction,
  timelineOf,
} from "@/shared/activity-timeline";
import { type OpenTarget } from "@/shared/open-target";
import type { RPCOutput } from "@/client/rpc/client";
import { instrumentUrlOf } from "@instrument-org/shared";
import { type WindowTabAnswer } from "@instrument-org/workspace/client";

import { matchScreen } from "./window-href";

type HistoryRow = NonNullable<WindowTabAnswer["history"]>[number];

/**
 * The places visited, as History lists them for an agent, newest first, from
 * the action log as read (`complete` when nothing older is left unread), and
 * the time before which a close may be missing from them: past the oldest
 * action read there may be others not read yet.
 */
export function historyVisits({
  actions,
  isComplete,
  trash,
}: {
  actions: RPCOutput["actions"]["list"]["actions"];
  isComplete: boolean;
  /** What the system calls its trash, which a row on a file sent there names. */
  trash: string;
}): { readFrom: number; visits: HistoryRow[] } {
  const { entries } = timelineOf({
    actions: { complete: isComplete, items: actions },
    requests: { complete: true, items: [] },
    view: "yours",
  });
  const visits = entries.filter(bringsBack).map((entry) => {
    const target =
      entry.kind === "action" ? placeOfAction(entry.action) : undefined;
    const address = target === undefined ? undefined : addressOf(target);
    return {
      ...(address === undefined ? {} : { address }),
      at: entry.at,
      ...entryText(entry, {
        isMixed: false,
        modelName: () => "",
        // No visit is to an app the log names.
        words: { appName: ({ name }) => name, trash },
      }),
      id: entry.id,
      kind: "visit" as const,
    };
  });
  return {
    readFrom: isComplete
      ? -Infinity
      : Math.min(...actions.map((action) => Date.parse(action.at))),
    visits,
  };
}

/** Where a place History lists is, as the agent names it: a page's URL, a file's or folder's path, an app address. */
function addressOf(target: OpenTarget): string | undefined {
  if (target.kind === "page") {
    return target.url;
  }
  if (target.kind === "path") {
    return target.path;
  }
  const screen = matchScreen(target.href);
  if (screen.kind === "computer") {
    return screen.file ?? screen.path;
  }
  return instrumentUrlOf(target.href);
}
