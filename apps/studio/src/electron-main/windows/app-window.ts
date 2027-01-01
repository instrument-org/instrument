import { visitIdOf } from "@/shared/window/tab-history";
import { noteAppWindowClosed } from "@/electron-main/windows/tab-groups-file";
import { forgetCommandsAnswered } from "@/electron-main/menus/surface-answers";
import {
  BOOT_MARK_CHANNEL,
  BOOT_MARKS,
  WINDOW_CARD_GAP,
} from "@/shared/constants";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { noteChatListRead } from "@/electron-main/lib/launch-list-read";
import { logBootMark } from "@/electron-main/lib/boot-timing";
import { createContextMenu } from "@/electron-main/lib/context-menu";
import { guardNavigation } from "@/electron-main/lib/guard-navigation";
import { loadWindowURL } from "@/electron-main/lib/load-window-url";
import { openExternal } from "@/electron-main/lib/open-external";
import {
  isQuitApproved,
  isQuitTearingDown,
  isQuitUnderWay,
  quitsWithLastWindow,
  requestQuitApproval,
} from "@/electron-main/lib/quit";
import { checkTrayHost } from "@/electron-main/tray/tray-up";
import { keepDraftsNamedIn } from "@/electron-main/drafts/serve-drafts";
import { getBackgroundColor } from "@/electron-main/lib/theme-utils";
import { isSetupUp } from "@/electron-main/lib/setup-state";
import { studioURL } from "@/electron-main/lib/urls";
import { bindAppWindowChords } from "@/electron-main/menus/app-window";
import { bindShortcutAccelerators } from "@/electron-main/menus/shortcuts";
import { publisher } from "@/electron-main/rpc/publisher";
import { NEW_SCHEDULED_CHAT_WORDS } from "@/shared/new-scheduled-chat";
import { forgetWindowAndPictures } from "./closed-pictures";
import { finishBeforeLeaving } from "./finish-before-leaving";
import {
  changeClosedList,
  chatGroupNoWindowLists,
  getKeptState,
  getWindowKeptState,
  keptGroupedTabs,
  keptLinkGroupNames,
  keptOutsideLinkGroups,
  KeptTabGroupSchema,
  listCarriedGroup,
  listStrandedTabGroups,
  PHONE_CHATS_KEY,
  setKeptState,
  setWindowKeptState,
  tellTabGroupListChange,
  tellWindowKeptState,
  windowKeptKeys,
} from "@/electron-main/stores/workspace/kept-state";
import { tabGroupListCommand } from "@/shared/window/tab-group-list-ops";
import {
  APP_TABS_KEY,
  isHostedPageKey,
  keptTabGroupsOf,
  TAB_GROUPS_KEY,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import { type WindowGroups } from "@/shared/window/agent-tab-ask";
import { closedInGroup, closedTabsOf } from "@/shared/window/closed-entry";
import { chatOfAddress, tabGroupOfAddress } from "@/shared/tab-identity";
import { workingTabOf } from "@/shared/working-tab";
import {
  GETTING_STARTED_GROUPS_KEY,
  type GettingStartedGroups,
  GettingStartedGroupsSchema,
} from "@/shared/getting-started";
import {
  closedSince,
  groupOfWholeKey,
  type GroupTabLanding,
  type Tab,
  type TabsModel,
  TabsModelSchema,
} from "@/shared/tabs";
import { homedir } from "node:os";
import {
  getAppZoom,
  keepBoundsOnScreen,
  forgetWindow,
  rememberedWindowIds,
  rememberWindowClosed,
  rememberWindowInFront,
  setWindowState,
  windowClosedAt,
} from "@/electron-main/stores/workspace/window-state";
import {
  expectRestoredWindows,
  isComingBackAsLeft,
  isDrivenInstance,
  isHeldOffScreen,
  keepsOffScreen,
  outOfSightOf,
  putOnScreen,
  showHeldWindows,
} from "@/electron-main/windows/on-screen";
import {
  type AppWindowAsk,
  createAppWindowAsks,
  markedFromOutside,
  outsideOpensOf,
  tabHrefOfAsk,
} from "@/electron-main/windows/app-window-asks";
import {
  appWindowIdOf,
  FIRST_APP_WINDOW_ID,
  forgetAppWindowName,
  noteSpareAppWindow,
  nameAppWindow,
} from "@/electron-main/windows/app-window-ids";
import { closesWithoutAsking } from "@/electron-main/windows/close-agreement";
import { askBeforeClosing } from "@/electron-main/windows/ask-before-closing";
import { createPhoneChatGroups } from "@/electron-main/windows/phone-chat-groups";
import {
  askToReload,
  createRendererLossRecovery,
} from "@/electron-main/windows/renderer-loss";
import { drawOnceInFront } from "@/electron-main/windows/draw-once-in-front";
import { showWhenReady } from "@/electron-main/windows/show-when-ready";
import { logger } from "@/electron-main/lib/electron-logger";
import { isStepsWindow } from "@/electron-main/windows/steps-window";
import {
  appWindowOptions,
  rememberedStateOf,
} from "@/electron-main/windows/app-window-options";
import {
  dropEarlyWindow,
  launchWindowIds,
  takeEarlyWindow,
} from "@/electron-main/windows/early-window";
import { syncCaptionOverlay } from "@/electron-main/windows/caption-buttons";
import { followAppZoom } from "@/electron-main/windows/app-zoom";
import { setTrafficLightForZoom } from "@/electron-main/windows/traffic-lights";
import {
  otherStripShowing,
  type StripOf,
  stripShowing,
  windowListingAny,
  windowGroupMovedTo,
  windowListingGroup,
  windowWithGroupTabShowing,
  windowWithGroupNamed,
  windowWithOutsideLinksGroup,
} from "@/electron-main/windows/tab-showing";
import { windowsMayOpen } from "@/electron-main/windows/launch";
import {
  type WindowForChats,
  windowForChatAmong,
} from "@/electron-main/windows/chat-windows";
import { windowOnActiveSpace } from "@/electron-main/windows/window-on-space";
import { macIsOnActiveSpace } from "@/electron-main/lib/mac-native";
import { createWaitingSpare } from "@/electron-main/windows/waiting-spare";
import { commandWindow } from "@/electron-main/windows/window-command";
import {
  goBackToFullScreen,
  returnToFullScreen,
} from "@/electron-main/windows/full-screen-return";
import {
  noteMadeAt,
  trackWindowBounds,
} from "@/electron-main/windows/window-bounds";
import { followTrackpadSwipes } from "@/electron-main/lib/trackpad-swipes";
import { folderHref } from "@/shared/computer-href";
import { is } from "@electron-toolkit/utils";
import {
  type BrowserTargetId,
  browserTargetOrNull,
  type ChatId,
} from "@instrument-org/workspace/schemas";
import {
  app,
  BrowserWindow,
  powerMonitor,
  screen,
  type WebContents,
} from "electron";
import { statSync } from "node:fs";

/** How far a new window stands off the one in front of it, so both show. */
const CASCADE_PX = 26;

/** Each open window, by the id it keeps its state under. */
const openWindows = new Map<string, BrowserWindow>();

/** The open windows, the one last in front first. */
let inFront: BrowserWindow[] = [];

/** The windows whose every tab went to another window, which leave nothing to come back to. */
const emptied = new Set<BrowserWindow>();
/** Windows whose close is waiting on what they answer (`askBeforeClosing`). */
const askingToClose = new Set<BrowserWindow>();
/** Windows that answered to close, so the close that follows goes ahead. */
const agreedToClose = new Set<BrowserWindow>();
/** Windows closing their pages before they close for a quit. */
const leavingForQuit = new Set<BrowserWindow>();
/** Last windows whose close waits on the desktop saying whether it has a tray host (`checkTrayHost`). */
const askingHost = new Set<BrowserWindow>();
/** Last windows whose close has that answer, so the close that follows goes on. */
const hostAsked = new Set<BrowserWindow>();

/**
 * A window out of sight, on none of the lists above, for a tab's drag to put
 * the tabs it leaves behind in, or the tab itself. It is an ordinary app
 * window, which stands on a tab of its own until it is given others, as a
 * window coming back from a launch does. The first drag to need one opens it,
 * and from then one is kept booted (`waitingSpare`).
 */
export interface SpareWindow {
  id: string;
  /** Its page can hear what it is given. */
  isUp: boolean;
  /** Kept apart from `window`, whose contents can no longer be read once it is destroyed. */
  webContentsId: number;
  window: BrowserWindow;
}

/** Every spare window not yet adopted: the one waiting, and any a drag has taken. */
const spares = new Set<SpareWindow>();
const waitingSpare = createWaitingSpare({
  canOpen: () => !isSetupUp() && getAppWindows().length > 0,
  // An agent's instance keeps to the windows it is driving; a drag opens one.
  keepsOne: () => !isDrivenInstance(),
  open: openSpareWindow,
  watchForStale: (renew) => {
    powerMonitor.on("resume", renew);
    app.on("child-process-gone", (_event, details) => {
      if (details.type === "GPU") {
        renew();
      }
    });
  },
});

/** The windows a launch brings back once setup is out of the way. */
let waitingForSetup: string[] = [];

/** The windows whose page has asked for what waited for it, and so hear the command stream. */
const listening = new Set<number>();

/**
 * What was asked of one window opened for it (`windowOnSpace`) while its
 * page loads, by its web contents: it takes these when it is up, ahead of
 * what waits for whichever window is in front.
 */
const asksForOpening = new Map<number, AppWindowAsk[]>();

/**
 * Asks from outside, in order: several files handed over at once arrive one
 * by one while the window is still opening. The window's command stream
 * starts empty at subscribe time, so a command published while the renderer
 * is still loading is lost; the layout asks for these once it is up instead.
 * While setup is up they wait for it, and go to the window when it is done.
 */
const asks = createAppWindowAsks({
  deliver: (ask) => {
    const window =
      inFront.find((each) => listening.has(each.webContents.id)) ?? null;
    if (window) {
      commandWindow(window, ask);
    }
  },
  isHeld: isSetupUp,
});

/** A window's page stopped hearing the command stream; asks wait once none is. */
function stopListening(webContentsId: number) {
  const spare = spareOf(webContentsId);
  if (spare) {
    spare.isUp = false;
  }
  listening.delete(webContentsId);
  phoneChatGroups.stopped(webContentsId);
  if (gettingStartedAskedOf === webContentsId) {
    gettingStartedAskedOf = undefined;
    offerGettingStarted();
  }
  // Said again by the page that listens next.
  forgetCommandsAnswered(webContentsId);
  if (listening.size === 0) {
    asks.stopTaking();
  }
}

/** The window last in front, which is what the app means by "the window". */
export function getAppWindow(): BrowserWindow | null {
  return inFront.find((window) => !window.isDestroyed()) ?? null;
}

/** Every open app window, the one last in front first. */
export function getAppWindows(): BrowserWindow[] {
  return inFront.filter((window) => !window.isDestroyed());
}

/** Loads every app window's page again, which hears nothing asked of it until it is up. */
export function reloadAppWindows() {
  for (const { webContents } of getAppWindows()) {
    stopListening(webContents.id);
    webContents.reload();
  }
}

export function isAppWindow(window: BrowserWindow) {
  return inFront.includes(window);
}

/** Whether this web contents is the one app window there is. */
export function isOnlyAppWindow(webContentsId: number) {
  const windows = getAppWindows();
  return windows.length === 1 && windows[0]?.webContents.id === webContentsId;
}

export function appWindowIdOfWindow(window: BrowserWindow) {
  for (const [id, each] of openWindows) {
    if (each === window) {
      return id;
    }
  }
  return undefined;
}

/** The other windows, front to back, by what each is called now. */
export function otherAppWindows(webContentsId: number) {
  return getAppWindows()
    .filter((window) => window.webContents.id !== webContentsId)
    .flatMap((window) => {
      const id = appWindowIdOfWindow(window);
      return id === undefined ? [] : [{ id, title: window.getTitle() }];
    });
}

/** The tab groups a window has open, as it keeps them. */
function keptTabGroupsOfWindow(id: string): string[] {
  return keptTabGroupsOf(getWindowKeptState(id, TAB_GROUPS_KEY)) ?? [];
}

/** The chats sent from a phone that wait for a window's sidebar; the window last in front that hears is asked. */
const phoneChatGroups = createPhoneChatGroups({
  ask: (chat) => {
    const window = getAppWindows().find((each) =>
      listening.has(each.webContents.id),
    );
    if (!window) {
      return undefined;
    }
    const group = chatGroupNoWindowLists(chat);
    commandWindow(window, {
      chat,
      ...(group === undefined ? {} : { group }),
      type: "listChat",
    });
    return window.webContents.id;
  },
  keep: (chats) => {
    setKeptState("layout", PHONE_CHATS_KEY, chats);
  },
  kept: () => getKeptState("layout", PHONE_CHATS_KEY),
});

/** A window's answer to a `listChat` command: the chat is in a group. */
export function phoneChatListed(chat: ChatId) {
  phoneChatGroups.listed(chat);
}

/** Lists a chat sent from a phone in a window's sidebar (`createPhoneChatGroups`). */
export function listChatFromPhone(chat: ChatId) {
  phoneChatGroups.add(chat);
}

/**
 * Lists in the next window's sidebar the tab group the app gave a chat with
 * no window open, as a chat sent from a phone is (`createPhoneChatGroups`).
 */
export function listChatGroupInNextWindow(chat: ChatId) {
  phoneChatGroups.add(chat);
}

/** The window Getting started's groups were asked of, by its web contents, which is not asked again while it may still answer. */
let gettingStartedAskedOf: number | undefined;

/** What waits for a window to have listed Getting started's groups (`whenGettingStartedListed`). */
const awaitingGettingStarted: (() => void)[] = [];

/** Getting started's groups waiting for a window, as the kept file has them. */
function waitingGettingStarted(): GettingStartedGroups | undefined {
  return GettingStartedGroupsSchema.safeParse(
    getKeptState("layout", GETTING_STARTED_GROUPS_KEY),
  ).data;
}

/** Asks the window last in front that hears to list Getting started's groups waiting. */
function offerGettingStarted() {
  const waiting = waitingGettingStarted();
  if (waiting === undefined || gettingStartedAskedOf !== undefined) {
    return;
  }
  const window = getAppWindows().find((each) =>
    listening.has(each.webContents.id),
  );
  if (!window) {
    return;
  }
  gettingStartedAskedOf = window.webContents.id;
  commandWindow(window, { ...waiting, type: "listGettingStarted" });
}

/**
 * Lists Getting started's tab groups in a window's sidebar: kept until a
 * window says it did, so one asked with no window open, or just before a
 * quit, is listed by the next window to open. A newer ask takes the place
 * of one still waiting.
 */
export function listGettingStarted(groups: GettingStartedGroups) {
  setKeptState("layout", GETTING_STARTED_GROUPS_KEY, groups);
  gettingStartedAskedOf = undefined;
  offerGettingStarted();
}

/** A window's answer to a `listGettingStarted` command, by the ask's id: the ask it answers, nothing for one answered already. */
export function gettingStartedListed(
  id: string,
): GettingStartedGroups | undefined {
  const waiting = waitingGettingStarted();
  if (waiting?.id !== id) {
    return undefined;
  }
  gettingStartedAskedOf = undefined;
  setKeptState("layout", GETTING_STARTED_GROUPS_KEY, undefined);
  for (const listed of awaitingGettingStarted.splice(0)) {
    listed();
  }
  return waiting;
}

/** Settles once no Getting started groups wait for a window to list them. */
export function whenGettingStartedListed(): Promise<void> {
  return waitingGettingStarted() === undefined
    ? Promise.resolve()
    : new Promise((resolve) => {
        awaitingGettingStarted.push(resolve);
      });
}

/** Whether a window lists a tab group, up or not. */
function listsGroup(window: BrowserWindow, group: string) {
  const id = appWindowIdOfWindow(window);
  return id !== undefined && keptTabGroupsOfWindow(id).includes(group);
}

/** Whether an open window lists a tab group. */
export function isListedOpen(group: string) {
  return getAppWindows().some((window) => listsGroup(window, group));
}

/**
 * The window to mount a page of a tab group in, by its web contents: of the
 * open windows, the one with the group up, else one listing it, else the one
 * the chat's asks go to (`appWindowForChat`). None with no window open.
 */
export function hostWindowForGroup(
  group: string | undefined,
  chat: string | undefined,
): number | undefined {
  const listing =
    group === undefined
      ? null
      : windowListingGroup(group, groupListsOf(getAppWindows()));
  return listing?.webContents.id ?? appWindowForChat(chat);
}

/**
 * Of some windows with the tab group an address stands on open
 * (`TAB_GROUPS_KEY`), the first with it up, else the first with it behind
 * (`windowListingGroup`).
 */
function windowListingGroupOf(
  href: string,
  among: readonly BrowserWindow[],
): BrowserWindow | null {
  const chat = chatOfAddress(href);
  const group =
    tabGroupOfAddress(href) ??
    (chat === undefined
      ? undefined
      : workingTabOf(keptGroupedTabs(), chat, isListedOpen)?.group);
  if (group === undefined) {
    return null;
  }
  return windowListingGroup(group, groupListsOf(among));
}

/**
 * Whether a tab group is on screen: up in an open window that is itself on
 * screen, not minimized or hidden (`outOfSightOf`).
 */
export function isGroupOnScreen(group: string) {
  return groupListsOf(getAppWindows()).some(
    (each) => each.up === group && outOfSightOf(each.window) === undefined,
  );
}

/** Each window's tab groups as it keeps them, and the group it has up. */
function groupListsOf(among: readonly BrowserWindow[]) {
  return among.flatMap((window) => {
    const id = appWindowIdOfWindow(window);
    if (id === undefined) {
      return [];
    }
    const { selectedId, tabs } = keptTabsOf(id);
    const up = tabs.find((tab) => tab.id === selectedId)?.pathname;
    return [
      {
        listed: keptTabGroupsOfWindow(id),
        ...(up === undefined ? {} : { up: tabGroupOfAddress(up) }),
        window,
      },
    ];
  });
}

/** The tab groups the open windows other than this one have open, each window's by itself. */
export function tabGroupsInOtherWindows(webContentsId: number): string[][] {
  return getAppWindows()
    .filter((window) => window.webContents.id !== webContentsId)
    .flatMap((window) => {
      const id = appWindowIdOfWindow(window);
      return id === undefined ? [] : [keptTabGroupsOfWindow(id)];
    });
}

/**
 * Every open window's tab groups, the one in front first: each in its own
 * order, the group it shows, and which window asked. A window out of sight
 * (minimized, the app hidden: `outOfSightOf`) is listed too, saying so
 * (`outOfSight`): its groups are still the person's, and a chat names them
 * by id.
 */
export function tabGroupsByWindow(webContentsId: number): WindowGroups[] {
  return getAppWindows().flatMap((window) => {
    const id = appWindowIdOfWindow(window);
    if (id === undefined) {
      return [];
    }
    const model = keptTabsOf(id);
    const up = model.tabs.find((tab) => tab.id === model.selectedId);
    const shown = up === undefined ? undefined : tabGroupOfAddress(up.pathname);
    const outOfSight = outOfSightOf(window);
    return [
      {
        groups: keptTabGroupsOfWindow(id),
        isThisWindow: window.webContents.id === webContentsId,
        ...(outOfSight === undefined ? {} : { outOfSight }),
        ...(shown === undefined ? {} : { shown }),
      },
    ];
  });
}

/** A window's tabs, as it keeps them. */
export function keptTabsOf(id: string): TabsModel {
  const parsed = TabsModelSchema.safeParse(
    getWindowKeptState(id, APP_TABS_KEY),
  );
  return parsed.success
    ? parsed.data
    : { recentlyClosed: [], selectedId: null, tabs: [] };
}

/** The pages drawn inside a window's surfaces, which no other window's tabs name and which go when it does. */
export function hostedPagesOf(id: string): BrowserTargetId[] {
  return windowKeptKeys(id)
    .filter(isHostedPageKey)
    .flatMap(
      (key) =>
        KeptTabGroupSchema.safeParse(
          getWindowKeptState(id, key),
        ).data?.sides.flatMap((side) =>
          side.tabs.flatMap((tab) => browserTargetOrNull(visitIdOf(tab)) ?? []),
        ) ?? [],
    );
}

/**
 * The window that has a screen in a tab, by its address or by what it shows
 * (`tabIdentityOf`: a file, a folder, a chat, however far its tab has walked
 * within it): the one with that tab up if there is one, else the one in front
 * of the others with it behind, else the one with its tab group open.
 */
export function appWindowShowing(
  href: string,
  among: readonly BrowserWindow[] = getAppWindows(),
): BrowserWindow | null {
  return (
    stripShowing(href, stripsOf(among), homedir()) ??
    windowListingGroupOf(href, among)
  );
}

/** Each window's strip as it keeps it, in the order given. */
function stripsOf(among: readonly BrowserWindow[]) {
  return among.flatMap(
    (
      window,
    ): (StripOf<BrowserWindow> & {
      webContentsId: number;
    })[] => {
      const id = appWindowIdOfWindow(window);
      return id === undefined
        ? []
        : [
            {
              model: keptTabsOf(id),
              webContentsId: window.webContents.id,
              window,
            },
          ];
    },
  );
}

/**
 * Which window answers what a chat asks of its tabs and mounts the guests it
 * makes: of the windows whose page can hear it, the one showing the chat, else
 * the one in front. Named once for each ask, so one opens one page, and named
 * with none hearing, or a spare, which hears everything named to no one, would
 * host it out of sight.
 */
function appWindowForChat(chatId: string | undefined) {
  return windowForChatAmong(
    chatId,
    windowsForChats(),
    keptGroupedTabs,
    homedir(),
  )?.webContents.id;
}

/**
 * The page that hears what an agent asks of a chat's tabs (`appWindowForChat`),
 * or of a window's by its web contents; none while that window's page is not
 * up to hear it.
 */
export function pageHearingAgents(
  asked: { chatId: string } | { window: number },
): undefined | WebContents {
  const id = "window" in asked ? asked.window : appWindowForChat(asked.chatId);
  return id === undefined || !listening.has(id)
    ? undefined
    : getAppWindows().find(({ webContents }) => webContents.id === id)
        ?.webContents;
}

/** The open windows, the one last in front first, as `appWindowForChat` reads them. */
function windowsForChats(): WindowForChats<BrowserWindow>[] {
  return getAppWindows().map((window) => {
    const id = appWindowIdOfWindow(window);
    return {
      hears: listening.has(window.webContents.id),
      listed: () => (id === undefined ? [] : keptTabGroupsOfWindow(id)),
      strip: () =>
        id === undefined
          ? { recentlyClosed: [], selectedId: null, tabs: [] }
          : keptTabsOf(id),
      window,
    };
  });
}

/**
 * What files handed to the app from outside it ask for (a double click, Open
 * With, a drop on the Dock icon, a launch naming them), in the order given:
 * a folder in the folder view, standing in it, and a file in its viewer. Put
 * up through `showFromOutside`: several as one new tab group, one alone
 * where a tab shows it already.
 */
export function asksOfAppFiles(hostPaths: readonly string[]): AppWindowAsk[] {
  return hostPaths.map((hostPath) =>
    isFolder(hostPath)
      ? { href: folderHref(hostPath), type: "openScreen" }
      : { hostPath, type: "openFile" },
  );
}

function isFolder(hostPath: string) {
  try {
    return statSync(hostPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Puts a screen of the window up, by its route: in the window that has it, in
 * the one in front, or in the one this opens. What a link from outside the app
 * asks for.
 */
export function openAppScreen(href: string) {
  const ask = { href, type: "openScreen" } satisfies AppWindowAsk;
  if (!showInWindowHolding(ask)) {
    askAppWindow(ask);
  }
}

/** A new chat with the start of a schedule in its box (`NEW_SCHEDULED_CHAT_WORDS`). */
export function openAppNewScheduledChat() {
  askAppWindow({ type: "newChat", words: NEW_SCHEDULED_CHAT_WORDS });
}

/**
 * Brings forward the window that already has a tab showing what an ask puts
 * up (`tabHrefOfAsk`), and hands it the ask, which brings that tab up. False
 * where no window has one.
 */
function showInWindowHolding(ask: AppWindowAsk) {
  const showing = windowHolding(ask);
  if (!showing) {
    return false;
  }
  bringForward(showing);
  askWindow(showing, ask);
  return true;
}

/**
 * Puts up everything one hand-over from outside asks for (a link, files from
 * the Finder or the Dock, a launch's arguments), the one road every one of
 * them takes. Several files, folders and pages open as one new tab group in
 * the window in front (`outsideOpensOf`). One thing alone, a chat included,
 * comes up in the window with a tab in one of its groups already showing it,
 * and otherwise opens as a group of its own in the window in front. On
 * macOS that is the window last in front on the Space the person is looking
 * at, or a new window there where none is (`windowOnSpace`).
 * Everything after the first goes where the first went, unless
 * it is a chat open in another window. That window alone comes forward,
 * once, by `comeForward` where no window has the first's tab.
 */
export function showFromOutside(
  asked: readonly AppWindowAsk[],
  comeForward: () => void,
) {
  const [first, ...rest] = outsideOpensOf(asked).map(markedFromOutside);
  if (first === undefined) {
    return;
  }
  const front = windowHolding(first) ?? windowOnSpace({ orNew: true });
  if (front) {
    bringForward(front);
    askWindow(front, first);
  } else {
    comeForward();
    askAppWindow(first);
  }
  for (const ask of rest) {
    const window = windowHolding(ask) ?? front;
    if (window) {
      askWindow(window, ask);
    } else {
      asks.ask(ask);
    }
  }
}

/**
 * The window with a tab already showing what an ask puts up (`tabHrefOfAsk`):
 * in its strip, or in a tab group it lists (`windowWithGroupTabShowing`).
 * For a group a link names, the window listing the group a link gave that
 * name (`windowWithGroupNamed`). For what a listed link opens that no tab
 * shows, or several things it opens, the window with the group for links they
 * open in (`windowWithOutsideLinksGroup`).
 *
 * With no window up, none holds anything, and the kept state is left
 * unread: on a launch from outside, this runs before the workspace's
 * upgrade, which can rewrite those files (`peekWindowKeptState`).
 */
function windowHolding(ask: AppWindowAsk) {
  const among = getAppWindows();
  if (among.length === 0) {
    return null;
  }
  if (ask.type === "openGroup" && ask.group !== undefined) {
    return windowWithGroupNamed(
      ask.group,
      groupListsOf(among),
      keptLinkGroupNames(),
    );
  }
  const href = tabHrefOfAsk(ask);
  const showing =
    href === undefined
      ? null
      : (appWindowShowing(href, among) ??
        windowWithGroupTabShowing(
          href,
          groupListsOf(among),
          keptGroupedTabs(),
          homedir(),
        ));
  return (
    showing ??
    (ask.type === "openOutsideLink"
      ? windowWithOutsideLinksGroup(
          ask,
          groupListsOf(among),
          keptOutsideLinkGroups(),
          keptGroupedTabs(),
        )
      : null)
  );
}

/**
 * On macOS, the window to show something in for a person who asked for no
 * window in particular, where the window in front is on another Space: the
 * one last in front on the Space they are looking at (`windowOnActiveSpace`),
 * so macOS does not switch Spaces. Where no app window is on it, `orNew`
 * opens one there, for something new to open in; without it, none, and the
 * window in front comes forward as macOS brings an app's window from
 * another Space. Null where the window in front is the one, off macOS, and
 * while windows cannot open or setup is up, for the caller's own way with
 * the window in front.
 */
export function windowOnSpace({
  orNew,
}: {
  orNew: boolean;
}): BrowserWindow | null {
  const among = getAppWindows();
  if (
    process.platform !== "darwin" ||
    among.length === 0 ||
    !windowsMayOpen() ||
    isSetupUp()
  ) {
    return null;
  }
  const picked = windowOnActiveSpace(
    among,
    (window) =>
      macIsOnActiveSpace(Number(window.getMediaSourceId().split(":")[1])),
    { orNew },
  );
  if (picked !== "new") {
    return picked === among[0] ? null : picked;
  }
  const opened = openNewAppWindow();
  if (opened) {
    asksForOpening.set(opened.webContents.id, []);
  }
  return opened;
}

/**
 * Whether a window opened for something asked of it (`windowOnSpace`) waits
 * for its page, coming up by itself once it has painted.
 */
export function isOpeningForAsks(window: BrowserWindow) {
  return asksForOpening.has(window.webContents.id);
}

/** A window to the front, the person having asked for something it shows. */
function bringForward(window: BrowserWindow) {
  // Shown before it has painted, it would flash empty.
  if (isOpeningForAsks(window)) {
    return;
  }
  // Held after a restart, the person who followed a link has to be shown it.
  if (isHeldOffScreen(window) && !keepsOffScreen()) {
    showHeldWindows();
  }
  if (!isHeldOffScreen(window)) {
    if (window.isMinimized()) {
      window.restore();
    } else if (!window.isVisible()) {
      // One Quit put away behind the menu bar icon, which focus leaves hidden.
      window.show();
    }
    window.focus();
  }
}

/**
 * Brings forward another open window with any of these tab groups open, for
 * the window asking: the one last in front, as it stands, whichever group it
 * has up. Nothing where none has one any more.
 */
export function bringForwardOtherWindow(
  groups: readonly string[],
  asking: number,
) {
  const window = windowListingAny(
    groups,
    groupListsOf(
      getAppWindows().filter((each) => each.webContents.id !== asking),
    ),
  );
  if (window) {
    bringForward(window);
  }
}

/** How long a window has to say whether it has the tab another asked for. */
const SHOW_TAB_WAIT_MS = 2000;
const tabShownReplies = new Map<string, (shown: boolean) => void>();
let showTabAsks = 0;

/**
 * Brings forward another open window's tab showing what an address shows,
 * for the window asking, which has none. That window is asked to bring the
 * tab up and comes forward only once it says it did; a window not listening,
 * one whose tab has gone since it last kept its strip, or one that does not
 * answer in time is false, for the asking window to open the thing itself.
 */
export async function showInOtherWindow(
  href: string,
  asking: number,
): Promise<boolean> {
  if (isSetupUp()) {
    return false;
  }
  const hearing = getAppWindows().filter((window) =>
    listening.has(window.webContents.id),
  );
  const showing =
    otherStripShowing(href, stripsOf(hearing), asking, homedir()) ??
    windowListingGroupOf(
      href,
      hearing.filter((window) => window.webContents.id !== asking),
    );
  if (!showing) {
    return false;
  }
  showTabAsks += 1;
  const requestId = `show-tab-${showTabAsks.toString()}`;
  const shown = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      tabShownReplies.delete(requestId);
      resolve(false);
    }, SHOW_TAB_WAIT_MS);
    tabShownReplies.set(requestId, (said) => {
      clearTimeout(timer);
      tabShownReplies.delete(requestId);
      resolve(said);
    });
    commandWindow(showing, { href, requestId, type: "showTab" });
  });
  if (shown && !showing.isDestroyed()) {
    bringForward(showing);
  }
  return shown;
}

