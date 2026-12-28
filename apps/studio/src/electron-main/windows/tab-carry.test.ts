import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import { type Tab, type TabId } from "@/shared/tabs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A window as the drag sees it, which records what was done to it. */
function fakeWindow(id: number, name: string, bounds = BOUNDS) {
  const window = {
    bounds: { ...bounds },
    closed: false,
    destroyed: false,
    focused: 0,
    full: false,
    getBounds: () => window.bounds,
    getNormalBounds: () => window.bounds,
    id,
    isDestroyed: () => window.destroyed,
    isFullScreen: () => window.full,
    isMaximized: () => false,
    isMinimized: () => false,
    isVisible: () => window.visible,
    focus: () => {
      window.focused += 1;
    },
    maximize: vi.fn(),
    moveTop: vi.fn(),
    name,
    opacity: 1,
    setBounds: (next: typeof bounds) => {
      window.bounds = { ...next };
    },
    setFullScreen: vi.fn(),
    setFullScreenable: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    setOpacity: (opacity: number) => {
      if (window.destroyed) {
        throw new Error("Object has been destroyed");
      }
      window.opacity = opacity;
    },
    // As at a fractional scale on Windows, where naming only a place grows a window.
    setPosition: (x: number, y: number) => {
      window.bounds = {
        height: window.bounds.height + 1,
        width: window.bounds.width + 1,
        x,
        y,
      };
    },
    setVisibleOnAllWorkspaces: vi.fn(),
    show: () => {
      window.visible = true;
    },
    showInactive: () => {
      window.visible = true;
    },
    unmaximize: vi.fn(),
    visible: true,
    webContents: {
      executeJavaScript: (_script: string) => Promise.resolve(true),
      id,
      isCrashed: () => false,
    },
  };
  return window;
}
type FakeWindow = ReturnType<typeof fakeWindow>;

const BOUNDS = { height: 800, width: 1200, x: 100, y: 100 };

const state = vi.hoisted(() => ({
  appWindows: [] as unknown[],
  cursor: { x: 0, y: 0 },
  kept: new Map<string, Map<string, unknown>>(),
  listening: true,
  offScreen: false,
  pagesElsewhere: new Set<string>(),
  platform: "darwin" as NodeJS.Platform,
  sent: [] as unknown[],
  spare: null as null | {
    id: string;
    isUp: boolean;
    webContentsId: number;
    window: unknown;
  },
  taken: 0,
  usedPages: new Set<string>(),
  views: [] as { view: { kind: string }; webContentsId: number }[],
  windows: new Map<number, unknown>(),
}));

const picture = vi.hoisted(() => ({
  close: vi.fn(),
  growTo: vi.fn(() => Promise.resolve()),
  hide: vi.fn(),
  moveTo: vi.fn(),
  show: vi.fn(),
  wearBarOf: vi.fn(),
}));
const openTabPicture = vi.hoisted(() => vi.fn(() => picture));
const handOffGuest = vi.hoisted(() => vi.fn());
const handOffGuestsOf = vi.hoisted(() => vi.fn());
const adoptSpareWindow = vi.hoisted(() => vi.fn());
const returnSpareWindow = vi.hoisted(() => vi.fn());
const closeEmptiedWindow = vi.hoisted(() => vi.fn());
const zoom = vi.hoisted(() => ({ value: 1 }));

vi.mock("./tab-picture", () => ({ openTabPicture }));
vi.mock("electron", () => ({
  BrowserWindow: {
    fromWebContents: (source: { id: number }) => state.windows.get(source.id),
  },
  screen: {
    getCursorScreenPoint: () => state.cursor,
    getDisplayNearestPoint: () => ({
      workArea: { height: 2000, width: 3000, x: 0, y: 0 },
    }),
  },
  webContents: { fromId: (id: number) => ({ id }) },
}));
vi.mock("@/electron-main/lib/ozone-platform", () => ({
  displayProtocol: () => "x11",
}));
vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({
    handOffGuest,
    handOffGuestsOf,
    isHostOf: (_webContentsId: number, page: string) =>
      !state.pagesElsewhere.has(page),
    isPageUsed: (pages: string[]) =>
      pages.some((page) => state.usedPages.has(page)),
  }),
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: (_channel: string, event: (typeof state.views)[number]) => {
      state.views.push(event);
    },
  },
}));
vi.mock("@/electron-main/stores/workspace/kept-state", () => {
  const of = (id: string) => {
    const known = state.kept.get(id) ?? new Map<string, unknown>();
    state.kept.set(id, known);
    return known;
  };
  return {
    getWindowKeptState: (id: string, key: string) => of(id).get(key),
    tellWindowKeptState: (
      id: string,
      _contents: unknown,
      key: string,
      value: unknown,
    ) => {
      of(id).set(key, value);
    },
    windowKeptKeys: (id: string) => [...of(id).keys()],
  };
});
vi.mock("@/electron-main/stores/workspace/window-state", () => ({
  getAppZoom: () => zoom.value,
}));
vi.mock("@/electron-main/windows/on-screen", () => ({
  keepsOffScreen: () => state.offScreen,
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  adoptSpareWindow,
  appWindowById: (id: string) =>
    (state.appWindows as { name: string }[]).find(
      (window) => window.name === id,
    ),
  appWindowIdOfWindow: (window: { name: string }) => window.name,
  canTakeSpareWindow: () => state.spare !== null,
  cascadedBounds: () => ({ ...BOUNDS, x: 126, y: 126 }),
  closeEmptiedWindow,
  getAppWindows: () => state.appWindows,
  hostedPagesOf: (id: string) => [`hosted-in-${id}`],
  keptTabsOf: (id: string) =>
    state.kept.get(id)?.get("app-tabs.v3") ?? {
      recentlyClosed: [],
      selectedId: null,
      tabs: [],
    },
  returnSpareWindow,
  sendGroupTabToWindow: (
    window: { name: string },
    key: string,
    landing: unknown,
  ) => {
    const isSpareNotUp = state.spare?.window === window && !state.spare.isUp;
    if (!state.listening || isSpareNotUp) {
      return false;
    }
    state.sent.push({ key, landing, to: window.name });
    return true;
  },
  sendTabToWindow: (tab: unknown, id: string, index?: number) => {
    if (!state.listening) {
      return false;
    }
    state.sent.push({ id, index, tab });
    state.kept.get(id)?.set("app-tabs.v3", {
      recentlyClosed: [],
      selectedId: (tab as Tab).id,
      tabs: [tab],
    });
    return true;
  },
  takeSpareWindow: () => {
    state.taken += 1;
    return state.spare;
  },
}));

