import { displayProtocol } from "@/electron-main/lib/ozone-platform";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  getWindowKeptState,
  tellTabGroupList,
  tellWindowKeptState,
  windowKeptKeys,
} from "@/electron-main/stores/workspace/kept-state";
import { getAppZoom } from "@/electron-main/stores/workspace/window-state";
import {
  adoptSpareWindow,
  appWindowById,
  appWindowIdOfWindow,
  canTakeSpareWindow,
  cascadedBounds,
  closeEmptiedWindow,
  getAppWindows,
  hostedPagesOf,
  keptTabsOf,
  returnSpareWindow,
  sendGroupTabToWindow,
  sendTabToWindow,
  type SpareWindow,
  takeSpareWindow,
} from "@/electron-main/windows/app-window";
import { keepsOffScreen } from "@/electron-main/windows/on-screen";
import { stripBand } from "@/shared/constants";
import {
  APP_TABS_KEY,
  isHostedPageKey,
  TAB_GROUPS_KEY,
} from "@/shared/kept-state";
import {
  type GroupTabLanding,
  groupOfWholeKey,
  type HeldLanding,
  tabUpOfSideKey,
  type IncomingTab,
  neighborAt,
  type Tab,
  type TabCarryView,
  type TabMoveDestination,
  type TabsModel,
  type TabStanding,
} from "@/shared/tabs";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import { BrowserWindow, screen, webContents } from "electron";

import {
  type Bounds,
  boundsAtRelease,
  boundsUnderPointer,
  type CarryPhase,
  isSamePhase,
  landsBy,
  overlapOf,
  phaseAt,
  type Point,
  whatGoes,
} from "./tab-carry-rules";
import { openTabPicture, type TabPicture } from "./tab-picture";

/** How often main reads the cursor while a tab is carried: what follows it does so at the display's pace. */
const FOLLOW_MS = 8;
/** How long a window waits for a tab that came to it to draw, before going ahead anyway. */
const DRAWN_LIMIT_MS = 400;
/** How long a window waits to have brought up every tab it was told it holds, before going ahead anyway. */
const BRINGS_UP_LIMIT_MS = 1000;
/**
 * How long a release waits for the spare window's page to come up, before going
 * ahead anyway. One that waited booted is up already. One the drag had to open
 * is still loading, for as long as a window takes to open, which is seconds on a
 * slow or busy computer.
 */
const SPARE_UP_LIMIT_MS = 10_000;
/**
 * A window wholly covered by an opaque one counts as out of sight on macOS and
 * stops drawing, and the window under the spare has to draw itself as it will
 * stand before it comes out from under it.
 */
const SEE_THROUGH_OPACITY = 0.996;
/**
 * How far past another window's strip a tab held in it stays there, so that a
 * tab does not come straight back out for a pointer that barely moved.
 */
const DOCKED_REACH_PX = 24;

/**
 * Sets how see-through a window is, where that means anything. Linux does not stop
 * drawing a covered window, and a window there once given an opacity stays a few
 * percent see-through, even set back to 1.
 */
function setOpacity(window: BrowserWindow, opacity: number) {
  if (process.platform !== "linux" && !window.isDestroyed()) {
    window.setOpacity(opacity);
  }
}

/** Whether a window can be on screen and drawing with nobody seeing it. */
function canKeepWindowsUnseen() {
  return process.platform !== "linux";
}

/** What the window that held the press does as the tab is let go. */
export type TabCarryEnd =
  /** It keeps what it has: over its own strip, canceled, or it was the tab's only window. */
  | { kind: "none" }
  /** It keeps the link it carried, which another window has opened or kept as well. */
  | { kind: "landed" }
  /** It keeps the tab alone, as main tells it: the others are in the window left behind. */
  | { kind: "keepsTab" }
  /** It keeps the tab and takes on the tabs of the window it landed on, as main tells it. */
  | { kind: "takesStrip" }
  /** The tab is in another window now, and it keeps the others. */
  | { kind: "losesTab" }
  /** The tab is in another window now, and this window closes. */
  | { kind: "closes" };

interface Carry {
  /** Main reads the pointer itself and places what follows it, where a window can be placed. */
  readonly followsCursor: boolean;
  readonly from: BrowserWindow;
  readonly fromId: string;
  /**
   * What leaves when the tab is let go: the tab, rebuilt in the spare window, or
   * the pressed window, with the spare window left in its place.
   */
  readonly goes: "tab" | "window";
  /** The point of a window under the pointer. */
  readonly grab: Point;
  isOffRow: boolean;
  /** A window's only tab, which leaves nothing behind: its window goes with it, and it has no spare window or picture. */
  readonly isOnlyTab: boolean;
  /** The spare window has what the drag needs it to hold. */
  isSpareDressed: boolean;
  /** Filled the work area as the drag started, which the window it leaves behind goes on doing. */
  readonly isWindowMaximized: boolean;
  /**
   * A tab group's tab: it lands in another window wherever that window says it
   * does (`landsOn`), its strip or its sidebar, and goes in the spare as a group
   * of its own.
   */
  readonly isGroupTab: boolean;
  readonly moving: TabStanding;
  /** Where the window was. */
  readonly origin: Bounds;
  /**
   * What of the screen an only tab's window has covered all through the drag:
   * where it stood as the drag began, less whatever it has since uncovered by
   * going with the pointer. The person has not seen another window there, so
   * no window takes the tab there.
   */
  hidden: Bounds | null;
  phase: CarryPhase<BrowserWindow>;
  /** What goes with the pointer, off the row. An only tab has its window instead, and a move from a menu no pointer. */
  picture: null | TabPicture;
  point: null | Point;
  /** How far along the tab the press was. */
  readonly pointInTab: number;
  poll: NodeJS.Timeout | null;
  /** The window's size and place short of filling the screen, which a window of its own takes. */
  readonly size: Bounds;
  /**
   * The spare window, taken as the tab first leaves its row (`spareFor`): along
   * its row a drag is a reorder, which costs no window.
   */
  spare: null | SpareWindow;
}