/** A window's answer to `showInOtherWindow`'s ask: whether it had the tab and brought it up. */
export function tabShown(requestId: string, shown: boolean) {
  tabShownReplies.get(requestId)?.(shown);
}

/**
 * The window last in front, or, with none open, the one last closed brought
 * back as it was. A launch brings back every window (`restoreAppWindows`).
 */
export function openAppWindow(): BrowserWindow {
  const front = getAppWindow();
  if (front) {
    bringForward(front);
    return front;
  }
  const { closed, open } = rememberedWindowIds(FIRST_APP_WINDOW_ID);
  return createAppWindow(closed[0] ?? open.at(-1) ?? FIRST_APP_WINDOW_ID);
}

/**
 * Every window the workspace was left with, each where it was with its tabs,
 * the one last in front on top; or the one closed last where all of them were
 * closed. While setup is up only that one opens, since setup draws over it,
 * and the rest come back as it goes down.
 */
export function restoreAppWindows({
  personAsked = false,
}: { personAsked?: boolean } = {}) {
  const ids = launchWindowIds();
  const frontId = ids.at(-1) ?? FIRST_APP_WINDOW_ID;
  listStrandedTabGroups(frontId);
  if (isSetupUp()) {
    waitingForSetup = ids.filter((id) => id !== frontId);
    createAppWindow(frontId);
    dropEarlyWindow();
    return;
  }
  // A restart to install an update brings them back as they were, behind
  // whatever the person is doing.
  const takesFocus = !isComingBackAsLeft();
  expectRestoredWindows(ids.length);
  const comingUp = windowsComingUp(ids.length);
  // Ready to show is the window's first paint: past here a slow launch is
  // the renderer's.
  const windows = ids.map((id) => {
    const early = takeEarlyWindow(id);
    // Up since before boot: a person who asked for the app meanwhile gets it
    // in front, as the others come up.
    if (early && personAsked && !isHeldOffScreen(early)) {
      early.focus();
    }
    const cameUp = comingUp.next();
    const window = createAppWindow(id, {
      early,
      // When it comes up, or would: a driven instance holds it off screen.
      onScreen: () => {
        logBootMark(`window ${id} on screen`);
        cameUp();
      },
    });
    if (early) {
      cameUp();
    }
    window.once("closed", cameUp);
    window.once("ready-to-show", () => {
      logBootMark(`window ${id} ready-to-show`);
    });
    // Then the page's own: its first render, and the chat list read. Once
    // each, since a page loaded again sends them again, and its time since
    // the process started is not a launch's.
    const marked = new Set<unknown>();
    window.webContents.ipc.on(BOOT_MARK_CHANNEL, (_event, mark: unknown) => {
      if (BOOT_MARKS.some((known) => known === mark) && !marked.has(mark)) {
        marked.add(mark);
        logBootMark(`window ${id} ${String(mark)}`);
        if (mark === "chat list read") {
          noteChatListRead();
        }
      }
    });
    return window;
  });
  dropEarlyWindow();
  const front = windows.at(-1);
  if (front && windows.length > 1) {
    comingUp.putInFront(front, { takesFocus });
  } else if (front) {
    // Focused since before boot, where it came up early.
    goBackToFullScreen(front);
  }
}

