import type { Dispatcher } from "undici";

import { EventEmitter } from "node:events";
import net from "node:net";

/**
 * Routes a thread's `fetch` by the system's proxy settings, PAC files
 * included, as Chromium routes the windows. Node's own fetch reads none of
 * them, so on a network that allows the web only through a proxy every call
 * Node makes fails while the in-app browser works.
 *
 * What the system names for an origin comes from a lookup the host supplies:
 * Studio's main asks Electron's session, and the bash worker, which cannot
 * call Electron, asks main. The answer is kept for `ROUTE_TTL_MS`, so a
 * request waits on a lookup only when its origin's answer is missing or
 * stale. An answer of DIRECT, the usual one, hands the request to the
 * dispatcher Node's fetch had before this one, unchanged; a lookup that
 * fails, times out or names nothing this can use goes DIRECT too.
 */

/** Where a request goes: straight to its origin, or through a proxy at `uri`. */
export type ProxyRoute = { kind: "direct" } | { kind: "proxy"; uri: string };

export const DIRECT: ProxyRoute = { kind: "direct" };

/** How long an origin's answer is used before it is asked again. */
export const ROUTE_TTL_MS = 30_000;

/** How long a request waits on a lookup before it goes DIRECT. */
export const RESOLVE_TIMEOUT_MS = 5_000;

type Log = (message: string) => void;

/**
 * The route a PAC result (`PROXY a:1; DIRECT`) gives: its first entry this
 * can follow, and the kinds of entries passed over before it. SOCKS and QUIC
 * entries are passed over, since undici's SOCKS support is experimental and
 * it has no QUIC; with nothing usable after them the route is DIRECT.
 * Chromium tries a list's later entries when an earlier proxy fails, which
 * this does not: the first usable entry is the route.
 */
export function routeFromPac(result: string): {
  passedOver: string[];
  route: ProxyRoute;
} {
  const passedOver: string[] = [];
  for (const entry of result.split(";")) {
    const [kind = "", hostPort, ...rest] = entry.trim().split(/\s+/);
    const scheme = kind.toUpperCase();
    if (scheme === "") {
      continue;
    }
    if (scheme === "DIRECT") {
      return { passedOver, route: DIRECT };
    }
    const proxyScheme =
      scheme === "PROXY" ? "http" : scheme === "HTTPS" ? "https" : undefined;
    const uri =
      proxyScheme && hostPort && rest.length === 0
        ? proxyUri(proxyScheme, hostPort)
        : undefined;
    if (uri === undefined) {
      passedOver.push(scheme);
      continue;
    }
    return { passedOver, route: { kind: "proxy", uri } };
  }
  return { passedOver, route: DIRECT };
}

function proxyUri(scheme: "http" | "https", hostPort: string) {
  try {
    const url = new URL(`${scheme}://${hostPort}`);
    return url.username || url.password || url.pathname !== "/"
      ? undefined
      : url.origin;
  } catch {
    return undefined;
  }
}

/**
 * The origin a request to `url` is looked up by, or `undefined` for one that
 * never goes through a proxy: loopback, a Unix socket, or a scheme other than
 * HTTP. A WebSocket URL is looked up as the HTTP origin it opens on.
 */
export function proxiedOrigin(url: string | URL | undefined) {
  if (url === undefined) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(String(url).replace(/^ws(s?):/i, "http$1:"));
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return undefined;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  ) {
    return undefined;
  }
  return parsed.origin;
}

function onceLogger(log: Log) {
  const logged = new Set<string>();
  return (key: string, message: string) => {
    if (!logged.has(key)) {
      logged.add(key);
      log(message);
    }
  };
}

/**
 * Turns a PAC lookup (Electron's `resolveProxy`, which answers for a URL) into
 * a route lookup by origin, logging once each kind of entry it passes over
 * and each proxy it uses. `undefined` means there is no one to ask yet.
 */
