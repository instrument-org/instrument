// Walk every screen of the app window and report the console errors, warnings
// and uncaught exceptions each one produced, and each control a press cannot
// reach because it lies in the window's drag area (`drag-audit.mjs`).
//
//   node studio-drive.mjs run <this file>
//   node studio-drive.mjs run <this file> --allow-reload --args '{"reload":true}'
//
// A screen is named on every problem it produced, because the same warning from
// two screens is two facts and the same warning twice from one screen is one.
//
// The screens are drive-routes.ts's `SCREEN_HREFS` and `SETTINGS_HREFS`, held to
// the route tree. The parameterized ones -- an app, a chat, a task -- are
// addressed by ids read from the running app rather than written down here. An
// id written down is an id that stops existing, and the sweep would then walk an
// empty screen and report it as clean, which is the one answer worse than a
// crash. A window that stayed where it was is a problem for the same reason.
//
// `--args '{"reload":true}'` reloads the renderer first, which is the only way
// to see what a screen logs while it mounts. It costs the wait, so it is off by
// default.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  appHref,
  chatHref,
  contextHref,
  newTabHref,
  SCREEN_HREFS,
  SETTINGS_HREFS,
  taskHref,
} from "../../../../apps/studio/scripts/drive-routes.ts";
import { blockedByWindowDrag } from "./drag-audit.mjs";
import { sleep } from "./studio-app.mjs";

/** How long a screen is given to mount and settle before moving on. */
const SETTLE_MS = 1200;
/** How long a renderer reload is given before the walk starts. */
const RELOAD_MS = 8000;
/** Enough of a message to tell two apart, without pasting a whole stack. */
const KEY_LENGTH = 160;
const TEXT_LENGTH = 400;

/** The chat list's address, which opens the side panel beside the tab up. */
const CHAT_LIST = "/chat-list";

const pathOf = (address) => address.split("?", 1)[0];

export default async (app, args = {}) => {
  const problems = new Map();

  // Enabling the domain replays the console buffer, so the first thing to
  // arrive is whatever the window logged earlier -- an older run's errors, or a
  // person's. That is history rather than a finding, so nothing is recorded
  // until the walk starts. A reload is the exception: it clears the buffer, and
  // what replays afterwards is the mount-time output the reload was asked for.
  let screen = args.reload ? "(mount)" : null;

  const note = (kind, text) => {
    if (screen === null) {
      return;
    }
    const trimmed = text.replaceAll(/\s+/g, " ").trim().slice(0, TEXT_LENGTH);
    const key = `${screen} ${kind} ${trimmed.slice(0, KEY_LENGTH)}`;
    if (!problems.has(key)) {
      problems.set(key, { kind, screen, text: trimmed });
    }
  };

  app.cdp.on(({ method, params }) => {
    if (
      method === "Runtime.consoleAPICalled" &&
      (params.type === "error" || params.type === "warning")
    ) {
      note(
        params.type,
        params.args
          .map((argument) => argument.value ?? argument.description ?? "")
          .join(" "),
      );
    }
    if (method === "Runtime.exceptionThrown") {
      const { exception, text } = params.exceptionDetails;
      note("exception", `${text} ${exception?.description ?? ""}`);
    }
  });
  // Ahead of `Runtime.enable`, so the buffer this clears is not the one the
  // enable replays.
  if (args.reload) {
    await app.cdp.send("Page.enable");
    await app.cdp.send("Page.reload");
    await sleep(args.reloadMs ?? RELOAD_MS);
  }

  // Console output and uncaught exceptions are only emitted once the domain is
  // on. Everything else this script does works without it.
  await app.cdp.send("Runtime.enable");

  // A workspace with no chat, or a chat with no task, sweeps the screens it
  // does have rather than failing on the ones it does not. A route that
  // answers with an error is a finding, not an empty list.
  const chat = await firstChat(app);
  const tasks = chat
    ? await app.rpc("workspace.chats.tasks", { id: chat.id })
    : [];
  const taskSession = tasks[0]?.id;

  const routes = [
    ...SCREEN_HREFS,
    ...SETTINGS_HREFS,
    appHref(await appWithPage(app)),
    chat && chatHref(chat.id),
    chat && contextHref(chat.id, chat.sessionId),
    taskSession && taskHref(taskSession, chat.id),
    // The new tab last: a screen can leave something behind that only the
    // next navigation off it surfaces, and the last screen in the list never
    // gets one.
    newTabHref(),
  ].filter(Boolean);

  for (const route of routes) {
    screen = route;
    // A path no route matches fails here, rather than drawing a "Page not
    // found" screen that logs nothing and reads as clean.
    await app.goto(route);
    await sleep(args.settleMs ?? SETTLE_MS);
    const { path: up } = await app.state();
    if (route !== CHAT_LIST && pathOf(up) !== pathOf(route)) {
      note("not shown", `the window stayed at ${up}`);
    }
    // A control the window takes a press on as a move logs nothing.
    for (const blocked of await blockedByWindowDrag(app)) {
      note(
        "window drag",
        `"${blocked.control}" is in the drag area of ${blocked.dragArea}`,
      );
    }
  }
  screen = "(after the walk)";

  const skipped = [
    chat ? undefined : "no chat, so /chats/$id and /context/$id",
    taskSession ? undefined : "no task in the first chat, so /tasks/$id",
  ].filter(Boolean);

  return {
    clean: problems.size === 0,
    problems: [...problems.values()],
    walked: routes,
    ...(skipped.length > 0 && { skipped }),
  };
};

/** An app whose page opens: the first one connected, or the directory's first. */
export async function appWithPage(app) {
  const { apps } = await app.rpc("workspace.apps.live.list", {});
  return apps[0]?.slug ?? (await app.rpc("apps.live.catalog", {}))[0].slug;
}

/**
 * The first chat on the workspace's disk, by its folder (the id its task
 * routes take) and its own session, from its logs; none when the
 * workspace has no chat. Read from disk because nothing in the app lists
 * the chats in one call, and the task routes need one to stand on.
 */
export async function firstChat(app) {
  const info = await app.rpc("debug.systemInfo", {});
  const root = info.find((entry) => entry.title === "Workspace Root")?.value;
  if (!root) {
    throw new Error("debug.systemInfo named no workspace root.");
  }
  const chatsDir = path.join(root, ".instrument", "chats");
  let names;
  try {
    names = readdirSync(chatsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .toSorted();
  } catch {
    return undefined;
  }
  for (const name of names) {
    // A chat's own session is the one whose log header names no parent.
    let logs;
    try {
      logs = readdirSync(path.join(chatsDir, name)).filter((file) =>
        /^ses_[0-9A-Z]{26}\.dev_[0-9A-Z]{8}\.jsonl$/.test(file),
      );
    } catch {
      continue;
    }
    for (const log of logs.toSorted()) {
      try {
        const [first] = readFileSync(
          path.join(chatsDir, name, log),
          "utf8",
        ).split("\n", 1);
        const header = JSON.parse(first ?? "");
        if (header.t === "session" && header.parent === undefined) {
          return { id: name, sessionId: header.id };
        }
      } catch {
        // A log whose header cannot be read is the fold's to skip.
      }
    }
  }
  return undefined;
}
