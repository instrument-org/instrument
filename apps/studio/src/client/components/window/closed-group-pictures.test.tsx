import { ToolbarTooltipProvider } from "@/client/components/toolbar-tooltip-surface";
import { TabIdSchema, type TabsModel } from "@/shared/tabs";
import { type WindowTab } from "@/shared/window/window-tab";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { seedAppTabsAtom } from "./app-tabs";
import { closedGroupsOf } from "./closed-groups";
import { GROUP_PICTURE_LOOK } from "./hover-picture";
import { useClosedGroupPicture } from "./use-closed-group-picture";
import { usePictureHousekeeping } from "./use-picture-housekeeping";
import { seedWindowTabsAtom } from "./window-tabs";

/** Each ask of the pictures, by its route's name, and what `read` answers. */
const { asked, kept } = vi.hoisted(() => ({
  asked: [] as [string, unknown][],
  kept: { url: undefined as string | undefined },
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route, input) => {
        if (route.startsWith("tabPictures.")) {
          asked.push([route.replace("tabPictures.", ""), input]);
        }
        return route === "tabPictures.read" && kept.url !== undefined
          ? [{ at: 1, key: "group:a", shows: "group", url: kept.url }]
          : [];
      },
    },
  ),
}));

const tab = (id: string, group: string) =>
  ({ group, href: "/settings", id, kind: "screen" }) satisfies WindowTab;
const closedA: TabsModel["recentlyClosed"][number] = {
  groupTabs: [tab("a1", "a"), tab("a2", "a")],
  id: TabIdSchema.parse("closed-a"),
  pathname: "/",
};

beforeEach(() => {
  asked.length = 0;
  kept.url = undefined;
});

describe("pictures as tab groups close and come back", () => {
  /** A window, and what it asked of its pictures as it went to each next state. */
  function windowOf(tabs: WindowTab[], recentlyClosed = [closedA].slice(1)) {
    const store = createStore();
    const seed = (next: WindowTab[], closed: typeof recentlyClosed) => {
      store.set(seedAppTabsAtom, {
        recentlyClosed: closed,
        selectedId: null,
        tabs: [],
      });
      store.set(seedWindowTabsAtom, { activeByGroup: {}, tabs: next });
    };
    seed(tabs, recentlyClosed);
    renderHook(usePictureHousekeeping, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    return {
      goTo: (next: WindowTab[], closed: typeof recentlyClosed) => {
        asked.length = 0;
        act(() => {
          seed(next, closed);
        });
        return [...asked];
      },
    };
  }
  const b = tab("b1", "b");
  const openA = [tab("a1", "a"), tab("a2", "a")];
  const keysOfA = ["tab:a1", "group:a", "tab:a2"];
  /** Their pages' own, which no closed list keeps. */
  const pagesOfA = ["page:a1", "page:a2"];

  it("tells main a closed group's are still listed, then that they are gone with its entry", () => {
    const { goTo } = windowOf([b, ...openA]);
    expect(goTo([b], [closedA])).toEqual([
      ["forget", { closed: keysOfA, keys: [...keysOfA, ...pagesOfA] }],
    ]);
    expect(goTo([b], [])).toEqual([
      ["forget", { closed: [], keys: ["group:a", "tab:a1", "tab:a2"] }],
    ]);
  });

  it("keeps the tabs' pictures as the group comes back under a new key", () => {
    const { goTo } = windowOf([b], [closedA]);
    expect(goTo([b, tab("a1", "new"), tab("a2", "new")], [])).toEqual([
      ["forget", { closed: [], keys: ["group:a"] }],
    ]);
  });

  it("lets go of a removed entry's in a window with no tabs", () => {
    const { goTo } = windowOf([], [closedA]);
    expect(goTo([], [])).toEqual([
      ["forget", { closed: [], keys: ["group:a", "tab:a1", "tab:a2"] }],
    ]);
  });

  it("reads none of the closed ones as the window comes up", () => {
    windowOf([b], [closedA]);
    expect(asked.map(([route]) => route)).toEqual([
      "sweep",
      "events.thrownAway",
    ]);
  });
});

describe("a closed group's row", () => {
  // jsdom loads no images.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class extends EventTarget {
        naturalHeight = 1;
        naturalWidth = 1;
        set src(_: string) {
          queueMicrotask(() => this.dispatchEvent(new Event("load")));
        }
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function Row() {
    const [group] = closedGroupsOf([
      {
        ...closedA,
        groupTabs: [
          { group: "a", id: "a1", kind: "page", url: "https://example.com/" },
        ],
      },
    ]);
    if (!group) {
      throw new Error("The entry is no closed group");
    }
    return (
      <button
        type="button"
        {...useClosedGroupPicture(group, GROUP_PICTURE_LOOK)}
      >
        Row
      </button>
    );
  }
  const rest = async () => {
    render(
      <ToolbarTooltipProvider>
        <Row />
      </ToolbarTooltipProvider>,
    );
    expect(asked).toEqual([]);
    fireEvent.pointerEnter(screen.getByRole("button"));
    await act(() => vi.advanceTimersByTimeAsync(GROUP_PICTURE_LOOK.delay + 50));
  };

  it("shows the picture to a pointer that comes to rest, and hides it on a press", async () => {
    kept.url = "app://tab-picture/a.jpg";
    await rest();
    expect(
      screen.getByRole("tooltip").querySelector("img")?.getAttribute("src"),
    ).toBe(kept.url);
    fireEvent.pointerDown(screen.getByRole("button"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows no card where there is no picture", async () => {
    await rest();
    expect(asked).toHaveLength(1);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
