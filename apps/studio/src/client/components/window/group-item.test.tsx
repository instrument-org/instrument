import {
  deleteGroupTabRouter,
  setGroupTabRouter,
} from "@/client/lib/group-tab-router-registry";
import { createTabRouter } from "@/client/lib/tab-router";
import { renderWithProviders } from "@/tests/render";
import { StoreId } from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WindowContext, type WindowContextValue } from "./context";
import { GroupItem } from "./group-item";

const DOWNLOADS = "/files?path=&root=%2FUsers%2Fsam%2FDownloads";

const calls = vi.hoisted(() => ({
  openScreen: vi.fn<(href: string) => void>(),
  visitHref: vi.fn<(id: string, href: string) => void>(),
}));

// The row's field, as a press that names the Downloads folder, and its
// Chat button.
vi.mock("./tab-location-row", () => ({
  ChatBesideButton: ({ onClick }: { onClick: () => void }) => (
    <button onClick={onClick} type="button">
      New Chat in Split
    </button>
  ),
  TabLocationRow: ({
    chat,
    onVisit,
  }: {
    chat?: React.ReactNode;
    onVisit?: (href: string) => void;
  }) => (
    <>
      <button
        onClick={() => {
          onVisit?.(DOWNLOADS);
        }}
        type="button"
      >
        Open Downloads
      </button>
      {chat}
    </>
  ),
}));

vi.mock("./window-tabs", () => ({
  useChatsUpIn: () => [],
  useWindowTabs: () => ({
    allTabs: [],
    startedOver: () => undefined,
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

// What the root route draws around a screen: its theme reads the system's
// through `matchMedia`, which is not here, and a missing screen's report
// button shows the message it would send.
vi.mock("../theme-provider", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../report-error-button", () => ({
  ReportErrorButton: ({ error }: { error: Error }) => (
    <span>{error.message}</span>
  ),
}));

vi.mock("./apps-by-slug", () => ({
  accountOffer: () => undefined,
  useAppsBySlug: () => new Map(),
}));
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

describe("Chat on the web's start", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function renderStart(onNewTabBeside?: () => void) {
    const id = StoreId.newTabId();
    renderWithProviders(
      <WindowContext value={appWindow}>
        <GroupItem
          closeTab={() => undefined}
          group="site-1"
          {...(onNewTabBeside ? { onNewTabBeside } : {})}
          onPageChrome={() => undefined}
          onPageHost={() => undefined}
          up={{ group: "site-1", href: "/browser", id, kind: "screen" }}
        />
      </WindowContext>,
    );
    return id;
  }

  it("opens a new chat in a split beside it in a group of one side", () => {
    const onNewTabBeside = vi.fn();
    renderStart(onNewTabBeside);
    fireEvent.click(screen.getByRole("button", { name: "New Chat in Split" }));

    expect(onNewTabBeside).toHaveBeenCalledOnce();
    expect(calls.visitHref).not.toHaveBeenCalled();
  });

  it("offers no Chat where the group is split already, as a page does", () => {
    renderStart();

    expect(
      screen.queryByRole("button", { name: "New Chat in Split" }),
    ).toBeNull();
  });
});

it("draws a tab's screen at the address its folder moved to", async () => {
  const id = StoreId.newTabId();
  const standAt = (href: string) => {
    setGroupTabRouter(id, createTabRouter({ pathname: href }));
    return (
      <WindowContext value={appWindow}>
        <GroupItem
          closeTab={() => undefined}
          group="site-1"
          onPageChrome={() => undefined}
          onPageHost={() => undefined}
          up={{ group: "site-1", href, id, kind: "screen" }}
        />
      </WindowContext>
    );
  };
  const { rerender } = renderWithProviders(standAt("/trips"));
  await screen.findByText("No screen at /trips");

  // The same visit under a router of its own, as a tab whose address main
  // rewrote gets.
  await act(async () => {
    rerender(standAt("/travel"));
    await Promise.resolve();
  });

  expect(await screen.findByText("No screen at /travel")).toBeDefined();
  deleteGroupTabRouter(id);
});
