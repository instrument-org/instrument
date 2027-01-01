import {
  commandMenuAllTabsAtom,
  commandMenuBackAtom,
  commandMenuOpenAtom,
  commandMenuTabActionsAtom,
} from "@/client/atoms/command-menu";
import { windowHoldsAtom } from "@/client/atoms/tab-navigation-block";
import { renderWithDefaultStore } from "@/tests/render";
import { getDefaultStore } from "jotai";
import { onPageThumb } from "@/client/lib/browser-pool";
import { setPagePool } from "@/client/lib/page-keyboard";
import { registerHistorySurface } from "@/client/lib/history-surfaces";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useWindowCommands } from "./use-window-commands";

// What main sends the window over its command stream, as a test can feed it.
const stream = vi.hoisted(() => {
  const queued: unknown[] = [];
  let wake: (() => void) | undefined;
  return {
    push(command: unknown) {
      queued.push(command);
      wake?.();
    },
    async *read() {
      for (;;) {
        const next = queued.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
});

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: {
      events: { command: { call: () => Promise.resolve(stream.read()) } },
      takePending: { call: () => Promise.resolve([]) },
    },
  }),
}));

const handlers = {
  back: vi.fn(),
  closeTab: vi.fn(),
  forward: vi.fn(),
  fromOutside: vi.fn((put: () => void) => {
    put();
  }),
  focusSide: vi.fn(),
  listChat: vi.fn(),
  listGettingStarted: vi.fn(),
  newChat: vi.fn(),
  newChatFromLink: vi.fn(),
  guideOpen: vi.fn(),
  guideStart: vi.fn(),
  guideTakeOut: vi.fn(),
  notOpened: vi.fn(),
  pageNotOpened: vi.fn(),
  checkForUpdates: vi.fn(),
  linkNotOpened: vi.fn(),
  newTab: vi.fn(),
  openFile: vi.fn(),
  openGroup: vi.fn(),
  openOutsideLink: vi.fn(),
  openScreen: vi.fn(),
  reopenClosed: vi.fn(),
  reopenTab: vi.fn(),
  search: vi.fn(),
  searchChats: vi.fn(),
  selectChat: vi.fn(),
  showTab: vi.fn(() => false),
  selectRelative: vi.fn(),
  selectGroup: vi.fn(),
  selectTab: vi.fn(),
  moveTabToNewWindow: vi.fn(),
  newTabInSplit: vi.fn(),
  closeSplit: vi.fn(),
  closeGroup: vi.fn(),
  receiveGroupTab: vi.fn(),
  showActivity: vi.fn(),
  showBookmarks: vi.fn(),
  toggleSidebar: vi.fn(),
  toggleSidePanel: vi.fn(),
};

function Window() {
  useWindowCommands(handlers, { isReady: true });
  return null;
}

afterEach(() => {
  getDefaultStore().set(windowHoldsAtom, []);
  getDefaultStore().set(commandMenuOpenAtom, false);
});