/**
 * Several windows coming up at once. Each comes up as its page is ready, in
 * no particular order, and takes the focus as it does, so the one to be in
 * front goes there once they all have. One that closes first is done waiting
 * for, and one up before boot counts at once. On Linux a window is put on
 * screen as it is made.
 */
function windowsComingUp(count: number) {
  let waiting = count;
  let settle: (() => void) | null = null;
  return {
    /** What to call as the next of them is up, or has gone; heard once. */
    next: () => {
      let up = false;
      return () => {
        if (up) {
          return;
        }
        up = true;
        waiting -= 1;
        if (waiting === 0) {
          settle?.();
        }
      };
    },
    /** The window to put in front once they are all up. */
    putInFront: (
      front: BrowserWindow,
      { takesFocus }: { takesFocus: boolean },
    ) => {
      comingToFront = front;
      settle = () => {
        comingToFront = null;
        if (takesFocus && !front.isDestroyed() && !isHeldOffScreen(front)) {
          front.moveTop();
          if (!is.dev) {
            front.focus();
          }
        }
        const focused = BrowserWindow.getFocusedWindow();
        if (focused) {
          goBackToFullScreen(focused);
        }
      };
      if (waiting === 0) {
        settle();
      }
    },
  };
}

/**
 * Brings back the windows a quit closed before it was called off, as an
 * install that fails once every window is gone does. None where a window is
 * still up, or where the person had closed them all.
 */