export function routeLookupFromPac(
  resolveProxy: (url: string) => Promise<string> | undefined,
  log: Log = (message) => console.warn(message),
): (origin: string) => Promise<ProxyRoute> | undefined {
  const logOnce = onceLogger(log);
  return (origin) =>
    resolveProxy(`${origin}/`)?.then((result) => {
      const { passedOver, route } = routeFromPac(result);
      for (const kind of passedOver) {
        logOnce(
          `passed:${kind}`,
          `System proxy: ${kind} entries are not supported, passed over in "${result}"`,
        );
      }
      if (route.kind === "proxy") {
        logOnce(`proxy:${route.uri}`, `System proxy: using ${route.uri}`);
      }
      return route;
    });
}

export interface ProxyRoutes {
  /**
   * The route for `origin` as the lookup answers it, for another process or
   * thread that keeps routes of its own: it fails where the lookup fails or
   * there is no one to ask, so what was never answered is not kept there as
   * DIRECT, and it has no timeout, since the one asking has its own.
   */
  answer(origin: string): Promise<ProxyRoute>;
  /**
   * The last route known for `origin`, fresh or not, without waiting; a
   * stale or missing one is looked up again for next time.
   */
  lastKnown(origin: string): ProxyRoute | undefined;
  /**
   * The route for `origin`: the kept one while it is fresh, else a lookup,
   * which goes DIRECT when it fails or takes longer than the timeout.
   */
  route(origin: string): Promise<ProxyRoute>;
  /** The route kept for `origin` while it is fresh. */
  kept(origin: string): ProxyRoute | undefined;
}

/**
 * Keeps each origin's route for `ROUTE_TTL_MS`, with one lookup in flight per
 * origin. A lookup that fails or has no one to ask goes DIRECT and is not
 * kept, so the next request asks again; a slow one goes DIRECT for the
 * request waiting on it and is kept when it answers.
 */
export function createProxyRoutes({
  log = (message) => console.warn(message),
  lookUp,
  now = Date.now,
  timeoutMs = RESOLVE_TIMEOUT_MS,
}: {
  log?: Log;
  /** The route for an origin, or `undefined` while there is no one to ask. */
  lookUp: (origin: string) => Promise<ProxyRoute> | undefined;
  now?: () => number;
  timeoutMs?: number;
}): ProxyRoutes {
  const kept = new Map<string, { route: ProxyRoute; until: number }>();
  const lookups = new Map<string, Promise<ProxyRoute>>();
  const logOnce = onceLogger(log);
  const failed = (error: unknown): ProxyRoute => {
    logOnce(
      "failed",
      `System proxy: lookup failed, going direct: ${String(error)}`,
    );
    return DIRECT;
  };

  /** The lookup for `origin`, one at a time, or `undefined` while there is no one to ask. */
  function lookUpOnce(origin: string): Promise<ProxyRoute> | undefined {
    const inFlight = lookups.get(origin);
    if (inFlight) {
      return inFlight;
    }
    let answer: Promise<ProxyRoute> | undefined;
    try {
      answer = lookUp(origin);
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    const lookup = answer
      ?.then((route) => {
        kept.set(origin, { route, until: now() + ROUTE_TTL_MS });
        return route;
      })
      .finally(() => lookups.delete(origin));
    if (lookup) {
      lookups.set(origin, lookup);
    }
    return lookup;
  }

  function fresh(origin: string) {
    const known = kept.get(origin);
    return known && known.until > now() ? known.route : undefined;
  }

  return {
    async answer(origin) {
      const route = fresh(origin) ?? (await lookUpOnce(origin));
      if (route === undefined) {
        throw new Error("There is no one to ask for the system's proxy yet");
      }
      return route;
    },
    kept: fresh,
    lastKnown(origin) {
      if (fresh(origin) === undefined) {
        void lookUpOnce(origin)?.catch(failed);
      }
      return kept.get(origin)?.route;
    },
    route(origin) {
      const known = fresh(origin);
      if (known) {
        return Promise.resolve(known);
      }
      const lookup = lookUpOnce(origin)?.catch(failed);
      if (lookup === undefined) {
        return Promise.resolve(DIRECT);
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          logOnce(
            "timeout",
            `System proxy: no answer in ${timeoutMs} ms, going direct`,
          );
          resolve(DIRECT);
        }, timeoutMs);
        void lookup.then((route) => {
          clearTimeout(timer);
          resolve(route);
        });
      });
    },
  };
}

