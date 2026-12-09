import type { Dispatcher } from "undici";

import { app, session } from "electron";
import { EventEmitter } from "node:events";

/**
 * Routes the main process's `fetch` (Node's, which the platform API client,
 * the workspace and the model gateway all use) by the system's proxy
 * settings, PAC files included, as Chromium routes the windows. Node's own
 * fetch reads none of them, so on a network that allows the web only through
 * a proxy every call from main failed while the in-app browser worked.
 *
 * Each origin is asked of `session.defaultSession.resolveProxy`, the session
 * `net.fetch` uses; no session is given proxy settings of its own, so every
 * one follows the system's. The answer is kept for `ROUTE_TTL_MS`, so a
 * request waits on a lookup only when its origin's answer is missing or
 * stale. An answer of DIRECT, the usual one, hands the request to the
 * dispatcher Node's fetch had before this one, unchanged; a lookup that
 * fails, times out or names nothing this can use goes DIRECT too.
 */

/** Where a request goes: straight to its origin, or through a proxy at `uri`. */
export type ProxyRoute = { kind: "direct" } | { kind: "proxy"; uri: string };

const DIRECT: ProxyRoute = { kind: "direct" };

/** How long an origin's answer is used before it is asked again. */
export const ROUTE_TTL_MS = 30_000;

/** How long a request waits on a lookup before it goes DIRECT. */
export const RESOLVE_TIMEOUT_MS = 5_000;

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
 * The origin a request is looked up by, or `undefined` for one that never
 * goes through a proxy: loopback, a Unix socket, or a scheme other than HTTP.
 */
function proxiedOrigin(origin: Dispatcher.DispatchOptions["origin"]) {
  if (origin === undefined) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(String(origin));
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return undefined;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  ) {
    return undefined;
  }
  return url.origin;
}

type DispatcherOptions = {
  /** The dispatcher a DIRECT route uses: the one Node's fetch had. */
  direct: Dispatcher;
  log?: (message: string) => void;
  /** A dispatcher that sends requests through the proxy at `uri`. */
  makeProxyAgent: (uri: string) => Promise<Dispatcher>;
  now?: () => number;
  /**
   * The PAC result for `url`, or `undefined` while there is no one to ask
   * (before the app is ready), which routes DIRECT without being kept.
   */
  resolveProxy: (url: string) => Promise<string> | undefined;
  timeoutMs?: number;
};

type KeptRoute = { route: ProxyRoute; until: number };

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
  now = Date.now,
  resolveProxy,
  timeoutMs = RESOLVE_TIMEOUT_MS,
}: DispatcherOptions): Dispatcher {
  const kept = new Map<string, KeptRoute>();
  const lookups = new Map<string, Promise<ProxyRoute>>();
  const agents = new Map<string, Promise<Dispatcher>>();
  const logged = new Set<string>();

  function logOnce(key: string, message: string) {
    if (!logged.has(key)) {
      logged.add(key);
      log(message);
    }
  }

  function lookUp(origin: string): Promise<ProxyRoute> {
    const inFlight = lookups.get(origin);
    if (inFlight) {
      return inFlight;
    }
    let answer: Promise<string> | undefined;
    try {
      answer = resolveProxy(`${origin}/`);
    } catch (error) {
      logOnce(
        "failed",
        `System proxy: lookup failed, going direct: ${String(error)}`,
      );
      return Promise.resolve(DIRECT);
    }
    if (answer === undefined) {
      return Promise.resolve(DIRECT);
    }
    const lookup = answer.then(
      (result) => {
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
        kept.set(origin, { route, until: now() + ROUTE_TTL_MS });
        return route;
      },
      (error: unknown) => {
        logOnce(
          "failed",
          `System proxy: lookup failed, going direct: ${String(error)}`,
        );
        return DIRECT;
      },
    );
    lookups.set(origin, lookup);
    void lookup.finally(() => lookups.delete(origin));
    return lookup;
  }

  function withTimeout(lookup: Promise<ProxyRoute>): Promise<ProxyRoute> {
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
  }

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
      const origin = proxiedOrigin(options.origin);
      if (origin === undefined) {
        return direct.dispatch(options, handler);
      }
      const known = kept.get(origin);
      if (known && known.until > now()) {
        if (known.route.kind === "direct") {
          return direct.dispatch(options, handler);
        }
        void dispatchLater(Promise.resolve(known.route), options, handler);
        return true;
      }
      void dispatchLater(withTimeout(lookUp(origin)), options, handler);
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

// Where undici, Node's bundled copy and the npm package alike, keeps the
// dispatcher `fetch` uses when it is given none.
const GLOBAL_DISPATCHER = Symbol.for("undici.globalDispatcher.1");
const GLOBAL_DISPATCHER_V2 = Symbol.for("undici.globalDispatcher.2");

type GlobalWithDispatcher = typeof globalThis & {
  [GLOBAL_DISPATCHER]?: Dispatcher;
  [GLOBAL_DISPATCHER_V2]?: Dispatcher;
};

/**
 * Puts the system-proxy dispatcher under Node's global `fetch`. Called once,
 * early in main, before anything fetches; the lookups wait for nothing, since
 * a request made before the app is ready goes DIRECT.
 *
 * Node's fetch makes its own dispatcher when its undici first loads, which
 * reading the global `Response` does; that one is kept as the DIRECT route,
 * so a request with no proxy goes exactly as it did. A process started with
 * `NODE_USE_ENV_PROXY` already routes by the proxy environment variables, and
 * keeps doing so.
 */
export function installSystemProxy() {
  const global = globalThis as GlobalWithDispatcher;
  void globalThis.Response;
  const direct = global[GLOBAL_DISPATCHER];
  if (direct === undefined) {
    console.warn("System proxy: Node's fetch has no dispatcher, left as is");
    return;
  }
  if (direct.constructor.name === "EnvHttpProxyAgent") {
    console.warn("System proxy: following the proxy environment variables");
    return;
  }
  const dispatcher = createSystemProxyDispatcher({
    direct,
    makeProxyAgent: async (uri) => {
      const { ProxyAgent } = await import("undici");
      // `proxyTunnel: false` sends a plain-HTTP request to the proxy as
      // Chromium does, rather than through CONNECT, which some proxies allow
      // only to port 443.
      return new ProxyAgent({ proxyTunnel: false, uri });
    },
    resolveProxy: (url) =>
      app.isReady() ? session.defaultSession.resolveProxy(url) : undefined,
  });
  global[GLOBAL_DISPATCHER] = dispatcher;
  global[GLOBAL_DISPATCHER_V2] = dispatcher;
}
