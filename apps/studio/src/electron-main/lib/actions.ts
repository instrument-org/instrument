import {
  type ActionInput,
  type LoggedAction,
  LoggedActionSchema,
} from "@instrument-org/workspace/electron";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import { RECORD_ACTION_CHANNEL, WINDOW_ACTION_KINDS } from "@/shared/actions";
import { ipcMain } from "electron";

import { captureServerException } from "./capture-server-exception";
import { writeDevLogEntry } from "./dev-file-logger";
import { hostClient, isWorkspaceNotStarted } from "./workspace-host-client";

/**
 * Records one thing the person did in the app in the running workspace's
 * action log. A development run also writes it to the dev log under scope
 * `Actions`, so a reader of that log sees what the person did between the
 * main process's own lines. Answers whether a workspace had started to
 * take it. Never throws; one that finds no workspace running, as once its
 * process stopped for good, is dropped.
 */
export function recordPersonAction(action: ActionInput): boolean {
  writeDevLogEntry("info", [action], { scope: "Actions" });
  let host: HostClient;
  try {
    host = hostClient();
  } catch {
    return false;
  }
  host.internal.activity.recordAction({ action }).catch((error: unknown) => {
    if (!isWorkspaceNotStarted(error)) {
      captureServerException(error);
    }
  });
  return true;
}

/** An update installed since this computer last ran the app, until a workspace's log takes it. */
let installedUpdate: { from: string; to: string } | undefined;

/**
 * Holds an update the launch found for `recordInstalledUpdate`: the log is
 * a workspace's, and none may run yet when the launch looks.
 */
export function noteInstalledUpdate(update: { from: string; to: string }) {
  installedUpdate = update;
}

/** Records the update the launch found, once, in the first workspace to start; held while none has. */
export function recordInstalledUpdate() {
  if (
    installedUpdate &&
    recordPersonAction({ kind: "update", ...installedUpdate })
  ) {
    installedUpdate = undefined;
  }
}

function withoutTime({ at: _at, ...action }: LoggedAction): ActionInput {
  return action;
}

/**
 * A window's report of what the person did as the log takes it: one of the
 * kinds only a window sees (`WINDOW_ACTION_KINDS`), whole by the log's own
 * schema, and of the changes only one to the bookmarks; anything else is
 * nothing.
 */
export function windowActionOf(payload: unknown): ActionInput | undefined {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("kind" in payload) ||
    !WINDOW_ACTION_KINDS.some((kind) => kind === payload.kind)
  ) {
    return undefined;
  }
  // The schema checks a stored line, so the report is given a time to pass
  // it; the log stamps its own.
  const parsed = LoggedActionSchema.safeParse({
    ...payload,
    at: new Date(0).toISOString(),
  });
  if (!parsed.success) {
    return undefined;
  }
  // Of the app's own things, a window changes only the bookmarks for the
  // person; every other change is recorded where main makes it.
  if (
    parsed.data.kind === "change" &&
    parsed.data.thing !== "bookmark" &&
    parsed.data.thing !== "bookmarks"
  ) {
    return undefined;
  }
  return withoutTime(parsed.data);
}

/**
 * Records what the app window's own page reports over
 * `RECORD_ACTION_CHANNEL`. A page in the in-app browser, or a frame inside
 * the window's page, is never the app speaking for the person, so only the
 * window's main frame is heard.
 */
export function serveWindowActions() {
  ipcMain.on(RECORD_ACTION_CHANNEL, (event, payload: unknown) => {
    if (
      event.sender.getType() !== "window" ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      return;
    }
    const action = windowActionOf(payload);
    if (action) {
      recordPersonAction(action);
    }
  });
}