/** A drag that came to nothing. */
const NONE: TabCarryEnd = { kind: "none" };

let carry: Carry | null = null;
/** A release is being carried out, and a press now would be told the wrong window has its tab. */
let isReleasing = false;

/** A Wayland client cannot place its own window, so nothing could follow the pointer. */
function canPlaceWindows() {
  return process.platform !== "linux" || displayProtocol() !== "wayland";
}

/**
 * Whether a person has used a page the tab shows, one drawn inside its screens
 * included. A tab group's tab counts none: its page goes to the window it lands
 * in, which reloads it with its history.
 */
function isUsed({ hostedPages, isGroupTab, pages }: TabStanding) {
  return (
    isGroupTab !== true &&
    getBrowserViewManager().isPageUsed([...pages, ...hostedPages])
  );
}

function tell(window: BrowserWindow, view: TabCarryView) {
  if (!window.isDestroyed()) {
    publisher.publish("window.tab-carry", {
      view,
      webContentsId: window.webContents.id,
    });
  }
}

/** What a window's strip draws of a tab held over it, where the pointer is in its page's px. */
function incomingView(
  { moving, pointInTab }: Carry,
  target: BrowserWindow,
  point: Point,
): IncomingTab {
  const { id, pathname } = moving.tab;
  const { link } = moving;
  const bounds = target.getBounds();
  const zoom = getAppZoom();
  return {
    clientX: (point.x - bounds.x) / zoom,
    clientY: (point.y - bounds.y) / zoom,
    kind: "incoming",
    ...(link ? { link } : {}),
    pointInTab,
    tab: { id, pathname },
  };
}

/** The drag's first state, or none where there can be no drag. */
function beginCarry({
  grab,
  isOffRow,
  isOnlyTab,
  moving: standing,
  pointInTab = 0,
  webContentsId,
}: {
  grab: Point;
  isOffRow: boolean;
  isOnlyTab: boolean;
  moving: TabStanding;
  pointInTab?: number;
  webContentsId: number;
}): Carry | null {
  stopCarry();
  if (isReleasing) {
    return null;
  }
  const source = webContents.fromId(webContentsId);
  const from = source ? BrowserWindow.fromWebContents(source) : null;
  const fromId = from ? appWindowIdOfWindow(from) : undefined;
  // A full-screen window stays, and with its only tab there is nothing to move.
  // A link opens in a window already there, so it takes no spare.
  if (
    !from ||
    fromId === undefined ||
    (isOnlyTab ? from.isFullScreen() : !standing.link && !canTakeSpareWindow())
  ) {
    return null;
  }
  const canPlace = canPlaceWindows();
  const followsCursor = canPlace && !keepsOffScreen();
  const isFullScreen = from.isFullScreen();
  const isMaximized = from.isMaximized();
  // A chat open in two windows has its pages in only one, which are not this
  // tab's to weigh or to take along from a window showing them.
  const manager = getBrowserViewManager();
  const inFrom = (page: BrowserTargetId) =>
    manager.isHostOf(from.webContents.id, page);
  const moving = {
    ...standing,
    neighborPages: standing.neighborPages.filter(inFrom),
    pages: standing.pages.filter(inFrom),
  };
  const goes = whatGoes({
    canPlace,
    isFullScreen,
    isOnlyTab,
    isTabPageUsed: isUsed(moving),
  });
  const origin = from.getBounds();
  const started: Carry = {
    followsCursor,
    from,
    fromId,
    goes,
    grab,
    hidden: isOnlyTab ? origin : null,
    isOffRow,
    isOnlyTab,
    isGroupTab: moving.isGroupTab === true,
    isSpareDressed: false,
    isWindowMaximized: isMaximized,
    moving,
    origin,
    phase: { kind: "row" },
    picture: null,
    point: null,
    pointInTab,
    poll: null,
    size: isMaximized || isFullScreen ? from.getNormalBounds() : origin,
    spare: null,
  };
  carry = started;
  return started;
}

/**
 * The spare window a drag puts the tab in, or the tabs it leaves behind, taken
 * the first time it is asked for: as the tab leaves its row, or on a release
 * that came before main saw it leave. None for a window's only tab or a link, or
 * where no window can open.
 */
function spareFor(current: Carry): null | SpareWindow {
  if (current.spare || current.isOnlyTab || current.moving.link) {
    return current.spare;
  }
  const spare = takeSpareWindow();
  if (spare) {
    current.spare = spare;
    tell(spare.window, { kind: "beneath" });
    placeSpare(
      spare.window,
      current.goes === "window" ? current.origin : current.size,
    );
  }
  return spare;
}

/**
 * Starts a tab's drag, ahead of it leaving the row. The renderer holding the drag
 * says whether the tab is off its row, and main, which alone sees every window,
 * says which strip it is over and moves what follows the pointer. Off the row the
 * tab is out of its strip in the window it stays in, and a picture of it goes with
 * the pointer. Nothing changes hands until the tab is let go, so going back to the
 * row or Escape has nothing to undo. Answers whether the tab's strip closes up
 * behind it, which it can where there is something to go with the pointer.
 */
