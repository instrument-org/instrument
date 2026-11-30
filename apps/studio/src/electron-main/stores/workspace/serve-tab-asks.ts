import { publisher } from "@/electron-main/rpc/publisher";
import { appWindowIdOf } from "@/electron-main/windows/app-window-ids";
import { type TabCommand } from "@/client/components/window/tab-ops";
import {
  type AgentClosed,
  KEPT_STATE_CHANNEL,
  type TabsAsk,
  type TabsChanged,
  WINDOW_KEPT_FILE,
} from "@/shared/kept-state";
import { BrowserWindow, ipcMain, type WebContents } from "electron";

import { logger } from "../../lib/electron-logger";
import { keepTabChanges, keptTabsOf } from "./kept-state";
import { keptTabIds, makeTabGuest } from "./tab-guests";
import { outcomeOfAsk, tabMembersIn, TabsAskSchema } from "./tab-service";

/**
 * Applies one ask to the tabs as they are kept now, keeps what it changed
 * and tells the windows: every window what changed in the groups, and the
 * window that asked its own pages' too, with the ask this answers, changes
 * or none. A page tab the ask opened has its guest made, in `host`, once
 * the tab is kept. An agent's close is told with the change that makes it
 * (`closed`). Answers what the change answers.
 */
function applyTabAsk(
  ask: TabsAsk,
  {
    asker,
    closed,
    host,
  }: {
    /** The window that asked; none for an ask of main's own. */
    asker?: WebContents;
    closed?: AgentClosed | undefined;
    /** The window that mounts the guest the ask opens, by its web contents. */
    host: number | undefined;
  },
): unknown {
  const windowId = asker === undefined ? undefined : appWindowIdOf(asker.id);
  const { groups, own } = keptTabsOf(windowId);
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
  keepTabChanges(windowId, changes);
  if (ask.guest !== undefined) {
    const kept = keptTabsOf(windowId);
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
  const told = closed === undefined || shared.length === 0 ? {} : { closed };
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) {
      continue;
    }
    if (window.webContents === asker) {
      window.webContents.send(KEPT_STATE_CHANNEL.tabsChanged, {
        answers: ask.id,
        changes,
        ...told,
      } satisfies TabsChanged);
    } else if (shared.length > 0) {
      window.webContents.send(KEPT_STATE_CHANNEL.tabsChanged, {
        changes: shared,
        ...told,
      } satisfies TabsChanged);
    }
  }
  return outcome.value;
}

let ownAsks = 0;

/**
 * One change main asks of the shared tab groups itself, as it answers an
 * agent, applied after whatever the windows asked before it, with what an
 * agent's close took out where it is one (`closed`). Answers what the change
 * answers.
 */
export function askTabsInMain(
  command: TabCommand,
  { closed, host }: { closed?: AgentClosed; host?: number | undefined } = {},
): unknown {
  ownAsks += 1;
  const { guest, ...change } = command;
  return applyTabAsk(
    {
      command: change,
      ...(guest === undefined ? {} : { guest }),
      id: `main-${ownAsks.toString()}`,
    },
    { closed, host },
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
