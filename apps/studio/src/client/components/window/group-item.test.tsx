import { renderWithProviders } from "@/tests/render";
import { StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WindowContext, type WindowContextValue } from "./context";
import { GroupItem } from "./group-item";

const DOWNLOADS = "/files?path=&root=%2FUsers%2Fsam%2FDownloads";

const calls = vi.hoisted(() => ({
  openScreen: vi.fn<(href: string) => void>(),
  visitHref: vi.fn<(id: string, href: string) => void>(),
}));

// The row's field, as a press that names the Downloads folder.
vi.mock("./tab-location-row", () => ({
  ChatBesideButton: () => null,
  TabLocationRow: ({ onVisit }: { onVisit?: (href: string) => void }) => (
    <button
      onClick={() => {
        onVisit?.(DOWNLOADS);
      }}
      type="button"
    >
      Open Downloads
    </button>
  ),
}));

vi.mock("./window-tabs", () => ({
  useWindowTabs: () => ({
    allTabs: [],
    chatUpIn: () => undefined,
    visitHref: calls.visitHref,
  }),
}));

vi.mock("./use-tab-steps", () => ({
  useTabSteps: () => ({
    canGoBack: false,
    canGoForward: false,
    go: () => undefined,
  }),
}));

// The bar under the row, as the group's tab it is drawn in.
vi.mock("./bookmarks-bar", async () => {
  const { useGroupTab } = await import("./group-tab");
  return {
    BookmarksBar: () => (
      <div aria-label="Bookmarks" role="toolbar">
        {useGroupTab()?.id}
      </div>
    ),
  };
});
vi.mock("./side-panel", () => ({ SidePanelHere: () => null }));

vi.mock("./apps-by-slug", () => ({ useAppsBySlug: () => new Map() }));
vi.mock("./shell-context", () => ({
  useShell: () => ({ chatTitles: new Map() }),
}));
vi.mock("./task-titles", () => ({ useTaskTitles: () => new Map() }));

const appWindow: WindowContextValue = {
  ask: vi.fn(),
  browser: null,
  openPage: vi.fn(),
  openPath: vi.fn(),
  openScreen: calls.openScreen,
};

function openDownloads() {
  fireEvent.click(screen.getByRole("button", { name: "Open Downloads" }));
}

function renderPage() {
  const id = StoreId.newTabId();
  renderWithProviders(
    <WindowContext value={appWindow}>
      <GroupItem
        closeTab={() => undefined}
        group="site-1"
        onPageChrome={() => undefined}
        onPageHost={() => undefined}
        up={{
          group: "site-1",
          id,
          kind: "page",
          openedAt: 0,
          url: "https://example.org/",
        }}
      />
    </WindowContext>,
  );
  return id;
}

describe("a screen a page's field names", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("turns a chat's page into the screen in its place", () => {
    const id = renderPage();
    openDownloads();

    expect(calls.visitHref).toHaveBeenLastCalledWith(id, DOWNLOADS);
    expect(calls.openScreen).not.toHaveBeenCalled();
  });
});

it("draws the bookmarks bar as part of its tab, so its opens are asked from it", () => {
  const id = renderPage();
  expect(screen.getByRole("toolbar", { name: "Bookmarks" }).textContent).toBe(
    id,
  );
});
