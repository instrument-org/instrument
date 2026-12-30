import { atom, useAtomValue, useSetAtom } from "jotai";
import { useLayoutEffect } from "react";

import { selectedTabIn, tabNamed } from "@/shared/window/tab-model";
import { matchScreen } from "@/shared/window/window-href";
import { type WindowTab } from "@/shared/window/window-tab";

import { useGroupTab } from "./group-tab";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

/** A file or folder a menu asked Info for, by where it is. */
type FileInfoAsk = {
  hostPath: string;
  kind: "file" | "folder";
  /** What the tab showed as it was asked (`shownIn`). */
  shown: string;
};

/**
 * What the Info card of each tab is about when a menu asked for it (a link to
 * a file, a part of the address, a place in the side panel), by the tab's id:
 * kept here since a menu over a tab is drawn outside its screen, and a chat
 * out of sight is not drawn at all.
 */
const asksAtom = atom<ReadonlyMap<string, FileInfoAsk>>(new Map());

/**
 * Asks for Info in the tab `from` names, the one the menu was raised in, or,
 * for a menu in no tab, in the tab up on the side with the keyboard, which is
 * where such a menu opens things.
 */
export const askFileInfoAtom = atom(
  null,
  (
    get,
    set,
    {
      from,
      hostPath,
      kind,
    }: Omit<FileInfoAsk, "shown"> & { from: string | undefined },
  ) => {
    const state = get(windowTabsAtom);
    const tab =
      from === undefined
        ? selectedTabIn(state, get(groupOnScreenAtom))
        : tabNamed(state.tabs, from);
    if (tab) {
      set(
        asksAtom,
        new Map(get(asksAtom)).set(tab.id, {
          hostPath,
          kind,
          shown: shownIn(tab),
        }),
      );
    }
  },
);

/** What Info was asked for in the tab this is drawn in, and what puts that away. */
export function useFileInfoAsk() {
  const tab = useGroupTab()?.id;
  const asks = useAtomValue(asksAtom);
  const setAsks = useSetAtom(asksAtom);
  return {
    asked: tab === undefined ? undefined : asks.get(tab),
    putAway: () => {
      setAsks((current) => asksWhere(current, (_ask, each) => each !== tab));
    },
  };
}

/**
 * Forgets what was asked in each tab that has closed or shows something else,
 * before that is painted. Mounted once per window.
 */
export function useFileInfoAsksUpkeep() {
  const { tabs } = useAtomValue(windowTabsAtom);
  const setAsks = useSetAtom(asksAtom);
  useLayoutEffect(() => {
    setAsks((current) =>
      asksWhere(current, (ask, id) => {
        const tab = tabs.find((each) => each.id === id);
        return tab !== undefined && shownIn(tab) === ask.shown;
      }),
    );
  }, [setAsks, tabs]);
}

/** The asks `keeps` says yes to: the same map when that is all of them. */
function asksWhere(
  asks: ReadonlyMap<string, FileInfoAsk>,
  keeps: (ask: FileInfoAsk, tab: string) => boolean,
): ReadonlyMap<string, FileInfoAsk> {
  const kept = [...asks].filter(([tab, ask]) => keeps(ask, tab));
  return kept.length === asks.size ? asks : new Map(kept);
}

/**
 * What a tab shows, for telling when it has gone somewhere else: a page's
 * address and a screen's path, without the places in them. Files keeps its
 * folder, file and selection in its search, so there it is the whole address.
 */
function shownIn(tab: WindowTab) {
  if (tab.kind === "page") {
    return tab.url?.replace(/#.*$/, "") ?? "";
  }
  return matchScreen(tab.href).kind === "computer"
    ? tab.href
    : tab.href.replace(/[?#].*$/, "");
}
