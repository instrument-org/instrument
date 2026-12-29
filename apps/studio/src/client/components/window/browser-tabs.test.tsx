import { fileUrlOf } from "@/shared/file-url";
import { renderWithProviders } from "@/tests/render";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { defaultScheduler, notifyManager } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { BrowserTabs } from "./browser-tabs";
import { seedWindowTabGroupsAtom } from "./open-groups";
import { seedWindowTabsAtom, windowTabsAtom } from "./window-tabs";

const GROUP = "group_a";
const PAGE = StoreId.newTabId();
const OTHER = StoreId.newTabId();

const pool = vi.hoisted(() => {
  const listeners = new Set<(event: string, detail: object) => void>();
  return {
    attached: new Set<string>(),
    favicons: [] as string[],
    heard: (event: string, detail: object = {}) => {
      for (const listener of listeners) {
        listener(event, detail);
      }
    },
    listeners,
    redraw: () => {},
    stepping: new Set<string>(),
    url: "https://b.example/",
  };
});

vi.mock("@/client/lib/browser-pool", () => ({
  getGuest: () => ({
    favicons: () => pool.favicons,
    on: (event: string, listener: (fired: object) => void) => {
      const relay = (fired: string, detail: object) => {
        if (fired === event) {
          listener(detail);
        }
      };
      pool.listeners.add(relay);
      return () => {
        pool.listeners.delete(relay);
      };
    },
    title: () => "",
    url: () => pool.url,
  }),
  hasGuestTraversal: (target: string) => pool.stepping.has(target),
  setPagePanes: () => {},
  settlePress: () => {},
  takeGuestTraversal: (target: string) => pool.stepping.delete(target),
}));

vi.mock("@/client/hooks/use-browser-targets", async () => {
  const { useState } = await import("react");
  return {
    useBrowserTargets: () => {
      const [attached, setAttached] = useState<ReadonlySet<string>>(
        pool.attached,
      );
      pool.redraw = () => {
        setAttached(new Set(pool.attached));
      };
      return attached;
    },
    useGuestShown: () => false,
  };
});

vi.mock("@/client/components/window/browser-panel", () => ({
  BrowserPanel: () => null,
}));
vi.mock("./ask-tray", () => ({ AskTray: () => null }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "files.live.info" ? { modifiedAt: 1 } : undefined,
    },
  ),
}));

it("keeps the tab's forward steps when another page attaches before a step back lands", () => {
  pool.attached.add(browserTargetOf(PAGE));
  const { store } = renderWithProviders(
    <BrowserTabs
      chromeInto={null}
      fieldInto={null}
      ref={null}
      reloadInto={null}
    />,
  );
  act(() => {
    store.set(seedWindowTabGroupsAtom, [GROUP]);
    store.set(seedWindowTabsAtom, {
      activeByGroup: { [GROUP]: PAGE },
      groups: {},
      tabs: [
        {
          future: [
            { href: "/settings/general", kind: "screen", visitId: "ahead" },
          ],
          group: GROUP,
          id: PAGE,
          kind: "page",
          openedAt: 1,
          url: "https://b.example/",
        },
        { group: GROUP, id: OTHER, kind: "page", openedAt: 2 },
      ],
    });
  });
  const ahead = () =>
    store.get(windowTabsAtom).tabs.find((tab) => tab.id === PAGE)?.future
      ?.length;
  expect(ahead()).toBe(1);

  expect(ahead()).toBe(1);

  pool.stepping.add(browserTargetOf(PAGE));
  act(() => {
    pool.attached.add(browserTargetOf(OTHER));
    pool.redraw();
  });
  pool.url = "https://a.example/";
  act(() => {
    pool.heard("did-navigate");
  });
  expect(ahead()).toBe(1);

  // A page going somewhere new drops them.
  pool.url = "https://c.example/";
  act(() => {
    pool.heard("did-navigate");
  });
  expect(ahead()).toBe(0);
});

// A page tab brought back at launch gets a guest that stands at about:blank
// until the page it was on loads again.
it("keeps a restored tab's forward steps while its guest has not loaded yet", () => {
  const restored = StoreId.newTabId();
  const { store } = renderWithProviders(
    <BrowserTabs
      chromeInto={null}
      fieldInto={null}
      ref={null}
      reloadInto={null}
    />,
  );
  act(() => {
    store.set(seedWindowTabGroupsAtom, [GROUP]);
    store.set(seedWindowTabsAtom, {
      activeByGroup: { [GROUP]: restored },
      groups: {},
      tabs: [
        {
          future: [
            { href: "/settings/general", kind: "screen", visitId: "ahead" },
          ],
          group: GROUP,
          id: restored,
          kind: "page",
          openedAt: 1,
          url: "https://b.example/",
        },
      ],
    });
  });
  const ahead = () =>
    store.get(windowTabsAtom).tabs.find((tab) => tab.id === restored)?.future
      ?.length;
  pool.url = "about:blank";
  act(() => {
    pool.attached.add(browserTargetOf(restored));
    pool.redraw();
  });
  pool.url = "https://b.example/";
  act(() => {
    pool.heard("did-navigate");
  });

  expect(ahead()).toBe(1);
});