export function startTabCarry(
  start: Parameters<typeof beginCarry>[0] & {
    /** The tab's page in its window, in CSS px, which its picture shows; the whole window when none. */
    page?: Bounds | undefined;
    pointInTab: number;
    /** A picture of what is carried, taken before it left its place. */
    taken?: Parameters<typeof openTabPicture>[2];
  },
): { collapsesOffRow: boolean } {
  const started = beginCarry(start);
  if (!started) {
    return { collapsesOffRow: false };
  }
  if (started.followsCursor) {
    started.poll = setInterval(followCursor, FOLLOW_MS);
    if (!started.isOnlyTab && !start.moving.link) {
      started.picture = openTabPicture(started.from, start.page, start.taken);
    }
  }
  return { collapsesOffRow: canPlaceWindows() && !started.isOnlyTab };
}

/**
 * Settles once the window a carry began in has been read for the picture
 * that goes with the pointer, or at once with none to take. Until then the
 * window has to go on showing what is carried.
 */
export async function tabCarryPictured(): Promise<void> {
  await carry?.picture?.taken;
}

/** Gives the spare window what it holds for this drag: the tabs left behind, or the tab. */
function dressSpare(current: Carry) {
  const { fromId, goes, moving } = current;
  const spare = spareFor(current);
  if (!spare || current.isSpareDressed) {
    return;
  }
  current.isSpareDressed = true;
  const contents = spare.window.webContents;
  // A tab group's tab makes its group in the spare, as it is let go.
  if (goes === "tab" && current.isGroupTab) {
    return;
  }
  if (goes === "tab") {
    tellWindowKeptState(spare.id, contents, APP_TABS_KEY, {
      recentlyClosed: [],
      selectedId: moving.tab.id,
      tabs: [moving.tab],
    });
    return;
  }
  for (const key of windowKeptKeys(fromId)) {
    // A page drawn inside a surface is that window's, and the spare draws its own.
    if (key === TAB_GROUPS_KEY) {
      tellTabGroupList(spare.id, contents, getWindowKeptState(fromId, key));
    } else if (key !== APP_TABS_KEY && !isHostedPageKey(key)) {
      tellWindowKeptState(
        spare.id,
        contents,
        key,
        getWindowKeptState(fromId, key),
      );
    }
  }
  const model = keptTabsOf(fromId);
  const at = model.tabs.findIndex((each) => each.id === moving.tab.id);
  tellWindowKeptState(spare.id, contents, APP_TABS_KEY, {
    ...model,
    selectedId:
      model.selectedId === moving.tab.id
        ? (neighborAt(model.tabs, at)?.id ?? null)
        : model.selectedId,
    tabs: model.tabs.filter((each) => each.id !== moving.tab.id),
  });
}

/** Sends pages to the window that shows them now. */
function handPages(pages: readonly BrowserTargetId[], to: BrowserWindow) {
  if (!to.isDestroyed()) {
    const manager = getBrowserViewManager();
    for (const page of pages) {
      void manager.handOffGuest(page, to.webContents.id);
    }
  }
}

/**
 * Gives the spare window its place. On Windows the first bounds a window is
 * given on a display of another scale than the one it was on come out the
 * wrong size, and the same bounds given again come out right.
 */
function placeSpare(window: BrowserWindow, bounds: Bounds) {
  window.setBounds(bounds);
  if (process.platform === "win32") {
    window.setBounds(bounds);
  }
}

/** On screen and drawing, and nothing to press or see until it is wanted. */
function showSpare({ from, spare }: Carry) {
  if (!spare || spare.window.isVisible()) {
    return;
  }
  const { window } = spare;
  if (process.platform === "darwin" && from.isFullScreen()) {
    // A tab pulled out of a full-screen window has to show in that window's Space,
    // as a window over it and not one going full screen in a Space of its own.
    window.setFullScreenable(false);
    window.setVisibleOnAllWorkspaces(true, {
      skipTransformProcessType: true,
      visibleOnFullScreen: true,
    });
  }
  window.setIgnoreMouseEvents(true);
  setOpacity(window, 0);
  window.showInactive();
}

/**
 * Resolves when a window has drawn, two frames after what its page is asked is
 * true, or within the limit anyway. The page stops looking at the limit too, and the
 * limit here stands for a window that draws no frames to look in.
 */
async function drawnOnce(
  window: BrowserWindow,
  isReady: string,
  limitMs: number,
) {
  if (window.isDestroyed()) {
    return;
  }
  await Promise.race([
    window.webContents
      .executeJavaScript(
        `new Promise((resolve) => {
          const until = performance.now() + ${limitMs};
          const check = () => {
            if (${isReady}) {
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
            } else if (performance.now() < until) {
              requestAnimationFrame(check);
            } else {
              resolve(false);
            }
          };
          check();
        })`,
      )
      .catch(() => undefined),
    new Promise((resolve) => {
      setTimeout(resolve, limitMs);
    }),
  ]);
}

/** Resolves when a window has drawn what it was just told, or soon anyway. */
function drawn(window: BrowserWindow) {
  return drawnOnce(window, "true", DRAWN_LIMIT_MS);
}

/**
 * Resolves when a window told what it holds has drawn those tabs, or soon anyway: its
 * strip has that many, and draws none but those, since an over-full strip draws only
 * some. Being told reaches its strip some time later, the later the more tabs it has
 * to bring up, and a window brought forward before then would show what it had.
 */