export function reopenAppWindows() {
  // An installer can fail inside the last window's own close.
  setImmediate(() => {
    if (
      getAppWindows().length === 0 &&
      windowsMayOpen() &&
      !isQuitUnderWay() &&
      rememberedWindowIds(FIRST_APP_WINDOW_ID).open.length > 0
    ) {
      restoreAppWindows();
    }
  });
}

/**
 * A window of its own, standing off the one in front unless given its place:
 * at these tabs, the first up, or at the inbox with none.
 */
export function openNewAppWindow(
  tabs: readonly Tab[] = [],
  {
    behindOtherApps = false,
    bounds = cascadedBounds(),
  }: {
    /** Comes up behind the app the person is in, where that is another. */
    behindOtherApps?: boolean;
    bounds?: ReturnType<typeof cascadedBounds>;
  } = {},
): BrowserWindow | null {
  if (isSetupUp()) {
    return null;
  }
  // Boot opens the windows a launch starts with, and one asked for before
  // then is among them (`windows/launch.ts`).
  if (!windowsMayOpen()) {
    return null;
  }
  const id = newWindowId();
  const [first] = tabs;
  if (first) {
    setWindowKeptState(id, APP_TABS_KEY, {
      recentlyClosed: [],
      selectedId: first.id,
      tabs: [...tabs],
    });
    // Opened on these tabs, the window has open the tab groups they stand
    // on, and only those.
    setWindowKeptState(id, TAB_GROUPS_KEY, [
      ...new Set(
        tabs.flatMap((tab) => {
          const group = tabGroupOfAddress(tab.pathname);
          return group === undefined ? [] : [group];
        }),
      ),
    ]);
  }
  return createAppWindow(id, { behindOtherApps, bounds });
}

