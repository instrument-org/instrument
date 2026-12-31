import { type ScreenView } from "@/client/atoms/window";
import { type WindowTab } from "@/shared/window/window-tab";
import { recordWindowAction, type WindowAction } from "@/client/lib/actions";
import {
  SCREENS,
  SETTINGS_SECTIONS,
  screenOfHref,
} from "@/shared/instrument-screens";
import { type ChatId } from "@instrument-org/workspace/client";
import { useEffect, useState } from "react";

import { seeInView } from "./agent-in-view";
import { matchScreen } from "@/shared/window/window-href";

/**
 * How long a screen stays in front before the action log hears of it. The
 * Files address moves with every selection and every key typed in its
 * search, so what counts is where the person stopped.
 */
export const SCREEN_SETTLE_MS = 1500;

/**
 * The screen in front as the action log keeps it: what the tab in view
 * says it shows (a folder and what is selected in it, Apps, Tasks), then
 * what its address names (a chat, an app's page, a part of Settings, a
 * built-in page). Nothing for a file or a page, which the app's history
 * records as they are opened, a new tab, or the browser's start page.
 */
export function screenActionOf({
  appName,
  chatTitle,
  folderPath,
  href,
  view,
}: {
  appName: (slug: string) => string | undefined;
  chatTitle: (chat: ChatId) => string | undefined;
  /** The folder on screen by its path on this computer, when the tab in view says. */
  folderPath?: string;
  /** The tab's address, left out where it names a folder or a file. */
  href?: string;
  view: null | ScreenView;
}): null | WindowAction {
  if (view?.file) {
    return null;
  }
  if (view?.folder) {
    const { selected } = view.folder;
    return {
      kind: "folder",
      path: folderPath ?? view.folder.display,
      ...(selected.length > 0 ? { selected } : {}),
    };
  }
  if (view?.screen === "apps") {
    return {
      kind: "screen",
      name: view.app ? `Apps › ${view.app.name}` : "Apps",
    };
  }
  if (view?.screen === "task" && view.task) {
    return { kind: "screen", name: `Tasks › ${view.task.title}` };
  }
  const screen = href === undefined ? undefined : matchScreen(href);
  switch (screen?.kind) {
    case "app": {
      return {
        kind: "screen",
        name: `Apps › ${appName(screen.slug) ?? screen.slug}`,
      };
    }
    case "apps": {
      return { kind: "screen", name: "Apps" };
    }
    case "chat": {
      // Its title is waited for, so the line names the chat as the person
      // knows it.
      const title = chatTitle(screen.chat);
      return title === undefined
        ? null
        : { id: screen.chat, kind: "chat", title };
    }
    case "task": {
      return { kind: "screen", name: "Tasks" };
    }
    case "settings": {
      return {
        kind: "screen",
        name: screen.section
          ? `Settings › ${SETTINGS_SECTIONS[screen.section]}`
          : "Settings",
      };
    }
    case undefined:
    case "activity":
    case "bookmarks":
    case "browser":
    case "chatLink":
    case "chatOfSession":
    case "chats":
    case "computer":
    case "context":
    case "debug":
    case "extensions":
    case "group":
    case "help":
    case "inbox":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "skill":
    case "tabGroup":
    case "unknown":
    case "windowTab": {
      const page = href === undefined ? undefined : screenOfHref(href);
      return page === undefined ||
        page.name === "browser" ||
        page.name === "files"
        ? null
        : { kind: "screen", name: SCREENS[page.name].title };
    }
  }
}

/**
 * The address a tab up in a tab group names its screen by: a built-in page,
 * as Settings at its part, or an app's page, which says nothing of itself
 * there. Nothing for any other tab.
 */
export function groupScreenHrefOf(
  tab: undefined | WindowTab,
): string | undefined {
  if (tab?.kind !== "screen") {
    return undefined;
  }
  return screenOfHref(tab.href) !== undefined ||
    matchScreen(tab.href).kind === "app"
    ? tab.href
    : undefined;
}

/**
 * Hands on what has stayed in front for `delayMs`, once: what was in front
 * for less is passed over, and the same thing settling again with nothing
 * else settled between is not handed on twice. Nothing settling (a new tab,
 * a page) counts as something else, so coming back from it is handed on.
 */
export function createScreenSettler<T>({
  delayMs,
  onSettled,
}: {
  delayMs: number;
  onSettled: (value: T) => void;
}) {
  let shown: string | undefined;
  let settled: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const keyOf = (value: null | T) =>
    value === null ? "" : JSON.stringify(value);
  return {
    /** What is in front now, null for nothing the log keeps. */
    see(value: null | T) {
      const key = keyOf(value);
      if (key === shown) {
        return;
      }
      shown = key;
      clearTimeout(timer);
      timer = undefined;
      if (key === settled) {
        return;
      }
      timer = setTimeout(() => {
        timer = undefined;
        settled = key;
        if (value !== null) {
          onSettled(value);
        }
      }, delayMs);
    },
    stop() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * Tells the action log the screen in front, once it has settled, unless an
 * agent put its tab in view (`seeInView`).
 */
export function useRecordScreen(
  action: null | WindowAction,
  inView: { href: string | undefined; tabId: string | undefined },
) {
  const [settler] = useState(() =>
    createScreenSettler<WindowAction>({
      delayMs: SCREEN_SETTLE_MS,
      onSettled: recordWindowAction,
    }),
  );
  const { href, tabId } = inView;
  useEffect(() => {
    settler.see(seeInView({ href, tabId }) ? null : action);
  }, [action, href, settler, tabId]);
  useEffect(
    () => () => {
      settler.stop();
    },
    [settler],
  );
}