const {
  endTabCarry,
  moveTabNow,
  noteTabCarry,
  placeGroupTabCarry,
  placeTabCarry,
  startTabCarry,
} = await import("./tab-carry");

const PLATFORM = process.platform;
const asTab = (id: string) => ({ id: id as TabId, pathname: `/${id}` }) as Tab;
const page = (id: string) => id as BrowserTargetId;
const IN_THE_OPEN = { x: 1500, y: 1500 };
const OVER_STRIP = { x: 1600, y: 120 };

let from: FakeWindow;
let spareWindow: FakeWindow;
let other: FakeWindow;

function setUp({
  platform = "darwin" as NodeJS.Platform,
  tabs = ["a", "b"],
  withOther = true,
} = {}) {
  Object.defineProperty(process, "platform", { value: platform });
  from = fakeWindow(1, "from");
  spareWindow = fakeWindow(2, "spare");
  spareWindow.visible = false;
  other = fakeWindow(3, "other", { ...BOUNDS, x: 1400 });
  state.appWindows = withOther ? [from, other] : [from];
  state.windows = new Map([
    [1, from],
    [2, spareWindow],
    [3, other],
  ]);
  state.spare = {
    id: "spare",
    isUp: true,
    webContentsId: 2,
    window: spareWindow,
  };
  state.kept = new Map([
    [
      "from",
      new Map<string, unknown>([
        [
          "app-tabs.v3",
          { recentlyClosed: [], selectedId: "a", tabs: tabs.map(asTab) },
        ],
      ]),
    ],
    [
      "other",
      new Map<string, unknown>([
        [
          "app-tabs.v3",
          { recentlyClosed: [], selectedId: "x", tabs: [asTab("x")] },
        ],
      ]),
    ],
    ["spare", new Map()],
  ]);
}

const moving = (
  neighborPages: string[] = [],
  pages: string[] = [],
  hostedPages: string[] = [],
) => ({
  hostedPages: hostedPages.map(page),
  neighborPages: neighborPages.map(page),
  pages: pages.map(page),
  tab: asTab("a"),
});

/** A tab with a page someone has used, which keeps its window. */
function withUsedPage(neighborPages: string[] = []) {
  state.usedPages = new Set(["own-page"]);
  return moving(neighborPages, ["own-page"]);
}

/** A press on the first tab, of a window with others beside it. */
function press(
  standing = moving(),
  isOnlyTab = false,
  at = { x: 200, y: 120 },
) {
  state.cursor = at;
  return startTabCarry({
    grab: { x: 100, y: 20 },
    isOffRow: isOnlyTab,
    isOnlyTab,
    moving: standing,
    pointInTab: 30,
    webContentsId: 1,
  });
}

/** The pointer moved: main reads the cursor itself, on its timer. */
function moveTo(point: { x: number; y: number }, isOffRow = true) {
  state.cursor = point;
  noteTabCarry({ ...point, isOffRow });
  vi.advanceTimersByTime(8);
}

/** The spare as a drag that found none waiting has it: opened only now, its page still loading. */
function openedOnlyNow() {
  const { spare } = state;
  if (!spare) {
    throw new Error("No spare is set up");
  }
  spare.isUp = false;
  return {
    comeUp: () => {
      spare.isUp = true;
    },
  };
}

/** Lets what waits on a window having drawn go through. */
async function settle() {
  await vi.advanceTimersByTimeAsync(500);
}

/** Lets the tab go, and everything that comes of it. */
async function letGo() {
  const end = endTabCarry({ canceled: false });
  await settle();
  return end;
}

const lastViewOf = (id: number) =>
  state.views.filter((each) => each.webContentsId === id).at(-1)?.view;
const viewKindsOf = (id: number) =>
  state.views
    .filter((each) => each.webContentsId === id)
    .map(({ view }) => view.kind);
const tabsOf = (id: string) =>
  (
    state.kept.get(id)?.get("app-tabs.v3") as { tabs: Tab[] } | undefined
  )?.tabs.map((tab) => tab.id);

beforeEach(() => {
  vi.useFakeTimers();
  state.cursor = { x: 0, y: 0 };
  state.listening = true;
  state.offScreen = false;
  state.pagesElsewhere = new Set();
  state.sent = [];
  state.taken = 0;
  state.usedPages = new Set();
  state.views = [];
  for (const mock of [
    handOffGuest,
    handOffGuestsOf,
    adoptSpareWindow,
    returnSpareWindow,
    closeEmptiedWindow,
    openTabPicture,
    picture.close,
    picture.growTo,
    picture.hide,
    picture.moveTo,
    picture.show,
    picture.wearBarOf,
  ]) {
    mock.mockClear();
  }
  setUp();
});

afterEach(async () => {
  await endTabCarry({ canceled: true });
  vi.useRealTimers();
  Object.defineProperty(process, "platform", { value: PLATFORM });
});