/** The proxy a request to `url` goes through by `routes`, or `undefined` when it goes direct. */
export async function proxyFor(
  routes: ProxyRoutes,
  url: string,
): Promise<string | undefined> {
  const origin = proxiedOrigin(url);
  if (origin === undefined) {
    return undefined;
  }
  const route = await routes.route(origin);
  return route.kind === "proxy" ? route.uri : undefined;
}

/**
 * The same without waiting: the last answer known for `url`'s origin, or
 * `undefined` when it goes direct or no answer has come yet.
 */
export function lastKnownProxyFor(
  routes: ProxyRoutes,
  url: string,
): string | undefined {
  const origin = proxiedOrigin(url);
  const route = origin === undefined ? undefined : routes.lastKnown(origin);
  return route?.kind === "proxy" ? route.uri : undefined;
}

/**
 * A dispatcher that sends each request by its origin's route. A request whose
 * origin's route is kept is handed on at once; one that waits on a lookup is
 * handed on when the answer comes, which Node's fetch allows, since it aborts
 * a request canceled meanwhile as soon as it starts.
 */
export function createSystemProxyDispatcher({
  direct,
  log = (message) => console.warn(message),
  makeProxyAgent,
  routes,
}: {
  /** The dispatcher a DIRECT route uses: the one Node's fetch had. */
  direct: Dispatcher;
  log?: Log;
  /** A dispatcher that sends requests through the proxy at `uri`. */
  makeProxyAgent: (uri: string) => Promise<Dispatcher>;
  routes: ProxyRoutes;
}): Dispatcher {
  const agents = new Map<string, Promise<Dispatcher>>();
  const logOnce = onceLogger(log);

  function agentFor(uri: string) {
    let agent = agents.get(uri);
    if (agent === undefined) {
      agent = makeProxyAgent(uri);
      agents.set(uri, agent);
      void agent.catch(() => agents.delete(uri));
    }
    return agent;
  }

  async function dispatchLater(
    route: Promise<ProxyRoute>,
    options: Dispatcher.DispatchOptions,
    handler: Dispatcher.DispatchHandler,
  ) {
    const settled = await route;
    let target = direct;
    if (settled.kind === "proxy") {
      try {
        target = await agentFor(settled.uri);
      } catch (error) {
        logOnce(
          `agent:${settled.uri}`,
          `System proxy: could not use ${settled.uri}, going direct: ${String(error)}`,
        );
      }
    }
    try {
      target.dispatch(options, handler);
    } catch (error) {
      failRequest(handler, error);
    }
  }

  const dispatcher = Object.assign(new EventEmitter(), {
    async close() {
      await Promise.all(
        [...agents.values()].map(async (agent) => (await agent).close()),
      );
    },
    async destroy() {
      await Promise.all(
        [...agents.values()].map(async (agent) => (await agent).destroy()),
      );
    },
    dispatch(
      options: Dispatcher.DispatchOptions,
      handler: Dispatcher.DispatchHandler,
    ): boolean {
      const origin = proxiedOrigin(
        options.origin === undefined ? undefined : String(options.origin),
      );
      if (origin === undefined) {
        return direct.dispatch(options, handler);
      }
      const known = routes.kept(origin);
      if (known?.kind === "direct") {
        return direct.dispatch(options, handler);
      }
      void dispatchLater(
        known ? Promise.resolve(known) : routes.route(origin),
        options,
        handler,
      );
      return true;
    },
  });
  // Only `dispatch` is ever called on the global dispatcher (Node's fetch and
  // undici's own API both go through it); `close` and `destroy` let it be
  // put away like any other.
  return dispatcher as unknown as Dispatcher;
}

/**
 * Ends a request that failed before it reached a dispatcher, through whichever
 * of undici's two handler shapes it has.
 */
function failRequest(handler: Dispatcher.DispatchHandler, error: unknown) {
  const failure = error instanceof Error ? error : new Error(String(error));
  if (handler.onError) {
    handler.onError(failure);
  } else {
    handler.onResponseError?.(
      undefined as unknown as Dispatcher.DispatchController,
      failure,
    );
  }
}

/**
 * An undici agent for the proxy at `uri`. undici is imported here, only once
 * a proxy is named, so it stays off the startup bundle.
 */
