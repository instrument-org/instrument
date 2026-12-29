import { countCall } from "@/client/lib/calls-in-flight";
import { type WindowRouter } from "@/electron-main/rpc/routes";
import { WORKSPACE_PORT_WANTED } from "@/shared/workspace-port";
import {
  type ClientContext,
  type ClientLink,
  createORPCClient,
} from "@orpc/client";
import {
  type InferRouterInputs,
  type InferRouterOutputs,
  type RouterClient,
} from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";

import { type QueryClient } from "@tanstack/react-query";

import {
  HostLink,
  hostPortOf,
  refetchCutOffQueries,
  routeWorkspaceToHost,
} from "./host-link";
import { mainLink } from "./main-link";
import { MAIN_QUERY_DEFAULTS, ON_EACH_MOUNT, REMOTE } from "./query-defaults";

// Absent outside Electron, where everything goes to main.
const nonce = "api" in window ? window.api.workspacePortNonce : undefined;
const hostLink =
  nonce === undefined ? undefined : new HostLink({ interceptors: [countCall] });

/**
 * Fetches `queryClient`'s workspace queries that a run of the host ended
 * under again once the next run's port arrives (`refetchCutOffQueries`).
 */
export function refetchQueriesCutOffByHost(queryClient: QueryClient): void {
  if (hostLink) {
    refetchCutOffQueries(hostLink, queryClient);
  }
}

/** Calls `listener` as each run of the host is reached, the first included; returns what stops that. */
export function onHostRun(listener: () => void): () => void {
  return hostLink?.onPort(listener) ?? (() => undefined);
}

/** Calls `listener` once no run of the host follows. */
export function onHostStop(listener: () => void): void {
  hostLink?.onStop(listener);
}

/** Whether a run of the host answers this page now; always outside Electron. */
export function isWorkspaceUp(): boolean {
  return hostLink?.isUp ?? true;
}

/** Calls `listener` where `isWorkspaceUp` may have changed; returns what stops that. */
export function onWorkspaceUpChange(listener: () => void): () => void {
  return hostLink?.onUpChange(listener) ?? (() => undefined);
}

/**
 * `workspace.*` goes to the workspace's host process over a port of its
 * own, which the preload hands this page for each run of the host, and the
 * rest to main. A port to the host closing never reloads the page: the next
 * run's port takes its place, or main's word that none follows fails the
 * calls waiting for one.
 */
function pageLink(main: ClientLink<ClientContext>): ClientLink<ClientContext> {
  if (hostLink === undefined || nonce === undefined) {
    return main;
  }
  window.addEventListener("message", (event) => {
    const port = hostPortOf(event, { nonce, window });
    if (port === "stopped") {
      hostLink.stop();
    } else if (port) {
      hostLink.usePort(port);
    }
  });
  window.postMessage(WORKSPACE_PORT_WANTED, "*");
  return routeWorkspaceToHost({ host: hostLink, main });
}

const baseClient: RouterClient<WindowRouter> = createORPCClient(
  pageLink(mainLink),
);

/**
 * The window's one client for everything it asks: main's routes, and the
 * workspace's (`workspace.*`), which its host answers. Code that runs while
 * main waits on the window asks through `mainClient` (`main-client.ts`),
 * which reaches no host.
 */
export const rpcClient = createTanstackQueryUtils(baseClient, {
  experimental_defaults: {
    ...MAIN_QUERY_DEFAULTS,
    workspace: {
      // Files moved or trashed outside the app, a page's title rewritten.
      computer: { describe: ON_EACH_MOUNT, titles: ON_EACH_MOUNT },
      // An AI app installed since.
      memory: { sources: ON_EACH_MOUNT },
      // Matches in messages that arrived since Find last searched the text.
      message: { find: ON_EACH_MOUNT },
      providerConfig: { credits: { queryOptions: REMOTE } },
      // Folders granted from a chat's card, and what macOS allows since
      // System Settings, and folders moved outside the app.
      permissions: {
        get: ON_EACH_MOUNT,
        macos: ON_EACH_MOUNT,
        missingFolders: ON_EACH_MOUNT,
      },
      // Zoom, kept outside the preferences that key the query.
      settings: { values: ON_EACH_MOUNT },
      // Skills in home folders no watch covers.
      skill: { list: ON_EACH_MOUNT },
      // An office download an agent made, a broken chat folder another window
      // trashed or a sync brought in; files chats made since.
      storage: {
        invalidFolders: { list: ON_EACH_MOUNT },
        office: { get: ON_EACH_MOUNT },
        workingFiles: { list: ON_EACH_MOUNT },
      },
    },
  },
});

export type RPCInput = InferRouterInputs<WindowRouter>;
export type RPCOutput = InferRouterOutputs<WindowRouter>;