function drawnHolding(window: BrowserWindow, tabs: readonly Tab[]) {
  return drawnOnce(
    window,
    `(() => {
      const holds = new Set(${JSON.stringify(tabs.map((tab) => tab.id))});
      const strip = document.querySelector("[data-app-tab-strip] [data-tab-count]");
      const shown = [...(strip?.querySelectorAll("[data-tab-key]") ?? [])]
        .filter((tab) => !tab.hasAttribute("aria-hidden"));
      return Number(strip?.dataset.tabCount) === holds.size && shown.every((tab) => holds.has(tab.dataset.tabKey));
    })()`,
    BRINGS_UP_LIMIT_MS,
  );
}

/**
 * Resolves when a window told to take a tab has it up and has drawn it, or soon
 * anyway. Telling it reaches its page some time later, and until then it would
 * draw the tab it had.
 */
async function drawnWithTab(window: BrowserWindow, id: string, tab: Tab) {
  const limit = Date.now() + DRAWN_LIMIT_MS;
  while (keptTabsOf(id).selectedId !== tab.id && Date.now() < limit) {
    await new Promise((resolve) => {
      setTimeout(resolve, FOLLOW_MS);
    });
  }
  await drawn(window);
}

/**
 * Resolves when a window handed a tab group's tab shows it among the tabs of the
 * group it has up, no longer held, or a whole group as the group it has up, or
 * soon anyway.
 */
function drawnShowingGroupTab(window: BrowserWindow, key: string) {
  const group = groupOfWholeKey(key);
  const tabUp = tabUpOfSideKey(key);
  const selector =
    tabUp !== undefined
      ? `[data-group-up] [data-tab-up=${JSON.stringify(tabUp)}]`
      : group === undefined
        ? `[data-group-tabs]:not([data-incoming]) [data-tab-key=${JSON.stringify(key)}]`
        : `[data-group-row=${JSON.stringify(group)}][data-up]`;
  return drawnOnce(
    window,
    `document.querySelector(${JSON.stringify(selector)}) !== null`,
    BRINGS_UP_LIMIT_MS,
  );
}

/**
 * Resolves once a spare window's page is up to hear what it is given, or the
 * window has gone, or at the limit anyway. Until then the window has nothing of
 * its own drawn, and shown it would stand blank.
 */
async function spareUp(spare: SpareWindow) {
  const limit = Date.now() + SPARE_UP_LIMIT_MS;
  while (!spare.isUp && !spare.window.isDestroyed() && Date.now() < limit) {
    await new Promise((resolve) => {
      setTimeout(resolve, FOLLOW_MS);
    });
  }
}

/**
 * Hands a tab group's tab to a spare window as a group of its own, once its page
 * is up to take it: one a drag had to open is still loading. Its page makes a
 * group of its own as it comes up, so the tab waits for that group, which
 * gives way to the tab's. False when it never came up.
 */
async function sendGroupTabOnceUp(
  spare: SpareWindow,
  key: string,
  landing: GroupTabLanding,
) {
  await spareUp(spare);
  if (!spare.window.isDestroyed()) {
    // Timed rather than drawn: a spare out of sight draws no frames.
    await spare.window.webContents
      .executeJavaScript(
        `new Promise((resolve) => {
          const until = Date.now() + ${BRINGS_UP_LIMIT_MS};
          const check = () => {
            if (document.querySelector("[data-group-row]") !== null || Date.now() > until) {
              resolve(true);
            } else {
              setTimeout(check, ${FOLLOW_MS});
            }
          };
          check();
        })`,
      )
      .catch(() => undefined);
  }
  return sendGroupTabToWindow(spare.window, key, landing);
}

/** What a window's strip shows right now, for a page only now listening: a spare's is the one thing it can miss. */
export function tabCarryViewOf(
  webContentsId: number,
): TabCarryView | undefined {
  return carry?.spare?.webContentsId === webContentsId
    ? { kind: "beneath" }
    : undefined;
}

/** A window's word on where the tab held over its strip stands along it. */
export function placeTabCarry(webContentsId: number, index: number) {
  if (
    carry?.phase.kind === "docked" &&
    carry.phase.window.webContents.id === webContentsId
  ) {
    carry.phase.landsAt = index;
  }
}

/**
 * A window's word on where a tab group's tab held over it lands there: its
 * strip, a group of its sidebar, a group of its own, or among what that window
 * lands itself, and none over anywhere else, where the tab is as free as off
 * every window.
 */
export function placeGroupTabCarry(
  webContentsId: number,
  landing: HeldLanding | undefined,
) {
  const current = carry;
  if (
    current?.phase.kind !== "docked" ||
    current.phase.window.webContents.id !== webContentsId
  ) {
    return;
  }
  const wasShown = shownPhase(current).kind;
  current.phase.landsOn = landing;
  if (current.point && shownPhase(current).kind !== wasShown) {
    enterPhase(current, current.phase, current.point);
  }
}

/** The renderer's word on where the pointer is and whether the tab is off its row, answered with whether another window shows it held there. */
export function noteTabCarry({
  isOffRow,
  ...point
}: Point & { isOffRow: boolean }): { isOverAnother: boolean } {
  if (!carry) {
    return { isOverAnother: false };
  }
  carry.isOffRow = isOffRow;
  if (!carry.followsCursor) {
    carry.point = point;
  }
  updateCarry();
  return { isOverAnother: isDocked() };
}

function isDocked() {
  return carry?.phase.kind === "docked";
}

/** A window gone or crashed under the drag: its renderer can no longer end it. */
function isBroken({ from, spare }: Carry) {
  return [from, spare?.window].some(
    (window) =>
      window && (window.isDestroyed() || window.webContents.isCrashed()),
  );
}

function followCursor() {
  if (!carry || isBroken(carry)) {
    stopCarry();
    return;
  }
  const { x, y } = screen.getCursorScreenPoint();
  if (carry.point?.x !== x || carry.point.y !== y) {
    carry.point = { x, y };
    updateCarry();
  }
}