describe("a tab being dragged", () => {
  it("costs no window along its row, and shows no picture", async () => {
    expect(press()).toEqual({ collapsesOffRow: true });
    moveTo({ x: 400, y: 120 }, false);

    expect(picture.show).not.toHaveBeenCalled();
    expect(tabsOf("spare")).toBeUndefined();
    expect(spareWindow.visible).toBe(false);

    expect(await letGo()).toEqual({ kind: "none" });
    expect(state.taken).toBe(0);
    expect(returnSpareWindow).not.toHaveBeenCalled();
  });

  it("takes the spare as it first leaves its row, and only once", () => {
    press();
    expect(state.taken).toBe(0);

    moveTo(IN_THE_OPEN);
    expect(state.taken).toBe(1);
    moveTo({ x: 200, y: 120 }, false);
    moveTo(IN_THE_OPEN);
    expect(state.taken).toBe(1);
  });

  it("is refused where no spare can open", () => {
    state.spare = null;
    expect(press()).toEqual({ collapsesOffRow: false });
    expect(openTabPicture).not.toHaveBeenCalled();
  });

  it("off its row, has its picture follow the pointer, with nothing else moving", () => {
    press(moving(["next-page"], ["own-page"]));
    moveTo(IN_THE_OPEN);
    expect(picture.show).toHaveBeenCalledWith(IN_THE_OPEN);

    const further = { x: 1520, y: 1510 };
    moveTo(further);
    expect(picture.moveTo).toHaveBeenLastCalledWith(further);
    expect(from.bounds).toEqual(BOUNDS);
    expect(handOffGuest).not.toHaveBeenCalled();
  });

  it("on Windows, places the spare twice, since the first place given on a display of another scale comes out the wrong size", () => {
    setUp({ platform: "win32" });
    const place = spareWindow.setBounds;
    let isFirst = true;
    spareWindow.setBounds = (next) => {
      place(isFirst ? { ...next, width: next.width * 1.5 } : next);
      isFirst = false;
    };
    press(withUsedPage());
    moveTo(IN_THE_OPEN);

    expect(spareWindow.bounds).toEqual(from.bounds);
  });

  it("off its row, has the spare ready and out of sight for the release", () => {
    press();
    moveTo(IN_THE_OPEN);

    expect(tabsOf("spare")).toEqual(["a"]);
    expect(spareWindow.visible).toBe(true);
    expect(spareWindow.opacity).toBe(0);
    expect(lastViewOf(2)?.kind).toBe("beneath");
  });

  it("where nothing can be kept out of sight, puts up nothing until the release", () => {
    setUp({ platform: "linux" });
    press();
    moveTo(IN_THE_OPEN);

    expect(picture.show).toHaveBeenCalled();
    expect(spareWindow.visible).toBe(false);
  });
});

describe("a tab let go in the open", () => {
  it("opens fresh in a window of its own, and the window it came from stays", async () => {
    press(moving(["next-page"], ["own-page"]));
    moveTo(IN_THE_OPEN);
    const end = await letGo();

    expect(end).toEqual({ kind: "losesTab" });
    expect(from.bounds).toEqual(BOUNDS);
    expect(spareWindow.bounds).toMatchObject({ x: 900, y: 1200 });
    expect(spareWindow.opacity).toBe(1);
    expect(spareWindow.focused).toBe(1);
    expect(adoptSpareWindow).toHaveBeenCalledWith(state.spare);
    expect(handOffGuest).toHaveBeenCalledTimes(1);
    expect(handOffGuest).toHaveBeenCalledWith("own-page", 2);
    expect(picture.close).toHaveBeenCalled();
  });

  it("keeps its window where its page has been used, and the others stay in its place", async () => {
    press(withUsedPage(["next-page"]));
    moveTo(IN_THE_OPEN);
    const end = await letGo();

    expect(end).toEqual({ kind: "keepsTab" });
    expect(tabsOf("spare")).toEqual(["b"]);
    expect(spareWindow.bounds).toEqual(BOUNDS);
    expect(adoptSpareWindow).toHaveBeenCalledWith(state.spare);
    expect(handOffGuest).toHaveBeenCalledWith("next-page", 2);
    expect(handOffGuest).not.toHaveBeenCalledWith("own-page", 2);
    expect(from.bounds).toMatchObject({ x: 900, y: 1200 });
    expect(from.focused).toBe(1);
  });

  it("gives the window its one tab out of sight, before it comes out from under the spare", async () => {
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    let boundsWhenDrawn;
    let spareOpacityWhenDrawn;
    from.webContents.executeJavaScript = () => {
      boundsWhenDrawn ??= { ...from.bounds };
      spareOpacityWhenDrawn ??= spareWindow.opacity;
      return Promise.resolve(true);
    };
    await letGo();

    expect(tabsOf("from")).toEqual(["a"]);
    expect(boundsWhenDrawn).toEqual(BOUNDS);
    // Short of opaque, or a window under it on macOS stops drawing.
    expect(spareOpacityWhenDrawn).toBeLessThan(1);
    expect(spareOpacityWhenDrawn).toBeGreaterThan(0.99);
    expect(spareWindow.opacity).toBe(1);
    expect(viewKindsOf(1)).toEqual(["reshaping", "row"]);
    expect(picture.close).toHaveBeenCalled();
  });

  it("leaves the window of its tabs on the tab beside it as the window has them at the release", async () => {
    setUp({ tabs: ["b", "a", "c"] });
    press(withUsedPage(["c-page"]));
    moveTo(IN_THE_OPEN);
    await letGo();

    expect(state.kept.get("spare")?.get("app-tabs.v3")).toMatchObject({
      selectedId: "c",
      tabs: [asTab("b"), asTab("c")],
    });
  });

  it("waits for a spare opened only now to come up, with its picture standing in and nothing of the spare shown", async () => {
    const spare = openedOnlyNow();
    press();
    moveTo(IN_THE_OPEN);
    const end = endTabCarry({ canceled: false });
    await vi.advanceTimersByTimeAsync(5000);

    expect(picture.growTo).toHaveBeenCalled();
    expect(picture.close).not.toHaveBeenCalled();
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(spareWindow.opacity).toBe(0);

    spare.comeUp();
    await settle();
    await expect(end).resolves.toEqual({ kind: "losesTab" });
    expect(adoptSpareWindow).toHaveBeenCalledWith(state.spare);
    expect(spareWindow.opacity).toBe(1);
    expect(picture.close).toHaveBeenCalled();
  });

  it("with a used page, leaves its window as it is until a spare opened only now is up to stand in its place", async () => {
    const spare = openedOnlyNow();
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    const end = endTabCarry({ canceled: false });
    await vi.advanceTimersByTimeAsync(5000);

    expect(spareWindow.moveTop).not.toHaveBeenCalled();
    expect(spareWindow.opacity).toBe(0);
    expect(tabsOf("from")).toEqual(["a", "b"]);
    expect(from.bounds).toEqual(BOUNDS);

    spare.comeUp();
    await settle();
    await expect(end).resolves.toEqual({ kind: "keepsTab" });
    expect(spareWindow.moveTop).toHaveBeenCalled();
    expect(tabsOf("from")).toEqual(["a"]);
  });

  it("goes full screen as the window it came from stands, which stays", async () => {
    from.full = true;
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    const end = await letGo();

    expect(end).toEqual({ kind: "losesTab" });
    expect(from.bounds).toEqual(BOUNDS);
    expect(spareWindow.setFullScreen).toHaveBeenCalledWith(true);
  });

  it("is ready for a release before main first looked at the pointer", async () => {
    setUp({ platform: "linux" });
    press(withUsedPage());
    expect(spareWindow.visible).toBe(false);

    state.cursor = IN_THE_OPEN;
    noteTabCarry({ ...IN_THE_OPEN, isOffRow: true });
    const end = await letGo();
    expect(end).toEqual({ kind: "keepsTab" });
    expect(spareWindow.visible).toBe(true);
  });
});

