import { type TabRouter } from "@/client/lib/tab-router";
import { type TabId } from "@/shared/tabs";

/**
 * The single source of per-tab routers, keyed by tab id. The app window
 * creates a tab's router on first appearance and stores it here (and prunes
 * closed tabs); the window's chrome (which lives outside any per-tab
 * `RouterProvider`) and its command stream read routers back out to drive the
 * active tab's navigation.
 *
 * Kept a leaf: `TabRouter` is a type-only import so this doesn't pull in
 * tab-router's routeTree/error-component chain, which loops back here.
 */
const registry = new Map<TabId, TabRouter>();

/** Each registered router's history subscription, let go with the router. */
const unsubscribes = new Map<TabId, () => void>();

/** Called as any tab's router moves, the moment its history does (`onTabRouterMoved`). */
const movedListeners = new Set<() => void>();

/**
 * Calls `listener` as any tab's router moves, before the route it moved to
 * resolves, so what reads a router's place reads it again. Hands back how
 * to stop.
 */
export function onTabRouterMoved(listener: () => void): () => void {
  movedListeners.add(listener);
  return () => {
    movedListeners.delete(listener);
  };
}

function routerMoved() {
  for (const listener of movedListeners) {
    listener();
  }
}

export function getTabRouter(id: null | TabId) {
  return id ? registry.get(id) : undefined;
}

/** The live router map, for the window to render each open tab. */
export function getTabRouters(): ReadonlyMap<TabId, TabRouter> {
  return registry;
}

/** Drop routers whose tab is no longer open (also clears speculative routers
 * created during an abandoned transition render). */
export function pruneTabRouters(liveIds: ReadonlySet<TabId>) {
  for (const id of registry.keys()) {
    if (!liveIds.has(id)) {
      registry.delete(id);
      unsubscribes.get(id)?.();
      unsubscribes.delete(id);
    }
  }
}

export function setTabRouter(id: TabId, router: TabRouter) {
  unsubscribes.get(id)?.();
  registry.set(id, router);
  // A router starts where its tab stands, so registering it moves nothing.
  unsubscribes.set(id, router.history.subscribe(routerMoved));
}
