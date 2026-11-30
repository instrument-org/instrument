import { DefaultErrorComponent } from "@/client/components/default-error-component";
import { NotFoundRouteComponent } from "@/client/components/not-found";
import { type TabHistory } from "@/shared/tabs";
import { QueryClient } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter as createTanStackRouter,
} from "@tanstack/react-router";

import { routeTree } from "../routeTree.gen";
import { LOCAL_RPC_DEFAULTS } from "./local-rpc-defaults";
import { routerEntries } from "./tab-router-history";
import { captureComponentError } from "./capture-exception";

/**
 * One QueryClient shared by every per-tab router in the app window so tabs
 * share the local RPC cache. Each tab still gets its own router (own memory
 * history, own route state) so switching tabs preserves scroll/selection and
 * gives each tab independent back/forward, like browser tabs.
 */
export const sharedQueryClient = new QueryClient({
  defaultOptions: LOCAL_RPC_DEFAULTS,
});

export type TabRouter = ReturnType<typeof createTabRouter>;

export function createTabRouter({
  history,
  pathname,
}: {
  history?: TabHistory;
  pathname: string;
}) {
  // Only restore a non-empty stack: createMemoryHistory throws on an empty
  // initialEntries / out-of-range index, and once that bad value is persisted it
  // bricks every boot. Fall back to the tab's pathname otherwise.
  const restored = history && history.entries.length > 0 ? history : undefined;
  const entries = restored ? [...restored.entries] : [pathname];
  const index = restored
    ? Math.min(Math.max(restored.index, 0), entries.length - 1)
    : undefined;
  const memoryHistory = createMemoryHistory({
    initialEntries: entries,
    initialIndex: index,
  });
  // The memory history reads an initial index of 0 as none given and starts
  // at the last entry, so a tab restored at the start of its history is
  // walked back there before anything subscribes to it.
  if (index === 0 && entries.length > 1) {
    memoryHistory.go(-(entries.length - 1));
  }
  const router = createTanStackRouter({
    context: { queryClient: sharedQueryClient },
    defaultErrorComponent: DefaultErrorComponent,
    defaultNotFoundComponent: NotFoundRouteComponent,
    defaultOnCatch: captureComponentError,
    defaultPreload: false,
    history: memoryHistory,
    routeTree,
    // Every tab's router runs in the one document, where the router's own
    // restoration would move other tabs' screens; each tab keeps its scrolls
    // within its own screen instead (`entry-scrolls.ts`).
    scrollRestoration: false,
  });
  routerEntries.set(router, entries);
  return router;
}