function openSpareWindow(): SpareWindow {
  const id = newWindowId();
  const window = createAppWindow(id, { isSpare: true });
  // Out of the Window menu and the Dock's list of windows while it is shown
  // for a drag, as nobody's window yet.
  window.excludedFromShownWindowsMenu = true;
  const opened = {
    id,
    isUp: false,
    webContentsId: window.webContents.id,
    window,
  };
  spares.add(opened);
  return opened;
}

function spareOf(webContentsId: number) {
  return [...spares].find((spare) => spare.webContentsId === webContentsId);
}

/** Whether a drag can have a spare window: none opens while setup is up. */
export function canTakeSpareWindow() {
  return !isSetupUp();
}

/**
 * The spare window, for a drag to use. Where none has finished starting one opens
 * now, which reads what the drag writes for it as it loads.
 */
export function takeSpareWindow(): SpareWindow | null {
  if (!canTakeSpareWindow()) {
    return null;
  }
  const taken = waitingSpare.take();
  if (!taken) {
    return openSpareWindow();
  }
  taken.window.setBackgroundColor(getBackgroundColor());
  setTrafficLightForZoom(taken.window, getAppZoom(), WINDOW_CARD_GAP);
  syncCaptionOverlay(taken.window, getAppZoom());
  return taken;
}

/**
 * A spare window a drag has no more use for, out of sight and on a tab of its own
 * again, unless another is waiting.
 */
export function returnSpareWindow(taken: SpareWindow) {
  if (taken.window.isDestroyed()) {
    return;
  }
  if (!waitingSpare.takeBack(taken)) {
    taken.window.destroy();
    waitingSpare.keepReady();
    return;
  }
  taken.window.setIgnoreMouseEvents(false);
  taken.window.hide();
  for (const key of windowKeptKeys(taken.id)) {
    tellWindowKeptState(taken.id, taken.window.webContents, key, undefined);
  }
}

/** A spare window that now holds tabs of the person's: a window like any other from here. */
export function adoptSpareWindow(adopted: SpareWindow) {
  const { id, isUp, window } = adopted;
  window.setIgnoreMouseEvents(false);
  window.setSkipTaskbar(false);
  window.excludedFromShownWindowsMenu = false;
  spares.delete(adopted);
  noteSpareAppWindow(id, false);
  if (isUp) {
    listening.add(window.webContents.id);
  } else {
    adoptedBeforeUp.set(window.webContents.id, adopted);
  }
  openWindows.set(id, window);
  inFront = inFront.toSpliced(1, 0, window);
  // Under the window in front, as it stands: remembered in the order they are in.
  for (const each of inFront.toReversed()) {
    const eachId = appWindowIdOfWindow(each);
    if (eachId !== undefined) {
      rememberWindowInFront(eachId);
    }
  }
  setWindowState(id, {
    bounds: window.getBounds(),
    isFullScreen: false,
    isMaximized: window.isMaximized(),
  });
  publisher.publish("windows.changed", null);
  // Its pages can come to it now.
  publisher.publish("browser.targets-changed", null);
  // An instance kept off screen holds it there, as it does any window of its own.
  if (keepsOffScreen()) {
    putOnScreen(window, { maximized: false });
  }
  waitingSpare.keepReady();
}

/** Closes a window all of whose tabs went elsewhere. */
export function closeEmptiedWindow(window: BrowserWindow) {
  emptied.add(window);
  window.close();
}

/** A spare a tab was let go in before its page was up, by its page, until the page says it is. */
const adoptedBeforeUp = new Map<number, SpareWindow>();

/** Whether a closed window can come back. */
export function canReopenClosedAppWindow() {
  return rememberedWindowIds(FIRST_APP_WINDOW_ID).closed.some(
    (id) => !openWindows.has(id),
  );
}

/**
 * Whatever closed last over every window, the way a browser's restore list
 * is one per profile: the window closed last, as it was, or another open
 * window's tab, side or group, which that window, or the one its tab group
 * moved to (`reopenWhereGroupMoved`), reopens and comes forward with. With
 * `after`, the asking window's (`webContentsId`) own newest close, only one
 * closed later than that, so the asking window's comes back first.
 * False when nothing here came back, for the asking window to reopen its own.
 */
export function reopenClosedAppWindow({
  after,
  webContentsId,
}: { after?: number; webContentsId?: number } = {}) {
  const id = rememberedWindowIds(FIRST_APP_WINDOW_ID).closed.find(
    (closed) => !openWindows.has(closed),
  );
  const windowAt = id === undefined ? undefined : windowClosedAt(id);
  const other = newestClosedInOtherWindow(webContentsId);
  if (
    other !== undefined &&
    (after === undefined || other.closedAt > after) &&
    (windowAt === undefined || other.closedAt >= windowAt)
  ) {
    if (!reopenWhereGroupMoved(other.entry, other.window)) {
      bringForward(other.window);
      askWindow(other.window, { entry: other.entry, type: "reopenClosed" });
    }
    return true;
  }
  if (after !== undefined && windowAt !== undefined && windowAt <= after) {
    return false;
  }
  return reopenLastClosedWindow();
}

/**
 * Has a tab or side on one window's closed list (`from`) reopened in the
 * open window its tab group moved to since, taking it off that list. That
 * window comes forward with it, unless an agent asked outside a turn the
 * person started (`byAgent`). False where the group is in no other open
 * window, for `from` to reopen it; true for an entry no longer on the list,
 * which came back already.
 */
