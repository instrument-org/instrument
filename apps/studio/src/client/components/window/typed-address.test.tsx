import { renderWithProviders } from "@/tests/render";
import { type GuestHandle } from "@/client/lib/guest-handle";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { WindowContext, type WindowContextValue } from "./context";
import { GroupItem } from "./group-item";

const HERE = "https://here.example/";
const THERE = "https://bank.example/";

const pool = vi.hoisted(() => ({
  guest: null as GuestHandle | null,
}));
vi.mock("@/client/lib/browser-pool", async (original) => ({
  ...(await original<object>()),
  getAttachedTargetsSnapshot: () => ({ has: () => true }),
  getGuest: () => pool.guest,
}));

// The field at rest, with a press that sends the tab where typing would.
vi.mock("./omnibar", () => ({
  Omnibar: ({
    onSite,
    resting,
  }: {
    onSite?: (url: string) => void;
    resting?: ReactNode;
  }) => (
    <>
      <div data-testid="field">{resting}</div>
      <button
        onClick={() => {
          onSite?.(THERE);
        }}
        type="button"
      >
        Type
      </button>
    </>
  ),
}));
vi.mock("./bookmarks-bar", () => ({
  BookmarksBar: ({ onOpen }: { onOpen: (url: string) => void }) => (
    <button
      onClick={() => {
        onOpen(THERE);
      }}
      type="button"
    >
      Bookmark
    </button>
  ),
}));
vi.mock("./window-tabs", () => ({
  useChatsUpIn: () => [],
  useWindowTabs: () => ({ allTabs: [], startedOver: () => undefined }),
}));
vi.mock("./use-tab-steps", () => ({
  useTabSteps: () => ({
    canGoBack: false,
    canGoForward: false,
    go: () => undefined,
  }),
}));
vi.mock("./browser-extension-buttons", () => ({
  BrowserExtensionButtons: () => null,
}));
vi.mock("./bookmark-star", () => ({ BookmarkStar: () => null }));
vi.mock("./side-panel", () => ({ SidePanelHere: () => null }));
vi.mock("./apps-by-slug", async (original) => ({
  ...(await original<object>()),
  useAppsBySlug: () => new Map(),
}));
vi.mock("./shell-context", async (original) => ({
  ...(await original<object>()),
  useShell: () => ({ chatTitles: new Map() }),
}));
vi.mock("./task-titles", () => ({ useTaskTitles: () => new Map() }));

const appWindow: WindowContextValue = {
  ask: vi.fn(),
  browser: null,
  openPage: vi.fn(),
  openPath: vi.fn(),
  openScreen: vi.fn(),
};
const load = vi.fn(() => new Promise<void>(() => undefined));

beforeEach(() => {
  load.mockClear();
  const id = StoreId.newTabId();
  // What the tab and its row ask of a guest whose load never answers.
  pool.guest = {
    load,
    on: () => () => undefined,
    targetId: browserTargetOf(id),
  } as unknown as GuestHandle;
  renderWithProviders(
    <WindowContext value={appWindow}>
      <GroupItem
        closeTab={() => undefined}
        group="site-1"
        onPageChrome={() => undefined}
        onPageHost={() => undefined}
        up={{ group: "site-1", id, kind: "page", openedAt: 0, url: HERE }}
      />
    </WindowContext>,
  );
});

const field = () => screen.getByTestId("field");
const siteControl = () =>
  screen.queryByRole("button", { name: "View site information" });

it("says a typed address while its page is on its way, with nothing said of the site", () => {
  expect(field().textContent).toContain("here.example");
  expect(siteControl()).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Type" }));

  expect(load).toHaveBeenCalledWith(THERE);
  expect(field().textContent).toContain("bank.example");
  expect(siteControl()).toBeNull();
});

it("says where the page is while a bookmark's page is on its way", () => {
  fireEvent.click(screen.getByRole("button", { name: "Bookmark" }));

  expect(load).toHaveBeenCalledWith(THERE);
  expect(field().textContent).toContain("here.example");
});
