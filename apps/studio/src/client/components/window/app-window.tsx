import { type CloseChord } from "@/client/atoms/tab-navigation-block";
import { DeveloperCause } from "@/client/components/developer-cause";
import { Button } from "@/client/components/ui/button";
import { showScreenFieldWithKeyboard } from "@/client/lib/screen-fields";
import { type FileGroup } from "@/shared/tab-groups-file";
import { writeKept } from "@/client/lib/kept-state";
import { CARD_INSETS_KEY } from "@/shared/kept-state";
import { describeTabs } from "@/client/lib/studio-drive";
import { keyboardSide } from "@/client/lib/keyboard-place";
import {
  APP_NAME,
  isSameGroupName,
  isWebAddress,
  OUTSIDE_FILES_MAX,
} from "@instrument-org/shared";
import {
  setFilesTabOpener,
  showProjectInFiles,
} from "@/client/lib/show-in-files";
import {
  draftsAtom,
  draftsLoadedAtom,
  removeDraftAtom,
  updateDraftAtom,
} from "@/client/drafts/store";
import {
  closingNewChat,
  newChatBoxesAtom,
  newChatWordsKey,
  settleMadeDraft,
} from "@/client/drafts/new-chat-box";
import { hasWaitingWords } from "@/client/drafts/settle-words";
import { type Draft, holdsSomething, isOnItsWay } from "@/shared/drafts";
import {
  type AppPlace,
  type WindowTab,
  rowWidthAtom,
} from "@/client/atoms/window";
import { openBuiltInPage } from "@/client/atoms/page-requests";
import { zoomAtom } from "@/client/atoms/zoom";
import {
  appendToPromptAtom,
  promptDraftRefAtom,
} from "@/client/atoms/prompt-value";
import { AppErrorFallback } from "@/client/components/app-error-fallback";
import { FileOpenContext } from "@/client/components/file-open-context";
import { WithDeveloperStrip } from "@/client/components/developer-strip/developer-strip-slot";
import { WindowZoomRoot } from "@/client/components/window/window-zoom-root";
import { PageOpenContext } from "@/client/components/page-open-context";
import { ThemeProvider } from "@/client/components/theme-provider";
import { Spinner } from "@/client/components/ui/spinner";
import { TooltipProvider } from "@/client/components/ui/tooltip";
import { SetupHost } from "@/client/components/setup/setup-host";
import { ChromeInsetProvider } from "@/client/hooks/use-chrome-inset";
import { TOOLBAR_HEIGHT } from "@/shared/constants";
import { SCREENS, screenOfHref } from "@/shared/instrument-screens";
import {
  ActiveTabProvider,
  TabIdProvider,
} from "@/client/hooks/use-active-tab";
import { useDefaultModelURI } from "@/client/hooks/use-default-model-uri";
import { isUpdateOnItsWay } from "@/client/hooks/use-sidebar-alert";
import { useGroupTabRouters } from "@/client/hooks/use-group-tab-routers";
import { ToolbarTooltipProvider } from "@/client/components/toolbar-tooltip-surface";
import { PortalContainerProvider } from "@/client/hooks/use-portal-container";
import { useRefetchOnWindowSwitch } from "@/client/hooks/use-refetch-on-window-switch";
import { useRefreshSkillsOnChange } from "@/client/hooks/use-refresh-skills-on-change";
import { useRefreshProjectsOnChange } from "@/client/hooks/use-refresh-projects-on-change";
import { useTabRouters } from "@/client/hooks/use-tab-routers";
import { wasPagePressed } from "@/client/lib/page-keyboard";
import { openReportDialog } from "@/client/atoms/report-dialog";
import {
  feedbackReport,
  restoreUnsentFeedback,
} from "@/client/lib/problem-reports";
import { resolveComputerFileBase } from "@/client/lib/computer-file-url";
import { ICON_CONTEXT_VALUE } from "@/client/lib/icon-context";
import {
  focusChatComposer,
  focusScreenHome,
  installKeyboardHome,
  isKeyboardNowhere,
  focusHomeIn,
} from "@/client/lib/keyboard-home";
import { installTypeToCompose } from "@/client/lib/type-to-compose";
import { installUndoKey } from "@/client/lib/undo-toast";
import { storageLocationQueryOptions } from "@/client/lib/output-folder";
import { sharedQueryClient, type TabRouter } from "@/client/lib/tab-router";
import { getRouterHistory } from "@/client/lib/tab-router-history";
import { getTabRouter } from "@/client/lib/tab-router-registry";
import { restoreTabView } from "@/client/lib/tab-view-state";
import { keepEntryScrolls } from "@/client/lib/entry-scrolls";
import { emptyTabsModel, type TabsModel } from "@/client/lib/tabs-model";
import { freshTabId } from "@/client/lib/tab-actions";
import { type TabId, TabIdSchema } from "@/shared/tabs";
import { toast } from "@/client/lib/toast";
import { captureComponentError } from "@/client/lib/capture-exception";
import { cn } from "@/client/lib/utils";
import { keepListening } from "@/client/lib/keep-listening";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import { type Tab } from "@/shared/tabs";

