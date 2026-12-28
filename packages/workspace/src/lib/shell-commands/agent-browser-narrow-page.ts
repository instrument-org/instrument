import {
  AGENT_PAGE_LAYOUT_WIDTH,
  AGENT_PAGE_MIN_ZOOM,
} from "@instrument-org/shared";

import { narrowPageZoomedModelNote } from "../../model-text/notes/browser-status-model-text";
import { tabLifetime } from "../../machines/window-browser";
import { type StoreId } from "../../schemas/store-id";
import { type BrowserConfig, type PageLayout } from "../../types";
import { pageOfTab, tabsActedInBy } from "../tab-activity";

/**
 * Zooms the page a session works in out to the desktop layout, before a
 * command that reads or acts in it, when it lays out under the desktop width
 * at 100%: a page the person opened, or one an agent opened that no side has
 * shown yet. On screen, only in a side wide enough to read it zoomed out; out
 * of sight, in any side, since the window widens a page it parks in a narrow
 * one. The window puts it back at its site's zoom once it has been seen and
 * then out of sight a while. Returns the line the command's result ends with,
 * saying so; nothing for a page someone zoomed or where there is no window.
 */
export async function zoomOutNarrowPage({
  browser,
  sessionId,
}: {
  browser: Pick<BrowserConfig, "pageLayout" | "zoomOutForAgent">;
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const [tab] = tabsActedInBy(sessionId);
  const targetId = tab === undefined ? undefined : pageOfTab(tab);
  const lifetime = targetId === undefined ? undefined : tabLifetime(targetId);
  if (
    tab === undefined ||
    targetId === undefined ||
    lifetime === undefined ||
    browser.pageLayout === undefined ||
    browser.zoomOutForAgent === undefined
  ) {
    return undefined;
  }
  const layout = await browser.pageLayout(targetId).catch(() => undefined);
  if (
    layout === undefined ||
    !(lifetime.drawn ? zoomsOutReadably(layout) : narrowAtFullSize(layout))
  ) {
    return undefined;
  }
  // Down to a multiple of 50: the line says "about".
  const width = Math.floor(layout.width / 50) * 50;
  const zoomed = await browser.zoomOutForAgent(targetId).catch(() => undefined);
  return zoomed === undefined
    ? undefined
    : narrowPageZoomedModelNote({
        onScreen: lifetime.drawn,
        tab,
        width,
        zoom: zoomed,
      });
}

/** Under the desktop width at 100%, zoomed by no one. */
function narrowAtFullSize({ width, zoomedBy }: PageLayout) {
  return zoomedBy === undefined && width < AGENT_PAGE_LAYOUT_WIDTH;
}

/**
 * Whether the agent's `set viewport` at the desktop width would help a page
 * and still read: it lays out narrower at 100%, no one's zoom, in a side wide
 * enough to show the desktop width at a readable zoom.
 */
function zoomsOutReadably({ width, zoom, zoomedBy }: PageLayout) {
  return (
    zoomedBy === undefined &&
    width < AGENT_PAGE_LAYOUT_WIDTH &&
    width * zoom >= AGENT_PAGE_LAYOUT_WIDTH * AGENT_PAGE_MIN_ZOOM
  );
}