describe("a tab brought back, or the drag called off", () => {
  it("back on its row, puts its picture away, and costs nothing when let go", async () => {
    press(moving(["next-page"], ["own-page"]));
    moveTo(IN_THE_OPEN);
    moveTo({ x: 200, y: 120 }, false);
    expect(picture.hide).toHaveBeenCalled();

    expect(await letGo()).toEqual({ kind: "none" });
    expect(from.bounds).toEqual(BOUNDS);
    expect(handOffGuest).not.toHaveBeenCalled();
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(returnSpareWindow).toHaveBeenCalledTimes(1);
    expect(picture.close).toHaveBeenCalled();
  });

  it("on Escape, leaves everything as it was, a used page or not", async () => {
    press(withUsedPage(["next-page"]));
    moveTo(IN_THE_OPEN);

    expect(await endTabCarry({ canceled: true })).toEqual({ kind: "none" });
    expect(from.bounds).toEqual(BOUNDS);
    expect(handOffGuest).not.toHaveBeenCalled();
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(returnSpareWindow).toHaveBeenCalledTimes(1);
    expect(picture.close).toHaveBeenCalled();
    expect(viewKindsOf(1)).toEqual([]);
  });

  it("takes the tab back out of a strip it was held over", async () => {
    press();
    moveTo(OVER_STRIP);
    expect(lastViewOf(3)?.kind).toBe("incoming");

    await endTabCarry({ canceled: true });
    expect(lastViewOf(3)?.kind).toBe("row");
  });
});

describe("near another window's strip", () => {
  it("has that window draw the tab at the pointer, in place of its picture", () => {
    press();
    moveTo(OVER_STRIP);

    expect(lastViewOf(3)).toEqual({
      clientX: 200,
      clientY: 20,
      kind: "incoming",
      pointInTab: 30,
      tab: { id: "a", pathname: "/a" },
    });
    expect(picture.hide).toHaveBeenCalled();
    expect(from.bounds).toEqual(BOUNDS);
  });

  it("follows the pointer along that strip", () => {
    press();
    moveTo(OVER_STRIP);
    moveTo({ x: 1700, y: 120 });
    expect(lastViewOf(3)).toMatchObject({ clientX: 300, kind: "incoming" });
  });

  it("holds through a small move, and comes out when pulled clear", () => {
    press();
    moveTo(OVER_STRIP);

    // 40px of strip and 24 of reach: this is 12 past the strip.
    moveTo({ x: 1600, y: 152 });
    expect(lastViewOf(3)?.kind).toBe("incoming");

    moveTo({ x: 1600, y: 300 });
    expect(lastViewOf(3)?.kind).toBe("row");
    expect(picture.show).toHaveBeenLastCalledWith({ x: 1600, y: 300 });
  });

  it("ignores a window not in sight, and a full-screen one in a Space of its own", async () => {
    other.visible = false;
    press();
    moveTo(OVER_STRIP);
    expect(lastViewOf(3)).toBeUndefined();
    await endTabCarry({ canceled: true });

    other.visible = true;
    other.full = true;
    press();
    moveTo(OVER_STRIP);
    expect(lastViewOf(3)).toBeUndefined();
  });

  it("works in a window held off screen, in an instance an agent drives", () => {
    state.offScreen = true;
    other.visible = false;
    press();
    moveTo(OVER_STRIP);
    expect(lastViewOf(3)?.kind).toBe("incoming");
  });

  it("goes to that window, which stays as it is, where the tab's page has not been used", async () => {
    press(moving([], ["own-page"]));
    moveTo(OVER_STRIP);
    placeTabCarry(3, 1);
    const end = await letGo();

    expect(end).toEqual({ kind: "losesTab" });
    expect(state.sent).toEqual([{ id: "other", index: 1, tab: asTab("a") }]);
    expect(handOffGuest).toHaveBeenCalledWith("own-page", 3);
    expect(other.focused).toBe(1);
    expect(lastViewOf(3)?.kind).toBe("row");
    expect(closeEmptiedWindow).not.toHaveBeenCalled();
    expect(from.bounds).toEqual(BOUNDS);
    expect(returnSpareWindow).toHaveBeenCalledTimes(1);
    expect(picture.close).toHaveBeenCalled();
  });

  it("takes on that window's strip where the tab's page has been used, and that window closes", async () => {
    press(withUsedPage());
    moveTo(OVER_STRIP);
    placeTabCarry(3, 0);
    const end = await letGo();

    expect(end).toEqual({ kind: "takesStrip" });
    expect(state.kept.get("from")?.get("app-tabs.v3")).toMatchObject({
      selectedId: "a",
      tabs: [asTab("a"), asTab("x")],
    });
    expect(from.bounds).toEqual(other.bounds);
    expect(closeEmptiedWindow).toHaveBeenCalledWith(other);
    expect(adoptSpareWindow).toHaveBeenCalledWith(state.spare);
    expect(tabsOf("spare")).toEqual(["b"]);
  });

  it("hears where the tab stands only from the window it is over", async () => {
    press(withUsedPage());
    moveTo(OVER_STRIP);
    placeTabCarry(3, 0);
    placeTabCarry(99, 1);
    await letGo();

    expect(tabsOf("from")).toEqual(["a", "x"]);
  });

  it("opens a window of its own when that window's page cannot hear yet", async () => {
    state.listening = false;
    press();
    moveTo(OVER_STRIP);
    const end = await letGo();

    expect(end).toEqual({ kind: "losesTab" });
    expect(adoptSpareWindow).toHaveBeenCalledWith(state.spare);
    expect(lastViewOf(3)?.kind).toBe("row");
    expect(closeEmptiedWindow).not.toHaveBeenCalled();
  });
});