/** How tall the band a window's strip draws in stands, at the zoom it is drawn at. */
function stripBandHeight() {
  return stripBand(process.platform === "darwin") * getAppZoom();
}

/**
 * The windows a carried tab could land in, front to back. A full-screen window on
 * macOS is in a Space of its own, out of sight of a tab carried on this one, and
 * its bounds would make the top of the screen its strip.
 */
function windowsToLandOn(from: BrowserWindow, spare: null | SpareWindow) {
  return getAppWindows().filter(
    (window) =>
      window !== from &&
      window !== spare?.window &&
      (window.isVisible() || keepsOffScreen()) &&
      !window.isMinimized() &&
      !(process.platform === "darwin" && window.isFullScreen()),
  );
}

/** Where the tab stands at a point, off its row. */
function hitTest(current: Carry, point: Point): CarryPhase<BrowserWindow> {
  const { from, hidden, isOnlyTab, origin, phase, spare } = current;
  // Without a real place for each window, as on Wayland, no other strip can be told apart.
  const others = canPlaceWindows()
    ? windowsToLandOn(from, spare).map((window) => ({
        // Anywhere over another window, where a tab group's tab lands is that window's to say.
        ...(current.isGroupTab ? { band: Number.POSITIVE_INFINITY } : {}),
        bounds: window.getBounds(),
        reach:
          phase.kind === "docked" && phase.window === window
            ? DOCKED_REACH_PX
            : 0,
        window,
      }))
    : [];
  // The pressed window comes first, hiding what is behind it. Where it stays,
  // its strip is the tab's own row. An only tab's window goes with the
  // pointer and is no place to land, so it counts only where it has stood
  // all along, with no band.
  const pressed = isOnlyTab
    ? hidden
      ? [{ band: 0, bounds: hidden, window: from }]
      : []
    : [{ bounds: origin, window: from }];
  return phaseAt({
    bandHeight: stripBandHeight(),
    from,
    point,
    windows: [...pressed, ...others],
  });
}

/**
 * The phase the drag shows: over another window that says a tab group's tab
 * lands nowhere there, a window going with the pointer is free, though that
 * window goes on being told where the pointer is. A picture shows only off
 * every window, so over one it stays hidden, wherever the tab would land.
 */
function shownPhase({
  isGroupTab,
  isOnlyTab,
  phase,
}: Carry): CarryPhase<BrowserWindow> {
  return phase.kind === "docked" &&
    isGroupTab &&
    isOnlyTab &&
    phase.landsOn === undefined
    ? { kind: "free" }
    : phase;
}

function updateCarry() {
  if (!carry || !carry.point) {
    return;
  }
  if (isBroken(carry)) {
    stopCarry();
    return;
  }
  const { followsCursor, isOnlyTab, phase, picture, point } = carry;
  const next = carry.isOffRow
    ? hitTest(carry, point)
    : ({ kind: "row" } as const);
  if (!isSamePhase(phase, next)) {
    carry.phase = next;
    enterPhase(carry, phase, point);
    return;
  }
  if (phase.kind === "docked") {
    tell(phase.window, incomingView(carry, phase.window, point));
  }
  if (shownPhase(carry).kind === "free") {
    if (!isOnlyTab) {
      picture?.moveTo(point);
    } else if (followsCursor) {
      placeUnderPointer(carry, point);
    }
  }
}

/**
 * Puts an only tab's window under the pointer, which uncovers whatever it no
 * longer stands over.
 */
function placeUnderPointer(current: Carry, point: Point) {
  const bounds = windowBoundsAt(current, point);
  // Its size named on every step: at a fractional scale on Windows, a move that
  // names only where grows the window by a pixel each time.
  current.from.setBounds(bounds);
  current.hidden = current.hidden && overlapOf(current.hidden, bounds);
}

/**
 * Where what opens for the release stands. A window's only tab has its window under
 * the pointer already, and leaves it there.
 */
function placeAtRelease(ending: Carry, at: Point | undefined) {
  if (!at || !canPlaceWindows()) {
    return undefined;
  }
  return ending.isOnlyTab
    ? windowBoundsAt(ending, at)
    : boundsAtRelease(
        at,
        ending.size,
        screen.getDisplayNearestPoint(at).workArea,
      );
}

function windowBoundsAt({ grab, size }: Carry, point: Point) {
  const { workArea } = screen.getDisplayNearestPoint(point);
  const bounds = boundsUnderPointer(point, grab, size, workArea);
  // A window manager on Linux keeps a window a program moves on screen, and then
  // gives it the place it asked for when the button comes up. Keeping to the screen
  // here means the window stays where it is shown.
  return process.platform === "linux"
    ? {
        ...bounds,
        x: Math.max(
          workArea.x,
          Math.min(bounds.x, workArea.x + workArea.width - bounds.width),
        ),
        y: Math.max(
          workArea.y,
          Math.min(bounds.y, workArea.y + workArea.height - bounds.height),
        ),
      }
    : bounds;
}

/**
 * Shows the phase the drag just went into. Off its row the spare window is taken
 * and gets what it will hold, so that it is ready for the release, or as far
 * along as a spare opened only now can be. An only tab has no picture:
 * its window follows the pointer, and clears out of the way of a strip it is over,
 * where windows can be kept unseen.
 */