// Electron fires no did-navigate for an error page: its address comes only
// with did-fail-load, after a failure as after a page that loaded.
it("moves a tab to the address that failed after another failed load", () => {
  pool.attached.add(browserTargetOf(PAGE));
  const { store } = renderWithProviders(
    <BrowserTabs
      chromeInto={null}
      fieldInto={null}
      ref={null}
      reloadInto={null}
    />,
  );
  pool.url = "https://expired.example/";
  act(() => {
    store.set(seedWindowTabGroupsAtom, [GROUP]);
    store.set(seedWindowTabsAtom, {
      activeByGroup: { [GROUP]: PAGE },
      groups: {},
      tabs: [
        {
          group: GROUP,
          id: PAGE,
          kind: "page",
          openedAt: 1,
          url: "https://expired.example/",
        },
      ],
    });
  });
  const address = () => {
    const tab = store.get(windowTabsAtom).tabs.find(({ id }) => id === PAGE);
    return tab?.kind === "page" ? tab.url : undefined;
  };

  pool.url = "http://missing.invalid/";
  act(() => {
    pool.heard("did-fail-load", { errorCode: -105, isMainFrame: true });
  });
  expect(address()).toBe("http://missing.invalid/");

  // A frame's failure, or a load the next one called off, moves nothing.
  pool.url = "https://elsewhere.example/";
  act(() => {
    pool.heard("did-fail-load", { errorCode: -105, isMainFrame: false });
    pool.heard("did-fail-load", { errorCode: -3, isMainFrame: true });
  });
  expect(address()).toBe("http://missing.invalid/");
});

// At launch every file page is looked at once, and the answers can arrive
// while the window is busy: TanStack Query then tells of each on a timer of
// its own, all of them ahead of any render React left for its scheduler.
it("takes in the first look at many file pages with no other work between", async () => {
  const count = 60;
  const told: (() => void)[] = [];
  notifyManager.setScheduler((callback) => {
    told.push(callback);
  });
  try {
    const { queryClient, store } = renderWithProviders(
      <BrowserTabs
        chromeInto={null}
        fieldInto={null}
        ref={null}
        reloadInto={null}
      />,
    );
    act(() => {
      store.set(seedWindowTabGroupsAtom, [GROUP]);
      store.set(seedWindowTabsAtom, {
        activeByGroup: { [GROUP]: PAGE },
        groups: {},
        tabs: [
          {
            group: GROUP,
            id: PAGE,
            kind: "page",
            openedAt: 1,
            url: "https://b.example/",
          },
          ...Array.from({ length: count }, (_, n) => ({
            group: GROUP,
            id: StoreId.newTabId(),
            kind: "page" as const,
            openedAt: 2,
            url: fileUrlOf(`/pages/${n}.html`),
          })),
        ],
      });
    });
    const looks = () =>
      queryClient
        .getQueryCache()
        .getAll()
        .filter((query) => query.state.data !== undefined);
    await vi.waitFor(() => {
      expect(looks()).toHaveLength(count);
    });

    // React's render of each is a microtask, so microtasks alone run between.
    for (const tell of told) {
      tell();
      for (let turn = 0; turn < 5; turn++) {
        await Promise.resolve();
      }
    }

    await vi.waitFor(() => {
      expect(looks().filter((query) => query.isActive())).toHaveLength(0);
    });
  } finally {
    notifyManager.setScheduler(defaultScheduler);
  }
});

it("shows the icon a page named before its tab could listen for it", () => {
  const opened = StoreId.newTabId();
  pool.attached.add(browserTargetOf(opened));
  pool.url = "https://shop.example/print";
  pool.favicons = ["https://shop.example/icon.svg"];
  const { store } = renderWithProviders(
    <BrowserTabs
      chromeInto={null}
      fieldInto={null}
      ref={null}
      reloadInto={null}
    />,
  );
  act(() => {
    store.set(seedWindowTabGroupsAtom, [GROUP]);
    store.set(seedWindowTabsAtom, {
      activeByGroup: { [GROUP]: opened },
      groups: {},
      tabs: [
        {
          group: GROUP,
          id: opened,
          kind: "page",
          openedAt: 1,
          url: "https://shop.example/print",
        },
      ],
    });
  });

  expect(
    store.get(windowTabsAtom).tabs.find((tab) => tab.id === opened),
  ).toMatchObject({ favicon: "https://shop.example/icon.svg" });
});
