import { pageRequestAtom } from "@/client/atoms/page-requests";
import { settingsHrefOf } from "@/client/components/settings/settings-href";
import { SCREENS, screenOfHref } from "@/shared/instrument-screens";
import { useAtomValue, useSetAtom } from "jotai";
import { useContext, useEffect, useEffectEvent } from "react";

import { chatsAskOf, showChatsInPanel } from "./chats-ask";
import { WindowContext } from "./context";
import {
  asksPartOf,
  matchScreen,
  showsSame,
} from "@/shared/window/window-href";
import { useWindowTabs } from "./window-tabs";

type WindowTabsHandle = ReturnType<typeof useWindowTabs>;

/**
 * Brings up the tab of the group on screen already showing what an address
 * shows, the tab up first, and walks it there when the address asks for a
 * part of a built-in page it is not at (a part of Settings, a row to light,
 * one debug page of another) or for the start of Settings or Help;
 * false when no tab there shows it. Every other screen comes forward as it
 * stands, as `selectShowing` brings it.
 */
export function bringForwardShowing(
  windowTabs: WindowTabsHandle,
  href: string,
): boolean {
  if (!windowTabs.selectShowing(href)) {
    return false;
  }
  const shows = (tab: WindowTabsHandle["tabs"][number]) =>
    tab.kind === "screen" && showsSame(tab.href, href);
  const up = windowTabs.active;
  const found = up && shows(up) ? up : windowTabs.tabs.find(shows);
  if (
    found?.kind === "screen" &&
    (screenOfHref(href) !== undefined || matchScreen(href).kind === "debug") &&
    asksPartOf(href, found.href)
  ) {
    windowTabs.visitHref(found.id, href);
  }
  return true;
}

/** The window's way to open a page as a group of its own (`setBuiltInPageGroupOpener`). */
let openAsGroup: ((href: string) => void) | undefined;

/**
 * Sets how this window opens a page that is a tab group of its own
 * (`opensAsGroup`) when no tab of the group up shows it. Answers with the
 * way to take it back.
 */
export function setBuiltInPageGroupOpener(open: (href: string) => void) {
  openAsGroup = open;
  return () => {
    if (openAsGroup === open) {
      openAsGroup = undefined;
    }
  };
}

/**
 * Whether a built-in page opens as a tab group of its own rather than as a
 * tab of the group up: Settings and Help (What's new among its pages), which
 * a person visits and leaves rather than works in beside a chat, and the
 * Projects page, which is the group the sidebar's Projects row stands for.
 */
function opensAsGroup(href: string): boolean {
  const { kind } = matchScreen(href);
  return kind === "settings" || kind === "help" || kind === "projects";
}

/**
 * Opens the built-in pages asked for from anywhere in the window
 * (`openBuiltInPage`, `openSettings`), the one place that decides where each
 * lands. The tab of the group up already showing the page comes forward, at
 * the part asked for. Otherwise Settings, Help and the Projects page come
 * up as a tab group of their own (`opensAsGroup`, `setBuiltInPageGroupOpener`), and
 * every other page opens as a browser opens its own pages: in place of a
 * blank New Tab up, else as a new tab right after the tab up. The Projects
 * page never comes forward as a tab of another group. Settings with no part
 * named opens at General, in a tab already showing it too.
 */
export function BuiltInPageOpener() {
  const request = useAtomValue(pageRequestAtom);
  const setRequest = useSetAtom(pageRequestAtom);
  const appWindow = useContext(WindowContext);
  const windowTabs = useWindowTabs();
  const open = useEffectEvent((href: string) => {
    const chats = chatsAskOf(href);
    if (chats) {
      showChatsInPanel(chats);
      return;
    }
    // The Projects page comes up only in the group the sidebar's Projects
    // row stands for, never as a tab of another.
    const isProjects = matchScreen(href).kind === "projects";
    if (!appWindow || (!isProjects && bringForwardShowing(windowTabs, href))) {
      return;
    }
    if (openAsGroup && opensAsGroup(href)) {
      openAsGroup(href);
    } else {
      appWindow.openScreen(
        href === "/settings" ? SCREENS.settings.href : href,
        { gesture: "browserPage" },
      );
    }
  });
  useEffect(() => {
    if (request === null) {
      return;
    }
    setRequest(null);
    open("href" in request ? request.href : settingsHrefOf(request.settings));
  }, [request, setRequest]);
  return null;
}