describe("a tab group's tab", () => {
  const groupTab = (pages: string[] = []) => ({
    ...moving([], pages),
    isGroupTab: true,
  });
  const OVER_PAGE = { x: 1600, y: 600 };

  it("over another window shows no picture, wherever that window says it lands", () => {
    press(groupTab());
    moveTo(IN_THE_OPEN);
    expect(picture.show).toHaveBeenCalledTimes(1);
    moveTo(OVER_PAGE);
    expect(lastViewOf(3)?.kind).toBe("incoming");
    expect(picture.hide).toHaveBeenCalledTimes(1);

    placeGroupTabCarry(3, { group: "g", kind: "group" });
    placeGroupTabCarry(3, undefined);
    expect(picture.show).toHaveBeenCalledTimes(1);
  });

  it("goes where that window said, with its page, used or not", async () => {
    state.usedPages = new Set(["own-page"]);
    press(groupTab(["own-page"]));
    moveTo(OVER_PAGE);
    placeGroupTabCarry(3, { index: 1, kind: "tabs" });
    const end = await letGo();

    expect(end).toEqual({ kind: "losesTab" });
    expect(state.sent).toEqual([
      { key: "a", landing: { index: 1, kind: "tabs" }, to: "other" },
    ]);
    expect(handOffGuest).toHaveBeenCalledWith("own-page", 3);
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(from.bounds).toEqual(BOUNDS);
  });

  it("let go where that window takes none, goes back", async () => {
    press(groupTab());
    moveTo(OVER_PAGE);
    const end = await letGo();

    expect(end).toEqual({ kind: "none" });
    expect(state.sent).toEqual([]);
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(lastViewOf(3)?.kind).toBe("row");
  });

  it("let go in the open, is a group of its own in the spare", async () => {
    press(groupTab());
    moveTo(IN_THE_OPEN);
    const end = await letGo();

    expect(end).toEqual({ kind: "losesTab" });
    expect(state.sent).toEqual([
      {
        key: "a",
        landing: { isWindowOfItsOwn: true, kind: "new" },
        to: "spare",
      },
    ]);
    expect(adoptSpareWindow).toHaveBeenCalledWith(state.spare);
  });

  it("let go before a spare opened only now is up, waits for its page, with its picture standing in", async () => {
    const spare = openedOnlyNow();
    press(groupTab());
    moveTo(IN_THE_OPEN);
    const end = endTabCarry({ canceled: false });
    await vi.advanceTimersByTimeAsync(5000);

    expect(state.sent).toEqual([]);
    expect(picture.growTo).toHaveBeenCalled();
    expect(picture.close).not.toHaveBeenCalled();
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(spareWindow.opacity).toBe(0);

    spare.comeUp();
    await vi.advanceTimersByTimeAsync(1500);
    await expect(end).resolves.toEqual({ kind: "losesTab" });
    expect(state.sent).toHaveLength(1);
    expect(adoptSpareWindow).toHaveBeenCalledWith(state.spare);
    expect(spareWindow.opacity).toBe(1);
    expect(picture.close).toHaveBeenCalled();
  });

  it("goes back when a spare opened only now never comes up", async () => {
    openedOnlyNow();
    press(groupTab());
    moveTo(IN_THE_OPEN);
    const end = endTabCarry({ canceled: false });
    await vi.advanceTimersByTimeAsync(12_000);

    await expect(end).resolves.toEqual({ kind: "none" });
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(returnSpareWindow).toHaveBeenCalledTimes(1);
    expect(picture.close).toHaveBeenCalled();
  });

  it("as its window's only tab, takes its window there, which closes once it lands", async () => {
    press(groupTab(), true);
    moveTo(OVER_PAGE);
    expect(from.opacity).toBe(1);

    placeGroupTabCarry(3, { kind: "new" });
    expect(from.opacity).toBe(0);
    const end = await letGo();

    expect(end).toEqual({ kind: "closes" });
    expect(state.sent).toEqual([
      { key: "a", landing: { kind: "new" }, to: "other" },
    ]);
    expect(closeEmptiedWindow).toHaveBeenCalledWith(from);
  });
});

describe("what the window under it lands itself", () => {
  const OVER_PAGE = { x: 1600, y: 600 };
  const link = {
    bookmark: "b1",
    id: "tab_link",
    kind: "link" as const,
    title: "Menu",
    url: "https://example.com/menu",
  };
  const groupTab = () => ({ ...moving([], []), isGroupTab: true });
  const bookmark = () => ({
    ...moving([], []),
    isGroupTab: true,
    link,
    tab: asTab("tab_link"),
  });

  it("is told to land a tab it keeps as a bookmark, and the tab goes nowhere", async () => {
    press(groupTab());
    moveTo(OVER_PAGE);
    placeGroupTabCarry(3, { kind: "here" });
    const end = await letGo();

    expect(end).toEqual({ kind: "none" });
    expect(viewKindsOf(3).slice(-2)).toEqual(["letGo", "row"]);
    expect(state.sent).toEqual([]);
    expect(other.focused).toBe(0);
  });

  it("puts back a window that came along with its only tab", async () => {
    press(groupTab(), true);
    moveTo(OVER_PAGE);
    placeGroupTabCarry(3, { kind: "here" });
    await letGo();

    expect(from.bounds).toEqual(BOUNDS);
    expect(from.opacity).toBe(1);
    expect(closeEmptiedWindow).not.toHaveBeenCalled();
  });

  it("is told of a link whole, which takes no spare and no picture, and comes forward for it", async () => {
    state.spare = null;
    press(bookmark());
    expect(noteTabCarry({ ...IN_THE_OPEN, isOffRow: true })).toEqual({
      isOverAnother: false,
    });
    moveTo(OVER_PAGE);
    expect(noteTabCarry({ ...OVER_PAGE, isOffRow: true })).toEqual({
      isOverAnother: true,
    });
    expect(lastViewOf(3)).toMatchObject({ kind: "incoming", link });
    placeGroupTabCarry(3, { kind: "here" });
    const end = await letGo();

    expect(end).toEqual({ kind: "landed" });
    expect(viewKindsOf(3).slice(-2)).toEqual(["letGo", "row"]);
    expect(other.focused).toBe(1);
    expect(openTabPicture).not.toHaveBeenCalled();
    expect(state.taken).toBe(0);
  });

  it("is never told of a link let go in the open, which opens no window", async () => {
    press(bookmark());
    moveTo(IN_THE_OPEN);
    expect(await letGo()).toEqual({ kind: "none" });
    expect(viewKindsOf(3)).toEqual([]);
    expect(adoptSpareWindow).not.toHaveBeenCalled();
    expect(state.taken).toBe(0);
  });
});