import { useRestoredTabsWaiting } from "./use-restored-tabs-waiting";
import {
  keptOf,
  reopeningOf,
  sidebarPlaceOf,
  withGroupClosed,
  withSideClosed,
  withTabClosed,
} from "./closed-tabs";
import { useStopBeforeClosing } from "./stop-before-closing";
import { useForgetDismissedChips } from "./page-agent-overlay";
import { type ChatId } from "@instrument-org/workspace/client";
import { IconContext } from "@phosphor-icons/react/dist/lib/context";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import {
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  CatchBoundary,
  RouterContextProvider,
  RouterProvider,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import {
  type ComponentProps,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { appTabCommand } from "./app-tab-ops";
import { appTabsAtom, groupOfHref, placeOfHref, useAppTabs } from "./app-tabs";
import { addressOfTab } from "@/client/bookmarks/address";
import { useMoveChatStarsToBookmarks } from "@/client/bookmarks/chat-stars";
import { BookmarkAllTabs } from "./bookmark-all-tabs";
import { tabTitle, useTabNames } from "./tab-title";
import { editField } from "./omnibar-field";
import { BrowserTabs, type BrowserTabsHandle } from "./browser-tabs";
import { chatListOptions, chromeOfChats } from "./chat-list-query";
import { type WindowContextValue as Screens } from "./context";
import {
  chatOfTab,
  agentCloseKeeps,
  draftOfTab,
  blankProjectPageGroup,
  isBlankNewTab,
  isChatTab,
  isHomeTab,
  isSplit,
  isNewChatTab,
  groupLayoutOf,
  newTabHrefIn,
  isTabNamed,
  projectsGroupIn,
  reopenedTab,
  selectedTabIn,
  sideIndexOf,
  tabShowing,
  tabsIn,
} from "./tab-model";
import { closedTabsOf } from "./closed-entry";
import { PINNED_GROUP_CLOSE_MS, pinnedGroupCloses } from "./pinned-group-close";
import { setBuiltInPageGroupOpener } from "./built-in-pages";
import { pickAskOf } from "./open-ask";
import {
  sidebarRowOrderAtom,
  tabAtChord,
  sidebarPeekAtom,
  useHeldChordHints,
} from "./held-chord-hints";
import { PlanSignInsWindow } from "./plan-sign-in";
import { useSiteSignInsEnd } from "./site-sign-in";
import { useSignInLanding } from "./use-sign-in-landing";
import { WindowFileInfo } from "./file-info";
import { WindowLook } from "./look-panel";
import { ProjectDialog } from "./project-dialog";
import { screenActionOf, useRecordScreen } from "./screen-action";
import { layoutReadOf } from "./group-awareness";
import { contextReaders } from "./send-context";
import { type WindowShell as Shell, ShellContext } from "./shell-context";
import { composerBeside, useStagedAskActions } from "./staged-asks";
import { pageStageAtom, tabSurfaceAtom } from "./tab-surface";
import { useDrafts } from "./use-drafts";
import { useOpeners } from "./use-openers";
import { CommandMenu } from "./command-menu";
import { useHoverPictures } from "./use-hover-pictures";
import { usePageThumbnailHousekeeping } from "./use-page-thumbnail-housekeeping";
import { useWindowSteps } from "./use-tab-steps";
import { useSetChatProject } from "./use-set-chat-project";
import { useWindowCommands } from "./use-window-commands";
import { useWindowDropFallback } from "./use-window-drop-fallback";
import { WindowFrame } from "./window-frame";
import { UpgradeIntro } from "@/client/components/upgrade-intro/upgrade-intro";
import { groupTitleOf, useGroupLeadUpkeep } from "./group-leads";
import { GroupSidebar, sidebarBounds } from "./group-sidebar";
import {
  KeepUnpinnedWells,
  projectWellsAtom,
  SeedProjectWells,
  sidebarRows,
  unpinnedWellsAtom,
} from "./project-wells";
import { projectWellCommand } from "@/shared/project-wells";
import { WindowCorner } from "./inbox-toggle";
import { SidebarHiddenHint } from "./sidebar-hidden-hint";
import { UpdateCheckToast } from "./update-check-toast";
import { isGroupScreenHref } from "./group-screen";
import { useCloseStrandedHostedPages } from "./hosted-page";
import { DragLayer } from "./drag/drag-layer";
import { useDragSystem } from "./drag/use-drag-system";
import { useGroupTabMoves } from "./tab-drag";
import {
  groupAlong,
  isWorthKeeping,
  startTabGroupsFromZero,
  useOpenGroups,
  useTabGroupActions,
  useTabGroupUpkeep,
} from "./tab-groups";
import { windowTabGroupsAtom } from "./open-groups";
import { useOpenRecentChats } from "./recent-chat-groups";
import {
  sidebarOpenAtom,
  sidebarWidthAtom,
  sidePanelWidthAtom,
} from "@/client/atoms/tab-groups";
import { StudioSidebarRail } from "@/client/components/studio-sidebar-rail";
import {
  groupHref,
  chatOfHref,
  matchScreen,
  newChatHref,
  SCREEN_ROUTES,
} from "./window-href";
import { newScreenId, useWindowTabs, windowTabsAtom } from "./window-tabs";
import { windowTabsOfFileGroup } from "./other-computers";
import { stripKeyOf } from "./pane-tabs";
import { flashStripTab, flashStripTabOnceDrawn } from "./tab-strip";
import { receiveTab } from "./move-tab";
import { useBootMarks } from "./boot-marks";
import {
  setStudioDriveCloseGroups,
  setStudioDriveOpenPage,
} from "@/client/lib/studio-drive";
import {
  SidePanelFloat,
  SidePanelRail,
  sidePanelRoomOf,
  sidesFitBesidePanel,
  splitOpensBesidePanel,
} from "./side-panel";
import { showChatsInPanel } from "./chats-ask";
import {
  sidePanelRoomChangedAtom,
  sidesFitAtom,
  sidesResizingAtom,
  takePanelPickAcross,
  useChatsAsks,
  useSidePanel,
  useSidePanelUpkeep,
} from "./side-panel-state";

// Resolve the computer file channel once at boot so file URLs derive locally
// from a host path; not awaited, so it never holds up the first render.
void resolveComputerFileBase();

/**
 * The app window: its tabs across the bar, each a router of its own kept
 * mounted and live behind the one on screen, and around them what the window
 * keeps once whatever tab is up: the rail, the drafts, the window's browser,
 * and its chords.
 *
 * A first launch has no workspace until setup's first step places one, so
 * the window draws setup alone, and loads again once the workspace runs.
 */
export function AppWindow() {
  return window.api.initialSetupState?.facts.hasWorkspace === false ? (
    <SetupWindow />
  ) : (
    <WorkspaceWindow />
  );
}

/**
 * The sidebar's rail, as wide as the window's card leaves it room for
 * (`sidebarBounds`), read here so the card's width changing as the side
 * panel slides draws only the rail.
 */
function SidebarRail(
  props: Omit<ComponentProps<typeof StudioSidebarRail>, "bounds">,
) {
  const rowWidth = useAtomValue(rowWidthAtom);
  const sidebarWidth = useAtomValue(sidebarWidthAtom);
  return (
    <StudioSidebarRail
      bounds={sidebarBounds(
        rowWidth + (props.isOpen && !props.isPeeking ? sidebarWidth : 0),
      )}
      {...props}
    />
  );
}

/**
 * The window's shell above the developer band, whose debug pages open as a
 * built-in page does: the group's debug tab brought up, or a new one.
 */
function WindowContent(props: ComponentProps<typeof WindowShell>) {
  return (
    <WithDeveloperStrip
      onOpenDebugPages={() => {
        openBuiltInPage(SCREEN_ROUTES.debug);
      }}
    >
      <WindowShell {...props} />
    </WithDeveloperStrip>
  );
}

/** The window before the workspace has a folder: setup over the window's own ground. */
function SetupWindow() {
  return (
    <QueryClientProvider client={sharedQueryClient}>
      <ThemeProvider>
        {/* oxlint-disable-next-line studio/one-tooltip-provider */}
        <TooltipProvider>
          <IconContext.Provider value={ICON_CONTEXT_VALUE}>
            <WindowZoomRoot>
              <WithDeveloperStrip>
                <ChromeInsetProvider top={TOOLBAR_HEIGHT}>
                  <div className="relative h-full bg-ground">
                    <SetupHost />
                  </div>
                </ChromeInsetProvider>
              </WithDeveloperStrip>
            </WindowZoomRoot>
          </IconContext.Provider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

function WorkspaceWindow() {
  useBootMarks();
  // Before the tabs are read, so a window that has kept no tab groups opens
  // on none of what an earlier build left in them.
  const store = useStore();
  useState(() => {
    startTabGroupsFromZero(store);
  });
  const model = useAtomValue(appTabsAtom);
  const routers = useTabRouters(model.tabs);
  const activeRouter = getTabRouter(model.selectedId);
  return (
    <QueryClientProvider client={sharedQueryClient}>
      <ThemeProvider>
        {/* The window's one TooltipProvider for its own chrome; each tab's
          root route keeps its own for what the tab draws. */}
        {/* oxlint-disable-next-line studio/one-tooltip-provider */}
        <TooltipProvider>
          <CatchBoundary
            errorComponent={AppErrorFallback}
            getResetKey={() => "window"}
            onCatch={captureComponentError}
          >
            <IconContext.Provider value={ICON_CONTEXT_VALUE}>
              <WindowZoomRoot>
                {activeRouter ? (
                  <RouterContextProvider router={activeRouter}>
                    <WindowContent routers={routers} tabs={model.tabs} />
                  </RouterContextProvider>
                ) : null}
              </WindowZoomRoot>
            </IconContext.Provider>
          </CatchBoundary>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

/**
 * One of the window's tabs: kept mounted and live behind the one on screen,
 * hidden rather than taken down, so a tab come back to is as it was. Its
 * router's every step is written back to the tab, with the whole history,
 * so the tab comes back after a launch where it stood.
 */
function AppTabView({
  isActive,
  router,
  tab,
}: {
  isActive: boolean;
  router: TabRouter;
  tab: Tab;
}) {
  const setModel = useSetAtom(appTabsAtom);
  // The keyboard goes to the screen's home as the tab comes up, the one the
  // tab was last worked from, unless it is somewhere on screen by then (the
  // tab strip's own arrows, a field a command opened).
  const arrivesWithFocus = Boolean(tab.arrivingView?.focus);
  useEffect(() => {
    if (!isActive || arrivesWithFocus) {
      return;
    }
    const restore = () => {
      if (isKeyboardNowhere()) {
        focusScreenHome({ leaving: false });
      }
    };
    // A page is drawn outside every tab, and the one the tab going away
    // showed holds the keyboard until its slot lets it go and the pool hands
    // the keyboard back, which is after this commit: the keyboard is read
    // once that has settled.
    if (document.activeElement?.tagName !== "WEBVIEW") {
      restore();
      return;
    }
    const frame = requestAnimationFrame(restore);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [arrivesWithFocus, isActive]);
  useEffect(() => {
    const unsubscribe = router.subscribe("onResolved", () => {
      setModel(
        appTabCommand("setTabPathname", {
          history: getRouterHistory(router),
          id: tab.id,
          pathname: router.state.location.href,
        }),
      );
    });
    return () => {
      unsubscribe();
    };
  }, [router, setModel, tab.id]);
  // Arriving from another window: its keyboard and scrolling go back as what
  // they stood on comes in, and only then is the tab drawn as it was.
  const arrivingView = tab.arrivingView;
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    return root ? keepEntryScrolls(router, root) : undefined;
  }, [router]);
  useEffect(() => {
    const root = rootRef.current;
    if (!arrivingView || !root) {
      return;
    }
    return restoreTabView(root, arrivingView, () => {
      setModel(appTabCommand("hasArrived", { id: tab.id }));
    });
  }, [arrivingView, setModel, tab.id]);
  return (
    <div
      ref={rootRef}
      data-app-tab-view={tab.id}
      className={cn(
        "absolute inset-0 flex",
        // Transparent as well as invisible, so a layer the compositor
        // promoted in a tab behind cannot stay painted over the one up.
        isActive ? "visible" : "invisible opacity-0",
      )}
      {...(isActive ? { "data-app-tab-active": "" } : {})}
    >
      <PortalContainerProvider>
        {/* The width a screen gets, for `@container/app-content` variants;
          inside the portal provider, never above its target. */}
        <div className="peer @container/app-content flex min-h-0 min-w-0 flex-1">
          <TabIdProvider id={tab.id}>
            <ActiveTabProvider isActive={isActive}>
              <ToolbarTooltipProvider>
                <RouterProvider router={router} />
              </ToolbarTooltipProvider>
            </ActiveTabProvider>
          </TabIdProvider>
        </div>
        {/* While the tab draws nothing (its route's code still loading, for
          seconds on a dev launch), its top drags the window, where the
          screen's own tab strip will. It retires in the commit that draws
          the screen, so it never covers the screen's controls. */}
        {isActive && (
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 hidden h-10 [-webkit-app-region:drag] peer-empty:block"
          />
        )}
      </PortalContainerProvider>
    </div>
  );
}

/**
 * The caret into the address field of the tab up on the side with the
 * keyboard, with what is in it selected: a chat's comes up for it, and a new
 * tab, which has none, takes it in its own box.
 */
function focusField() {
  const side = keyboardSide();
  const field = (side ?? document).querySelector<HTMLInputElement>(
    "[data-app-tab-active] [data-tab-location] input",
  );
  if (field) {
    editField(field);
    field.select();
  } else if (!showScreenFieldWithKeyboard() && side) {
    focusHomeIn(side);
  }
}

/**
 * The chats' titles and rail marks, read from the chat list. A hook of its
 * own so the maps stay the same while the list does, which every tab's title
 * in the strip is drawn from. `isRead` is false until the list has been read.
 */
function useChatChrome() {
  const chrome = useQuery({
    ...chatListOptions(),
    select: chromeOfChats,
  }).data;
  return {
    chatMarks: new Map(chrome?.marks),
    chatTitles: new Map<ChatId, string>(chrome?.titles),
    isRead: chrome !== undefined,
    marks: chrome?.marks ?? [],
  };
}

/**
 * The drafts worth coming back to, for the inbox. Only a draft holding
 * something is a draft to come back to; one being written with nothing in it
 * yet is its window's alone, one being sent is already its chat, and one just
 * discarded is gone unless its Undo brings it back. A reply waiting in a
 * chat's box belongs to that chat and is read there rather than listed here,
 * until the chat is deleted: then it is listed, so its words can be sent as a
 * chat of their own. One a tab in any window is writing is that tab's, so it
 * is not listed either: the one each tab's address names, and the one this
 * window's box for it writes into, every window's group tabs being one record.
 *
 * A hook, so the React Compiler keeps the list until one of these changes:
 * worked out among the window's later hooks, it would be new on every render,
 * and with it the shell every screen reads.
 */
function useListedDrafts({
  chatTitles,
  discardingIds,
  drafts,
  isRead,
  startingIds,
  tabs,
}: {
  chatTitles: Map<ChatId, string>;
  discardingIds: ReadonlySet<string>;
  drafts: Draft[];
  isRead: boolean;
  startingIds: ReadonlySet<string>;
  tabs: readonly WindowTab[];
}) {
  const newChatBoxes = useAtomValue(newChatBoxesAtom);
  const inTabs = new Set(
    tabs.flatMap((tab) => [
      draftOfTab(tab),
      newChatBoxes[tab.id]?.draftId ?? undefined,
    ]),
  );
  return drafts.filter(
    (draft) =>
      !isOnItsWay(draft) &&
      (draft.chatId === undefined ||
        (isRead && !chatTitles.has(draft.chatId))) &&
      holdsSomething(draft) &&
      !inTabs.has(draft.id) &&
      !startingIds.has(draft.id) &&
      !discardingIds.has(draft.id),
  );
}

function WindowShell({
  routers,
  tabs,
}: {
  routers: ReadonlyMap<string, TabRouter>;
  tabs: Tab[];
}) {
  const store = useStore();
  const appTabs = useAppTabs();
  const groups = useTabGroupActions();
  const groupTabMoves = useGroupTabMoves();
  const groupList = useOpenGroups();
  useHeldChordHints();
  useMoveChatStarsToBookmarks();
  const [isSidebarOpen, setSidebarOpen] = useAtom(sidebarOpenAtom);
  // Holding the group modifier slides a closed sidebar out over the content
  // for its numbers, and letting go puts it back, leaving it closed.
  const isPeekHeld = useAtomValue(sidebarPeekAtom);
  const sidebarWidth = useAtomValue(sidebarWidthAtom);
  const sidePanelWidth = useAtomValue(sidePanelWidthAtom);
  const groupUp = useRouterState({
    select: (routerState) => groupOfHref(routerState.location.href),
  });
  const appTabHref = useRouterState({
    select: (routerState) => routerState.location.href,
  });
  useTabGroupUpkeep(appTabHref, groupList.open);
  const sidePanel = useSidePanel(groupUp);
  useSidePanelUpkeep(groupUp);
  useChatsAsks(groupUp);
  useGroupLeadUpkeep(
    groupUp,
    groupList.open.map((entry) => entry.group),
  );
  useCloseStrandedHostedPages();
  /** A close onto the window's closed list, as `close` puts it on an empty one; a close that keeps nothing puts nothing there. */
  const listClosed = (close: (closed: TabsModel) => TabsModel) => {
    const { recentlyClosed: added } = close(emptyTabsModel());
    if (added.length > 0) {
      store.set(
        appTabsAtom,
        appTabCommand("closedChanged", { added, forgotten: [] }),
      );
    }
  };
  /** Where a group is listed in this window's sidebar, for a closed entry to list it there again. */
  const listedPlaceOf = (group: string) =>
    sidebarPlaceOf(store.get(windowTabGroupsAtom) ?? [], group);
  /**
   * A group onto the window's closed list whole, as it stands now, so
   * Shift+Cmd+T brings it back as it was, where `keeps` says so of its tabs
   * as they are kept; a group of only blank new tabs leaves nothing to bring
   * back. Answers the entry it made.
   */
  const listClosedGroup = (
    group: string,
    keeps: (kept: WindowTab[]) => boolean,
  ): TabId | undefined => {
    const state = store.get(windowTabsAtom);
    const kept = keptOf(tabsIn(state, group), closingAsWritten);
    if (kept.length === 0 || !keeps(kept)) {
      return undefined;
    }
    const id = freshTabId();
    const own = state.groups?.[group];
    listClosed((current) =>
      withGroupClosed(current, groupLayoutOf(state, group), kept, {
        id,
        name: own?.name,
        pathname: groupHref(group),
        ...(own?.pinned === true ? { pinned: true } : {}),
        project: groupList.open.find((entry) => entry.group === group)?.project,
        sidebarPlace: listedPlaceOf(group),
      }),
    );
    return id;
  };
  // Closing a group stops none of its chats here: the person's close has
  // stopped them once asked (`askToCloseGroups`), and an agent's leaves them
  // working. With `keep`, the group a row's menu asked from, which the
  // window moves to. Answers the entries it put on the closed list.
  const closeGroups = (
    closed: readonly string[],
    keep?: string,
    { byAgent = false }: { byAgent?: boolean } = {},
  ): TabId[] => {
    // An agent's close of a group of only agents' own tabs
    // (`agentCloseKeeps`) the person has not pinned leaves nothing to bring
    // back.
    const entries = closed.flatMap(
      (group) =>
        listClosedGroup(group, (kept) => {
          const isPinned =
            store.get(windowTabsAtom).groups?.[group]?.pinned === true;
          return !byAgent || isPinned || agentCloseKeeps(kept, wasPagePressed);
        }) ?? [],
    );
    if (keep === undefined) {
      for (const group of closed) {
        groups.close(group, groupList.open);
      }
    } else {
      groups.closeAll(closed, keep);
    }
    return entries;
  };
  // The window shows one group at a time, in one tab: tabs restored from
  // the strip a build before this one kept fold into the one up.
  const foldRestoredTabs = useEffectEvent(() => {
    const { selectedId, tabs: restored } = appTabs.model;
    if (selectedId && restored.length > 1) {
      appTabs.closeOthers(selectedId);
    }
  });
  // Once, as the window opens.
  useEffect(() => {
    foldRestoredTabs();
  }, []);
  const waitingTabs = useRestoredTabsWaiting(tabs, appTabs.model.selectedId);
  useRefreshSkillsOnChange();
  useRefreshProjectsOnChange();
  useRefetchOnWindowSwitch();
  useEffect(() => installKeyboardHome(), []);
  useEffect(() => installTypeToCompose(), []);
  useEffect(() => installUndoKey(), []);
  useEffect(() => {
    // A turn later, so the Toaster has subscribed before its toast goes up.
    const timer = setTimeout(restoreUnsentFeedback, 0);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  // Where the tab up stands, read off its own router, which the context above
  // is: the rail lights its place and the group on screen follows it. Each
  // part is read on its own, so a step that changes none of them (a file
  // selected in a folder) does not draw the window again; what needs the
  // whole address reads it from the router when it is asked.
  const upRouter = useRouter();
  const place = useRouterState({
    select: (routerState) => placeOfHref(routerState.location.href),
  });
  const chatUp = useRouterState({
    select: (routerState) => chatOfHref(routerState.location.href),
  });
  // The address the screen record names a screen by. A folder or a file is
  // recorded from what its tab shows, and a selection there writes the address.
  const screenHref = useRouterState({
    select: (routerState) =>
      matchScreen(routerState.location.href).kind === "computer"
        ? undefined
        : routerState.location.href,
  });
  const hrefNow = () => upRouter.state.location.href;
  const ensure = useQuery(
    rpcClient.workspace.window.ensure.queryOptions({
      // What the window opens on is made once, and the folders it reaches
      // stay put for as long as it is open.
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const opened = ensure.data;
  // Undefined until the list has been read.
  const chatChrome = useChatChrome();
  const { chatTitles } = chatChrome;
  const [
    defaultModelURI,
    setDefaultModelURI,
    saveDefaultModelURI,
    defaultModelChoice,
    setDefaultModelChoice,
  ] = useDefaultModelURI();
  const drafts = useAtomValue(draftsAtom);
  const draftsLoaded = useAtomValue(draftsLoadedAtom);
  const updateDraft = useSetAtom(updateDraftAtom);
  const removeDraft = useSetAtom(removeDraftAtom);
  // The card the tabs are drawn in, measured in layout px (`rowWidthAtom`).
  const [rowElement, setRowElement] = useState<HTMLDivElement | null>(null);
  const setRowWidth = useSetAtom(rowWidthAtom);
  useEffect(() => {
    if (!rowElement) {
      return;
    }
    // Where the card stands, kept for the next launch to draw the window in
    // its shape before this page loads (`launch-page.ts`).
    let written = "";
    const measure = () => {
      setRowWidth(rowElement.offsetWidth);
      const box = rowElement.getBoundingClientRect();
      const kept = {
        left: Math.round(box.left),
        right: Math.max(0, Math.round(window.innerWidth - box.right)),
      };
      if (JSON.stringify(kept) !== written) {
        written = JSON.stringify(kept);
        writeKept("window", CARD_INSETS_KEY, kept);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(rowElement);
    return () => {
      observer.disconnect();
    };
  }, [rowElement, setRowWidth]);
  const [browser, setBrowser] = useState<BrowserTabsHandle | null>(null);
  const windowTabs = useWindowTabs();
  // The side panel steps out of the way in a window too narrow for it beside
  // the group, and comes back as the window widens again. What moves the
  // group's room from outside it decides: a resize, a zoom, or the sidebar
  // opening or closing, and a resize or the sidebar only when it crosses the
  // line, so nudging the window in a narrow one leaves the panel be. A
  // second side opening or closing in the group up decides as the sidebar
  // does, so a chat opened beside a page takes the panel's room as it opens.
  // While the gutter between sides is dragged nothing decides, and the
  // drag's end decides as the sidebar does. Under
  // the line, sides too wide to fit beside the panel at all put it away
  // whatever caused it, even one the person showed. A split opening in the
  // group up puts its panel away for good where each side would get less
  // than a group of one side keeps beside it, unless the split is a pick
  // from the panel itself. The room is all the
  // window has past the sidebar, in the app's own px, counted from the
  // sidebar's width rather than measured, so neither its slide nor the
  // panel's moves it, and the panel coming or going never changes the room
  // that decides it.
  const sidePanelRoomChanged = useSetAtom(sidePanelRoomChangedAtom);
  const setSidesFit = useSetAtom(sidesFitAtom);
  const zoom = useAtomValue(zoomAtom);
  const groupUpSides =
    groupUp === undefined ? 1 : windowTabs.layoutOf(groupUp).sides.length;
  // The room as last read, by a resize or as the layout settled.
  const sidePanelRoomRead = useRef<boolean>(undefined);
  const readSidePanelRoom = useEffectEvent(() => {
    if (!rowElement) {
      return undefined;
    }
    const style = getComputedStyle(rowElement);
    const room =
      window.innerWidth / zoom -
      (isSidebarOpen ? sidebarWidth : 0) -
      Number.parseFloat(style.marginLeft) -
      Number.parseFloat(style.marginRight);
    return {
      fits: sidesFitBesidePanel(room, sidePanelWidth, groupUpSides),
      hasRoom: sidePanelRoomOf(room, sidePanelWidth, groupUpSides),
      opensSplit: splitOpensBesidePanel(room, sidePanelWidth),
    };
  });
  const isSidesResizing = useAtomValue(sidesResizingAtom);
  const decideSidePanelRoom = useEffectEvent((isCrossing: boolean) => {
    const read = readSidePanelRoom();
    if (read === undefined || isSidesResizing) {
      return;
    }
    setSidesFit(read.fits);
    if (
      !isCrossing ||
      !read.fits ||
      read.hasRoom !== sidePanelRoomRead.current
    ) {
      sidePanelRoomChanged(read.hasRoom);
    }
    sidePanelRoomRead.current = read.hasRoom;
  });
  // As the window opens and as the app zooms, the room decides outright.
  useEffect(() => {
    decideSidePanelRoom(false);
  }, [rowElement, zoom]);
  useEffect(() => {
    const resized = () => {
      decideSidePanelRoom(true);
    };
    window.addEventListener("resize", resized);
    return () => {
      window.removeEventListener("resize", resized);
    };
  }, []);
  const sidebarWasOpen = useRef(isSidebarOpen);
  useEffect(() => {
    if (sidebarWasOpen.current !== isSidebarOpen) {
      sidebarWasOpen.current = isSidebarOpen;
      decideSidePanelRoom(true);
    }
  }, [isSidebarOpen]);
  const putAwayForSplit = useEffectEvent((group: string) => {
    const read = readSidePanelRoom();
    if (
      read !== undefined &&
      !read.opensSplit &&
      windowTabs.groupOwn[group]?.sidePanel === true
    ) {
      windowTabs.setGroupOwn(group, { sidePanel: undefined });
    }
  });
  const sidesWere = useRef({ group: groupUp, sides: groupUpSides });
  useEffect(() => {
    const before = sidesWere.current;
    sidesWere.current = { group: groupUp, sides: groupUpSides };
    if (groupUp !== undefined && before.group === groupUp) {
      const isPanelPick = takePanelPickAcross(groupUp);
      if (before.sides === 1 && groupUpSides === 2 && !isPanelPick) {
        putAwayForSplit(groupUp);
      }
    }
    if (before.sides !== groupUpSides) {
      decideSidePanelRoom(true);
    }
  }, [groupUp, groupUpSides]);
  const wasSidesResizing = useRef(isSidesResizing);
  useEffect(() => {
    if (wasSidesResizing.current && !isSidesResizing) {
      decideSidePanelRoom(true);
    }
    wasSidesResizing.current = isSidesResizing;
  }, [isSidesResizing]);
  // Anything else that moves the line is read without acting on it, so the
  // next resize acts only where it crosses; whether the sides fit holds at
  // once.
  useEffect(() => {
    const read = readSidePanelRoom();
    sidePanelRoomRead.current = read?.hasRoom;
    if (read) {
      setSidesFit(read.fits);
    }
  }, [rowElement, setSidesFit, sidePanelWidth, sidebarWidth]);
  // Every screen a group's tab stands on is walked by a router of its own.
  useGroupTabRouters(windowTabs.allTabs, windowTabs.screenMoved);

  // A draft with no words is not kept, so one left over from a launch goes.
  // Once, over what was restored, once main has read the drafts: before
  // then every draft looks gone.
  const isSwept = useRef(false);
  const sweepRestored = useEffectEvent(() => {
    // A reply waiting in a chat's box is kept by the chat, not by a window
    // of its own, so nothing here takes one away.
    const isKept = (draft: Draft) =>
      draft.chatId !== undefined || isWorthKeeping(draft);
    // A draft's folder goes with it, and what was pasted into it. Once a launch,
    // since a window opening later finds another's new chat box as empty as these.
    void rpcClient.window.takeLaunchSweep.call().then((isFirstUp) => {
      if (isFirstUp) {
        for (const draft of drafts) {
          if (!isKept(draft)) {
            void removeDraft(draft.id);
          }
        }
      }
    });
  });
  useEffect(() => {
    if (draftsLoaded && !isSwept.current) {
      isSwept.current = true;
      sweepRestored();
    }
  }, [draftsLoaded]);

  // Where the tab up wants the window's page drawn. The browser's own face
  // lives in one element for the window's whole life, handed from tab to tab,
  // so a page and its edit session never remount as tabs are switched.
  const surfaces = useAtomValue(tabSurfaceAtom);
  const pageSlot = surfaces[appTabs.model.selectedId ?? ""]?.slot ?? null;
  const stage = useAtomValue(pageStageAtom);
  const holderRef = useRef<HTMLDivElement>(null);
  const pageHost = pageSlot?.host ?? null;
  useLayoutEffect(() => {
    const host = pageHost ?? holderRef.current;
    if (host && stage.parentElement !== host) {
      host.append(stage);
    }
  }, [pageHost, stage]);

  const names = useTabNames(chatTitles);
  useEffect(() => {
    describeTabs((tab) => tabTitle(tab, names));
  });
  // The window is called what its tab group's row is, which is how Mission
  // Control, the Window menu and Move to Window tell windows apart.
  const windowTitle =
    (groupUp === undefined
      ? undefined
      : groupTitleOf(
          windowTabs.layoutOf(groupUp),
          windowTabs.groupOwn[groupUp]?.lead,
          names,
        )) ?? APP_NAME;
  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);
  const { openAll, openNamedPath, openPage, openScreen } = useOpeners({
    appTabs,
    browser,
    closedEntryOf: (kind, id) =>
      store.get(appTabsAtom).recentlyClosed.find((entry) => {
        const closedTabs = closedTabsOf(entry);
        return closedTabs.some((each) =>
          kind === "group" ? each.group === id : isTabNamed(each, id),
        );
      })?.id,
    groupTabs: (ids) => {
      const onScreen = groups.groupUp();
      const made = groups.make({
        fill: (group) => {
          for (const id of ids) {
            groups.moveTab(id, group, undefined, { keepsPinned: true });
          }
        },
        isShownHere: false,
      });
      groups.place(made, {});
      // The person's screen goes where its tabs went when none stayed.
      if (onScreen !== undefined && !groups.hasTabs(onScreen)) {
        groups.show(made);
      }
      return made;
    },
    moveTabs: (ids, group, placing) => {
      groups.moveTabs(ids, group, placing);
    },
    isOpen: opened !== undefined,
    names,
    newGroup: (fill, options) => groups.make({ fill, ...options }),
    newWindow: (moving) => groups.openWindowFor(moving, groupList.open),
    openChat: (chat) => {
      groups.openChat(chat, { returns: "untilUnrelated" });
    },
    reopenClosed: (entry) => {
      reopenClosed(TabIdSchema.parse(entry));
    },
    showGroup: (group, { newWindow = false } = {}) => {
      if (newWindow) {
        groups.moveToNewWindow(group, groupList.open);
      } else {
        groups.show(group);
      }
    },
    windowTabs,
  });
  // A driving script opens its pages the way an address typed here would,
  // and closes groups the way a row's menu does.
  useEffect(() => {
    setStudioDriveOpenPage((url) => {
      openPage(url);
    });
    setStudioDriveCloseGroups(groups.closeAll);
    return () => {
      setStudioDriveOpenPage(undefined);
      setStudioDriveCloseGroups(undefined);
    };
  });
  // Show in Files, from anywhere in the window, opens Files beside the tab
  // up in the group on screen, read at the moment it is asked, as a click in
  // a chat opens what it names; with no group up, as a tab of its own.
  useLayoutEffect(() => {
    setFilesTabOpener((href) => {
      const from = windowTabs.active;
      openScreen(
        href,
        from?.group === undefined
          ? { gesture: "newTab" }
          : { from: { kind: "besideTab", tab: from.id } },
      );
    });
  });

  // What a new tab shows, asked for as the window comes up rather than as the
  // tab mounts, so the page lays out from the cache instead of growing a
  // section at a time as each answer lands. The free trial's offer is the Add a provider sheet's one remote
  // answer, so it is in the cache before the sheet opens. A first launch's
  // window has no workspace to ask until setup places it, and loads again
  // once it does.
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!opened || window.api.initialSetupState?.facts.hasWorkspace === false) {
      return;
    }
    void queryClient.prefetchQuery(
      rpcClient.workspace.computer.places.queryOptions(),
    );
    void queryClient.prefetchQuery(storageLocationQueryOptions());
    void queryClient.prefetchQuery(rpcClient.billing.offer.queryOptions());
  }, [opened, queryClient]);
  // The computer's places are read again when a folder disks and cloud
  // folders are mounted in changes, which main says, and when the window
  // comes forward, for what no watch reports (Windows' drives, a known folder
  // made). A screen mounting as its group comes up reads them from the cache
  // rather than asking main to list the mounts again.
  useEffect(() => {
    const places = rpcClient.workspace.computer.places.key();
    queryClient.setQueryDefaults(places, {
      staleTime: Number.POSITIVE_INFINITY,
    });
    const readAgain = () => {
      void queryClient.invalidateQueries({ queryKey: places });
    };
    window.addEventListener("focus", readAgain);
    const controller = new AbortController();
    void keepListening({
      onEach: readAgain,
      signal: controller.signal,
      start: (signal) =>
        rpcClient.workspace.computer.live.volumes.call(undefined, { signal }),
    });
    return () => {
      window.removeEventListener("focus", readAgain);
      controller.abort();
    };
  }, [queryClient]);

  /**
   * A new chat's tab as it closes, at the address of the draft words typed
   * a moment before make, so it can be reopened with them as one closed a
   * moment later can. A draft emptied of everything is thrown away here
   * rather than left for the next launch's sweep (`closingNewChat`).
   */
  const closingAsWritten = (tab: undefined | WindowTab) => {
    const made = tab && settleMadeDraft(store, tab.id);
    // Before main has read the drafts, every draft looks gone.
    if (tab?.kind !== "screen" || !store.get(draftsLoadedAtom)) {
      return tab;
    }
    const closing = closingNewChat(
      { boxes: store.get(newChatBoxesAtom), drafts: store.get(draftsAtom) },
      { href: tab.href, made, tabId: tab.id },
    );
    if (closing.emptied !== undefined) {
      void removeDraft(closing.emptied);
    }
    return closing.href === tab.href ? tab : { ...tab, href: closing.href };
  };
  // A group's tab closed goes on the window's closed list, with the window's
  // own tabs, so Shift+Cmd+T brings it back; an agent's close of its own
  // scratch tab leaves it off (`agentCloseKeeps`).
  const requestClose = (
    id: string,
    {
      byAgent = false,
      up,
    }: {
      byAgent?: boolean;
      /** The tab that comes up in its place, where a step back named it. */
      up?: string;
    } = {},
  ) => {
    const tab = windowTabs.allTabs.find((each) => each.id === id);
    const closedAs = closingAsWritten(tab);
    // A group's last tab closes the group, but an agent's close never ends
    // one the person pinned, which gets a new tab.
    const isKept = byAgent && tab !== undefined && groups.keepPinned(tab);
    if (
      !isKept &&
      tab?.group !== undefined &&
      groupList.open.some((entry) => entry.group === tab.group) &&
      windowTabs.allTabs.every(
        (each) => each.group !== tab.group || each.id === id,
      )
    ) {
      closeGroups([tab.group], undefined, { byAgent });
      return;
    }
    if (
      tab?.group !== undefined &&
      closedAs &&
      (!byAgent || agentCloseKeeps([closedAs], wasPagePressed))
    ) {
      const { group } = tab;
      listClosed((current) =>
        withTabClosed(current, windowTabs.layoutOf(group), closedAs, {
          id: freshTabId(),
          pathname: groupHref(group),
          sidebarPlace: listedPlaceOf(group),
        }),
      );
    }
    windowTabs.close(id, up === undefined ? {} : { up });
  };
  /**
   * The whole side a tab stands on closed, onto the window's closed list as
   * one entry that brings the side back; a group of one side closes whole.
   */
  const closeSideOf = (id: string) => {
    const tab = windowTabs.allTabs.find((each) => each.id === id);
    if (tab?.group === undefined) {
      return;
    }
    const { group } = tab;
    const layout = windowTabs.layoutOf(group);
    const side = sideIndexOf(layout, id);
    if (side === undefined || layout.sides.length < 2) {
      closeGroups([group]);
      return;
    }
    const kept = keptOf(layout.sides[side]?.tabs ?? [], closingAsWritten);
    listClosed((current) =>
      withSideClosed(current, layout, side, kept, {
        id: freshTabId(),
        pathname: groupHref(group),
        sidebarPlace: listedPlaceOf(group),
      }),
    );
    windowTabs.closeSide(group, side);
  };
  // The person's closes ask first when they stop a chat at work or waiting
  // (`useStopBeforeClosing`); an agent's own closes ask no one. A close runs
  // once answered, so it reaches the closers as they stand then.
  const stopping = useStopBeforeClosing();
  // A page's dismissed agent chip comes back with the next turn there.
  useForgetDismissedChips();
  const closers = useSteadyCallbacks({
    closeGroups,
    closeSideOf,
    requestClose,
  });
  const tabsOfGroups = (closing: readonly string[]) =>
    windowTabs.allTabs.filter(
      (tab) => tab.group !== undefined && closing.includes(tab.group),
    );
  const askToCloseGroups = (
    closing: string[],
    keep?: string,
    chord?: CloseChord,
  ) => {
    stopping.ask(
      tabsOfGroups(closing),
      "group",
      () => {
        closers.closeGroups(closing, keep);
      },
      undefined,
      chord,
    );
  };
  const askToCloseTab = (
    id: string,
    { chord, ...options }: { chord?: CloseChord; up?: string } = {},
  ) => {
    stopping.ask(
      windowTabs.allTabs.filter((tab) => tab.id === id),
      "tab",
      () => {
        closers.requestClose(id, options);
      },
      undefined,
      chord,
    );
  };
  // What the window's arrows and chords walk: the tab up's history.
  const windowSteps = useWindowSteps({ closeTab: askToCloseTab });
  const askToCloseSide = (id: string, chord?: CloseChord) => {
    const group = windowTabs.allTabs.find((tab) => tab.id === id)?.group;
    const layout = group === undefined ? undefined : windowTabs.layoutOf(group);
    const side = layout && sideIndexOf(layout, id);
    const sideTabs =
      layout && side !== undefined && layout.sides.length > 1
        ? (layout.sides[side]?.tabs ?? [])
        : tabsOfGroups(group === undefined ? [] : [group]);
    stopping.ask(
      sideTabs,
      "split",
      () => {
        closers.closeSideOf(id);
      },
      undefined,
      chord,
    );
  };
  // Closing the window, which main asks about before it goes: every chat
  // in its tab groups.
  const askToCloseWindow = useEffectEvent(() =>
    stopping.askForWindow(
      tabsOfGroups(groupList.open.map((entry) => entry.group)),
    ),
  );
  useEffect(() => window.api.onCloseAsked?.(askToCloseWindow), []);
  // A tab an extension closed, closed as the person's own close does.
  const closePageAsked = useEffectEvent(
    ({ targetId }: { targetId: string }) => {
      if (windowTabs.allTabs.some((tab) => tab.id === targetId)) {
        askToCloseTab(targetId);
      }
    },
  );
  useEffect(() => {
    const controller = new AbortController();
    void keepListening({
      onEach: closePageAsked,
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.closePage.call(undefined, { signal }),
    });
    return () => {
      controller.abort();
    };
  }, []);
  /**
   * Whether a group gives way to what is picked in it: unpinned, its one
   * tab a new tab nobody wrote in or on the chat list's address, so nothing
   * is lost as the pick takes its place.
   */
  const givesWay = (group: string | undefined): group is string => {
    if (
      group === undefined ||
      !groupList.open.some((entry) => entry.group === group && !entry.pinned)
    ) {
      return false;
    }
    const [only, ...others] = windowTabs.allTabs.filter(
      (tab) => tab.group === group,
    );
    const closedAs = others.length === 0 ? closingAsWritten(only) : undefined;
    return (
      closedAs?.kind === "screen" &&
      (isHomeTab(closedAs) || matchScreen(closedAs.href).kind === "chats")
    );
  };
  /**
   * Brings a tab group up for a pick made in another (`from`): where that
   * one gives way (`givesWay`) and both are this window's, it closes behind
   * the pick, off the list with nothing kept to reopen.
   */
  const showGroup = (group: string, { from }: { from?: string } = {}) => {
    if (
      from !== group &&
      givesWay(from) &&
      groupList.open.some((entry) => entry.group === group)
    ) {
      groups.closeAll([from], group);
    }
    groups.show(group);
  };
  /**
   * One entry of the window's closed list back, by its id: a whole tab group
   * as a group again, its tabs on their sides; a tab into its group, up
   * there, or as a group of its own when its group has closed, listed where
   * its group was (`reopeningOf`). Picked in a group that gives way (`from`,
   * `givesWay`), what comes back takes that group's place in the list.
   */
  const reopenClosed = (id: TabId, { from }: { from?: string } = {}) => {
    const entry = store
      .get(appTabsAtom)
      .recentlyClosed.find((each) => each.id === id);
    if (!entry) {
      return;
    }
    store.set(
      appTabsAtom,
      appTabCommand("closedChanged", { added: [], forgotten: [id] }),
    );
    // A tab id is never opened twice. A page's guest went with it, and
    // comes back when the page shows, at the address it had, the way a
    // launch brings a tab's page back.
    const reopening = reopeningOf(entry, {
      again: (tab) => reopenedTab(tab, newScreenId()),
      isOpen: (group) =>
        groupList.open.some((each) => each.group === group) &&
        windowTabs.allTabs.some((each) => each.group === group),
    });
    if (!reopening) {
      return;
    }
    if (reopening.kind !== "group") {
      if (reopening.kind === "side") {
        windowTabs.reopenSide(reopening.placing);
      } else {
        windowTabs.reopen(reopening.placing.tab, reopening.placing.index);
      }
      showGroup(reopening.group, { from });
      return;
    }
    const leaving = givesWay(from) ? from : undefined;
    const made = groups.make({
      fill: (group) => {
        windowTabs.restoreGroup(
          group,
          reopening.tabs.map((each) => ({ ...each, group })),
          reopening.ups,
        );
        if (reopening.name !== undefined) {
          windowTabs.setGroupOwn(group, { name: reopening.name });
        }
      },
      // A whole group goes back to the project it was in, or the root, and
      // pinned if it was.
      ...(reopening.isWholeGroup
        ? { pinned: entry.pinned === true, project: entry.project ?? null }
        : {}),
      ...(leaving === undefined
        ? reopening.place === undefined
          ? {}
          : { place: reopening.place }
        : { place: { after: leaving }, replace: true }),
    });
    if (leaving !== undefined) {
      groups.closeAll([leaving], made);
    }
  };
  /**
   * A copy of another computer's open tab group as a new group here, up at
   * once: its tabs open as new tabs at the addresses they stood at there, in
   * the group's project, with its name. Unpinned, since it is picked up for
   * now rather than kept.
   */
  const openTabGroupCopy = (file: FileGroup) => {
    groups.make({
      fill: (group) => {
        const copy = windowTabsOfFileGroup(file, {
          group,
          newId: newScreenId,
          now: Date.now(),
        });
        windowTabs.restoreGroup(group, copy.tabs, copy.ups);
        if (file.name !== undefined) {
          windowTabs.setGroupOwn(group, { name: file.name });
        }
      },
      project: file.project ?? null,
    });
  };
  /**
   * What this window closed last back, unless a window or another window's
   * tab closed since, which comes back instead, the way a browser's one
   * chord brings back whatever closed last in the profile.
   */
  const reopenTab = () => {
    const [entry] = store
      .get(appTabsAtom)
      .recentlyClosed.filter((each) => closedTabsOf(each).length > 0);
    void rpcClient.window.reopenClosed
      .call(entry && { after: entry.closedAt ?? 0 })
      .catch(() => false)
      .then((windowCameBack) => {
        if (entry && !windowCameBack) {
          reopenClosed(entry.id);
        }
      });
  };

  usePageThumbnailHousekeeping();
  useHoverPictures();
  useSignInLanding(openScreen);
  useSiteSignInsEnd();

  const projectsQuery = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  );
  const projects = projectsQuery.data ?? [];
  useOpenRecentChats({ projects: projectsQuery.data });
  /**
   * The groups by the sidebar's rows, in its order, as the group chords and
   * the steps to the next and previous group count them: as the sidebar
   * shows them, or as it would while it is put away.
   */
  const rowsHere = () =>
    store.get(sidebarRowOrderAtom) ??
    sidebarRows({
      groupUp,
      open: groupList.open,
      projects,
      projectsGroup: projectsGroupIn(
        { groups: windowTabs.groupOwn },
        store.get(windowTabGroupsAtom) ?? [],
      ),
      shownAt: (group) => windowTabs.groupOwn[group]?.shownAt,
      unpinnedWells: store.get(unpinnedWellsAtom),
      wells: store.get(projectWellsAtom),
    }).order;
  // A refusal is said in the New Project sheet, which stays open for it.
  const createProject = useMutation(
    rpcClient.workspace.projects.create.mutationOptions({
      onSuccess: () => void projectsQuery.refetch(),
    }),
  );
  const checkForUpdates = useMutation(
    rpcClient.preferences.checkForUpdates.mutationOptions(),
  );
  // Only the kind of status: a download's progress would draw the shell again on every tick.
  const { data: updateStatus } = useQuery({
    ...rpcClient.updates.live.status.experimental_liveOptions(),
    select: (status) => status?.type,
  });
  const setChatProject = useSetChatProject();
  // The new-project dialog, asked for from a chat's menu or a draft's, with
  // what was typed in the picker: the project it makes files that chat or
  // that draft.
  const [newProject, setNewProject] = useState<{
    /** The chat it files; without one, the chat the window's tab has open. */
    chatId?: ChatId;
    draftId?: string;
    name?: string;
    /** Whether it is pinned to the sidebar as it lands, as one made from there is. */
    pins?: boolean;
  }>();
  // The chat a new project is asked for from: filed under it as it lands.
  // One made from the sidebar is for no chat.
  const projectFor =
    newProject?.pins === true ? undefined : (newProject?.chatId ?? chatUp);

  // What the tab in view says it shows: a chat's or a site's tab up while
  // its pane is open, or the screen the window's tab is at.
  const tabInView = windowTabs.active;
  const groupInView = windowTabs.groupOnScreen;
  const surfaceInView =
    groupInView === undefined
      ? surfaces[appTabs.model.selectedId ?? ""]
      : tabInView?.kind === "screen"
        ? surfaces[tabInView.id]
        : undefined;
  const screenView = surfaceInView?.view ?? null;
  // The screen in front, for the action log once it settles: a built-in
  // page up in the group by its own address, as Settings at its part.
  const builtInInView =
    tabInView?.kind === "screen" && screenOfHref(tabInView.href)
      ? tabInView.href
      : undefined;
  const hrefInView = builtInInView ?? screenHref;
  useRecordScreen(
    screenActionOf({
      appName: (slug) => names.appsBySlug.get(slug)?.name,
      chatTitle: (chat) => chatTitles.get(chat),
      ...(surfaceInView?.walked
        ? { folderPath: surfaceInView.walked.hostPath }
        : {}),
      ...(hrefInView === undefined ? {} : { href: hrefInView }),
      view: screenView,
    }),
  );
  // What goes with a message, read at the moment of sending.
  const readersNow = () =>
    contextReaders({
      appTabId: appTabs.model.selectedId,
      browser,
      href: hrefNow(),
      names,
      screenView,
      state: opened,
      surfaces,
      windowTabs,
    });
  const draftContext = (
    draft: Draft,
    tabId: string | undefined,
    options?: { withPage?: boolean },
  ) => readersNow().draftContext(draft, tabId, options);
  // A chat's tab group as a message goes from it, read at the press. The
  // tab sent from is where the chat's agent works from then on (`chatTab`).
  const layoutNow = (tabId: string) => {
    windowTabs.markPrompted(tabId);
    return layoutReadOf(
      { titleOf: (tab) => tabTitle(tab, names), windowTabs },
      tabId,
    );
  };
  const contexts = useSteadyCallbacks({
    layoutContext: layoutNow,
    sendContext: (options: Parameters<Shell["sendContext"]>[0]) =>
      readersNow().sendContext(options),
  });
  const {
    arrivedId,
    discardDraft,
    discardingIds,
    draftFromLink,
    draftWith,
    sent,
    sentStored,
    startChat,
    startingIds,
  } = useDrafts({
    browser,
    chatTitles,
    folders: opened?.folders ?? {},
    draftContext,
    isOpen: opened !== undefined,
    layoutOf: contexts.layoutContext,
    openDraftInChat: (id) => {
      appTabs.navigate(newChatHref(id));
    },
    saveDefaultModelURI,
    projects,
    windowTabs,
  });
  /**
   * The tab up to one of the places, from their chords, the command menu or
   * a place's mark in the address row. Chat is the chat of the tab group up:
   * its column opens when it was put away, and its composer takes the
   * keyboard. The place the tab is already in takes it back to its root (the
   * home folder, the browser's start, the apps). A place asked for in a tab
   * of its own waits behind, the way a bookmark middle-clicked in a browser
   * does.
   */
  const choosePlace = (
    next: AppPlace,
    { newTab = false, newWindow = false } = {},
  ) => {
    if (newWindow) {
      appTabs.goToPlace(next, { newWindow });
      return;
    }
    // The chat is the group's first chat's tab, or its first new chat's.
    if (next === "chat") {
      const group = groups.groupUp();
      const tab =
        group === undefined
          ? undefined
          : windowTabs
              .layoutOf(group)
              .sides.flatMap((side) => side.tabs)
              .find(
                (each) => chatOfTab(each) !== undefined || isNewChatTab(each),
              );
      if (tab) {
        windowTabs.select(tab.id);
        focusChatComposer();
      }
      return;
    }
    if (next === place && !newTab) {
      appTabs.goToPlace(next, { root: true });
      return;
    }
    appTabs.goToPlace(next, { behind: newTab, newTab });
  };
  // Everything held lands through the window's one drag (`useDragSystem`):
  // files let go where it takes none and nothing else does open the way
  // files dropped on the Dock icon do, as a tab group of their own.
  const drags = useDragSystem({ browser, chatTitles });
  useWindowDropFallback((files) => {
    drags.openFilesAsGroup(files);
  });
  // Something from outside the app that a tab already shows comes up there
  // and lights that tab, since a switch alone, or no change at all when the
  // tab was already up, is easy to miss.
  const showFromOutside = (href: string): boolean => {
    if (!appTabs.selectShowing(href)) {
      return false;
    }
    const shown = store.get(appTabsAtom).selectedId;
    if (shown) {
      flashStripTab(shown);
    }
    return true;
  };
  // A group's tab brought up for something from outside, lit once its group
  // is drawn.
  const lightTab = (tab: undefined | WindowTab) => {
    if (tab) {
      flashStripTabOnceDrawn(stripKeyOf(tab));
    }
  };
  // A built-in page asked for from anywhere (Settings, History, Manage
  // Extensions, the sidebar's pages) is a group of its own, as New Tab Group
  // makes one: a group that is only a tab showing it comes up, and
  // otherwise a blank new tab up takes it in place, as a browser's own pages do, whatever else
  // its group has, unless the group is a split. A group the person added a
  // tab or a side to is theirs, so the page opens apart from it. It goes
  // back to the group it was opened from, as Back or closing it. Settings
  // asked for with no part named opens at General and leaves a tab of it
  // where it stands. The Projects page is only ever the group the sidebar's
  // Projects row stands for (`showProjects`).
  const openBuiltInApart = useEffectEvent((href: string) => {
    if (matchScreen(href).kind === "projects") {
      groups.showProjects();
      return;
    }
    const opensAt = href === "/settings" ? SCREENS.settings.href : href;
    const tab = groups.bringUp(href, { alone: true });
    if (tab !== undefined) {
      lightTab(tab);
      return;
    }
    const up = windowTabs.active;
    if (
      up?.group !== undefined &&
      isBlankNewTab(up) &&
      !isSplit(windowTabs.layoutOf(up.group))
    ) {
      openScreen(opensAt, { gesture: "browserPage" });
      return;
    }
    groups.make({ href: opensAt, returns: "untilUnrelated" });
  });
  useLayoutEffect(
    () =>
      setBuiltInPageGroupOpener((href) => {
        openBuiltInApart(href);
      }),
    [],
  );
  /**
   * Brings up the tab already writing a draft, lit, in this window or in
   * another that comes forward, so one draft is never in two composers; with
   * none, `here` puts it up, by default in the tab up.
   */
  const revealDraft = (id: string, here?: () => void) => {
    const tab = groups.revealDraft(id);
    if (tab === undefined) {
      if (here === undefined) {
        appTabs.navigate(newChatHref(id));
      } else {
        here();
      }
    } else if (store.get(windowTabGroupsAtom)?.includes(tab.group ?? "")) {
      lightTab(tab);
    }
  };
  const [pinnedCloses] = useState(pinnedGroupCloses);
  // The group on screen's tabs as they stand across it: the left side's
  // strip, then the right's.
  const tabsLeftToRight = () => {
    const group = windowTabs.groupOnScreen;
    return group === undefined
      ? []
      : windowTabs.layoutOf(group).sides.flatMap((side) => side.tabs);
  };
  useWindowCommands(
    {
      back: () => {
        windowSteps.go("back");
      },
      // The tab up on the side with the keyboard in the group on screen; the
      // group's last tab closes the group with it, which Shift+Cmd+T and
      // Activity bring back.
      closeTab: () => {
        const group = groups.groupUp();
        if (group === undefined) {
          return;
        }
        const state = store.get(windowTabsAtom);
        const up = selectedTabIn(state, group);
        // A pinned group closes on a second press, as a browser's pinned tab does.
        if (
          state.groups?.[group]?.pinned === true &&
          tabsIn(state, group).every((tab) => tab.id === up?.id) &&
          !pinnedCloses(group, Date.now())
        ) {
          toast(
            `Press ${formatAcceleratorText(WINDOW_SHORTCUTS.closeTab.accelerator)} again to close the pinned tab group`,
            {
              duration: PINNED_GROUP_CLOSE_MS,
              icon: <PushPinIcon className="size-4" />,
              id: "pinned-group-close",
            },
          );
          return;
        }
        if (up) {
          askToCloseTab(up.id, { chord: "closeTab" });
        } else {
          askToCloseGroups([group], undefined, "closeTab");
        }
      },
      forward: () => {
        windowSteps.go("forward");
      },
      focusSide: (side) => {
        const group = windowTabs.groupOnScreen;
        if (
          group !== undefined &&
          windowTabs.layoutOf(group).sides[side] !== undefined
        ) {
          windowTabs.focusSide(group, side);
        }
      },
      newChat: () => {
        groups.openNew();
      },
      newChatFromLink: draftFromLink,
      newTab: () => {
        groups.newTab();
      },
      // What arrives from outside the app comes up in the tab already showing
      // it, however far that tab has walked within it, and in a tab of its
      // own where none does. Main has already picked this window as the one
      // showing it, or the one in front where none does.
      notOpened: (count) => {
        toast(
          count === 1
            ? "1 more file didn’t open"
            : `${count} more files didn’t open`,
          {
            description: `A link opens up to ${OUTSIDE_FILES_MAX} files at a time.`,
          },
        );
      },
      pageNotOpened: (host, why) => {
        if (why === "noAnswer") {
          toast.error(`${host} didn’t answer`, {
            description: "Try the link again in a moment.",
          });
        } else {
          toast.error(`Couldn’t save the page from ${host}`, {
            description: "Check that your Downloads folder has room.",
          });
        }
      },
      // Fixed words: the link's own are in no toast, since a site can send
      // one with no click at all. A newer version is named only where one is
      // on its way and the link leads with a noun this build doesn't know,
      // the one kind a later build may have added; a link an agent guessed
      // opens in no version. Otherwise Report sends the link's shape alone,
      // since a link from the website or an agent that doesn't open is ours
      // to fix.
      linkNotOpened: (unknownNoun, shape) => {
        if (!unknownNoun || !isUpdateOnItsWay(updateStatus)) {
          toast.error("Couldn’t open this link", {
            action: {
              label: "Report",
              onClick: () => {
                openReportDialog(
                  feedbackReport({
                    surface: "outside-link",
                    tag: "bug",
                    writeup: {
                      text: `Instrument couldn’t open a link shaped like ${shape}.`,
                      title: "A link didn’t open",
                    },
                  }),
                );
              },
            },
            description: "If you got this link from us, please let us know.",
          });
          return;
        }
        toast.error("Couldn’t open this link", {
          action: {
            label: "Check for updates",
            onClick: () => {
              checkForUpdates.mutate();
            },
          },
          description: "A newer version of Instrument may open it.",
        });
      },
      // One thing from outside the app comes up in the tab of this window's
      // groups already showing it, lit so the eye lands on it, and otherwise
      // is a tab group of its own at the top of the list.
      openFile: (hostPath, placeInPage) => {
        lightTab(
          groups.showOrMake(
            fileHref(
              hostPath,
              placeInPage === undefined ? {} : { place: placeInPage },
            ),
          ),
        );
      },
      // Several at once are always one new group, a tab each in the order
      // handed over, on one side, with the first up, even where a tab already
      // shows one of them; what a link put on a side goes there, each side's
      // first up. A link that names a group joins this window's group with
      // that name, the one up last of several: each tab not in it yet goes
      // on its side, or at the end of the right side, or of its one side,
      // and the first of them comes up and lights, the group keeping its
      // place. A web page never joins a group with a chat in it, where the
      // chat's agent would have it in front of it: the tabs make a group of
      // their own under the name.
      openGroup: ({ group: groupName, hrefs, left = [], right = [] }) => {
        const asked = [
          ...hrefs.map((href) => ({ href, side: undefined })),
          ...left.map((href) => ({ href, side: 0 as const })),
          ...right.map((href) => ({ href, side: 1 as const })),
        ];
        const hasPage = asked.some(({ href }) => isWebAddress(href));
        const open = store.get(windowTabsAtom);
        const joined =
          groupName === undefined
            ? undefined
            : (store.get(windowTabGroupsAtom) ?? [])
                .filter((group) => {
                  const name = windowTabs.groupOwn[group]?.name;
                  return name !== undefined && isSameGroupName(name, groupName);
                })
                .filter(
                  (group) =>
                    !hasPage ||
                    !open.tabs.some(
                      (tab) => tab.group === group && isChatTab(tab),
                    ),
                )
                .toSorted(
                  (a, b) =>
                    (windowTabs.groupOwn[b]?.shownAt ?? 0) -
                    (windowTabs.groupOwn[a]?.shownAt ?? 0),
                )[0];
        // Each tab right after the last one put on its side.
        const placeAll = (group: string, sideOf: (side?: 0 | 1) => 0 | 1) => {
          const after = new Map<0 | 1, string | undefined>(
            ([0, 1] as const).map((side) => [
              side,
              windowTabs.layoutOf(group).sides[side]?.tabs.at(-1)?.id,
            ]),
          );
          const firsts = new Map<0 | 1, string>();
          const shown = asked.map(({ href, side: named }) => {
            const side = sideOf(named);
            const showing = tabShowing(
              store.get(windowTabsAtom),
              [group],
              href,
              { exact: true },
            );
            const id =
              showing?.id ??
              (isWebAddress(href)
                ? browser?.open(href, { after: after.get(side), group, side })
                : windowTabs.openScreen(href, {
                    after: after.get(side),
                    group,
                    side,
                  }));
            if (id !== undefined) {
              if (showing === undefined) {
                after.set(side, id);
              }
              if (!firsts.has(side)) {
                firsts.set(side, id);
              }
            }
            return id;
          });
          // The left side's first last, so the keyboard ends up there.
          for (const side of [1, 0] as const) {
            const first = firsts.get(side);
            if (first !== undefined) {
              windowTabs.select(first);
            }
          }
          return shown.find((id) => id !== undefined);
        };
        if (joined !== undefined) {
          const sides = windowTabs.layoutOf(joined).sides.length;
          const first = placeAll(joined, (side) => side ?? (sides > 1 ? 1 : 0));
          groups.show(joined);
          if (first !== undefined) {
            lightTab(
              store.get(windowTabsAtom).tabs.find((tab) => tab.id === first),
            );
          }
          return;
        }
        groups.make({
          fill: (group) => {
            if (groupName !== undefined) {
              windowTabs.setGroupOwn(group, { name: groupName });
            }
            // A group made of the right side's tabs alone has them as its one side.
            const onLeft = asked.some(({ side }) => side !== 1);
            placeAll(group, (side) => (onLeft ? (side ?? 0) : 0));
          },
        });
      },
      openScreen: (href) => {
        const chat = chatOfHref(href);
        if (chat !== undefined) {
          const open = windowTabs.chatTab(chat);
          groups.revealChat(chat);
          lightTab(open);
        } else if (isGroupScreenHref(href)) {
          lightTab(groups.showOrMake(href));
        } else {
          openScreen(href);
        }
      },
      // A group this window has open comes up, and so does a tab here
      // showing what the address shows.
      listChat: groups.listChat,
      showTab: (href) => {
        const group = groupOfHref(href);
        if (
          group !== undefined &&
          store.get(windowTabGroupsAtom)?.includes(group)
        ) {
          groups.show(group);
          return true;
        }
        return showFromOutside(href);
      },
      // The tab up in the group, to a group and a window of its own, as
      // dragging it off the window does.
      moveTabToNewWindow: () => {
        const up = windowTabs.active;
        if (up) {
          groupTabMoves.toNewWindow(up.id);
        }
      },
      // A new tab on the other side of the group on screen, after the tab
      // up there, with the keyboard, as its tabs' menus' New Tab in Split;
      // where the group has one side, it becomes the right side. A group
      // that only ever shows one page has no split: New opens a group.
      newTabInSplit: () => {
        const group = windowTabs.groupOnScreen;
        if (group === undefined) {
          return;
        }
        if (windowTabs.groupOwn[group]?.showsOnly !== undefined) {
          groups.openNew();
          return;
        }
        const layout = windowTabs.layoutOf(group);
        const other = layout.focused === 1 ? 0 : 1;
        const upThere = layout.sides[other]?.up;
        windowTabs.openIn(
          {
            group,
            href: newTabHrefIn(windowTabs.groupOwn, group),
            id: newScreenId(),
            kind: "screen",
          },
          {
            from: { reason: "newTab" },
            group,
            select: true,
            side: other,
            ...(upThere === undefined ? {} : { after: upThere }),
          },
        );
      },
      // The side with the keyboard of the group on screen closed whole, as
      // its strip's Close Split does; nothing where the group has one side.
      closeSplit: () => {
        const group = windowTabs.groupOnScreen;
        if (group === undefined) {
          return;
        }
        const layout = windowTabs.layoutOf(group);
        const first = layout.sides[layout.focused]?.tabs[0];
        if (layout.sides.length === 2 && first) {
          askToCloseSide(first.id, "closeSplit");
        }
      },
      // The tab group on screen closed, asking first when a chat in it is
      // working, as its row's Close Tab Group does.
      closeGroup: () => {
        const group = windowTabs.groupOnScreen;
        if (group !== undefined) {
          askToCloseGroups([group], undefined, "closeGroup");
        }
      },
      receiveGroupTab: groupTabMoves.receive,
      receiveTab,
      reopenClosed: (entry) => {
        reopenClosed(TabIdSchema.parse(entry));
      },
      reopenTab,
      search: focusField,
      // Every chat, open or not, in the side panel with the caret in its search.
      searchChats: () => {
        showChatsInPanel({ focus: true });
      },
      showActivity: () => {
        openBuiltInPage(SCREENS.activity.href);
      },
      showBookmarks: () => {
        openBuiltInPage(SCREENS.bookmarks.href);
      },
      // The tab chords step the tabs of the group up, as a browser's step
      // its strip, across both sides and round from either end.
      selectRelative: (direction) => {
        const { active } = windowTabs;
        const groupTabs = tabsLeftToRight();
        const at = groupTabs.findIndex((tab) => tab.id === active?.id);
        const next =
          groupTabs[(at + direction + groupTabs.length) % groupTabs.length];
        if (next) {
          windowTabs.select(next.id);
        }
      },
      // Cmd+1 to Cmd+8 by place, and Cmd+9 the last.
      selectTab: (index) => {
        const next = tabAtChord(tabsLeftToRight(), index);
        if (next) {
          windowTabs.select(next.id);
        }
      },
      // Control+1 to Control+9 (Alt off the Mac): the sidebar's rows by
      // place, as it shows them, a folded well's head counting once.
      selectGroup: (index) => {
        const next = rowsHere()[index - 1];
        if (next !== undefined) {
          groups.show(next);
        }
      },
      toggleSidebar: () => {
        setSidebarOpen((isOpen) => !isOpen);
      },
      toggleSidePanel: () => {
        sidePanel.setOpen(!sidePanel.isShown);
      },
      selectChat: (direction) => {
        const next = groupAlong(rowsHere(), groupUp, direction);
        if (next !== undefined) {
          groups.show(next);
        }
      },
    },
    { isReady: opened !== undefined },
  );
  const { moveTo: moveAsks } = useStagedAskActions();
  /**
   * Where a draft a button asked for comes up: beside the group's tab it was
   * asked from (`from`), as a click in a chat opens what it names; from no
   * tab, or one no group has, in the tab up.
   */
  const showDraftFrom = (from: string | undefined) =>
    from === undefined
      ? undefined
      : (id: string) => {
          const shown = windowTabs.openScreenBeside(newChatHref(id), {
            chatTab: from,
            gesture: "click",
          });
          if (shown === undefined) {
            appTabs.navigate(newChatHref(id));
          }
        };
  // Every screen in every group reads the window's ways in, through its
  // context and the shell's. Each closes over the tabs as they are, which
  // change with every switch, so each is one function for as long as the
  // window is open, calling the latest, and the groups not up keep what they
  // drew.
  const ways = useSteadyCallbacks<
    Pick<
      Screens,
      | "ask"
      | "moveAsksToDraft"
      | "openAll"
      | "openPage"
      | "openPath"
      | "openScreen"
      | "showTab"
    >
  >({
    // No session: a line a button hands over at the top level goes into a
    // box rather than a chat, so the person reads what is about to be
    // asked, adds to it, and sends it themselves. Beside a chat or a new
    // chat, it goes on the end of that box, which takes the caret; else a
    // draft opens with the line in it.
    ask: (prompt, { from } = {}) => {
      const box =
        from === undefined
          ? undefined
          : composerBeside(store.get(windowTabsAtom), from);
      if (box === undefined) {
        draftWith(prompt, showDraftFrom(from));
        return;
      }
      store.get(promptDraftRefAtom(box))?.moveCaretToEnd();
      store.set(appendToPromptAtom, { key: box, update: prompt });
    },
    // With no chat beside the file, a new draft takes what was marked.
    moveAsksToDraft: (askIds, { from } = {}) => {
      moveAsks(askIds, {
        draftId: draftWith("", showDraftFrom(from)),
        kind: "draft",
      });
    },
    openAll,
    openPage,
    openPath: openNamedPath,
    openScreen,
    showTab: (id) => {
      const tab = windowTabs.allTabs.find((entry) => entry.id === id);
      if (tab === undefined) {
        return false;
      }
      if (tab.group !== undefined) {
        groups.show(tab.group);
      }
      windowTabs.select(tab.id);
      return true;
    },
  });
  const listedDrafts = useListedDrafts({
    chatTitles,
    discardingIds,
    drafts,
    isRead: chatChrome.isRead,
    startingIds,
    tabs: windowTabs.allTabs,
  });
  const shellWays = useSteadyCallbacks<
    Pick<
      Shell,
      | "closeGroup"
      | "closeSide"
      | "discardDraft"
      | "goToPlace"
      | "newGroup"
      | "newProject"
      | "newTab"
      | "onNewDraftProject"
      | "onNewProject"
      | "openProject"
      | "openTabGroupCopy"
      | "openProjectInFiles"
      | "reopenClosed"
      | "reopenTab"
      | "requestClose"
      | "sentStored"
      | "setChatProject"
      | "setDefaultModelChoice"
      | "setDefaultModelURI"
      | "showDraft"
      | "showGroup"
      | "startChat"
    >
  >({
    closeGroup: (group) => {
      askToCloseGroups([group]);
    },
    closeSide: askToCloseSide,
    discardDraft,
    goToPlace: choosePlace,
    newGroup: () => {
      groups.openNew();
    },
    newProject: () => {
      setNewProject({ pins: true });
    },
    newTab: () => {
      groups.newTab();
    },
    onNewDraftProject: (draftId, name) => {
      setNewProject({ draftId, ...(name ? { name } : {}) });
    },
    onNewProject: (chatId, name) => {
      setNewProject({ chatId, ...(name ? { name } : {}) });
    },
    // A group that is only the project's page, untouched, comes up; else the
    // page opens as a new group in the project's well. A project page among
    // a group's chats, as a new tab there opens, is that group's work.
    openProject: (projectId) => {
      const boxes = store.get(newChatBoxesAtom);
      const open = blankProjectPageGroup(
        store.get(windowTabsAtom),
        projectId,
        (tab) => {
          if (hasWaitingWords(newChatWordsKey(tab.id))) {
            return true;
          }
          const id = draftOfTab(tab) ?? boxes[tab.id]?.draftId;
          const draft = drafts.find((each) => each.id === id);
          return draft !== undefined && holdsSomething(draft);
        },
      );
      if (open === undefined) {
        groups.openNew(projectId);
        return;
      }
      groups.show(open);
    },
    openTabGroupCopy,
    openProjectInFiles: (project) => {
      void showProjectInFiles(project);
    },
    reopenClosed,
    reopenTab,
    requestClose: askToCloseTab,
    sentStored,
    setChatProject,
    setDefaultModelChoice,
    setDefaultModelURI,
    showDraft: (id, here) => {
      revealDraft(id, here);
    },
    showGroup,
    startChat,
  });
  const screens: null | Screens = opened ? { ...ways, browser } : null;
  const sidebarWays = useSteadyCallbacks<
    Pick<
      ComponentProps<typeof GroupSidebar>,
      | "onClose"
      | "onCloseAll"
      | "onDuplicate"
      | "onNew"
      | "onNewProject"
      | "onPin"
      | "onShow"
    >
  >({
    onClose: (group) => {
      askToCloseGroups([group]);
    },
    onCloseAll: askToCloseGroups,
    onDuplicate: (entry) => {
      groups.duplicate(entry);
    },
    onNew: (project) => {
      groups.openNew(project);
    },
    onNewProject: () => {
      setNewProject({ pins: true });
    },
    onPin: (group, pinned) => {
      groups.pin(group, pinned);
    },
    onShow: (group, { newWindow }) => {
      if (newWindow) {
        groups.moveToNewWindow(group, groupList.open);
      } else {
        groups.show(group);
      }
    },
  });

  if (ensure.error) {
    return (
      <WindowFrame>
        <div className="flex flex-col items-start gap-3 p-4 pt-12 text-sm">
          <p className="text-destructive">Couldn’t open the chat</p>
          <DeveloperCause cause={ensure.error} />
          <Button
            onClick={() => {
              void ensure.refetch();
            }}
            variant="outline"
          >
            Try again
          </Button>
        </div>
      </WindowFrame>
    );
  }

  if (!screens) {
    return (
      <WindowFrame>
        <div className="flex h-full flex-1 items-center justify-center">
          <Spinner className="size-6" />
        </div>
      </WindowFrame>
    );
  }

  const shell: Shell = {
    ...shellWays,
    arrivedId,
    childTitles: names.taskTitles,
    defaultModelChoice,
    defaultModelURI,
    chatTitles,
    drafts: listedDrafts,
    layoutContext: contexts.layoutContext,
    sendContext: contexts.sendContext,
    sentWords: (chatId) => sent.get(chatId)?.words,
    projects,
  };

  return (
    <PlanSignInsWindow value={screens}>
      <FileOpenContext value={ways.openPath}>
        <PageOpenContext value={ways.openPage}>
          <WindowFrame
            aside={
              <>
                <SidePanelRail
                  group={groupUp}
                  isOpen={sidePanel.isOpen}
                  onCollapse={() => {
                    sidePanel.setOpen(false);
                  }}
                />
                {sidePanel.isFloating && (
                  <SidePanelFloat
                    group={groupUp}
                    onClose={() => {
                      sidePanel.setOpen(false);
                    }}
                    onDismiss={sidePanel.dismissFloat}
                  />
                )}
              </>
            }
            corner={<WindowCorner />}
            hasBar={false}
            rail={
              <SidebarRail
                isOpen={isSidebarOpen || isPeekHeld}
                isPeeking={isPeekHeld && !isSidebarOpen}
                label="Resize the sidebar"
                onCollapse={() => {
                  setSidebarOpen(false);
                }}
                // Over the content for a look, it needs the window's ground
                // under it.
                panelClassName={
                  isPeekHeld && !isSidebarOpen
                    ? "border-r-0 bg-ground"
                    : "border-r-0 bg-transparent"
                }
                widthAtom={sidebarWidthAtom}
              >
                {/* The sidebar's History lists the window's closed tabs and
                  restores them, which it reads from the shell. */}
                <ShellContext value={shell}>
                  <GroupSidebar
                    chatTitles={chatTitles}
                    groupUp={groupUp}
                    onClose={sidebarWays.onClose}
                    onCloseAll={sidebarWays.onCloseAll}
                    onDuplicate={sidebarWays.onDuplicate}
                    onNew={sidebarWays.onNew}
                    onNewProject={sidebarWays.onNewProject}
                    onPin={sidebarWays.onPin}
                    onReopenLast={shellWays.reopenTab}
                    onShow={sidebarWays.onShow}
                    open={groupList.open}
                    projects={projects}
                  />
                </ShellContext>
              </SidebarRail>
            }
            rowRef={setRowElement}
          >
            <ShellContext value={shell}>
              <div className="relative min-h-0 min-w-0 flex-1">
                {tabs.map((tab) => {
                  const router = routers.get(tab.id);
                  return router && !waitingTabs.has(tab.id) ? (
                    <AppTabView
                      isActive={tab.id === appTabs.model.selectedId}
                      key={tab.id}
                      router={router}
                      tab={tab}
                    />
                  ) : null;
                })}
              </div>
              {/* A pick goes where the person is, in place of the tab up, or
                beside it when that is a chat (`pickAskOf`). */}
              <CommandMenu
                closeGroups={askToCloseGroups}
                openPage={(url, picked) => {
                  openPage(url, pickAskOf(picked));
                }}
                openScreen={(href, picked) => {
                  openScreen(href, pickAskOf(picked));
                }}
                showTab={(tab) => {
                  if (tab.group !== undefined) {
                    groups.show(tab.group);
                  }
                  windowTabs.select(tab.id);
                }}
              />
            </ShellContext>
            <DragLayer
              chatTitles={chatTitles}
              entries={[...groupList.open, ...groupList.elsewhere]}
            />
            {/* Where the window's page waits while the tab up has none to
              show; hidden, so a guest left over it is parked. */}
            <div hidden ref={holderRef} />
            {createPortal(
              <ActiveTabProvider isActive={pageSlot?.isShown ?? false}>
                <BrowserTabs
                  chromeInto={pageSlot?.chrome?.into ?? null}
                  fieldInto={pageSlot?.chrome?.fieldInto ?? null}
                  ref={setBrowser}
                  reloadInto={pageSlot?.chrome?.reloadInto ?? null}
                />
              </ActiveTabProvider>,
              stage,
            )}
            <KeptComposerReads />
            <SeedProjectWells projects={projectsQuery.data} />
            <KeepUnpinnedWells
              open={groupList.open}
              projects={projectsQuery.data}
            />
            <UpgradeIntro groupUp={groupUp} />
            <SidebarHiddenHint />
            <UpdateCheckToast />
            <BookmarkAllTabs
              pages={() =>
                tabsLeftToRight().flatMap((tab) => {
                  const url = addressOfTab(tab);
                  return url === undefined
                    ? []
                    : [{ title: tabTitle(tab, names), url }];
                })
              }
            />
            {/* Asked for from a chat's head or a draft's, so the project it
              makes is filed on that chat or draft as it lands, or from the
              sidebar, which pins it there. */}
            <ProjectDialog
              mode="create"
              {...(newProject?.name ? { name: newProject.name } : {})}
              onCreate={async (project) => {
                const forDraft = newProject?.draftId;
                const filedOn =
                  forDraft === undefined &&
                  projectFor !== undefined &&
                  chatTitles.has(projectFor)
                    ? projectFor
                    : undefined;
                const created = await createProject.mutateAsync(project);
                if (forDraft !== undefined) {
                  updateDraft({
                    id: forDraft,
                    update: (draft) => ({
                      ...draft,
                      projectId: created.id,
                      projectSource: "chosen",
                    }),
                  });
                }
                if (filedOn) {
                  setChatProject(filedOn, created.id);
                }
                if (newProject?.pins === true) {
                  store.set(
                    projectWellsAtom,
                    projectWellCommand("pin", { id: created.id }),
                  );
                }
              }}
              onOpenChange={(open) => {
                if (!open) {
                  setNewProject(undefined);
                }
              }}
              open={newProject !== undefined}
              // A retired project's name brings it back, so only the ones in
              // use are names a new project cannot take.
              otherNames={projects.flatMap((project) =>
                project.retired ? [] : [project.name],
              )}
              taken={projects.flatMap((project) =>
                project.icon ? [project.icon] : [],
              )}
            />
          </WindowFrame>
          {/* Quick Look for what a message or the reply box asks to see large. */}
          <WindowLook />
          {/* Info for a file or folder a menu outside Files asks about. */}
          <WindowFileInfo />
          {stopping.dialog}
        </PageOpenContext>
      </FileOpenContext>
    </PlanSignInsWindow>
  );
}

/**
 * Keeps the live reads every composer makes open for the window's life, so
 * the composer of a new tab, which comes and goes with the tab, reads them as
 * they stand rather than starting each again in the main process, the model
 * list fetched afresh among them.
 */
function KeptComposerReads() {
  useQuery(rpcClient.gateway.models.live.list.experimental_liveOptions());
  useQuery(rpcClient.providerConfig.live.disabled.experimental_liveOptions());
  useQuery(rpcClient.notices.live.signedOut.experimental_liveOptions());
  return null;
}
