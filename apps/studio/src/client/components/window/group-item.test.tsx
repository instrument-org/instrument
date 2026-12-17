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

// The row's field, as a press that names the Downloads folder, and its
// Chat button, named for where its new chat opens.
vi.mock("./tab-location-row", () => ({
  ChatBesideButton: ({
    isHere,
    onClick,
  }: {
    isHere?: boolean;
    onClick: () => void;
  }) => (
    <button onClick={onClick} type="button">
      {isHere ? "New Chat" : "New Chat in Split"}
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
  useWindowTabs: () => ({
    allTabs: [],
    chatUpIn: () => undefined,
    groupOwn: {},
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

describe("Chat on the web's start", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function renderStart(onChatBeside?: () => void) {
    const id = StoreId.newTabId();
    renderWithProviders(
      <WindowContext value={appWindow}>
        <GroupItem
          closeTab={() => undefined}
          group="site-1"
          {...(onChatBeside ? { onChatBeside } : {})}
          onPageChrome={() => undefined}
          onPageHost={() => undefined}
          up={{ group: "site-1", href: "/browser", id, kind: "screen" }}
        />
      </WindowContext>,
    );
    return id;
  }

  it("opens a new chat in a split beside it in a group of one side", () => {
    const onChatBeside = vi.fn();
    renderStart(onChatBeside);
    fireEvent.click(screen.getByRole("button", { name: "New Chat in Split" }));

    expect(onChatBeside).toHaveBeenCalledOnce();
    expect(calls.visitHref).not.toHaveBeenCalled();
  });

  it("turns into a new chat in its place where the group is split already", () => {
    const id = renderStart();
    fireEvent.click(screen.getByRole("button", { name: "New Chat" }));

    expect(calls.visitHref).toHaveBeenLastCalledWith(id, "/chats");
  });
});
