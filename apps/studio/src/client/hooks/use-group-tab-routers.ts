import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { matchScreen, sameHref } from "@/shared/window/window-href";
import {
  deleteGroupTabRouter,
  getGroupTabRouter,
  groupTabRouterIds,
  setGroupTabRouter,
} from "@/client/lib/group-tab-router-registry";
import { forgetTab } from "@/client/lib/kept-by-tab";
import { createTabRouter } from "@/client/lib/tab-router";
import {
  getRouterHistory,
  rewriteRouterHistory,
} from "@/client/lib/tab-router-history";
import { type TabHistory } from "@/shared/tabs";
import { useEffect, useRef } from "react";

/** What each router stopped listening with, by tab id. */
const unsubscribes = new Map<string, () => void>();

/** The visit each tab's router was made for, by tab id. */
const routerVisits = new Map<string, string>();

/** Tabs whose routers were made for a file since the last commit, to preload once it lands. */
const filesToPreload = new Set<string>();

/**
 * Backs every screen tab of the window's groups with a router of its own,
 * made from where the tab stands and the history it keeps, and tells the tab
 * each time its router moves, so the tab comes back after a launch where it
 * stood. A tab moved some other way (sent to another address, replaced in
 * place, stepped to another visit) gets a router made afresh at its new
 * place, and one whose history alone changed keeps its router. Made during render, as the window's own tabs' routers are, so a
 * tab is drawn with its router the first time; a closed tab's router, and
 * what its screen kept (`kept-by-tab.ts`), are let go once the change
 * commits.
 *
 * A router made for a file after the window's first commit, which is a tab
 * just opened or moved there rather than one brought back at launch, is
 * preloaded: its route's loader starts the file downloading where a cloud
 * service keeps it by name only, so a tab opened behind another has its file
 * by the time it comes up. Tabs brought back at launch are left to load when
 * shown, or a launch would download every file in every tab.
 */
export function useGroupTabRouters(
  tabs: readonly WindowTab[],
  onMoved: (id: string, moved: { history: TabHistory; href: string }) => void,
) {
  const hasCommitted = useRef(false);
  for (const tab of tabs) {
    if (tab.kind !== "screen") {
      continue;
    }
    const existing = getGroupTabRouter(tab.id);
    if (
      existing &&
      routerVisits.get(tab.id) === visitIdOf(tab) &&
      sameHref(existing.history.location.href, tab.href)
    ) {
      // A folder renamed or moved is followed in the tab's history as it is
      // kept, which the router's own, whole in every move it tells, would
      // write over.
      const { history } = tab;
      if (
        history?.entries.length === existing.history.length &&
        history.index === existing.history.location.state.__TSR_index
      ) {
        rewriteRouterHistory(
          existing,
          (href, index) => history.entries[index] ?? href,
        );
      }
      continue;
    }
    routerVisits.set(tab.id, visitIdOf(tab));
    unsubscribes.get(tab.id)?.();
    const router = createTabRouter({
      ...(tab.history ? { history: tab.history } : {}),
      pathname: tab.href,
    });
    const { id } = tab;
    unsubscribes.set(
      id,
      router.history.subscribe(() => {
        onMoved(id, {
          history: getRouterHistory(router),
          href: router.history.location.href,
        });
      }),
    );
    setGroupTabRouter(id, router);
    const screen = matchScreen(tab.href);
    if (screen.kind === "computer" && screen.file !== undefined) {
      filesToPreload.add(id);
    }
  }
  const live = tabs
    .flatMap((tab) => (tab.kind === "screen" ? [tab.id] : []))
    .join("\n");
  useEffect(() => {
    const kept = new Set(live.split("\n"));
    for (const id of groupTabRouterIds()) {
      if (!kept.has(id)) {
        unsubscribes.get(id)?.();
        unsubscribes.delete(id);
        deleteGroupTabRouter(id);
        routerVisits.delete(id);
        forgetTab(id);
      }
    }
  }, [live]);
  useEffect(() => {
    // Routers made for the window's first commit are its tabs brought back.
    const isRestore = !hasCommitted.current;
    hasCommitted.current = true;
    for (const id of filesToPreload) {
      const router = getGroupTabRouter(id);
      if (router && !isRestore) {
        // `to` is only for the types: a given `href` is the address.
        void router.preloadRoute({
          href: router.history.location.href,
          to: ".",
        });
      }
    }
    filesToPreload.clear();
  });
}
