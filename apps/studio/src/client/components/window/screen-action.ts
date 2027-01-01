import { type ScreenView } from "@/client/atoms/window";
import { type WindowTab } from "@/shared/window/window-tab";
import { recordWindowAction, type WindowAction } from "@/client/lib/actions";
import {
  SCREENS,
  SETTINGS_SECTIONS,
  screenOfHref,
} from "@/shared/instrument-screens";
import { type ChatId } from "@instrument-org/workspace/client";
import { useEffect, useRef, useState } from "react";

import { seeInView } from "./agent-in-view";
import { SCREEN_RULES } from "@/shared/window/screen-rules";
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
  if (href === undefined) {
    return null;
  }
  const screen = matchScreen(href);
  if (SCREEN_RULES[screen.kind].logged === "no") {
    return null;
  }
  if (screen.kind === "app") {
    return {
      kind: "screen",
      name: `Apps › ${appName(screen.slug) ?? screen.slug}`,
    };
  }
  if (screen.kind === "chat") {
    // Its title is waited for, so the line names the chat as the person
    // knows it.
    const title = chatTitle(screen.chat);
    return title === undefined
      ? null
      : { id: screen.chat, kind: "chat", title };
  }
  if (screen.kind === "task") {
    return { kind: "screen", name: "Tasks" };
  }
  if (screen.kind === "settings" && screen.section) {
    return {
      kind: "screen",
      name: `Settings › ${SETTINGS_SECTIONS[screen.section]}`,
    };
  }
  const page = screenOfHref(href);
  return page === undefined || page.name === "files"
    ? null
    : { kind: "screen", name: SCREENS[page.name].title };
}

/**
 * The address a tab up in a tab group names its screen by, where that is what
 * names it (`logged`): a chat, a built-in page, as Settings at its part, or an
 * app's page. Nothing for any other tab.
 */
export function groupScreenHrefOf(
  tab: undefined | WindowTab,
): string | undefined {
  if (tab?.kind !== "screen") {
    return undefined;
  }
  return SCREEN_RULES[matchScreen(tab.href).kind].logged === "address"
    ? tab.href
    : undefined;
}

/**
 * Hands on what has stayed in front for `delayMs`, once: what was in front
 * for less is passed over, and the same thing settling again with nothing
 * else settled between is not handed on twice. Nothing settling (a new tab,
 * a page) counts as something else, so coming back from it is handed on.
 * `keyOf` says what makes two values the same thing.
 */
export function createScreenSettler<T>({
  delayMs,
  keyOf,
  onSettled,
}: {
  delayMs: number;
  keyOf: (value: T) => string;
  onSettled: (value: T) => void;
}) {
  let latest: null | T = null;
  let shown: string | undefined;
  let settled: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    /** What is in front now, null for nothing the log keeps. */
    see(value: null | T) {
      latest = value;
      const key = value === null ? "" : keyOf(value);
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
        if (latest !== null) {
          onSettled(latest);
        }
      }, delayMs);
    },
    stop() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/** A chat is the same one whatever it is called: naming it is no second visit. */
function screenKeyOf(action: WindowAction): string {
  return action.kind === "chat"
    ? JSON.stringify([action.kind, action.id])
    : JSON.stringify(action);
}

/**
 * Tells the action log the screen in front, once it has settled, unless an
 * agent put its tab in view (`seeInView`). The screen told last is still in
 * front while the keyboard is in a page or a file across from it
 * (`besideId`, the tab up there), so going between the two is one visit.
 */
export function useRecordScreen(
  action: null | WindowAction,
  inView: {
    besideId: string | undefined;
    href: string | undefined;
    tabId: string | undefined;
  },
) {
  const toldTab = useRef<string>(undefined);
  const [settler] = useState(() =>
    createScreenSettler<WindowAction>({
      delayMs: SCREEN_SETTLE_MS,
      keyOf: screenKeyOf,
      onSettled: recordWindowAction,
    }),
  );
  const { besideId, href, tabId } = inView;
  useEffect(() => {
    const told = seeInView({ href, tabId }) ? null : action;
    if (
      told === null &&
      besideId !== undefined &&
      besideId === toldTab.current
    ) {
      return;
    }
    toldTab.current = told === null ? undefined : tabId;
    settler.see(told);
  }, [action, besideId, href, settler, tabId]);
  useEffect(
    () => () => {
      settler.stop();
    },
    [settler],
  );
}