export function reopenWhereGroupMoved(
  entry: string,
  from: BrowserWindow,
  asked: { byAgent?: true; isOnScreen?: boolean } = {},
): boolean {
  const fromId = appWindowIdOfWindow(from);
  if (fromId === undefined) {
    return false;
  }
  const closed = keptTabsOf(fromId).recentlyClosed.find(
    (each) => each.id === entry,
  );
  if (closed === undefined) {
    return true;
  }
  const group = closedInGroup(closed);
  const window =
    group === undefined
      ? null
      : windowGroupMovedTo(
          group,
          from,
          groupListsOf(
            getAppWindows().filter(
              (each) => each === from || listening.has(each.webContents.id),
            ),
          ),
        );
  if (window === null) {
    return false;
  }
  changeClosedList(fromId, { added: [], forgotten: [entry] });
  if (asked.byAgent !== true) {
    bringForward(window);
  }
  askWindow(window, { ...asked, closed, entry, type: "reopenClosed" });
  return true;
}

/** The window closed last, as it was: File › Reopen Closed Window. False when none can come back. */
export function reopenLastClosedWindow() {
  const id = rememberedWindowIds(FIRST_APP_WINDOW_ID).closed.find(
    (closed) => !openWindows.has(closed),
  );
  if (id === undefined || !windowsMayOpen() || isSetupUp()) {
    return false;
  }
  createAppWindow(id);
  return true;
}

/** The closed lists of the open windows listening other than the one asking (`webContentsId`), which an agent's reopen reaches by entry (`windowWithClosed`). */
export function closedInOtherWindows(webContentsId: number) {
  return [...openWindows].flatMap(([id, window]) =>
    window.isDestroyed() ||
    window.webContents.id === webContentsId ||
    !listening.has(window.webContents.id)
      ? []
      : keptTabsOf(id).recentlyClosed,
  );
}

/** The open window listening whose closed list has an entry, with the entry; none where no such window has it. */
export function windowWithClosed(entry: string) {
  for (const [id, window] of openWindows) {
    if (window.isDestroyed() || !listening.has(window.webContents.id)) {
      continue;
    }
    const closed = keptTabsOf(id).recentlyClosed.find(
      (each) => each.id === entry,
    );
    if (closed !== undefined) {
      return { closed, window };
    }
  }
  return undefined;
}

/**
 * The newest close holding tabs on the closed list of an open window other
 * than the one asking, one never timed as old as can be; none where no
 * other window listening has one.
 */
function newestClosedInOtherWindow(webContentsId: number | undefined) {
  let newest:
    | { closedAt: number; entry: string; window: BrowserWindow }
    | undefined;
  for (const [id, window] of openWindows) {
    if (
      window.isDestroyed() ||
      window.webContents.id === webContentsId ||
      !listening.has(window.webContents.id)
    ) {
      continue;
    }
    const entry = keptTabsOf(id).recentlyClosed.find(
      (each) => closedTabsOf(each).length > 0,
    );
    const closedAt = entry?.closedAt ?? Number.NEGATIVE_INFINITY;
    if (
      entry !== undefined &&
      (newest === undefined || closedAt > newest.closedAt)
    ) {
      newest = { closedAt, entry: entry.id, window };
    }
  }
  return newest;
}

/** The closed windows that can come back and were closed at or after `since`, or all of them. */
function closedWindowsSince(since: number | undefined) {
  return rememberedWindowIds(FIRST_APP_WINDOW_ID).closed.filter(
    (id) =>
      !openWindows.has(id) &&
      (since === undefined || windowClosedAt(id) >= since),
  );
}

/** How many tabs, tab groups and windows closed at or after `since` can come back, over every open window. */
export function countClosedSince(since: number | undefined) {
  return (
    closedWindowsSince(since).length +
    [...openWindows.keys()].reduce(
      (count, id) =>
        count +
        keptTabsOf(id).recentlyClosed.filter((each) => closedSince(each, since))
          .length,
      0,
    )
  );
}

/** Forgets the tabs, tab groups and windows closed at or after `since`, or all of them, so none comes back in any window. */
export function forgetClosedSince(since: number | undefined) {
  for (const id of openWindows.keys()) {
    const forgotten = keptTabsOf(id).recentlyClosed.filter((each) =>
      closedSince(each, since),
    );
    if (forgotten.length > 0) {
      keepDraftsNamedIn(forgotten);
      changeClosedList(id, {
        added: [],
        forgotten: forgotten.map((each) => each.id),
      });
    }
  }
  const windows = closedWindowsSince(since);
  for (const id of windows) {
    keepDraftsNamedIn([
      keptTabsOf(id),
      keptTabGroupsOfWindow(id).map((group) =>
        getKeptState("groups", `${WINDOW_TABS_KEY}/${group}`),
      ),
    ]);
    forgetWindow(id);
    forgetWindowAndPictures(id);
  }
  if (windows.length > 0) {
    publisher.publish("windows.changed", null);
  }
}

/** Whether there is more than one window to merge. */
export function canMergeWindows() {
  return getAppWindows().length > 1;
}

/**
 * Every other window's tab groups, pages and floats into the one in front,
 * and those windows gone with nothing to come back to. Each window's groups
 * join the end of the front one's list in their own order, less any it
 * lists already; a group's tabs are the group's wherever it is listed, so
 * they come with it. The front window keeps its one app tab, on the group
 * it shows.
 */
export function mergeAllWindows() {
  const [front, ...others] = getAppWindows();
  const to = front && appWindowIdOfWindow(front);
  if (!front || to === undefined || !listening.has(front.webContents.id)) {
    return;
  }
  const manager = getBrowserViewManager();
  const added: TabsModel["recentlyClosed"] = [];
  const groups: string[] = [];
  const handedOff: Promise<void>[] = [];
  for (const other of others) {
    const from = appWindowIdOfWindow(other);
    if (from !== undefined) {
      added.push(...keptTabsOf(from).recentlyClosed);
      groups.push(...keptTabGroupsOfWindow(from));
      handedOff.push(
        manager.handOffGuestsOf(
          other.webContents.id,
          front.webContents.id,
          hostedPagesOf(from),
        ),
      );
    }
  }
  changeClosedList(to, { added, forgotten: [] });
  tellTabGroupListChange(
    to,
    front.webContents,
    tabGroupListCommand("listGroupsLast", { groups }),
  );
  // A window takes its pages with it, so it goes once each has moved.
  void Promise.all(handedOff).then(() => {
    for (const other of others) {
      if (!other.isDestroyed()) {
        closeEmptiedWindow(other);
      }
    }
  });
  if (!isHeldOffScreen(front)) {
    if (front.isMinimized()) {
      front.restore();
    }
    front.focus();
  }
}

/**
 * Hands a tab group's tab, by its strip key, to a window, which takes it into
 * one of its groups where it landed. Says whether it could: a page not
 * listening yet could not take it. A spare window whose page is up takes it
 * too, ahead of being a window of its own.
 */
export function sendGroupTabToWindow(
  window: BrowserWindow,
  key: string,
  landing: GroupTabLanding,
) {
  if (window.isDestroyed()) {
    return false;
  }
  const contentsId = window.webContents.id;
  if (!listening.has(contentsId) && spareOf(contentsId)?.isUp !== true) {
    return false;
  }
  const id = appWindowIdOfWindow(window) ?? spareOf(contentsId)?.id;
  if (id !== undefined) {
    listCarriedGroup(id, window.webContents, key, groupOfWholeKey(key));
  }
  commandWindow(window, { key, landing, type: "receiveGroupTab" });
  return true;
}

/** An open window by the id a tab's menu names it by. */
export function appWindowById(id: string) {
  return openWindows.get(id);
}