// What waited for setup is sent over the command stream the moment setup is
// done, which can be before setup's own hold on the window has come down. It
// is answered all the same: the hold keeps the tab chords off the window,
// never what was opened from outside it.
describe("useWindowCommands", () => {
  it("answers a file and a link from outside while the window is held", async () => {
    getDefaultStore().set(windowHoldsAtom, [{}]);
    renderWithDefaultStore(<Window />);
    stream.push({ hostPath: "/Users/mac-user/a.pdf", type: "openFile" });
    stream.push({ href: "/chats/abc", type: "openScreen" });
    await vi.waitFor(
      () => {
        expect(handlers.openScreen).toHaveBeenCalledWith("/chats/abc");
      },
      { interval: 1 },
    );
    expect(handlers.openFile).toHaveBeenCalledWith(
      "/Users/mac-user/a.pdf",
      undefined,
    );
  });

  it("opens files handed over together as one group, while held", async () => {
    getDefaultStore().set(windowHoldsAtom, [{}]);
    renderWithDefaultStore(<Window />);
    const hrefs = [
      "/files?file=%2FUsers%2Fmac-user%2Fa.md&path=&root=~",
      "/files?path=&root=%2FUsers%2Fmac-user%2FWork",
    ];
    stream.push({ group: "New tab row", hrefs, type: "openGroup" });
    await vi.waitFor(
      () => {
        expect(handlers.openGroup).toHaveBeenCalledWith({
          group: "New tab row",
          hrefs,
        });
      },
      { interval: 1 },
    );
  });

  // Only what main marked as asked from outside the app arrives as such: a
  // link clicked in the window or a notification brings its screen up plainly.
  it("closes what can go before a link opens, down to the first hold that can't", async () => {
    const calls: string[] = [];
    handlers.openScreen.mockImplementationOnce(() => calls.push("opened"));
    const hold = (name: string) => ({
      closeForLink: () => {
        calls.push(name);
      },
    });
    getDefaultStore().set(windowHoldsAtom, [
      hold("under a question"),
      {
        close: () => {
          calls.push("question");
        },
      },
      hold("menu"),
      hold("list in the menu"),
    ]);
    renderWithDefaultStore(<Window />);
    // Said, not opened, so it closes nothing.
    stream.push({ count: 1, type: "notOpened" });
    stream.push({ fromOutside: true, href: "/chats/abc", type: "openScreen" });
    await vi.waitFor(
      () => {
        expect(calls).toEqual(["list in the menu", "menu", "opened"]);
      },
      { interval: 1 },
    );
  });

  it("brings in only what a link from outside asked for as from outside", async () => {
    handlers.fromOutside.mockClear();
    renderWithDefaultStore(<Window />);
    stream.push({ fromOutside: true, href: "/chats/out", type: "openScreen" });
    stream.push({ href: "/chats/in", type: "openScreen" });
    await vi.waitFor(
      () => {
        expect(handlers.openScreen).toHaveBeenCalledWith("/chats/in");
      },
      { interval: 1 },
    );
    expect(handlers.openScreen).toHaveBeenCalledWith("/chats/out");
    expect(handlers.fromOutside).toHaveBeenCalledTimes(1);
  });

  it("says which hosted page a link named did not open", async () => {
    renderWithDefaultStore(<Window />);
    stream.push({
      host: "weekly.instrument.page",
      type: "pageNotOpened",
      why: "noAnswer",
    });
    await vi.waitFor(
      () => {
        expect(handlers.pageNotOpened).toHaveBeenCalledWith(
          "weekly.instrument.page",
          "noAnswer",
        );
      },
      { interval: 1 },
    );
  });

  it("says a link is not one it knows, with nothing of the link", async () => {
    renderWithDefaultStore(<Window />);
    stream.push({
      shape: "instrument://recipe/…",
      type: "linkNotOpened",
      unknownNoun: true,
    });
    await vi.waitFor(
      () => {
        expect(handlers.linkNotOpened).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
    expect(handlers.linkNotOpened).toHaveBeenCalledWith(
      true,
      "instrument://recipe/…",
    );
  });

  it("says how many files a link named past the most it opens", async () => {
    renderWithDefaultStore(<Window />);
    stream.push({ hostPath: "/Users/mac-user/a.pdf", type: "openFile" });
    stream.push({ count: 3, type: "notOpened" });
    await vi.waitFor(
      () => {
        expect(handlers.notOpened).toHaveBeenCalledWith(3);
      },
      { interval: 1 },
    );
    expect(handlers.openFile).toHaveBeenCalledWith(
      "/Users/mac-user/a.pdf",
      undefined,
    );
  });

  it("opens a file a link named at the place in its page", async () => {
    renderWithDefaultStore(<Window />);
    stream.push({
      hostPath: "/Users/mac-user/x.html",
      place: "?frame=2",
      type: "openFile",
    });
    await vi.waitFor(
      () => {
        expect(handlers.openFile).toHaveBeenCalledWith(
          "/Users/mac-user/x.html",
          "?frame=2",
        );
      },
      { interval: 1 },
    );
  });

  it("reopens a closed entry as an agent asked, or as the person did", async () => {
    renderWithDefaultStore(<Window />);
    stream.push({ byAgent: true, entry: "closed_1", type: "reopenClosed" });
    const closed = { id: "closed_3", pathname: "/groups/a" };
    stream.push({ closed, entry: "closed_3", type: "reopenClosed" });
    stream.push({ entry: "closed_2", type: "reopenClosed" });
    await vi.waitFor(
      () => {
        expect(handlers.reopenClosed).toHaveBeenCalledWith("closed_2", {});
      },
      { interval: 1 },
    );
    expect(handlers.reopenClosed).toHaveBeenCalledWith("closed_1", {
      byAgent: true,
    });
    // What another window's list held, whose group this window has.
    expect(handlers.reopenClosed).toHaveBeenCalledWith("closed_3", { closed });
  });

  it("starts a new chat's draft with the words a link brought", async () => {
    renderWithDefaultStore(<Window />);
    stream.push({
      project: "01JPROJECT",
      type: "newChat",
      words: "Plan my week",
    });
    await vi.waitFor(
      () => {
        expect(handlers.newChatFromLink).toHaveBeenCalledWith(
          "Plan my week",
          "01JPROJECT",
        );
      },
      { interval: 1 },
    );
  });

  // Close Tab asks only the innermost hold, and the tab under it (a chat's
  // pane tab or the window's) closes only once nothing holds the window.
  it("closes the innermost hold, then one tab a press", async () => {
    const outer = vi.fn();
    const inner = vi.fn(() => false);
    getDefaultStore().set(windowHoldsAtom, [
      { close: outer },
      { close: inner },
    ]);
    renderWithDefaultStore(<Window />);
    stream.push("closeTab");
    await vi.waitFor(
      () => {
        expect(inner).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
    expect(outer).not.toHaveBeenCalled();
    expect(handlers.closeTab).not.toHaveBeenCalled();

    getDefaultStore().set(windowHoldsAtom, []);
    stream.push("closeTab");
    stream.push("closeTab");
    await vi.waitFor(
      () => {
        expect(handlers.closeTab).toHaveBeenCalledTimes(2);
      },
      { interval: 1 },
    );
    expect(inner).toHaveBeenCalledTimes(1);
  });

  // A held Close Tab goes on only in the group its press closed a tab in,
  // and a press that closed a hold instead starts nothing.
  it("goes on closing tabs on a held key only where its press closed one", async () => {
    handlers.closeTab.mockReturnValueOnce("g1").mockReturnValueOnce("g1");
    renderWithDefaultStore(<Window />);
    stream.push("closeTab");
    stream.push({ type: "closeTabHeld" });
    await vi.waitFor(
      () => {
        expect(handlers.closeTab.mock.calls).toEqual([[], ["g1"]]);
      },
      { interval: 1 },
    );

    const close = vi.fn();
    getDefaultStore().set(windowHoldsAtom, [{ close }]);
    stream.push("closeTab");
    await vi.waitFor(
      () => {
        expect(close).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
    getDefaultStore().set(windowHoldsAtom, []);
    stream.push({ type: "closeTabHeld" });
    stream.push("newTab");
    await vi.waitFor(
      () => {
        expect(handlers.newTab).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
    expect(handlers.closeTab).toHaveBeenCalledTimes(2);
  });

  // A dialog asked by Shift+Cmd+W answers that chord again, and Cmd+W
  // under it only closes it.
  it("runs the innermost hold's answer on its own close chord", async () => {
    const close = vi.fn();
    const run = vi.fn();
    getDefaultStore().set(windowHoldsAtom, [
      { answers: [{ chord: "closeGroup", run }], close },
    ]);
    renderWithDefaultStore(<Window />);
    stream.push("closeGroup");
    await vi.waitFor(
      () => {
        expect(run).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
    stream.push("closeTab");
    await vi.waitFor(
      () => {
        expect(close).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(handlers.closeGroup).not.toHaveBeenCalled();
    getDefaultStore().set(windowHoldsAtom, []);
  });

  it("shows Activity from the History menu's Show Activity", async () => {
    renderWithDefaultStore(<Window />);
    stream.push("showActivity");
    await vi.waitFor(
      () => {
        expect(handlers.showActivity).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
  });

  it("shows the Bookmarks page from the Bookmarks menu's Bookmark Manager", async () => {
    renderWithDefaultStore(<Window />);
    stream.push("showBookmarks");
    await vi.waitFor(
      () => {
        expect(handlers.showBookmarks).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
  });

  it("brings up the inbox's search from Search Chats", async () => {
    renderWithDefaultStore(<Window />);
    stream.push("searchChats");
    await vi.waitFor(
      () => {
        expect(handlers.searchChats).toHaveBeenCalledTimes(1);
      },
      { interval: 1 },
    );
  });

  it("leaves the search chord to what holds the window", () => {
    renderWithDefaultStore(<Window />);
    const press = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "l", metaKey: true }),
      );
    press();
    expect(handlers.search).toHaveBeenCalledTimes(1);
    getDefaultStore().set(windowHoldsAtom, [{}]);
    press();
    expect(handlers.search).toHaveBeenCalledTimes(1);
  });

  it("lists the picked tab's actions on the command menu's chord over All Tabs, and the tab groups on the next", () => {
    renderWithDefaultStore(<Window />);
    const store = getDefaultStore();
    const press = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", metaKey: true }),
      );
    store.set(commandMenuOpenAtom, true);
    store.set(commandMenuAllTabsAtom, true);

    press();
    expect(store.get(commandMenuTabActionsAtom)).toBe(true);
    press();
    expect(store.get(commandMenuTabActionsAtom)).toBe(false);
    expect(store.get(commandMenuOpenAtom)).toBe(true);
  });

  it("has the menu's rows to go back to only when All Tabs' chord was pressed over them", () => {
    renderWithDefaultStore(<Window />);
    const store = getDefaultStore();
    const press = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "a",
          metaKey: true,
          shiftKey: true,
        }),
      );
    press();
    expect(store.get(commandMenuAllTabsAtom)).toBe(true);
    expect(store.get(commandMenuBackAtom)).toBe(false);

    store.set(commandMenuOpenAtom, true);
    press();
    expect(store.get(commandMenuAllTabsAtom)).toBe(true);
    expect(store.get(commandMenuBackAtom)).toBe(true);
  });

  // The tests run as a Mac, where Ctrl+K and Ctrl+L are the text system's
  // own: delete to the end of the line, center.
  it.each(["k", "l"])("leaves ⌃%s to the text field on a Mac", (key) => {
    renderWithDefaultStore(<Window />);
    const press = (held: { ctrlKey?: boolean; metaKey?: boolean }) => {
      const event = new KeyboardEvent("keydown", {
        cancelable: true,
        key,
        ...held,
      });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press({ ctrlKey: true })).toBe(false);
    expect(press({ metaKey: true })).toBe(true);
  });
});

// A swipe is about what the pointer is over, where a chord is about the
// keyboard's side: over the other side of a split it takes the keyboard there.
describe("a swipe in a split", () => {
  const LEFT = StoreId.newTabId();
  const RIGHT = StoreId.newTabId();
  const steps = { left: vi.fn(), pane: vi.fn(), right: vi.fn() };
  const undo: (() => void)[] = [];

  function split() {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="split"><nav></nav><div data-app-tab-active><div data-group-sides>
        <section data-group-side="0" data-keyboard data-page-tab="${LEFT}"></section>
        <section data-group-side="1" data-page-tab="${RIGHT}"><header></header><main></main></section>
      </div></div><webview></webview></div>`,
    );
    const guest = document.querySelector<HTMLElement>("#split webview");
    if (guest) {
      setPagePool({
        count: () => 1,
        guestOf: () => guest,
        guests: () => [[browserTargetOf(RIGHT), guest]],
        isShownInSlot: () => true,
        readyGuestOf: () => guest,
      });
    }
    undo.push(
      onPageThumb(browserTargetOf(LEFT), steps.left),
      onPageThumb(browserTargetOf(RIGHT), steps.right),
    );
    handlers.focusSide.mockImplementation((side: 0 | 1) => {
      for (const each of document.querySelectorAll("[data-group-side]")) {
        each.toggleAttribute(
          "data-keyboard",
          each.getAttribute("data-group-side") === String(side),
        );
      }
    });
  }

  async function swipeOver(selector: string) {
    document.elementFromPoint = () =>
      document.querySelector(`#split ${selector}`);
    renderWithDefaultStore(<Window />);
    stream.push({ at: { x: 1, y: 1 }, direction: "back", type: "swipe" });
    await vi.waitFor(
      () => {
        expect(
          Object.values(steps).flatMap((step) => step.mock.calls),
        ).toHaveLength(1);
      },
      { interval: 1 },
    );
  }

  afterEach(() => {
    for (const each of undo.splice(0)) {
      each();
    }
    document.querySelector("#split")?.remove();
    vi.clearAllMocks();
  });

  it.each(["webview", "header"])(
    "over the other side's %s, moves the keyboard there and steps its page",
    async (under) => {
      split();
      await swipeOver(under);
      expect(handlers.focusSide).toHaveBeenCalledExactlyOnceWith(1);
      expect(steps.right).toHaveBeenCalledExactlyOnceWith("back");
    },
  );

  it("over a view with a history of its own, steps that view", async () => {
    split();
    const pane = document.querySelector<HTMLElement>("#split main");
    if (pane) {
      pane.checkVisibility = () => true;
    }
    undo.push(
      registerHistorySurface({
        anchor: () => pane,
        canStep: () => true,
        step: steps.pane,
      }),
    );
    await swipeOver("main");
    expect(handlers.focusSide).toHaveBeenCalledExactlyOnceWith(1);
    expect(steps.pane).toHaveBeenCalledExactlyOnceWith("back");
  });

  it("over the sidebar, steps the side with the keyboard", async () => {
    split();
    await swipeOver("nav");
    expect(handlers.focusSide).not.toHaveBeenCalled();
    expect(steps.left).toHaveBeenCalledExactlyOnceWith("back");
  });
});