function enterPhase(
  current: Carry,
  left: CarryPhase<BrowserWindow>,
  point: Point,
) {
  const { followsCursor, from, isOnlyTab, phase, picture } = current;
  if (left.kind === "docked" && !isSamePhase(left, phase)) {
    tell(left.window, { kind: "row" });
  }
  const shown = shownPhase(current);
  if (shown.kind === "row") {
    picture?.hide();
    return;
  }
  dressSpare(current);
  if (followsCursor && canKeepWindowsUnseen()) {
    showSpare(current);
  }
  if (phase.kind === "docked") {
    tell(phase.window, incomingView(current, phase.window, point));
  }
  if (shown.kind === "docked") {
    picture?.hide();
    if (isOnlyTab) {
      setOpacity(from, 0);
    }
    return;
  }
  if (!isOnlyTab) {
    picture?.show(point);
  } else if (followsCursor) {
    setOpacity(from, 1);
    leaveMaximized(from);
    placeUnderPointer(current, point);
  }
}

/**
 * Lets a maximized window take another size. On a Mac being maximized is only
 * where the window stands, and asking it to stop would animate.
 */
function leaveMaximized(window: BrowserWindow) {
  if (process.platform !== "darwin" && window.isMaximized()) {
    window.unmaximize();
  }
}

function putWindowBack({ from, isWindowMaximized, origin, size }: Carry) {
  if (from.isDestroyed()) {
    return;
  }
  if (isWindowMaximized) {
    // From its own size, which is what it comes back to if it is restored.
    from.setBounds(size);
    from.maximize();
  } else {
    from.setBounds(origin);
  }
}

/**
 * Lets the tab go. Only now does anything change hands: whichever side of the
 * move has less to lose is the side that opens afresh, the way a window does
 * coming back from a launch.
 */
export async function endTabCarry({
  canceled,
  point,
}: {
  canceled: boolean;
  point?: Point | undefined;
}): Promise<TabCarryEnd> {
  const ending = carry;
  if (!ending) {
    return NONE;
  }
  const at = ending.followsCursor
    ? screen.getCursorScreenPoint()
    : (point ?? ending.point ?? undefined);
  const phase =
    at && ending.isOffRow && !canceled && !isBroken(ending)
      ? hitTest(ending, at)
      : undefined;
  // The pointer can have moved on from a strip since it was last read.
  const left = ending.phase;
  const isStillOver = phase?.kind === "docked" && isSamePhase(left, phase);
  // A tab group's tab lands only where the window under it last said it does.
  const landsThere =
    phase?.kind === "docked" &&
    (!ending.isGroupTab ||
      (isStillOver && left.kind === "docked" && left.landsOn !== undefined));
  if (left.kind === "docked" && !(isStillOver && landsThere)) {
    tell(left.window, { kind: "row" });
  }
  // Over a window that takes it nowhere, with no picture to say otherwise, a
  // tab group's tab goes back; a window going with the pointer stays there.
  const isNowhere =
    phase?.kind === "docked" &&
    ending.isGroupTab &&
    !landsThere &&
    !ending.isOnlyTab;
  // A link let go in the open goes nowhere.
  const isLinkInTheOpen =
    ending.moving.link !== undefined && phase?.kind === "free";
  if (
    (phase?.kind !== "free" && phase?.kind !== "docked") ||
    isNowhere ||
    isLinkInTheOpen
  ) {
    stopCarry();
    return NONE;
  }
  const landsOn = left.kind === "docked" ? left.landsOn : undefined;
  if (phase.kind === "docked" && landsThere && landsOn?.kind === "here") {
    tell(phase.window, { kind: "letGo" });
    stopCarry();
    if (!ending.moving.link) {
      return NONE;
    }
    if (!keepsOffScreen()) {
      phase.window.focus();
    }
    return { kind: "landed" };
  }
  try {
    const place = placeAtRelease(ending, at);
    return await releasing(() =>
      phase.kind === "docked" && landsThere
        ? land(ending, phase.window, place)
        : standAlone(ending, place),
    );
  } catch (error) {
    // A window gone partway. Nothing holds the picture from here, and it stands over everything.
    ending.picture?.close();
    setOpacity(ending.from, 1);
    tell(ending.from, { kind: "row" });
    throw error;
  }
}

async function releasing(carryOut: () => Promise<TabCarryEnd>) {
  isReleasing = true;
  try {
    return await carryOut();
  } finally {
    isReleasing = false;
  }
}

/**
 * Moves a tab as a menu asks: a drag let go straight away, through the same steps,
 * so a tab comes out of either the same way.
 */
export async function moveTabNow({
  isOnlyTab,
  moving,
  to,
  webContentsId,
}: {
  isOnlyTab: boolean;
  moving: TabStanding;
  to: TabMoveDestination;
  webContentsId: number;
}): Promise<TabCarryEnd> {
  const current = beginCarry({
    grab: { x: 0, y: 0 },
    isOffRow: true,
    isOnlyTab,
    moving,
    webContentsId,
  });
  if (!current) {
    return NONE;
  }
  const { x, y } = cascadedBounds();
  const place = canPlaceWindows() ? { ...current.size, x, y } : undefined;
  if (to.kind === "new") {
    return releasing(() => standAlone(current, place));
  }
  const target = appWindowById(to.id);
  if (!target || target.isDestroyed()) {
    stopCarry();
    return NONE;
  }
  return releasing(() => land(current, target, place));
}

/** The tab is let go: nothing follows the pointer from here, and a picture still stands in until what it stood in for is up. */
function release(ending: Carry) {
  carry = null;
  if (ending.poll) {
    clearInterval(ending.poll);
    ending.poll = null;
  }
}

/** A spare window that now holds a person's tabs, and the pages it comes to show. */
function adoptSpare(spare: SpareWindow, pages: readonly BrowserTargetId[]) {
  tell(spare.window, { kind: "row" });
  adoptSpareWindow(spare);
  stopShowingEverywhere(spare);
  handPages(pages, spare.window);
}