function newWindowId() {
  return `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** The size of the window in front and a step off it, or a first window's. */
export function cascadedBounds() {
  const front = getAppWindow();
  if (!front) {
    return rememberedStateOf(FIRST_APP_WINDOW_ID).bounds;
  }
  const bounds = front.getNormalBounds();
  return keepBoundsOnScreen({
    ...bounds,
    x: bounds.x + CASCADE_PX,
    y: bounds.y + CASCADE_PX,
  });
}

/**
 * An app window: the inbox of chats, the tasks they started, and the tabs the
 * user and the agents open. Its renderer hosts the browser guests of the pages
 * it shows. `id` is what it keeps its state under, which a window brought back
 * finds as it was left.
 */
function createAppWindow(
  id: string,
  {
    behindOtherApps = false,
    bounds,
    early,
    isSpare = false,
    onScreen,
  }: {
    behindOtherApps?: boolean;
    bounds?: ReturnType<typeof cascadedBounds>;
    /** The launch's front window, up already with its page yet to load (`early-window.ts`). */
    early?: BrowserWindow;
    isSpare?: boolean;
    /** Called once it is put on screen. */
    onScreen?: () => void;
  } = {},
): BrowserWindow {
  // A window already open comes forward rather than opening twice.
  const open = openWindows.get(id);
  if (open && !open.isDestroyed()) {
    moveToFront(open);
    return open;
  }
  // Every way to a window waits for the launch to open them
  // (`windows/launch.ts`); one that gets past would come up before the main
  // process answers its page, or beside the ones boot restores.
  if (!windowsMayOpen()) {
    captureServerException(
      new Error("An app window opened before the launch opened the windows"),
    );
  }
  watchSetup();
  const remembered = rememberedStateOf(id);

  const window =
    early ??
    new BrowserWindow(
      appWindowOptions(id, { bounds: bounds ?? remembered.bounds, isSpare }),
    );
  if (!early) {
    noteMadeAt(window, bounds ?? remembered.bounds);
    drawOnceInFront(window);
  }
  const webContentsId = window.webContents.id;
  // Named before it loads: its preload asks for what it kept as it does.
  nameAppWindow(webContentsId, id);
  noteSpareAppWindow(id, isSpare);
  if (!isSpare) {
    openWindows.set(id, window);
    inFront = [window, ...inFront];
    rememberWindowInFront(id);
    publisher.publish("windows.changed", null);
    waitingSpare.keepReady();
  }

  const tracked = trackWindowBounds(window, id, {
    isHeld: () => spareOf(webContentsId) !== undefined,
    opened: {
      bounds: bounds ?? remembered.bounds,
      isMaximized: !bounds && remembered.isMaximized,
    },
  });
  if (!bounds && remembered.isFullScreen) {
    returnToFullScreen(window, { isHeld: () => comingToFront !== null });
  }
  // Moved or resized, maybe, while boot ran.
  if (early) {
    tracked.saveSoon();
  }
  // Every way this window changes shape. `will-resize` and `move` are here
  // because macOS does not report a resize the user did not drive (a tiling
  // manager) and Linux does not reliably report maximize on its own.
  const sized = () => {
    tracked.saveSoon();
  };
  window.on("will-resize", sized);
  window.on("resize", sized);
  window.on("move", sized);
  // Also told to the renderer, which draws, on an X11 session, the hairline
  // that has to go when an edge sits against the screen.
  const changedShape = () => {
    sized();
    publisher.publish("window.state-changed", null);
  };
  window.on("maximize", changedShape);
  window.on("unmaximize", changedShape);
  window.on("enter-full-screen", changedShape);
  window.on("leave-full-screen", changedShape);
  const syncCaption = () => {
    syncCaptionOverlay(window, getAppZoom());
  };
  window.on("focus", syncCaption);
  window.on("blur", syncCaption);
  // Another app took the keyboard, which a page that had it never tells the
  // window of: no modifier stays held there.
  window.on("blur", () => {
    commandWindow(window, { key: { type: "blur" }, type: "pageKey" });
  });

  followAppZoom(window, (zoom) => {
    setTrafficLightForZoom(window, zoom, WINDOW_CARD_GAP);
    syncCaptionOverlay(window, zoom);
  });

  // Center the lights in the window bar for the app's zoom, so they are in
  // place for the first paint. Set here rather than through the
  // `trafficLightPosition` option, which only applies to frameless windows; this
  // one keeps its macOS frame.
  setTrafficLightForZoom(window, getAppZoom(), WINDOW_CARD_GAP);

  // The early window came up as it was made.
  if (!early && !isSpare) {
    showWhenReady(window, () => {
      if (!window.isDestroyed()) {
        putOnScreen(window, {
          // Read as it comes up, which is when it would take focus.
          behindOtherApps:
            behindOtherApps && BrowserWindow.getFocusedWindow() === null,
          maximized: !bounds && remembered.isMaximized,
        });
        onScreen?.();
      }
    });
  }

  // On Linux the tray icon may have lost its host (a desktop with no tray, or
  // one taken away since), so the last close asks the desktop again before
  // the handlers below read whether it quits; the close goes on once known.
  window.on("close", (event) => {
    if (
      isQuitApproved() ||
      hostAsked.delete(window) ||
      hasVisibleWindowOtherThan(window)
    ) {
      return;
    }
    const asking = checkTrayHost();
    if (asking === undefined) {
      return;
    }
    event.preventDefault();
    if (askingHost.has(window)) {
      return;
    }
    askingHost.add(window);
    void asking.finally(() => {
      askingHost.delete(window);
      if (!window.isDestroyed()) {
        hostAsked.add(window);
        window.close();
      }
    });
  });
  // Where closing the last window the user can see quits the app, the
  // running-work warning has to happen here, while the window still exists.
  // Asking after the fact would destroy the window first and leave a canceled
  // quit with a running process the user can't get back to.
  window.on("close", (event) => {
    if (
      askingHost.has(window) ||
      !quitsWithLastWindow() ||
      isQuitApproved() ||
      hasVisibleWindowOtherThan(window)
    ) {
      return;
    }
    event.preventDefault();
    void requestQuitApproval().then((approved) => {
      if (approved && !window.isDestroyed()) {
        window.close();
      }
    });
  });
  // Its pages close as its tabs' would, running their unload, before the
  // window takes them with it.
  const closePagesThenWindow = async () => {
    // What its last typing takes to reach the disk can outlast its unload.
    if (!window.isDestroyed()) {
      await finishBeforeLeaving([window.webContents]);
    }
    try {
      await getBrowserViewManager().closePagesOfWindow(webContentsId);
    } catch (error) {
      logger.error("Could not close a window's pages before it", error);
    }
    if (!window.isDestroyed()) {
      agreedToClose.add(window);
      window.close();
    }
  };
  // A close that leaves the app running asks the window first, since it
  // stops the chats at work in its tab groups. A quit's close has asked
  // already, a spare has no chats, and a window whose tabs all went
  // elsewhere took its chats with them.
  window.on("close", (event) => {
    const hasNothingToAsk =
      Boolean(spareOf(webContentsId)) || emptied.has(window);
    // A quit that closes its windows before its teardown, as an install does
    // and the last window's close does where that quits. The window's pages
    // have to go first, since destroyed with it they run no unload and leave
    // nothing for their tabs to come back with. A teardown closes them itself.
    const closesForQuit =
      !hasNothingToAsk && isQuitUnderWay() && !isQuitTearingDown();
    if (
      (askingHost.has(window) && !closesForQuit) ||
      closesWithoutAsking(
        window,
        agreedToClose,
        hasNothingToAsk ||
          (!closesForQuit &&
            (isQuitApproved() ||
              (quitsWithLastWindow() && !hasVisibleWindowOtherThan(window)))),
      )
    ) {
      return;
    }
    event.preventDefault();
    if (closesForQuit) {
      if (!leavingForQuit.has(window)) {
        leavingForQuit.add(window);
        void closePagesThenWindow().finally(() => {
          leavingForQuit.delete(window);
        });
      }
      return;
    }
    // A second close while the first is asked joins it.
    if (askingToClose.has(window)) {
      return;
    }
    askingToClose.add(window);
    void askBeforeClosing(window.webContents).then(async (isClosing) => {
      askingToClose.delete(window);
      if (isClosing && !window.isDestroyed()) {
        await closePagesThenWindow();
      }
    });
  });

  // A page loading afresh is not listening yet; what is asked meanwhile waits
  // for it to ask again.
  window.webContents.on(
    "did-start-navigation",
    ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) {
        stopListening(webContentsId);
      }
    },
  );
  const recoverRenderer = createRendererLossRecovery({
    ask: askToReload,
    leaving: isQuitUnderWay,
  });
  window.webContents.on("render-process-gone", (_event, { reason }) => {
    stopListening(webContentsId);
    if (spareOf(webContentsId) && !window.isDestroyed()) {
      window.destroy();
      return;
    }
    if (!isQuitUnderWay()) {
      void recoverRenderer(window, reason).then((reloaded) => {
        // A crash is logged by the crash diagnostics; a clean exit is not.
        if (reloaded && reason === "clean-exit") {
          logger.warn(
            `Window ${String(webContentsId)}'s renderer exited cleanly with the window open; reloaded it`,
          );
        }
      });
    }
  });

  window.on("closed", () => {
    const closedSpare = spareOf(webContentsId);
    if (closedSpare) {
      spares.delete(closedSpare);
    }
    waitingSpare.closed(window);
    openWindows.delete(id);
    inFront = inFront.filter((each) => each !== window);
    if (comingToFront === window) {
      comingToFront = null;
    }
    forgetAppWindowName(webContentsId);
    noteAppWindowClosed();
    stopListening(webContentsId);
    // What was asked of it before its page was up goes to the window in front.
    for (const ask of asksForOpening.get(webContentsId) ?? []) {
      asks.ask(ask);
    }
    asksForOpening.delete(webContentsId);
    // What waited for this window, which may never have come up to take it,
    // goes to the window now in front when that one is listening.
    const front = comingToFront ?? getAppWindow();
    if (front && listening.has(front.webContents.id)) {
      asks.takeOver();
    }
    // A quit closes windows too, and those are what the next launch brings
    // back. A window the person closed can come back on request instead.
    // A spare has nothing of anyone's to come back to.
    if (emptied.delete(window) || closedSpare) {
      forgetWindow(id);
      forgetWindowAndPictures(id);
    } else if (!isQuitApproved()) {
      for (const gone of rememberWindowClosed(id)) {
        forgetWindowAndPictures(gone);
      }
    }
    publisher.publish("windows.changed", null);
    publisher.publish("window.focus-changed", { webContentsId: null });
    // With every window gone nothing can be dragged, and a window the next one
    // opens starts another.
    if (getAppWindows().length === 0) {
      for (const each of spares) {
        each.window.destroy();
      }
    }
    // The window is already out of the list by now, so nothing to exclude.
    if (quitsWithLastWindow() && !hasVisibleWindowOtherThan(null)) {
      app.quit();
    }
  });

  window.on("focus", () => {
    if (spareOf(webContentsId)) {
      return;
    }
    moveToFront(window);
    publisher.publish("window.focus-changed", { webContentsId });
  });

  // What the Window menu and a tab's menu call it. The event comes just before
  // the window takes the title, which whoever hears of this reads from it.
  window.on("page-title-updated", () => {
    setImmediate(() => {
      publisher.publish("windows.changed", null);
    });
  });

  window.webContents.setWindowOpenHandler((details) => {
    void openExternal(details.url);
    return { action: "deny" };
  });

  guardNavigation(window.webContents);
  bindAppWindowChords(window.webContents);
  // The Developer menu's chords, which would otherwise reach this window only
  // when the page leaves the key unhandled.
  bindShortcutAccelerators(window.webContents, {
    group: "Developer",
  });

  // A trackpad swipe, a keyboard's back and forward keys, and on Linux a mouse
  // thumb button ask for history here rather than in the page; the window's
  // own router answers. A thumb button on a Mac or Windows reaches only the
  // page, which answers it itself. A swipe's event says nothing of where it
  // was, which is what it is about, so the pointer's place goes with it.
  window.on("swipe", (_event, direction) => {
    if (direction !== "left" && direction !== "right") {
      return;
    }
    const pointer = screen.getCursorScreenPoint();
    const content = window.getContentBounds();
    const zoom = window.webContents.getZoomFactor();
    commandWindow(window, {
      at: {
        x: (pointer.x - content.x) / zoom,
        y: (pointer.y - content.y) / zoom,
      },
      direction: direction === "left" ? "back" : "forward",
      type: "swipe",
    });
  });
  window.on("app-command", (event, command) => {
    if (command === "browser-backward") {
      event.preventDefault();
      commandWindow(window, "back");
    } else if (command === "browser-forward") {
      event.preventDefault();
      commandWindow(window, "forward");
    }
  });

  followTrackpadSwipes(window);

  // The guests of the pages this window shows are mounted by its pool and
  // driven by the manager, so a task can be handed a tab by target id.
  getBrowserViewManager().bindHost(window.webContents, {
    isSpare: () => !openWindows.has(id),
  });

  loadWindowURL(window.webContents, studioURL("/chats/"));

  createContextMenu({
    browserWindow: window,
    onLinkRow: (row) => {
      publisher.publish("window.open-menu-link", { id: row, webContentsId });
    },
    onListen: () => {
      publisher.publish("window.listen-from-here", { webContentsId });
    },
  });

  return window;
}