describe("a tab whose page another window shows", () => {
  it("opens fresh and leaves that page where it is, however used", async () => {
    state.usedPages = new Set(["own-page"]);
    state.pagesElsewhere = new Set(["own-page"]);
    press(withUsedPage());
    moveTo(IN_THE_OPEN);

    expect(await letGo()).toEqual({ kind: "losesTab" });
    expect(from.bounds).toEqual(BOUNDS);
    expect(handOffGuest).not.toHaveBeenCalled();
  });
});

describe("a window closing for a landing", () => {
  it("sends its pages where its tabs went, whichever window it is", async () => {
    press(withUsedPage());
    moveTo(OVER_STRIP);
    await letGo();
    expect(handOffGuestsOf).toHaveBeenCalledWith(3, 1, ["hosted-in-other"]);

    handOffGuestsOf.mockClear();
    setUp();
    state.usedPages = new Set();
    press(moving(), true);
    moveTo(OVER_STRIP);
    await letGo();
    expect(handOffGuestsOf).toHaveBeenCalledWith(1, 3, ["hosted-in-from"]);
  });
});

describe("a window coming up in place of a strip", () => {
  it("draws the tab where that strip has it, and lets it settle only once it is up", async () => {
    press(withUsedPage());
    moveTo(OVER_STRIP);
    expect(lastViewOf(3)?.kind).toBe("incoming");
    await letGo();

    const views = state.views.filter((each) => each.webContentsId === 1);
    const reshaping = views.find(({ view }) => view.kind === "reshaping")?.view;
    expect(reshaping).toMatchObject({
      held: { clientX: OVER_STRIP.x - 1400, pointInTab: 30 },
    });
    expect(views.at(-1)?.view.kind).toBe("row");
  });

  it.each([
    ["linux", 1],
    ["darwin", 0],
  ] as const)(
    "on %s, stands in for a full-screen window at its own size, going full screen %i times",
    async (platform, times) => {
      setUp({ platform });
      other.full = true;
      const ownSize = { height: 500, width: 700, x: 40, y: 50 };
      other.getNormalBounds = () => ownSize;
      const moved = moveTabNow({
        isOnlyTab: false,
        moving: withUsedPage(),
        to: { id: "other", kind: "window" },
        webContentsId: 1,
      });
      await vi.runAllTimersAsync();
      await moved;

      expect(from.bounds).toEqual(ownSize);
      expect(from.setFullScreen).toHaveBeenCalledTimes(times);
    },
  );

  it("is not brought forward until it has drawn the tabs it now holds", async () => {
    press(withUsedPage());
    moveTo(OVER_STRIP);
    const asked: string[] = [];
    from.webContents.executeJavaScript = (script: string) => {
      asked.push(script);
      return Promise.resolve(true);
    };
    await letGo();

    const waitedFor = asked.find((script) => script.includes("data-tab-key"));
    expect(waitedFor).toContain(JSON.stringify(["x", "a"]));
    expect(from.bounds).toEqual(other.bounds);
  });
});

