import { narrowPageZoomedModelNote } from "../../model-text/notes/browser-status-model-text";
import { tabLifetime } from "../../machines/window-browser";
import { type StoreId } from "../../schemas/store-id";
import { type BrowserConfig } from "../../types";
import { narrowLayout, zoomsOutReadably } from "../create-browser-status-part";
import { pageOfTab, tabsActedInBy } from "../tab-activity";

/**
 * Zooms the page a session works in out to the desktop layout, before a
 * command that reads or acts in it, when it is on screen at 100% under the
 * desktop width in a side wide enough to read it zoomed out: a page the
 * person opened, since one an agent opened is already zoomed. The window
 * puts it back at its site's zoom once it has been out of sight a while.
 * Returns the line the command's result ends with, saying so; nothing for a
 * page someone zoomed, one out of sight, or where there is no window.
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
  if (
    tab === undefined ||
    targetId === undefined ||
    browser.pageLayout === undefined ||
    browser.zoomOutForAgent === undefined ||
    tabLifetime(targetId)?.drawn !== true
  ) {
    return undefined;
  }
  const layout = await browser.pageLayout(targetId).catch(() => undefined);
  if (layout === undefined || !zoomsOutReadably(layout)) {
    return undefined;
  }
  const { layoutWidth } = narrowLayout(layout);
  const zoomed = await browser.zoomOutForAgent(targetId).catch(() => undefined);
  return zoomed === undefined || layoutWidth === undefined
    ? undefined
    : narrowPageZoomedModelNote({ tab, width: layoutWidth, zoom: zoomed });
}