/**
 * The tabs left behind are a window of their own now, as the one they came from
 * stood, and over it, so that nothing of that window changing is seen. It is a
 * shade short of opaque until that window has come out from under it.
 */
async function leaveOthersBehind(ending: Carry) {
  const { followsCursor, isWindowMaximized, moving } = ending;
  const spare = spareFor(ending);
  if (!spare) {
    return;
  }
  // As the window has them now, with what opened or closed in it since it was dressed.
  ending.isSpareDressed = false;
  dressSpare(ending);
  if (followsCursor) {
    await spareUp(spare);
    showSpare(ending);
    await drawnHolding(spare.window, keptTabsOf(spare.id).tabs);
    setOpacity(spare.window, SEE_THROUGH_OPACITY);
    spare.window.moveTop();
  }
  adoptSpare(spare, moving.neighborPages);
  if (isWindowMaximized && !spare.window.isMaximized()) {
    spare.window.maximize();
  }
}

/**
 * Tells the pressed window what it holds from here. A window's strip animates what
 * comes and goes, and this is no one's to watch, so it is told to stay still until
 * it has come out from under the window left in its place.
 */
function tellWhatItHolds(
  { from, fromId }: Carry,
  model: TabsModel,
  held?: IncomingTab,
) {
  tell(from, { ...(held ? { held } : {}), kind: "reshaping" });
  tellWindowKeptState(fromId, from.webContents, APP_TABS_KEY, model);
}

/** Takes the pressed window to its place once it has drawn what it holds now, and brings it forward. */
async function placeWhenDrawn(
  { from, picture, spare }: Carry,
  place: Bounds | undefined,
  holding: readonly Tab[],
  stands: { isFullScreen: boolean; isMaximized: boolean } = {
    isFullScreen: false,
    isMaximized: false,
  },
) {
  // The picture grows from the release while the window draws what it holds.
  const growing = place ? picture?.growTo(place) : undefined;
  await drawnHolding(from, holding);
  picture?.wearBarOf(from);
  await growing;
  if (spare) {
    setOpacity(spare.window, 1);
  }
  if (from.isDestroyed()) {
    picture?.close();
    return;
  }
  leaveMaximized(from);
  if (place) {
    from.setBounds(place);
  }
  if (stands.isMaximized && process.platform !== "darwin") {
    from.maximize();
  }
  // On a Mac that is a Space of its own, reached by an animation while the window
  // it stands in for closes, so there it keeps the size it was given.
  if (stands.isFullScreen && process.platform !== "darwin") {
    from.setFullScreen(true);
  }
  setOpacity(from, 1);
  from.moveTop();
  from.focus();
  tell(from, { kind: "row" });
  closeOnceUp(picture, from);
}

/** Puts a picture away once the window it stood in for has had a frame to come up, so that neither is missing between them. */
function closeOnceUp(picture: null | TabPicture, window: BrowserWindow) {
  void drawn(window).then(() => {
    picture?.close();
  });
}

/** Let go in the open. */
async function standAlone(
  ending: Carry,
  place: Bounds | undefined,
): Promise<TabCarryEnd> {
  const { followsCursor, from, moving, picture } = ending;
  release(ending);
  if (ending.goes === "window") {
    if (ending.isOnlyTab) {
      setOpacity(from, 1);
      if (place) {
        leaveMaximized(from);
        from.setBounds(place);
      }
      from.focus();
      return NONE;
    }
    await leaveOthersBehind(ending);
    tellWhatItHolds(ending, {
      recentlyClosed: [],
      selectedId: moving.tab.id,
      tabs: [moving.tab],
    });
    void placeWhenDrawn(ending, place, [moving.tab]);
    return { kind: "keepsTab" };
  }
  const spare = spareFor(ending);
  if (!spare) {
    picture?.close();
    return NONE;
  }
  // The picture grows from the release while the spare makes the window.
  const growing = place ? picture?.growTo(place) : undefined;
  dressSpare(ending);
  if (place) {
    placeSpare(spare.window, place);
  }
  // A tab group's tab is a group of its own there, which the spare makes.
  if (
    ending.isGroupTab &&
    !(await sendGroupTabOnceUp(spare, moving.tab.id, {
      isWindowOfItsOwn: true,
      kind: "new",
    }))
  ) {
    picture?.close();
    stopCarrySpare(spare);
    return NONE;
  }
  if (!ending.isGroupTab) {
    await spareUp(spare);
  }
  // A window that cannot be kept unseen is drawn as it comes up.
  if (followsCursor && canKeepWindowsUnseen()) {
    showSpare(ending);
    await (ending.isGroupTab
      ? drawnShowingGroupTab(spare.window, moving.tab.id)
      : drawnHolding(spare.window, [moving.tab]));
  }
  adoptSpare(spare, moving.pages);
  picture?.wearBarOf(spare.window);
  await growing;
  if (!keepsOffScreen()) {
    setOpacity(spare.window, 1);
    spare.window.show();
    spare.window.focus();
    // A window of its own, standing as the one it came from does.
    if (from.isFullScreen()) {
      spare.window.setFullScreen(true);
    }
  }
  closeOnceUp(picture, spare.window);
  return { kind: "losesTab" };
}