describe("a window waited on to draw what it holds", () => {
  const scriptAsked = async () => {
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    let asked = "";
    from.webContents.executeJavaScript = (script: string) => {
      asked = script.includes("data-tab-key") ? script : asked;
      return Promise.resolve(true);
    };
    await letGo();
    return asked;
  };
  /** Runs what a window was asked in a page whose strip draws these, as it holds so many. */
  const inPage = (script: string, drawn: string[], count: number) => {
    const frames: (() => void)[] = [];
    const tabs = drawn.map((tabKey) => ({
      dataset: { tabKey },
      hasAttribute: () => false,
    }));
    vi.stubGlobal("requestAnimationFrame", (frame: () => void) => {
      frames.push(frame);
    });
    vi.stubGlobal("document", {
      querySelector: () => ({
        dataset: { tabCount: String(count) },
        querySelectorAll: () => tabs,
      }),
    });
    // oxlint-disable-next-line no-eval -- the text the window itself would run, which this test wrote
    const answer = (0, eval)(script) as Promise<boolean>;
    return { answer, frames };
  };
  const runFrames = (frames: (() => void)[]) => {
    for (let at = 0; at < 3; at += 1) {
      frames.shift()?.();
    }
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("answers when an over-full strip draws only some of them", async () => {
    const { answer, frames } = inPage(await scriptAsked(), ["a"], 1);
    runFrames(frames);
    await expect(answer).resolves.toBe(true);
    expect(frames).toEqual([]);
  });

  it.each([
    ["more than it holds", ["a", "gone"], 1],
    ["fewer than it holds, not yet told", ["a"], 2],
  ])("keeps looking while its strip has %s", async (_case, drawn, count) => {
    const { frames } = inPage(await scriptAsked(), drawn, count);
    runFrames(frames);
    expect(frames).toHaveLength(1);
  });

  it("stops asking for frames when the strip never comes to it", async () => {
    const { answer, frames } = inPage(await scriptAsked(), ["a", "gone"], 1);
    vi.advanceTimersByTime(1001);
    runFrames(frames);
    await expect(answer).resolves.toBe(false);
    expect(frames).toEqual([]);
  });
});

describe("a press while a move from a menu is being carried out", () => {
  it("is refused the window and the picture", async () => {
    let draw = () => undefined as void;
    spareWindow.webContents.executeJavaScript = () =>
      new Promise((resolve) => {
        draw = () => {
          resolve(true);
        };
      });
    const moved = moveTabNow({
      isOnlyTab: false,
      moving: withUsedPage(),
      to: { kind: "new" },
      webContentsId: 1,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(press()).toEqual({ collapsesOffRow: false });
    draw();
    await vi.runAllTimersAsync();
    await moved;
  });
});

describe("a press while a release is being carried out", () => {
  it("is refused the window and the picture, and comes after it once it is done", async () => {
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    let draw = () => undefined as void;
    spareWindow.webContents.executeJavaScript = () =>
      new Promise((resolve) => {
        draw = () => {
          resolve(true);
        };
      });
    const released = letGo();
    await vi.advanceTimersByTimeAsync(0);

    openTabPicture.mockClear();
    expect(press()).toEqual({ collapsesOffRow: false });
    expect(openTabPicture).not.toHaveBeenCalled();

    draw();
    await vi.runAllTimersAsync();
    await expect(released).resolves.toEqual({ kind: "keepsTab" });
    expect(press().collapsesOffRow).toBe(true);
  });
});

describe("the picture", () => {
  it("grows into the window that opens, before that window comes up", async () => {
    let upWhenGrown = true;
    picture.growTo.mockImplementationOnce(() => {
      upWhenGrown = spareWindow.opacity === 1;
      return Promise.resolve();
    });
    press();
    moveTo(IN_THE_OPEN);
    await letGo();

    expect(picture.growTo).toHaveBeenCalledWith(spareWindow.bounds);
    expect(picture.wearBarOf).toHaveBeenCalledWith(spareWindow);
    expect(upWhenGrown).toBe(false);
    expect(spareWindow.opacity).toBe(1);
  });

  it("starts growing at the release, while the window it grows into draws", async () => {
    press();
    moveTo(IN_THE_OPEN);
    let draw = () => undefined as void;
    spareWindow.webContents.executeJavaScript = () =>
      new Promise((resolve) => {
        draw = () => {
          resolve(true);
        };
      });
    const released = letGo();
    await vi.advanceTimersByTimeAsync(0);
    expect(picture.growTo).toHaveBeenCalledTimes(1);
    expect(picture.wearBarOf).not.toHaveBeenCalled();

    draw();
    await vi.runAllTimersAsync();
    await released;
    expect(picture.wearBarOf).toHaveBeenCalledWith(spareWindow);
  });

  it("pictures the tab's page when the window says where it is", () => {
    const pageArea = { height: 600, width: 500, x: 300, y: 80 };
    startTabCarry({
      grab: { x: 100, y: 20 },
      isOffRow: false,
      isOnlyTab: false,
      moving: moving(),
      page: pageArea,
      pointInTab: 30,
      webContentsId: 1,
    });
    expect(openTabPicture).toHaveBeenCalledWith(from, pageArea, undefined);
  });

  it("grows into the pressed window when that is what leaves", async () => {
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    await letGo();
    expect(picture.growTo).toHaveBeenCalledWith(from.bounds);
    expect(picture.wearBarOf).toHaveBeenCalledWith(from);
  });
});

describe("the release", () => {
  it("opens a window across the pointer, and whole on the screen", async () => {
    press();
    const point = { x: 2900, y: 30 };
    moveTo(point);
    await letGo();

    expect(spareWindow.bounds).toEqual({
      height: 800,
      width: 1200,
      x: 1800,
      y: 0,
    });
  });

  it("tells a strip the pointer has left since it was last read to stop showing the tab", async () => {
    press();
    moveTo(OVER_STRIP);
    expect(lastViewOf(3)?.kind).toBe("incoming");

    state.cursor = IN_THE_OPEN;
    await letGo();
    expect(lastViewOf(3)?.kind).toBe("row");
  });

  it("puts the picture away and the window back when a window goes partway", async () => {
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    spareWindow.moveTop = vi.fn(() => {
      throw new Error("Object has been destroyed");
    });

    const ended = endTabCarry({ canceled: false }).catch(
      (error: unknown) => error,
    );
    await settle();

    await expect(ended).resolves.toBeInstanceOf(Error);
    expect(picture.close).toHaveBeenCalled();
    expect(lastViewOf(1)?.kind).toBe("row");
  });
});

describe("the window left behind", () => {
  it("keeps up the tab it had up, when that is not the one that goes", async () => {
    setUp({ tabs: ["a", "b", "c"] });
    state.kept.get("from")?.set("app-tabs.v3", {
      recentlyClosed: [],
      selectedId: "c",
      tabs: ["a", "b", "c"].map(asTab),
    });
    press(withUsedPage());
    moveTo(IN_THE_OPEN);
    await letGo();

    expect(state.kept.get("spare")?.get("app-tabs.v3")).toMatchObject({
      selectedId: "c",
    });
  });
});

describe("a page drawn inside a screen of the tab", () => {
  const HOSTED = "tab-groups.v4/page:b";

  it("keeps the window with the tab, once someone has used it", async () => {
    state.usedPages = new Set(["hosted"]);
    press(moving([], [], ["hosted"]));
    moveTo(IN_THE_OPEN);

    expect(await letGo()).toEqual({ kind: "keepsTab" });
  });

  it("is its window's alone, so a window taking over its tabs draws its own", async () => {
    state.kept.get("from")?.set(HOSTED, { tabs: [] });
    state.kept.get("other")?.set("tab-groups.v4/page:x", { tabs: [] });
    press(withUsedPage());
    moveTo(OVER_STRIP);
    await letGo();

    expect(state.kept.get("spare")?.has(HOSTED)).toBe(false);
    expect(state.kept.get("from")?.get(HOSTED)).toEqual({ tabs: [] });
    expect(state.kept.get("from")?.has("tab-groups.v4/page:x")).toBe(false);
  });
});

describe("a window's only tab", () => {
  it("stays with a full-screen window", async () => {
    from.full = true;
    expect(press(moving(), true)).toEqual({ collapsesOffRow: false });
    moveTo(OVER_STRIP);

    expect(from.opacity).toBe(1);
    expect(from.bounds).toEqual(BOUNDS);
    expect(await letGo()).toEqual({ kind: "none" });
  });

  it("takes its window with it, with no picture and no spare", () => {
    expect(press(moving(), true)).toEqual({ collapsesOffRow: false });
    moveTo(IN_THE_OPEN);

    expect(openTabPicture).not.toHaveBeenCalled();
    expect(state.taken).toBe(0);
    expect(from.bounds).toMatchObject({ x: 1400, y: 1480 });
    moveTo({ x: 1500, y: 1600 });
    moveTo({ x: 1510, y: 1610 });
    expect(from.bounds).toEqual({ ...BOUNDS, x: 1410, y: 1590 });
  });

  describe("in front of another window", () => {
    // Over the top of the other window's strip.
    const inFront = (y = 110) => {
      from.bounds = { height: 400, width: 600, x: 1500, y };
    };

    it("goes on moving its window over the strip it kept out of sight", () => {
      inFront();
      press(moving(), true, OVER_STRIP);
      moveTo({ x: 1610, y: 122 });

      expect(lastViewOf(3)).toBeUndefined();
      expect(from.bounds).toMatchObject({ x: 1510, y: 102 });
    });

    it("lands on that strip once its window has moved off it", () => {
      inFront();
      press(moving(), true, OVER_STRIP);
      moveTo({ x: 1610, y: 500 });
      moveTo(OVER_STRIP);

      expect(lastViewOf(3)?.kind).toBe("incoming");
    });

    it("as a tab group's tab, goes on moving its window over the page it kept out of sight, and lands past it", () => {
      inFront(130);
      const groupTab = { ...moving(), isGroupTab: true };
      press(groupTab, true, { x: 1610, y: 150 });
      moveTo({ x: 1620, y: 170 });

      expect(lastViewOf(3)).toBeUndefined();
      expect(from.opacity).toBe(1);
      expect(from.bounds).toMatchObject({ x: 1520, y: 150 });

      moveTo({ x: 2300, y: 600 });
      expect(lastViewOf(3)?.kind).toBe("incoming");
    });
  });

  it("clears out of the way of a strip it is over, and comes back off it", () => {
    press(moving(), true);
    moveTo(OVER_STRIP);
    expect(from.opacity).toBe(0);

    moveTo(IN_THE_OPEN);
    expect(from.opacity).toBe(1);
  });

  it("goes to that window, and its window closes", async () => {
    press(moving(), true);
    moveTo(OVER_STRIP);
    const end = await letGo();

    expect(end).toEqual({ kind: "closes" });
    expect(closeEmptiedWindow).toHaveBeenCalledWith(from);
  });

  it("with a used page, keeps its window and takes on that window's strip", async () => {
    press(withUsedPage(), true);
    moveTo(OVER_STRIP);
    const end = await letGo();

    expect(end).toEqual({ kind: "takesStrip" });
    expect(from.opacity).toBe(1);
    expect(from.bounds).toEqual(other.bounds);
    expect(closeEmptiedWindow).toHaveBeenCalledWith(other);
  });

  it("still lands in the strip when that window's page cannot hear yet", async () => {
    state.listening = false;
    press(moving(), true);
    moveTo(OVER_STRIP);

    expect(await letGo()).toEqual({ kind: "takesStrip" });
    expect(closeEmptiedWindow).toHaveBeenCalledWith(other);
  });

  it("puts its window back on Escape", async () => {
    press(moving(), true);
    moveTo(IN_THE_OPEN);
    await endTabCarry({ canceled: true });

    expect(from.bounds).toEqual(BOUNDS);
    expect(from.opacity).toBe(1);
  });
});

describe("a tab moved from a menu", () => {
  const moveTab = (standing: ReturnType<typeof moving>, to: unknown) => {
    const moved = moveTabNow({
      isOnlyTab: false,
      moving: standing,
      to: to as Parameters<typeof moveTabNow>[0]["to"],
      webContentsId: 1,
    });
    return settle().then(() => moved);
  };

  it("shows no picture", async () => {
    await moveTab(moving(), { kind: "new" });
    expect(openTabPicture).not.toHaveBeenCalled();
  });

  it("to a new window opens fresh there, and its window stays, as a drag let go in the open", async () => {
    await expect(moveTab(moving(), { kind: "new" })).resolves.toEqual({
      kind: "losesTab",
    });
    expect(from.bounds).toEqual(BOUNDS);
    expect(spareWindow.bounds).toMatchObject({ x: 126, y: 126 });
    expect(tabsOf("spare")).toEqual(["a"]);
  });

  it("with a used page keeps its window, as a drag let go in the open", async () => {
    await expect(moveTab(withUsedPage(), { kind: "new" })).resolves.toEqual({
      kind: "keepsTab",
    });
    expect(from.bounds).toMatchObject({ x: 126, y: 126 });
    expect(tabsOf("spare")).toEqual(["b"]);
    expect(tabsOf("from")).toEqual(["a"]);
  });

  it("to another window goes the way a drag let go over its strip does", async () => {
    await expect(
      moveTab(moving(), { id: "other", kind: "window" }),
    ).resolves.toEqual({ kind: "losesTab" });
    expect(state.sent).toEqual([
      { id: "other", index: undefined, tab: asTab("a") },
    ]);
    expect(state.taken).toBe(0);
    expect(closeEmptiedWindow).not.toHaveBeenCalled();
  });

  it("with a used page takes on that window's strip, with the tab at its end", async () => {
    await expect(
      moveTab(withUsedPage(), { id: "other", kind: "window" }),
    ).resolves.toEqual({ kind: "takesStrip" });
    expect(tabsOf("from")).toEqual(["x", "a"]);
    expect(closeEmptiedWindow).toHaveBeenCalledWith(other);
  });

  it("leaves its strip settled when that window closes before the spare is up", async () => {
    const spare = openedOnlyNow();
    const moved = moveTabNow({
      isOnlyTab: false,
      moving: withUsedPage(),
      to: { id: "other", kind: "window" },
      webContentsId: 1,
    }).catch(() => undefined);
    other.destroyed = true;
    other.isFullScreen = () => {
      throw new Error("Object has been destroyed");
    };
    spare.comeUp();
    await settle();
    await moved;

    expect(lastViewOf(1)?.kind).toBe("row");
  });

  it("does nothing where that window has gone", async () => {
    await expect(
      moveTab(moving(), { id: "gone", kind: "window" }),
    ).resolves.toEqual({ kind: "none" });
    expect(state.taken).toBe(0);
  });
});

describe("a window gone under the drag", () => {
  it("puts things back when the spare crashed", () => {
    press();
    moveTo(IN_THE_OPEN);
    spareWindow.destroyed = true;

    vi.advanceTimersByTime(8);
    expect(returnSpareWindow).toHaveBeenCalledTimes(1);
    expect(picture.close).toHaveBeenCalled();
  });

  it("ends the drag with nothing changing hands", async () => {
    press();
    moveTo(IN_THE_OPEN);
    from.destroyed = true;

    expect(await letGo()).toEqual({ kind: "none" });
    expect(adoptSpareWindow).not.toHaveBeenCalled();
  });
});
