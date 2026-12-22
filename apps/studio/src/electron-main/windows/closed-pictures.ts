import {
  everyClosedEntry,
  everyKeptTabs,
  forgetWindowKeptState,
  getWindowKeptState,
} from "@/electron-main/stores/workspace/kept-state";
import { closedListOf } from "@/electron-main/stores/workspace/closed-list";
import { keepsHistory } from "@/electron-main/stores/workspace/preferences";
import { tabMembersIn } from "@/electron-main/stores/workspace/tab-service";
import { APP_TABS_KEY } from "@/shared/kept-state";
import { closedPictureKeys, openPictureKeys } from "@/shared/tab-pictures";
import { joinTabGroups } from "@/shared/window/tab-members";

import { forgetPictures, keepOnlyPictures } from "./tab-pictures";

/**
 * How long a closed tab group's pictures live: as long as an entry on some
 * window's closed list brings the group back, while history is saved. With
 * it off they go as the group closes.
 */

/**
 * Throws away the pictures of what a window (`from`) says is gone, but for
 * those its closed list still keeps (`closed`) and those another window's
 * does. The window's own list is taken from it alone, since what main keeps
 * of that list can be a change behind.
 */
export async function forgetUnlistedPictures({
  closed = [],
  from,
  keys,
}: {
  closed?: readonly string[] | undefined;
  from?: string | undefined;
  keys: readonly string[];
}): Promise<void> {
  const kept = keepsHistory()
    ? new Set([...closed, ...listedKeys({ except: from })])
    : new Set<string>();
  await forgetPictures(keys.filter((key) => !kept.has(key)));
}

/** Throws away every picture but those of the tabs any window keeps, open or to come back, and of the closed lists. */
export async function sweepPictures(): Promise<void> {
  await keepOnlyPictures([
    ...everyKeptTabs().flatMap(({ file, keys }) =>
      openPictureKeys(joinTabGroups(new Map(tabMembersIn(file, keys)))),
    ),
    ...(keepsHistory() ? listedKeys() : []),
  ]);
}

/** Throws away every closed tab group's pictures, as history is turned off. */
export async function forgetClosedPictures(): Promise<void> {
  await forgetPictures(listedKeys());
}

/** Forgets a window that can no longer come back (`forgetWindowKeptState`), and the pictures only its closed list kept. */
export function forgetWindowAndPictures(windowId: string): void {
  const keys = (
    closedListOf(getWindowKeptState(windowId, APP_TABS_KEY)) ?? []
  ).flatMap(closedPictureKeys);
  forgetWindowKeptState(windowId);
  if (keys.length > 0) {
    void forgetUnlistedPictures({ keys });
  }
}

function listedKeys(which?: Parameters<typeof everyClosedEntry>[0]): string[] {
  return everyClosedEntry(which).flatMap(closedPictureKeys);
}