async function undiciProxyAgent(uri: string): Promise<Dispatcher> {
  const { ProxyAgent } = await import("undici");
  // `proxyTunnel: false` sends a plain-HTTP request to the proxy as Chromium
  // does, rather than through CONNECT, which some proxies allow only to port
  // 443.
  return new ProxyAgent({ proxyTunnel: false, uri });
}

// Where undici, Node's bundled copy and the npm package alike, keeps the
// dispatcher `fetch` uses when it is given none.
const GLOBAL_DISPATCHER = Symbol.for("undici.globalDispatcher.1");
const GLOBAL_DISPATCHER_V2 = Symbol.for("undici.globalDispatcher.2");

type GlobalWithDispatcher = typeof globalThis & {
  [GLOBAL_DISPATCHER]?: Dispatcher;
  [GLOBAL_DISPATCHER_V2]?: Dispatcher;
};

/**
 * How long a connection to one of a host's addresses has before the next is
 * tried. Node drops an attempt when it moves on and allows each 250 ms, so on
 * a satellite, VPN or weak connection it drops the address that works and
 * fails on one that does not (nodejs/node PR 67919 keeps the attempts going).
 * This is long enough for a first packet lost once, which is sent again
 * after about a second.
 */
const CONNECT_ATTEMPT_TIMEOUT_MS = 2000;

/** The routes this thread's `fetch` follows, once `installProxyDispatcher` put them there. */
let installedRoutes: ProxyRoutes | undefined;

/**
 * Puts a dispatcher following `routes` under this thread's global `fetch`.
 * Called once per thread, before anything there fetches.
 *
 * Node's fetch makes its own dispatcher when its undici first loads, which
 * reading the global `Response` does; that one is kept as the DIRECT route,
 * so a request with no proxy goes exactly as it did. A process started with
 * `NODE_USE_ENV_PROXY` already routes by the proxy environment variables, and
 * keeps doing so.
 */
export function installProxyDispatcher({
  log = (message) => console.warn(message),
  makeProxyAgent = undiciProxyAgent,
  routes,
}: {
  log?: Log;
  makeProxyAgent?: (uri: string) => Promise<Dispatcher>;
  routes: ProxyRoutes;
}) {
  // Node keeps this per thread, and it holds for a direct route as well.
  net.setDefaultAutoSelectFamilyAttemptTimeout(
    Math.max(
      net.getDefaultAutoSelectFamilyAttemptTimeout(),
      CONNECT_ATTEMPT_TIMEOUT_MS,
    ),
  );
  const global = globalThis as GlobalWithDispatcher;
  Reflect.get(globalThis, "Response");
  const direct = global[GLOBAL_DISPATCHER];
  if (direct === undefined) {
    log("System proxy: Node's fetch has no dispatcher, left as is");
    return;
  }
  if (direct.constructor.name === "EnvHttpProxyAgent") {
    log("System proxy: following the proxy environment variables");
    return;
  }
  const dispatcher = createSystemProxyDispatcher({
    direct,
    log,
    makeProxyAgent,
    routes,
  });
  global[GLOBAL_DISPATCHER] = dispatcher;
  global[GLOBAL_DISPATCHER_V2] = dispatcher;
  installedRoutes = routes;
}

/** The route this thread's `fetch` takes to `origin`. DIRECT where no routes were installed. */
export function installedRoute(origin: string): Promise<ProxyRoute> {
  return installedRoutes?.route(origin) ?? Promise.resolve(DIRECT);
}

/**
 * The same as the lookup answers it, failing where it fails
 * (`ProxyRoutes.answer`), which the host's process asks main for and the bash
 * worker the host.
 */
export function installedRouteAnswer(origin: string): Promise<ProxyRoute> {
  return installedRoutes?.answer(origin) ?? Promise.resolve(DIRECT);
}

/**
 * The proxy this thread's `fetch` last knew for `url`, without waiting, or
 * `undefined` when it goes direct, no answer has come yet, or no routes were
 * installed.
 */
export function lastKnownInstalledProxyFor(url: string): string | undefined {
  return installedRoutes && lastKnownProxyFor(installedRoutes, url);
}
