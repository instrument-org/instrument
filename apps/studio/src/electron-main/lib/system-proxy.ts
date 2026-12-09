import {
  createProxyRoutes,
  installProxyDispatcher,
  lastKnownProxyFor,
  proxyFor,
  routeLookupFromPac,
} from "@instrument-org/workspace/system-proxy";
import { app, session } from "electron";

/**
 * Main's routes by the system's proxy settings, PAC files included. Each
 * origin is asked of `session.defaultSession.resolveProxy`, the session
 * `net.fetch` uses; no session is given proxy settings of its own, so every
 * one follows the system's. Before the app is ready there is no one to ask,
 * and a request goes DIRECT.
 */
const routes = createProxyRoutes({
  lookUp: routeLookupFromPac((url) =>
    app.isReady() ? session.defaultSession.resolveProxy(url) : undefined,
  ),
});

/**
 * Routes the main process's `fetch` (Node's, which the platform API client,
 * the workspace and the model gateway all use) by the system's proxy
 * settings, as Chromium routes the windows. Called once, early in main,
 * before anything fetches. The bash worker's `fetch` asks main for the same
 * routes.
 */
export function installSystemProxy() {
  installProxyDispatcher({ routes });
}

/**
 * The proxy the system names for `url` (an `http`, `https`, `ws` or `wss`
 * one), from the same answers main's `fetch` follows, or `undefined` when it
 * goes direct. For what makes its own connections rather than going through
 * `fetch`.
 */
export function systemProxyFor(url: string): Promise<string | undefined> {
  return proxyFor(routes, url);
}

/**
 * The same without waiting, for what has to answer at once: the last answer
 * known, which a missing or stale one asks again for next time.
 */
export function lastKnownSystemProxyFor(url: string): string | undefined {
  return lastKnownProxyFor(routes, url);
}
