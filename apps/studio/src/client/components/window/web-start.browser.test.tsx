import { renderInBrowser } from "@/tests/render-browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { applyBookmarkOpsAtom } from "@/client/bookmarks/store";

import { WindowContext, type WindowContextValue } from "./context";
import { type OwnApp } from "./side-panel";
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

const ownApps = vi.hoisted(() => ({ list: [] as OwnApp[] }));

// The browser main offers to import from, in a test about the Import row.
const main = vi.hoisted(() => ({ offer: undefined as unknown }));
// The cloud service bookmarks may still arrive from, or none.
const cloudWait = vi.hoisted(() => ({ service: null as null | string }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspaces.live.cloudWait"
          ? cloudWait.service
          : main.offer === undefined
            ? undefined
            : route === "browserImport.offer"
              ? main.offer
              : route === "workspace.dismissals.live.list"
                ? {}
                : undefined,
    },
  ),
}));
vi.mock("@/client/hooks/use-browser-history", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/hooks/use-browser-history")
  >()),
  useBrowserStartPages: () => history,
}));
vi.mock("./use-own-apps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./use-own-apps")>()),
  useOwnApps: () => ownApps.list,
}));

beforeEach(() => {
  main.offer = undefined;
  history.recent = [];
});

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

  it("offers the import close under the No bookmarks panel, above the history", async () => {
    main.offer = {
      browser: { iconUrl: null, id: "chrome", name: "Chrome" },
      profiles: null,
    };
    history.frequent = [];
    history.recent = [GARDEN];
    await renderInBrowser(<WebStart onOpenPage={vi.fn()} onVisit={vi.fn()} />);
    const row = page.getByText("Import bookmarks from Chrome");
    await expect.element(row).toBeVisible();
    await expect.element(page.getByText("No bookmarks yet")).toBeVisible();
    const topOf = (text: string) =>
      page.getByText(text).element().getBoundingClientRect().top;
    const top = row.element().getBoundingClientRect().top;
    expect(top).toBeGreaterThan(topOf("No bookmarks yet"));
    expect(top).toBeLessThan(topOf("Recent pages"));
  });

  // Before the test that adds a bookmark, which the ones after it keep.
  it("says it is waiting for the cloud service while bookmarks may still arrive", async () => {
    history.frequent = [];
    cloudWait.service = "dropbox";
    await renderInBrowser(<WebStart onOpenPage={vi.fn()} onVisit={vi.fn()} />);
    await expect.element(page.getByText("Waiting for Dropbox")).toBeVisible();
    expect(page.getByText("No bookmarks yet").query()).toBeNull();
    cloudWait.service = null;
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

  it("titles an app with its name on hover only where the name is cut", async () => {
    ownApps.list = ["Gmail · gardener@example.com", "Notes"].map((name) => ({
      icon: undefined,
      name,
      opensAt: undefined,
      record: undefined,
      site: undefined,
      sites: [],
      slug: name.toLowerCase(),
    }));
    const appWindow = {
      ask: vi.fn(),
      browser: null,
      openPage: vi.fn(),
      openPath: vi.fn(),
      openScreen: vi.fn(),
    } satisfies WindowContextValue;
    await renderInBrowser(
      <WindowContext value={appWindow}>
        <WebStart onOpenPage={vi.fn()} onVisit={vi.fn()} />
      </WindowContext>,
    );
    const long = page.getByRole("button", { name: /Gmail/ });
    const short = page.getByRole("button", { name: /Notes/ });

    await userEvent.hover(long);
    expect(long.element().getAttribute("title")).toBe(
      "Gmail · gardener@example.com",
    );
    await userEvent.hover(short);
    expect(short.element().hasAttribute("title")).toBe(false);
  });
});