/** Let go over another window's strip, which is showing the tab at the pointer. */
async function land(
  ending: Carry,
  target: BrowserWindow,
  place: Bounds | undefined,
): Promise<TabCarryEnd> {
  const targetId = appWindowIdOfWindow(target);
  if (targetId === undefined) {
    stopCarry();
    return NONE;
  }
  const { from, goes, isGroupTab, isOnlyTab, moving, phase, picture, spare } =
    ending;
  const isThere = phase.kind === "docked" && phase.window === target;
  const landsAt = isThere ? phase.landsAt : undefined;
  const landsOn =
    isThere && phase.landsOn?.kind !== "here" ? phase.landsOn : undefined;
  const isJoining =
    landsBy({
      goes,
      isTabPageUsed: isUsed(moving),
    }) === "joining" &&
    (isGroupTab
      ? sendGroupTabToWindow(target, moving.tab.id, landsOn ?? { kind: "tabs" })
      : sendTabToWindow(moving.tab, targetId, landsAt));
  // A page that cannot take the tab right now: the carried window can still take
  // on its strip, which needs nothing of that page. A tab group's tab has no
  // strip of the window's own to take on, and stays where it was let go.
  if (!isJoining && (goes === "tab" || isGroupTab)) {
    tell(target, { kind: "row" });
    return standAlone(ending, place);
  }
  release(ending);
  if (!isJoining) {
    return takeStrip(ending, target, targetId, landsAt);
  }
  handPages(moving.pages, target);
  // Raised only now: until the tab is drawn there, the window shows it held.
  void (
    isGroupTab
      ? drawnShowingGroupTab(target, moving.tab.id)
      : drawnWithTab(target, targetId, moving.tab)
  ).then(() => {
    tell(target, { kind: "row" });
    picture?.close();
    if (!target.isDestroyed() && !keepsOffScreen()) {
      target.focus();
    }
    if (!isOnlyTab) {
      stopCarrySpare(spare);
    } else if (!from.isDestroyed()) {
      closeInto(from, target);
    }
  });
  return { kind: isOnlyTab ? "closes" : "losesTab" };
}

/** Closes a window whose tabs went to another, and whose pages go after them, with their histories. */
function closeInto(closing: BrowserWindow, kept: BrowserWindow) {
  const closingId = appWindowIdOfWindow(closing);
  getBrowserViewManager().handOffGuestsOf(
    closing.webContents.id,
    kept.webContents.id,
    closingId === undefined ? [] : hostedPagesOf(closingId),
  );
  closeEmptiedWindow(closing);
}

/**
 * The pressed window stays for the page in the tab, and takes on the tabs and the
 * rest of the window it was let go over, in that window's place.
 */
async function takeStrip(
  ending: Carry,
  target: BrowserWindow,
  targetId: string,
  landsAt: number | undefined,
): Promise<TabCarryEnd> {
  const { from, fromId, isOnlyTab, moving, point } = ending;
  await leaveOthersBehind(ending);
  // That window closed while the others were left behind: the tab stands
  // alone where it is, as a tab let go in the open does.
  if (target.isDestroyed()) {
    tellWhatItHolds(ending, {
      recentlyClosed: [],
      selectedId: moving.tab.id,
      tabs: [moving.tab],
    });
    void placeWhenDrawn(ending, undefined, [moving.tab]);
    return { kind: "keepsTab" };
  }
  const targetModel = keptTabsOf(targetId);
  const tabs = targetModel.tabs.filter((each) => each.id !== moving.tab.id);
  tabs.splice(landsAt ?? tabs.length, 0, moving.tab);
  for (const key of new Set([
    ...windowKeptKeys(targetId),
    ...windowKeptKeys(fromId),
  ])) {
    if (key === TAB_GROUPS_KEY) {
      tellTabGroupList(
        fromId,
        from.webContents,
        getWindowKeptState(targetId, key),
      );
    } else if (key !== APP_TABS_KEY && !isHostedPageKey(key)) {
      tellWindowKeptState(
        fromId,
        from.webContents,
        key,
        getWindowKeptState(targetId, key),
      );
    }
  }
  tellWhatItHolds(
    ending,
    {
      recentlyClosed: [
        ...(isOnlyTab ? keptTabsOf(fromId).recentlyClosed : []),
        ...targetModel.recentlyClosed,
      ],
      selectedId: moving.tab.id,
      tabs,
    },
    point ? incomingView(ending, target, point) : undefined,
  );
  // Its own size where it is full screen, which is what leaving that comes back to.
  const place = target.isFullScreen()
    ? target.getNormalBounds()
    : target.getBounds();
  void placeWhenDrawn(ending, place, tabs, {
    isFullScreen: target.isFullScreen(),
    isMaximized: target.isMaximized(),
  }).then(() => {
    if (!target.isDestroyed() && !from.isDestroyed()) {
      closeInto(target, from);
    }
  });
  return { kind: "takesStrip" };
}

function stopShowingEverywhere({ window }: SpareWindow) {
  if (process.platform === "darwin" && !window.isDestroyed()) {
    window.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true });
    window.setFullScreenable(true);
  }
}

function stopCarrySpare(spare: null | SpareWindow) {
  if (spare) {
    stopShowingEverywhere(spare);
    tell(spare.window, { kind: "row" });
    returnSpareWindow(spare);
  }
}

/** Puts everything back as it was at the start of the drag. */
function stopCarry() {
  if (!carry) {
    return;
  }
  const stopping = carry;
  release(stopping);
  const { from, isOnlyTab, phase, picture, spare } = stopping;
  picture?.close();
  if (phase.kind === "docked") {
    tell(phase.window, { kind: "row" });
  }
  // Only an only tab's window has moved.
  if (isOnlyTab && phase.kind !== "row") {
    setOpacity(from, 1);
    putWindowBack(stopping);
  }
  stopCarrySpare(spare);
}
