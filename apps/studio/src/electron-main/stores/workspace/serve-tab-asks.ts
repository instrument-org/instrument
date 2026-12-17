import { publisher } from "@/electron-main/rpc/publisher";
import {
  appWindowIdOf,
  isPrivateAppWindow,
} from "@/electron-main/windows/app-window-ids";
import { type TabCommand } from "@/client/components/window/tab-ops";
import {
  KEPT_STATE_CHANNEL,
  type TabsAsk,
  type TabsChanged,
  WINDOW_KEPT_FILE,
} from "@/shared/kept-state";
import { BrowserWindow, ipcMain, type WebContents } from "electron";

import { logger } from "../../lib/electron-logger";
import {
  changeWindowKept,
  isSharedWith,
  keepTabChanges,
  keptTabsOf,
} from "./kept-state";
import { keptTabIds, makeTabGuest } from "./tab-guests";
import { outcomeOfAsk, tabMembersIn, TabsAskSchema } from "./tab-service";

/**
 * Applies one ask to the tabs as they are kept now, keeps what it changed
 * and tells the windows: every window sharing those groups what changed in
 * them (the private windows a private window's, the rest the rest's), and
 * the window that asked its own pages' too, with the ask this answers,
 * changes or none. A page tab the ask opened has its guest made, in `host`, once
 * the tab is kept. Answers what the change answers.
 */
function applyTabAsk(
  ask: TabsAsk,
  {
    asker,
    host,
    isPrivate: privateAsk,
  }: {
    /** The window that asked; none for an ask of main's own. */
    asker?: WebContents;
    /** The window that mounts the guest the ask opens, by its web contents. */
    host: number | undefined;
    /** For an ask of main's own, whether it is of the private windows' groups. */
    isPrivate?: boolean;
  },
): unknown {
  const windowId = asker === undefined ? undefined : appWindowIdOf(asker.id);
  const isPrivate =
    windowId === undefined ? privateAsk === true : isPrivateAppWindow(windowId);
  if (ask.windowKey !== undefined) {
    answerWindowKeptAsk(ask, ask.windowKey, { asker, windowId });
    return undefined;
  }
  const { groups, own } = keptTabsOf(windowId, { isPrivate });
  const members = new Map([
    ...tabMembersIn("groups", groups),
    ...tabMembersIn(WINDOW_KEPT_FILE, own),
  ]);
  let outcome: ReturnType<typeof outcomeOfAsk> = {
    changes: [],
    value: undefined,
  };
  try {
    outcome = outcomeOfAsk(members, ask);
  } catch (error) {
    logger.error(`Could not apply the tab change ${ask.command.op}`, error);
  }
  const { changes } = outcome;
  keepTabChanges(windowId, changes, { isPrivate });
  if (ask.guest !== undefined) {
    const kept = keptTabsOf(windowId, { isPrivate });
    const { up } = keptTabIds([
      { file: "groups", keys: kept.groups },
      { file: WINDOW_KEPT_FILE, keys: kept.own },
    ]);
    if (up.has(ask.guest.id)) {
      makeTabGuest(ask.guest, host);
    }
  }
  const shared = changes.filter(([file]) => file !== WINDOW_KEPT_FILE);
  if (shared.length > 0) {
    publisher.publish("window.tab-groups-changed", null);
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) {
      continue;
    }
    if (window.webContents === asker) {
      window.webContents.send(KEPT_STATE_CHANNEL.tabsChanged, {
        answers: ask.id,
        changes,
      } satisfies TabsChanged);
    } else if (
      shared.length > 0 &&
      isSharedWith(window.webContents.id, isPrivate)
    ) {
      window.webContents.send(KEPT_STATE_CHANNEL.tabsChanged, {
        changes: shared,
      } satisfies TabsChanged);
    }
  }
  return outcome.value;
}

/**
 * Applies one change a window asked of a value that main alone writes, its
 * tabs, the groups it lists or the wells (`changeWindowKept`), and tells
 * that window what it is now, with the ask this answers, changes or none.
 * The wells are every window's, which `changeProjectWells` tells as well.
 */
function answerWindowKeptAsk(
  ask: TabsAsk,
  key: string,
  {
    asker,
    windowId,
  }: { asker: undefined | WebContents; windowId: string | undefined },
) {
  const { args, op } = ask.command;
  let changes: TabsChanged["changes"] = [];
  if (windowId !== undefined) {
    try {
      changes = changeWindowKept(windowId, key, { arg: args[0], op });
    } catch (error) {
      logger.error(`Could not apply the tab change ${op}`, error);
    }
  }
  if (asker !== undefined && !asker.isDestroyed()) {
    asker.send(KEPT_STATE_CHANNEL.tabsChanged, {
      answers: ask.id,
      changes,
    } satisfies TabsChanged);
  }
}

let ownAsks = 0;

/**
 * One change main asks of the shared tab groups itself, as it answers an
 * agent, applied after whatever the windows asked before it. Answers what
 * the change answers.
 */
export function askTabsInMain(
  command: TabCommand,
  {
    host,
    isPrivate,
  }: {
    host?: number | undefined;
    /** Whether it changes the private windows' groups: an ask for a private chat. */
    isPrivate?: boolean;
  } = {},
): unknown {
  ownAsks += 1;
  const { guest, ...change } = command;
  return applyTabAsk(
    {
      command: change,
      ...(guest === undefined ? {} : { guest }),
      id: `main-${ownAsks.toString()}`,
    },
    { host, isPrivate },
  );
}

/**
 * Answers each change a window asks of the tabs (`tab-service.ts`): applied
 * to them as they are kept now, each ask after the one before it, a page it
 * opens mounted in the window that asked. Apart from the kept state, which
 * the first window reads before the tab model loads.
 */
export function serveTabAsks() {
  ipcMain.on(KEPT_STATE_CHANNEL.tabs, (event, sent: unknown) => {
    const ask = TabsAskSchema.safeParse(sent).data;
    if (ask === undefined) {
      return;
    }
    applyTabAsk(ask, { asker: event.sender, host: event.sender.id });
  });
}
