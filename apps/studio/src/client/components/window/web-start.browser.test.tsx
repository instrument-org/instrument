import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { applyBookmarkOpsAtom } from "@/client/bookmarks/store";

import { WebStart } from "./web-start";

const GARDEN = {
  at: 1,
  name: "Garden Journal",
  title: "Planting Calendar",
  typedCount: 0,
  url: "https://garden.example/",
  visitCount: 12,
};

// What the history has seen, set by each test before it renders.
const history = vi.hoisted(() => ({
  frequent: [] as (typeof GARDEN)[],
  recent: [] as (typeof GARDEN)[],
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/hooks/use-browser-history", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/hooks/use-browser-history")
  >()),
  useBrowserStartPages: () => history,
}));
vi.mock("./use-own-apps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./use-own-apps")>()),
  useOwnApps: () => [],
}));

describe("the web start page", () => {
  it("opens a Frequently visited card's menu on a right-click", async () => {
    history.frequent = [GARDEN];
    await renderInBrowser(<WebStart onOpenPage={vi.fn()} onVisit={vi.fn()} />);
    // Taken before the menu opens, which hides the rest of the page from
    // the accessibility tree a role query reads.
    const card = page
      .getByRole("button", { name: /garden\.example/ })
      .element();
    expect(card.getAttribute("draggable")).toBe("true");
    await userEvent.click(card, { button: "right" });
    await expect
      .element(
        page.getByRole("menuitem", { name: "Remove from Frequently visited" }),
      )
      .toBeVisible();
    expect(card.dataset.state).toBe("open");
  });

  it("says how to keep a bookmark until there is one, in place of the empty history's lines", async () => {
    history.frequent = [];
    const { store } = await renderInBrowser(
      <WebStart onOpenPage={vi.fn()} onVisit={vi.fn()} />,
    );
    await expect.element(page.getByText("No bookmarks yet")).toBeVisible();
    expect(page.getByText("No websites yet").query()).toBeNull();

    await store.set(applyBookmarkOpsAtom, [
      {
        bookmark: {
          id: "garden",
          order: 1,
          title: "Garden Journal",
          url: "https://garden.example/",
        },
        type: "add",
      },
    ]);
    await expect.element(page.getByText("No websites yet")).toBeVisible();
    expect(page.getByText("No bookmarks yet").query()).toBeNull();
  });
});
