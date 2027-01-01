import { TrackpadSwipeArrow } from "./trackpad-swipe-arrow";
import { DeveloperCause } from "@/client/components/developer-cause";
import { useMoveDismissalsFromThisComputer } from "@/client/lib/dismissals-from-this-computer";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { Button } from "@/client/components/ui/button";
import {
  describeTabs,
  setStudioDriveCloseGroups,
  setStudioDriveOpenPage,
} from "@/client/lib/studio-drive";
import { APP_NAME, expandHomePath } from "@instrument-org/shared";
import { setFilesTabOpener } from "@/client/lib/show-in-files";
import { draftsAtom } from "@/client/drafts/store";
import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import { Spinner } from "@/client/components/ui/spinner";
import { ActiveTabProvider } from "@/client/hooks/use-active-tab";
import { useDefaultModelURI } from "@/client/hooks/use-default-model-uri";
import { useGroupTabRouters } from "@/client/hooks/use-group-tab-routers";
import { useRefetchOnWindowSwitch } from "@/client/hooks/use-refetch-on-window-switch";
import { useRefreshSkillsOnChange } from "@/client/hooks/use-refresh-skills-on-change";
import { useRefileDrafts } from "@/client/components/window/unfiled-drafts";
import { useRefreshProjectsOnChange } from "@/client/hooks/use-refresh-projects-on-change";
import { restoreUnsentFeedback } from "@/client/lib/problem-reports";
import { installKeyboardHome } from "@/client/lib/keyboard-home";
import { installChatWheels } from "@/client/lib/chat-wheels";
import { installKeysNowhere } from "@/client/lib/keys-nowhere";
import { installTypeToCompose } from "@/client/lib/type-to-compose";
import { installUndoKey } from "@/client/lib/undo-toast";
import { type TabRouter } from "@/client/lib/tab-router";
import { TabIdSchema, type Tab } from "@/shared/tabs";
import { rpcClient } from "@/client/rpc/client";
import { WorkspaceStoppedError } from "@/client/rpc/host-link";
import { useExtensionKeys } from "./browser-extensions";
import { noteRestoredTabs } from "./restored-tabs";
import { useRestoredTabsWaiting } from "./use-restored-tabs-waiting";
import { useForgetDismissedChips } from "./page-agent-overlay";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useAtom, useAtomValue, useStore } from "jotai";
import { AnimatePresence } from "motion/react";
import {
  type Ref,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { appTabsAtom, groupOfHref, placeOfHref } from "./app-tabs";
import { useAppTabs } from "./use-app-tabs";
import { addressOfTab } from "@/shared/bookmark-address";
import { useMoveChatStarsToBookmarks } from "@/client/bookmarks/chat-stars";
import { BookmarkAllTabs } from "./bookmark-all-tabs";
import { tabTitle, useTabNames } from "./tab-title";
import { BrowserTabs, type BrowserTabsHandle } from "./browser-tabs";
import { ChatsStopped } from "./chats-stopped";
import { type WindowContextValue as Screens } from "./context";
import { isNewChatTab, tabNamed } from "@/shared/window/tab-model";
import { closedTabsOf } from "@/shared/window/closed-entry";
import { MenuBarActions } from "./menu-bar-actions";
import { pickAskOf } from "./open-ask";
import { useHeldChordHints } from "./held-chord-hints";
import { PlanSignInsWindow } from "./plan-sign-in";
import { useSiteSignInsEnd } from "./site-sign-in";
import { useSignInLanding } from "./use-sign-in-landing";
import { useFileInfoAsksUpkeep } from "./file-info-asks";
import { WindowLook } from "./look-panel";
import {
  ListedDraftsContext,
  type WindowShell as Shell,
  ShellContext,
} from "./shell-context";
import { tabSurfaceAtom } from "./tab-surface";
import { pagePlacementAtom } from "./page-placement";
import { useDrafts } from "./use-drafts";
import { useOpeners } from "./use-openers";
import { useTabAskAnswers } from "./answer-tab-asks";
import { CommandMenu } from "./command-menu";
import { useHoverPictures } from "./use-hover-pictures";
import { usePictureHousekeeping } from "./use-picture-housekeeping";
import { useWindowSteps } from "./use-tab-steps";
import { useSetChatProject } from "./use-set-chat-project";
import { useWindowDropFallback } from "./use-window-drop-fallback";
import { WindowFrame } from "./window-frame";
import { UpgradeIntro } from "@/client/components/upgrade-intro/upgrade-intro";
import { useDraftNameUpkeep } from "./draft-names";
import { useStarterNoteUpkeep } from "./starter-note";
import {
  groupLeadFileOf,
  groupTitleOf,
  useGroupLeadUpkeep,
} from "./group-leads";
import { GroupSidebar } from "./group-sidebar";
import { KeepUnpinnedWells, SeedProjectWells } from "./project-wells";
import { WindowCorner } from "./inbox-toggle";
import { SidebarHiddenHint } from "./sidebar-hidden-hint";
import { useCloseStrandedHostedPages } from "./hosted-page";
import { DragLayer } from "./drag/drag-layer";
import { SidePicture } from "./drag/side-picture";
import { useDragSystem } from "./drag/use-drag-system";
import { useGroupTabMoves } from "./tab-drag";
import {
  useOpenGroups,
  useTabGroupActions,
  useTabGroupUpkeep,
} from "./tab-groups";
import { useOpenRecentChats } from "./recent-chat-groups";
import { sidebarOpenAtom, sidebarWidthAtom } from "@/client/atoms/tab-groups";
import {
  chatOfHref,
  matchScreen,
  newChatHref,
} from "@/shared/window/window-href";
import { useAgentTabLinks, useWindowTabs, windowTabsAtom } from "./window-tabs";
import { SidePanelFloat, SidePanelRail } from "./side-panel";
import {
  useChatsAsks,
  useSidePanel,
  useSidePanelUpkeep,
} from "./side-panel-state";
import { AppTabView } from "./app-tab-view";
import { SidebarRail } from "./sidebar-rail";
import { KeptComposerReads } from "./kept-composer-reads";
import { useChatChrome } from "./use-chat-chrome";
import { KeepSidebar } from "./keep-sidebar";
import { useListedDrafts } from "./use-listed-drafts";
import { useRowElement } from "./use-row-element";
import {
  useSidePanelRoom,
  useSidePanelRoomAtStart,
} from "./use-side-panel-room";
import { useSweepRestoredDrafts } from "./use-sweep-restored-drafts";
import { useNewTabReads, useComputerPlacesReadAgain } from "./use-window-reads";
import { useWindowCloses } from "./use-window-closes";
import { useArchivedChatTabs } from "./use-archived-chat-tabs";
import { useDeletedChatTabs } from "./use-deleted-chat-tabs";
import { useReopenClosed } from "./use-reopen-closed";
import { useGuideCommands } from "./use-guide-commands";
import { useAppWindowCommands } from "./use-app-window-commands";
import { useBuiltInPageOpener } from "./use-built-in-page-opener";
import { useScreenInView } from "./use-screen-in-view";
import { useSendContexts } from "./use-send-contexts";
import { useScreenWays } from "./use-screen-ways";
import { useShellWays, useSidebarWays } from "./use-shell-ways";
import { NewProjectDialog, type NewProject } from "./new-project-dialog";
import { ListenHost } from "@/client/components/listen/listen-host";
import { MissedRunsToast } from "./missed-runs-toast";
import { UpdateCheckToast } from "./update-check-toast";

/** How long a window may take to open before it shows that it is still opening. */
const SLOW_OPENING_MS = 2000;

export function WindowShell({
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
  useSidePanelRoomAtStart(isSidebarOpen);
  const groupUp = useRouterState({
    select: (routerState) => groupOfHref(routerState.location.href),
  });
  const appTabHref = useRouterState({
    select: (routerState) => routerState.location.href,
  });
  useTabGroupUpkeep(appTabHref, groupList.open);
  useAgentTabLinks();
  const sidePanel = useSidePanel(groupUp);
  useSidePanelUpkeep(groupUp);
  useChatsAsks(groupUp);
  useGroupLeadUpkeep(
    groupUp,
    groupList.open.map((entry) => entry.group),
  );
  useDraftNameUpkeep();
  useStarterNoteUpkeep();
  useMoveDismissalsFromThisComputer();
  useCloseStrandedHostedPages();
  useFileInfoAsksUpkeep();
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
  useEffect(() => installKeysNowhere(), []);
  useEffect(() => installChatWheels(), []);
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
    ,
    defaultModelChoice,
    setDefaultModelChoice,
    saveSentModelURI,
  ] = useDefaultModelURI();
  const drafts = useAtomValue(draftsAtom);
  const { setRowElement } = useRowElement();
  const [browser, setBrowser] = useState<BrowserTabsHandle | null>(null);
  const windowTabs = useWindowTabs();
  useSidePanelRoom({ groupUp, isSidebarOpen, windowTabs });
  // Every screen a group's tab stands on is walked by a router of its own.
  useGroupTabRouters(windowTabs.allTabs, windowTabs.screenMoved);

  useSweepRestoredDrafts(drafts);

  const surfaces = useAtomValue(tabSurfaceAtom);

  const names = useTabNames(chatTitles);
  useEffect(() => {
    describeTabs((tab) => tabTitle(tab, names));
  });
  // The window is called what its tab group's row is, which is how Mission
  // Control, the Window menu and Move to Window tell windows apart. While
  // setup is drawn over it the window is the app's, which is also what the
  // desktop names when it says the window wants attention.
  const setupUp = useIsSetupUp();
  const windowTitle =
    (setupUp || groupUp === undefined
      ? undefined
      : groupTitleOf(
          windowTabs.layoutOf(groupUp),
          windowTabs.groupOwn[groupUp]?.lead,
          names,
        )) ?? APP_NAME;
  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);
  const { openAll, openNamedPath, openPage, openScreen, openTabs } = useOpeners(
    {
      appTabs,
      browser,
      closedEntryOf: (kind, id) =>
        store.get(appTabsAtom).recentlyClosed.find((entry) => {
          const closedTabs = closedTabsOf(entry);
          return kind === "group"
            ? closedTabs.some((each) => each.group === id)
            : tabNamed(closedTabs, id) !== undefined;
        })?.id,
      isOpen: opened !== undefined,
      names,
      newGroup: (fill, options) => groups.make({ fill, ...options }),
      openChat: (chat) => {
        groups.openChat(chat);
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
    },
  );
  useTabAskAnswers({
    browser,
    groupTitle: (layout, held) => {
      const file = groupLeadFileOf(layout, held);
      return {
        ...(file === undefined
          ? {}
          : { file: expandHomePath(file, window.api.homeDir) }),
        title: groupTitleOf(layout, held, names) ?? "",
      };
    },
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
    newWindow: (moving) => groups.openWindowFor(moving, groupList.open),
    reopenClosed: (entry, options) => {
      reopenClosed(TabIdSchema.parse(entry), options);
    },
    titleOf: (tab) => tabTitle(tab, names),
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

  useNewTabReads(opened);
  // Before anything opens a tab here.
  useState(() => {
    noteRestoredTabs(store.get(windowTabsAtom).tabs);
  });
  useComputerPlacesReadAgain();

  const {
    askToCloseGroups,
    askToCloseSide,
    askToCloseTab,
    closeForLink,
    closingAsWritten,
    discarding,
    stopping,
  } = useWindowCloses({
    groupList,
    groups,
    reopenClosed: (id) => {
      reopenClosed(id);
    },
    windowTabs,
  });
  // A page's dismissed agent chip comes back with the next turn there.
  useForgetDismissedChips();
  // What the window's arrows and chords walk: the tab up's history.
  const windowSteps = useWindowSteps({ closeTab: askToCloseTab });
  const { givesWay, reopenClosed, reopenEntry, reopenTab, showGroup } =
    useReopenClosed({
      closingAsWritten,
      groupList,
      groups,
      windowTabs,
    });
  useDeletedChatTabs({
    chatTitles,
    groupList,
    groups,
    reopenEntry,
    windowTabs,
  });

  useArchivedChatTabs({ reopenEntry });

  usePictureHousekeeping();
  useHoverPictures();
  useSignInLanding(openScreen);
  useSiteSignInsEnd();

  const projectsQuery = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  );
  const projects = projectsQuery.data ?? [];
  useOpenRecentChats({ projects: projectsQuery.data });
  useRefileDrafts(projectsQuery.data);
  const setChatProject = useSetChatProject();
  const [newProject, setNewProject] = useState<NewProject>();

  const screenView = useScreenInView({
    appTabs,
    chatTitles,
    names,
    screenHref,
    surfaces,
    windowTabs,
  });
  const { contexts, draftContext } = useSendContexts({
    appTabs,
    browser,
    hrefNow,
    names,
    opened,
    screenView,
    surfaces,
    windowTabs,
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
    waitingTabIds,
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
    saveSentModelURI,
    projects,
    windowTabs,
  });
  // Everything held lands through the window's one drag (`useDragSystem`):
  // files let go where it takes none and nothing else does open the way
  // files dropped on the Dock icon do, as a tab group of their own.
  const drags = useDragSystem({ browser, chatTitles });
  useWindowDropFallback((files) => {
    drags.openFilesAsGroup(files);
  });
  useBuiltInPageOpener({ groups, openScreen, windowTabs });
  // The group on screen's tabs as they stand across it: the left side's
  // strip, then the right's.
  const tabsLeftToRight = () => {
    const group = windowTabs.groupOnScreen;
    return group === undefined
      ? []
      : windowTabs.layoutOf(group).sides.flatMap((side) => side.tabs);
  };
  const guides = useGuideCommands({ openPage, openScreen, windowTabs });
  useExtensionKeys();
  useAppWindowCommands({
    appTabs,
    askToCloseGroups,
    askToCloseSide,
    askToCloseTab,
    browser,
    closeForLink,
    draftFromLink,
    groupList,
    groupTabMoves,
    guides,
    groupUp,
    groups,
    isReady: opened !== undefined,
    names,
    openScreen,
    projects,
    reopenClosed,
    reopenTab,
    setSidebarOpen,
    sidePanel,
    tabsLeftToRight,
    windowSteps,
    windowTabs,
  });
  const ways = useScreenWays({
    appTabs,
    draftWith,
    groups,
    openAll,
    openNamedPath,
    openPage,
    openScreen,
    openTabs,
    windowTabs,
  });
  const listedDrafts = useListedDrafts({
    discardingIds,
    drafts,
    listedChats: chatChrome.listed,
    startingIds,
    tabs: windowTabs.allTabs,
  });
  const shellWays = useShellWays({
    appTabs,
    askToCloseGroups,
    askToCloseSide,
    askToCloseTab,
    defaultModelChoice,
    defaultModelURI,
    discardDraft,
    givesWay,
    groups,
    place,
    reopenClosed,
    reopenTab,
    sentStored,
    setChatProject,
    setDefaultModelChoice,
    setDefaultModelURI,
    setNewProject,
    showGroup,
    startChat,
    windowTabs,
  });
  const screens: null | Screens = opened ? { ...ways, browser } : null;
  const sidebarWays = useSidebarWays({
    askToCloseGroups,
    groupList,
    groups,
    moves: groupTabMoves,
    setNewProject,
  });

  if (ensure.error instanceof WorkspaceStoppedError) {
    return (
      <WindowFrame>
        <ChatsStopped />
      </WindowFrame>
    );
  }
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
    // A window that takes longer than a launch should to open (its workspace
    // host slow to start) gets a spinner over the shape, late enough that an
    // ordinary launch never shows it.
    return (
      <>
        <WindowFrame isOpening />
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center">
          <Spinner className="size-6" delay={SLOW_OPENING_MS} />
        </div>
      </>
    );
  }

  const shell: Shell = {
    ...shellWays,
    arrivedId,
    childTitles: names.taskTitles,
    defaultModelChoice,
    defaultModelURI,
    chatTitles,
    layoutContext: contexts.layoutContext,
    sendContext: contexts.sendContext,
    sentFirst: (chatId) => sent.get(chatId),
    projects,
    startingIds,
    waitingTabIds,
  };

  return (
    <ListedDraftsContext value={listedDrafts}>
      <PlanSignInsWindow value={screens}>
        <FileOpenContext value={ways.openPath}>
          <PageOpenContext value={ways.openPage}>
            <WindowFrame
              aside={
                // An app's menu there can start a chat, as the shell does.
                <ShellContext value={shell}>
                  <SidePanelRail
                    group={groupUp}
                    isOpen={sidePanel.isOpen}
                    isSplitOpening={sidePanel.isSplitOpening}
                    onCollapse={() => {
                      sidePanel.setOpen(false);
                    }}
                  />
                  <AnimatePresence custom={sidePanel.isOpen} initial={false}>
                    {sidePanel.isFloating && (
                      <SidePanelFloat
                        group={groupUp}
                        onClose={() => {
                          sidePanel.setOpen(false);
                        }}
                      />
                    )}
                  </AnimatePresence>
                </ShellContext>
              }
              corner={<WindowCorner />}
              hasBar={false}
              rail={
                <SidebarRail
                  isOpen={isSidebarOpen}
                  label="Resize the sidebar"
                  onCollapse={() => {
                    setSidebarOpen(false);
                  }}
                  panelClassName="border-r-0 bg-transparent"
                  sides={
                    groupUp === undefined
                      ? 1
                      : windowTabs.layoutOf(groupUp).sides.length
                  }
                  widthAtom={sidebarWidthAtom}
                >
                  {/* The sidebar's History lists the window's closed tabs and
                  restores them, which it reads from the shell. */}
                  <ShellContext value={shell}>
                    <GroupSidebar
                      chatTitles={chatTitles}
                      elsewhere={groupList.elsewhere}
                      groupUp={groupUp}
                      onClose={sidebarWays.onClose}
                      onCloseAll={sidebarWays.onCloseAll}
                      onDuplicate={sidebarWays.onDuplicate}
                      onMoveToWindow={sidebarWays.onMoveToWindow}
                      onNew={sidebarWays.onNew}
                      onNewProject={sidebarWays.onNewProject}
                      onPin={sidebarWays.onPin}
                      onPlace={sidebarWays.onPlace}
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
                leaving a chat there open (`pickAskOf`), and a screen
                asked for as a tab group of its own opens as one. */}
                <CommandMenu
                  closeGroups={askToCloseGroups}
                  openPage={(url, picked) => {
                    openPage(url, pickAskOf(picked));
                  }}
                  openScreen={(href, picked) => {
                    openScreen(
                      href,
                      picked === "newGroup"
                        ? { gesture: "newGroup" }
                        : pickAskOf(picked),
                    );
                  }}
                  showTab={(tab) => {
                    const from = windowTabs.groupOnScreen;
                    const isLeft = from !== tab.group && givesWay(from);
                    ways.showTab?.(tab.id);
                    if (isLeft && tab.group !== undefined) {
                      groups.closeAll([from], tab.group);
                    }
                  }}
                />
                <MenuBarActions
                  closeGroups={askToCloseGroups}
                  openPage={(url) => {
                    openPage(url, pickAskOf("newTab"));
                  }}
                />
              </ShellContext>
              <SidePicture />
              <DragLayer
                chatTitles={chatTitles}
                entries={[...groupList.open, ...groupList.elsewhere]}
                projects={projects}
              />
              {/* A page's ⋮ menu over a side of one tab lists the window's
              groups to move the tab to, which it reads from the shell
              (`useFoldedRowItems`). */}
              <ShellContext value={shell}>
                <WindowPage ref={setBrowser} />
              </ShellContext>
              <KeptComposerReads />
              <KeepSidebar />
              <SeedProjectWells projects={projectsQuery.data} />
              <KeepUnpinnedWells
                open={groupList.open}
                projects={projectsQuery.data}
              />
              <UpgradeIntro
                groupUp={groupUp}
                isNewChatUp={
                  windowTabs.active !== undefined &&
                  isNewChatTab(windowTabs.active)
                }
              />
              <MissedRunsToast />
              <ListenHost />
              <SidebarHiddenHint />
              <TrackpadSwipeArrow />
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
              <NewProjectDialog
                chatTitles={chatTitles}
                chatUp={chatUp}
                newProject={newProject}
                projects={projects}
                refetchProjects={projectsQuery.refetch}
                setChatProject={setChatProject}
                setNewProject={setNewProject}
              />
            </WindowFrame>
            {/* Quick Look for what a message or the reply box asks to see large. */}
            <WindowLook />
            {discarding.dialog}
            {stopping.dialog}
          </PageOpenContext>
        </FileOpenContext>
      </PlanSignInsWindow>
    </ListedDraftsContext>
  );
}

/**
 * The window's page, portaled into the stage its placement moves from side
 * to side (`page-placement.ts`), with its reload and controls in the row of
 * the side it stands in, and the hidden holder it waits in while no side
 * has it.
 */
function WindowPage({ ref }: { ref: Ref<BrowserTabsHandle> }) {
  const placement = useAtomValue(pagePlacementAtom);
  const { setHolder, stage: element } = placement;
  const { stage } = useSyncExternalStore(placement.subscribe, placement.view);
  return (
    <>
      {/* Hidden, so a guest left over what waits here is parked. */}
      <div hidden ref={setHolder} />
      {createPortal(
        <ActiveTabProvider isActive={stage.isShown}>
          <BrowserTabs
            chromeInto={stage.chrome?.into ?? null}
            fieldInto={stage.chrome?.fieldInto ?? null}
            ref={ref}
            reloadInto={stage.chrome?.reloadInto ?? null}
          />
        </ActiveTabProvider>,
        element,
      )}
    </>
  );
}
