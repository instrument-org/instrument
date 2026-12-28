import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import {
  type BrowserTargetId,
  browserTargetOf,
  type PageLayout,
} from "../../types";
import { noteTabCommand } from "../tab-activity";
import { zoomOutNarrowPage } from "./agent-browser-narrow-page";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const CHAT = ChatIdSchema.parse("2026-12-02-narrow");

/** The pages on screen. */
let drawn = new Set<BrowserTargetId>();

vi.mock("../../machines/window-browser", () => ({
  tabLifetime: (targetId: BrowserTargetId) => ({
    drawn: drawn.has(targetId),
    hiddenForMs: null,
    unloadsInMs: null,
  }),
}));

afterEach(() => {
  drawn = new Set();
});

/** A session that drove one tab, whose page lays out as `page.layout` holds. */
function driven({ onScreen = true } = {}) {
  const sessionId = StoreId.newSessionId();
  const tab = browserTargetOf(StoreId.newTabId());
  if (onScreen) {
    drawn.add(tab);
  }
  noteTabCommand(
    browser,
    { tabId: tab, targetId: tab },
    { chatId: CHAT, sessionId },
  );
  const page: { layout: PageLayout | undefined; zoomedTo: number[] } = {
    layout: undefined,
    zoomedTo: [],
  };
  const zoomOut = async () =>
    (
      await zoomOutNarrowPage({
        browser: {
          pageLayout: () => Promise.resolve(page.layout),
          zoomOutForAgent: () => {
            page.zoomedTo.push(0.8);
            return Promise.resolve(0.8);
          },
        },
        sessionId,
      })
    )?.replaceAll(tab, "tab_1");
  return { page, zoomOut };
}

describe("zoomOutNarrowPage", () => {
  it("zooms a page on screen at 100% under the desktop width, and says so", async () => {
    const { page, zoomOut } = driven();
    page.layout = { width: 820, zoom: 1 };

    expect(await zoomOut()).toMatchInlineSnapshot(`
      "Tab tab_1 laid out about 800 px wide, where most sites show a tablet layout that hides navigation and content behind menus, so the app zoomed it to 80% to show its 1024 px desktop layout before this command. The user sees that on the address field and can undo it, and the page goes back to their zoom once it is out of sight.
      "
    `);
    expect(page.zoomedTo).toEqual([0.8]);
  });

  it.each([
    ["at the desktop width", { width: 1280, zoom: 1 }],
    [
      "zoomed by the person",
      { width: 540, zoom: 1.1, zoomedBy: "person" as const },
    ],
    [
      "already zoomed for an agent",
      { width: 1134, zoom: 0.67, zoomedBy: "agent" as const },
    ],
    ["in a side too narrow to read zoomed out", { width: 760, zoom: 1 }],
  ])("leaves a page %s alone", async (_case, layout) => {
    const { page, zoomOut } = driven();
    page.layout = layout;

    expect(await zoomOut()).toBeUndefined();
    expect(page.zoomedTo).toEqual([]);
  });

  it("zooms a page out of sight under the desktop width, even in a side too narrow to read it, and says so", async () => {
    const { page, zoomOut } = driven({ onScreen: false });
    page.layout = { width: 480, zoom: 1 };

    expect(await zoomOut()).toMatchInlineSnapshot(`
      "Tab tab_1 was out of sight, laid out about 450 px wide, where most sites show a tablet layout that hides navigation and content behind menus, so the app zoomed it to 80% to show its 1024 px desktop layout before this command. If the user brings it up, they see that on the address field and can undo it.
      "
    `);
    expect(page.zoomedTo).toEqual([0.8]);
  });

  it("leaves a page out of sight that the person zoomed alone", async () => {
    const { page, zoomOut } = driven({ onScreen: false });
    page.layout = { width: 540, zoom: 1.1, zoomedBy: "person" };

    expect(await zoomOut()).toBeUndefined();
    expect(page.zoomedTo).toEqual([]);
  });
});