/** What waits for a window without taking it yet. */
export function waitingAppWindowAsks(): readonly AppWindowAsk[] {
  return asks.waiting;
}

/**
 * What was asked of the windows while one was opening, once, then nothing.
 * Nothing while setup is up: what waits goes to the window when it is done.
 */
export function takePendingAppWindowAsks(
  webContentsId: number,
): AppWindowAsk[] {
  const spare = spareOf(webContentsId);
  const started = spare ?? adoptedBeforeUp.get(webContentsId);
  if (started) {
    started.isUp = true;
    // What a drag told it while its page was starting, or took back, may have
    // gone unheard: it read its state as it loaded and listens only now.
    for (const key of new Set([
      APP_TABS_KEY,
      TAB_GROUPS_KEY,
      ...windowKeptKeys(started.id),
    ])) {
      tellWindowKeptState(
        started.id,
        started.window.webContents,
        key,
        getWindowKeptState(started.id, key),
      );
    }
  }
  // A spare window's page is up and quiet, which is all this tells: nothing
  // asked of the windows is for it.
  if (spare) {
    return [];
  }
  adoptedBeforeUp.delete(webContentsId);
  listening.add(webContentsId);
  phoneChatGroups.offer();
  offerGettingStarted();
  const opening = asksForOpening.get(webContentsId) ?? [];
  asksForOpening.delete(webContentsId);
  // What waited is for the window in front, which a launch restoring several
  // brings up last or first as their pages happen to load.
  const front = comingToFront ?? getAppWindow();
  return [
    ...opening,
    ...(front &&
    front.webContents.id !== webContentsId &&
    !listening.has(front.webContents.id)
      ? []
      : asks.take()),
  ];
}

/**
 * The window a launch restoring several puts in front once they are all up. Until
 * then each that shows takes the focus, so the one last in front is no guide.
 */
let comingToFront: BrowserWindow | null = null;

let hasSweptLaunch = false;

/**
 * Whether this window is the one to clear what a launch left over, which only
 * the first window up can tell from what another window is using right now.
 */
export function takeLaunchSweep(webContentsId: number) {
  if (hasSweptLaunch || spareOf(webContentsId)) {
    return false;
  }
  hasSweptLaunch = true;
  return true;
}

/** Counts a window as the one last in front, now and for the next launch. */
function moveToFront(window: BrowserWindow) {
  inFront = [window, ...inFront.filter((each) => each !== window)];
  const id = appWindowIdOf(window.webContents.id);
  if (id !== undefined) {
    rememberWindowInFront(id);
  }
}

let isWatchingSetup = false;

/**
 * Follows setup going down: the windows it held back come up, and the
 * window gets what was asked of it meanwhile.
 */
function watchSetup() {
  if (isWatchingSetup) {
    return;
  }
  isWatchingSetup = true;
  void publisher.subscribe("setup.updated", () => {
    if (isSetupUp()) {
      return;
    }
    const waiting = waitingForSetup;
    waitingForSetup = [];
    // The window setup drew over is the one last in front, and stays it.
    const front = getAppWindow();
    const comingUp = windowsComingUp(waiting.length);
    for (const id of waiting) {
      const cameUp = comingUp.next();
      createAppWindow(id, { onScreen: cameUp }).once("closed", cameUp);
    }
    if (front && waiting.length > 0) {
      moveToFront(front);
      comingUp.putInFront(front, { takesFocus: true });
    }
    asks.release();
    waitingSpare.keepReady();
  });
}

export function updateAppWindowBackgroundColor() {
  for (const window of getAppWindows()) {
    window.setBackgroundColor(getBackgroundColor());
    syncCaptionOverlay(window, getAppZoom());
  }
}

/**
 * Puts up what something outside the window asked for, in the window in front
 * or the one this opens, once it can show it.
 */
function askAppWindow(ask: AppWindowAsk) {
  const window = getAppWindow();
  if (window) {
    bringForward(window);
    asks.ask(ask);
    return;
  }
  asks.ask(ask);
  // Before the launch has opened the windows, the ask waits for the one it
  // opens (`windows/launch.ts`).
  if (windowsMayOpen()) {
    openAppWindow();
  }
}

/**
 * Puts up what was asked in one window, or in the one in front while that
 * one's page cannot hear it, unless the window was opened for it and waits
 * for its page (`asksForOpening`).
 */
export function askWindow(window: BrowserWindow, ask: AppWindowAsk) {
  if (listening.has(window.webContents.id) && !isSetupUp()) {
    commandWindow(window, ask);
    return;
  }
  const opening = asksForOpening.get(window.webContents.id);
  if (opening) {
    opening.push(ask);
    return;
  }
  asks.ask(ask);
}

/**
 * Whether the user can still see a window other than this one. A hidden window
 * (an offscreen one drawing a file's picture) is not a window to be left with:
 * `window-all-closed` counts it and would not fire, leaving a running process
 * with nothing on screen and, outside macOS, no dock or tray to bring one back
 * from. A minimized one is: the taskbar brings it back, and on Windows it does
 * not count as visible. Nor is a steps card, which goes with its window.
 */
function hasVisibleWindowOtherThan(exclude: BrowserWindow | null) {
  return BrowserWindow.getAllWindows().some(
    (window) =>
      window !== exclude &&
      !window.isDestroyed() &&
      (window.isVisible() || window.isMinimized()) &&
      !spareOf(window.webContents.id) &&
      !isStepsWindow(window),
  );
}
