import {
  WORKSPACE_PORT_ARGUMENT,
  WORKSPACE_PORT_CHANNEL,
} from "@/shared/workspace-port";
import { appWindowIdOf } from "@/electron-main/windows/app-window-ids";
import { ipcMain, type WebContents } from "electron";

import { logger } from "./electron-logger";

/** A window's page's ask for its port to the workspace, with the nonce its preload gave the page. */
type WorkspacePortAsk = (contents: WebContents, nonce: string) => void;

/** Asks heard before anyone took them (`onWorkspacePortAsk`). */
const asksHeard: Parameters<WorkspacePortAsk>[] = [];
let takeAsk: WorkspacePortAsk | undefined;
let listening = false;

function listenForAsks(): void {
  if (listening) {
    return;
  }
  listening = true;
  ipcMain.on(WORKSPACE_PORT_CHANNEL.ask, (event, nonce: unknown) => {
    // A port to the workspace answers the whole workspace router, so only
    // an app window's own page gets one: never a frame inside it, a page in
    // a tab, or the window out of sight that mounts pages.
    if (event.senderFrame !== event.sender.mainFrame) {
      logger
        .scope("rpc")
        .error("Ignoring a workspace port ask from a subframe");
      return;
    }
    if (appWindowIdOf(event.sender.id) === undefined) {
      logger
        .scope("rpc")
        .error("Ignoring a workspace port ask from outside an app window");
      return;
    }
    if (typeof nonce !== "string") {
      return;
    }
    if (takeAsk) {
      takeAsk(event.sender, nonce);
    } else {
      asksHeard.push([event.sender, nonce]);
    }
  });
}

/**
 * The arguments a window's preload is started with to reach the workspace
 * in its host process (`WORKSPACE_PORT_ARGUMENT`), with main listening for
 * the window's ask from then on.
 */
export function workspacePortArguments(): string[] {
  listenForAsks();
  return [WORKSPACE_PORT_ARGUMENT];
}

/**
 * Hands `take` each window's ask for its port to the workspace: those heard
 * before, then each as it is heard.
 */
export function onWorkspacePortAsk(take: WorkspacePortAsk): void {
  listenForAsks();
  takeAsk = take;
  for (const ask of asksHeard.splice(0)) {
    take(...ask);
  }
}
