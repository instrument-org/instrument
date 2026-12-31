import { shownName } from "@instrument-org/shared";
import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import { addressOfTab } from "@/client/bookmarks/actions";
import { getGuest, onPageThumb } from "@/client/lib/browser-pool";
import { registerHistorySurface } from "@/client/lib/history-surfaces";
import { hostPathOfFileUrl } from "@/shared/file-url";
import {
  groupTabRouterKey,
  useGroupTabRouter,
} from "@/client/lib/group-tab-router-registry";
import { offerScreenField } from "@/client/lib/screen-fields";
import { answerCommands } from "@/client/lib/keyboard-place";
import { answerForPage } from "@/client/lib/page-chords";
import { PageFrameContext } from "@/client/lib/page-height-hold";
import { refetchTranscripts } from "@/client/components/transcript/use-transcript-feed";
import { browserTargetOf } from "@instrument-org/workspace/client";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/ArrowClockwise";
import { useQueryClient } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { noop } from "radashi";
import {
  ActiveTabProvider,
  useIsActiveTab,
} from "@/client/hooks/use-active-tab";
import { useTypedLoad } from "@/client/hooks/use-typed-load";
import { useSetAtom } from "jotai";
import {
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useAppsBySlug } from "./apps-by-slug";
import { BookmarksBar } from "./bookmarks-bar";
import { type PageChromeSlots } from "./browser-tabs";
import { useWindow, WindowContext, type WindowContextValue } from "./context";
import {
  askedFromTab,
  asksOwnPlace,
  type OpenAsk,
  pickAskOf,
} from "./open-ask";
import { RowSlotsContext, useRowSlots } from "./row-slots";
import { PlanSignInBar } from "./plan-sign-in";
import { SiteSignInBar } from "./site-sign-in";
import { ConnectBanner } from "./connect-banner";
import { SkillOffer } from "./skill-offer";
import { BrowserExtensionButtons } from "./browser-extension-buttons";
import { PageAgentOverlay } from "./page-agent-overlay";
import { PageWaitBanner } from "./page-wait-banner";
import { computerTabOf } from "@/shared/window/file-tabs";
import { TabFileInfo } from "./file-info";
import { FileVersionsButton, FileVersionRows } from "./file-versions";
import { versionHref } from "./named-path";
import {
  type GroupTab,
  GroupTabContext,
  TabStandingContext,
  NewTabBesideContext,
} from "./group-tab";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import {
  liveFileAddress,
  liveHostedFileAddress,
  pageIdOfTab,
} from "./hosted-page";
import { KeptScrolls } from "./kept-scrolls";
import { LinkSurface } from "./link-surface";
import { isKeptScreen, keptScreensAtom, withScreenUp } from "./kept-screens";
import { editField } from "./omnibar-field";
import { leaveField } from "@/client/lib/keyboard-home";
import { screenIdentity } from "./screen-presentation";
import { type TabLocation, tasksOfHref } from "./tab-location";
import {
  ChatBesideButton,
  TabLocationRow,
  TabRowControl,
} from "./tab-location-row";
import { SidePanelHere } from "./side-panel";
import { surfaceLocation, useTabSurfaceOf } from "./tab-surface";
import { useTaskTitles } from "./task-titles";
import { chatOfTab } from "@/shared/window/tab-model";
import { useShowsNoBookmarksPanel } from "./no-bookmarks-panel";
import { useTabSteps } from "./use-tab-steps";
import { matchScreen, type Screen } from "@/shared/window/window-href";
import { useShell } from "./shell-context";
import { fileHref } from "@/shared/computer-href";
import { useChatsUpIn, useWindowTabs } from "./window-tabs";

/**
 * The thing a floating window's group has up, drawn large in the window: a
 * page by the browser (drawn into the host this reports), the computer by
 * its Finder, a file in place of the Finder that opened it, and Apps by its
 * landing page and each app's own. Anything else is the window's to say it
 * cannot draw, with the way to where it can be.
 */
export function GroupItem({
  closeTab,
  drawsSidePanel,
  group,
  hasKeyboard = true,
  isShown = true,
  onNewTabBeside,
  onPageChrome,
  onPageHost,
  up,
}: {
  closeTab: (id: string, options?: { up?: string }) => void;
  /** Whether it draws the group's side panel; the tab with the keyboard does, unless the window says otherwise. */
  drawsSidePanel?: boolean;
  group: string;
  /** Whether its side of the group has the keyboard: a chat or a new chat on the other side leaves the caret alone. */
  hasKeyboard?: boolean;
  /** Whether it is on screen; false while the pane it stands in is put away, which keeps it mounted. */
  isShown?: boolean;
  /** A new tab beside it, for a group of one side: a chat beside a page, a folder, a file or the web's start, which offer it in their row, and the browser beside a chat or a task, in its head. */
  onNewTabBeside?: () => void;
  /** Where the address row takes the page's reload and controls while a page is up; nothing otherwise. */
  onPageChrome: (slots: PageChromeSlots | undefined) => void;
  /** The element the page is drawn into, while a page is up. */
  onPageHost: (element: HTMLDivElement | null) => void;
  up: WindowTab;
}) {
  const windowTabs = useWindowTabs();
  const appsBySlug = useAppsBySlug();
  const appWindow = useWindow();
  const { browser } = appWindow;
  const openPathInWindow = useContext(FileOpenContext);
  const openPageInWindow = useContext(PageOpenContext);
  // What is up draws its own controls into the rows: a page its reload, zoom
  // and controls, a file screen its folder toggle and, under the bookmarks
  // bar, the file's actions.
  const { rowProps, slots } = useRowSlots();
  const taskTitles = useTaskTitles();
  const { chatTitles } = useShell();
  // What the screen up says it shows, which the row reads a folder's place off.
  const surface = useTabSurfaceOf(up.id);

  // The page's reload and controls go into the address row, the way they do
  // in the pane beside a chat, rather than into a bar of the page's own; a
  // page that is a file's has the file's controls there too.
  const onPageChromeEvent = useEffectEvent(onPageChrome);
  const isPage = up.kind === "page";
  const pageFilePath = isPage ? hostPathOfFileUrl(up.url) : undefined;
  // Said before paint, as is the window's reading of it (`useTabSurface`):
  // a page tab's row is drawn anew on every switch, and a frame painted
  // between would show it without the page's reload and controls.
  useLayoutEffect(() => {
    onPageChromeEvent(
      isPage
        ? {
            fieldInto: slots.field,
            into: slots.tail,
            reloadInto: slots.reload,
          }
        : undefined,
    );
  }, [isPage, slots.field, slots.reload, slots.tail]);
  useLayoutEffect(
    () => () => {
      onPageChromeEvent(undefined);
    },
    [],
  );
  const targetId =
    up.kind === "page" ? browserTargetOf(visitIdOf(up)) : undefined;
  // The chat that may wait on the person in the page: the one whose agent
  // opened it, else the chat up in its group. Read through a hook, whose
  // value the React Compiler knows nothing changes, so it keeps `groupTab`
  // below as one object until a field of it changes: every screen under the
  // tab reads it, and a new one would draw them all again on every switch,
  // in the groups out of sight too.
  const [chatUp] = useChatsUpIn(group);
  const chatId = up.openedBy ?? chatUp;
  // A file tab whose viewer draws a page, which says what the agent does there
  // as a page tab does.
  const drawsPage =
    up.kind === "screen" && pageIdOfTab(windowTabs.allTabs, up) !== undefined;
  const page = targetId ? getGuest(targetId) : null;
  const screenKind =
    up.kind === "screen" ? matchScreen(up.href).kind : undefined;
  const isNewChat = screenKind === "inbox";
  // The web's start, which the bookmarks bar always stands over.
  const isWebStart = screenKind === "browser";
  const showsNoBookmarksPanel = useShowsNoBookmarksPanel();
  // Files has the row every tab shares, its view, sort and search at the
  // row's end.
  const isFiles = screenKind === "computer";
  const isChat = screenKind === "chat";
  // A task draws a chat's head of its own, so it has no row over it either.
  const isTask = screenKind === "task";
  const computerTab = up.kind === "screen" ? computerTabOf(up.href) : undefined;
  /**
   * What a bookmark opens with a plain click: this tab goes there, whatever
   * it is and whatever it names (a chat, Files, a built-in page), as a
   * browser's bookmark takes over the tab it is clicked in, and Back returns.
   */
  const takeOver = (href: string) => {
    windowTabs.startedOver(up.id);
    windowTabs.visitHref(up.id, href);
  };
  /** A screen in this tab: the tab up becomes the screen in its place. */
  const visitHere = (href: string) => {
    // A task's crumb back to its chat brings up the chat's tab in this
    // group where it has one, rather than a second tab on the chat.
    const visited = matchScreen(href);
    const chatTab =
      visited.kind === "chat" ? windowTabs.chatTab(visited.chat) : undefined;
    if (chatTab?.group === group && chatTab.id !== up.id) {
      windowTabs.arriveAt(chatTab.id);
      return;
    }
    windowTabs.visitHref(up.id, href);
  };
  /** An open from the screen in this tab, which says so, unless it names where it was asked from. */
  const openedHere = (options?: OpenAsk): OpenAsk =>
    askedFromTab(options, up.id);
  /** A site in this tab: the page's own next stop, or a page in place of the screen up. */
  const openHere = (url: string) => {
    windowTabs.startedOver(up.id);
    if (up.kind === "page" && page) {
      void page.load(url).catch(noop);
    } else {
      browser?.open(url, { group, replacing: up });
    }
  };
  const typedLoad = useTypedLoad(targetId);
  /** A site named in the field over this tab, which the field goes on saying while a page there is on its way. */
  const openTyped = (url: string) => {
    if (page) {
      windowTabs.startedOver(up.id);
      typedLoad.load(page, url);
    } else {
      openHere(url);
    }
  };
  // Back walks what is up (the page's own history, the screen's trail),
  // then what the tab showed before it. The row's arrows and every step
  // asked of the page take these.
  const steps = useTabSteps(up, { closeTab });
  const { canGoBack, canGoForward } = steps;
  const goBack = () => {
    steps.go("back");
  };
  const goForward = () => {
    steps.go("forward");
  };
  const stepPage = useEffectEvent((direction: "back" | "forward") => {
    steps.go(direction);
  });
  const canStep = useEffectEvent((direction: "back" | "forward") =>
    direction === "back" ? canGoBack : canGoForward,
  );
  useEffect(() => {
    if (targetId === undefined) {
      return;
    }
    return onPageThumb(targetId, (direction) => {
      stepPage(direction);
    });
  }, [targetId]);
  // With the keyboard in what is up here, back and forward are its steps
  // rather than the window's, the way they are for a page holding it.
  const anchorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isShown) {
      return;
    }
    return registerHistorySurface({
      anchor: () => anchorRef.current,
      canStep: (direction) => canStep(direction),
      step: (direction) => {
        stepPage(direction);
      },
    });
  }, [isShown]);

  // The router of a screen that is up; read before the early returns, as a hook.
  const router = useGroupTabRouter(up.id);

  // Reload draws a chat or a built-in page again from the start, a chat's
  // transcript read anew, as a browser's does a page; the window's Reload
  // (⌘R) reaches it on the side with the keyboard (`commandTarget`), and
  // the row has no button for it.
  const isReloaded =
    screenKind !== undefined && RELOADED_SCREENS.has(screenKind);
  const queryClient = useQueryClient();
  const [reloads, setReloads] = useState(0);
  const reloadScreen = () => {
    const chat = chatOfTab(up);
    if (chat !== undefined) {
      void refetchTranscripts(queryClient, chat);
    }
    setReloads((count) => count + 1);
  };
  const reloadFromWindow = useEffectEvent(reloadScreen);
  useEffect(() => {
    if (!isReloaded || !isShown) {
      return;
    }
    return answerCommands({
      answers: {
        reloadPage: () => {
          reloadFromWindow();
        },
      },
      element: () => anchorRef.current,
    });
  }, [isReloaded, isShown]);
  // A page answers print, reload and zoom for its side.
  useEffect(() => {
    if (targetId === undefined || !isShown) {
      return;
    }
    return answerForPage(() => anchorRef.current, targetId);
  }, [isShown, targetId]);

  // A chat and a task have no row over them and a new tab's row has no
  // field, and Open Location brings a field up over the head of each until
  // the caret leaves it.
  const isRowless =
    up.kind === "screen" && (chatOfTab(up) !== undefined || isTask);
  const hasAskedField = isRowless || isNewChat;
  const [isFieldAsked, setFieldAsked] = useState(false);
  useEffect(() => {
    if (!hasAskedField || !isShown) {
      return;
    }
    return offerScreenField({
      element: () => anchorRef.current,
      show: () => {
        setFieldAsked(true);
      },
    });
  }, [hasAskedField, isShown]);

  // A screen up is kept drawn once another tab or group takes its place
  // (`kept-screens.ts`), the one longest out of sight let go first.
  const setKeptScreens = useSetAtom(keptScreensAtom);
  const isKept = isKeptScreen(up);
  useEffect(() => {
    if (isShown && isKept) {
      setKeptScreens((kept) => withScreenUp(kept, up.id));
    }
  }, [isKept, isShown, setKeptScreens, up.id]);
  const isActive = useIsActiveTab();

  /** Where the page on a file up here stands now: the page tab's own, or the one a file's viewer draws. */
  const liveAddressOf = (path: string) =>
    targetId === undefined
      ? liveHostedFileAddress(windowTabs.allTabs, up.id, path)
      : liveFileAddress(targetId, path);

  /** A copy a chat kept of the file up here, shown over the file. */
  const version = computerTab?.version;
  /**
   * A file a chat's replies handed over keeps a version per reply, listed
   * from its row, and a kept copy open here turns the row into the version
   * row, whether it is shown over the file or in its place.
   */
  const versionsOf = (location: TabLocation) =>
    chatId !== undefined && location.kind === "file"
      ? {
          chatId,
          onOpen: (file: string, copy?: string) => {
            windowTabs.visitHref(
              up.id,
              copy === undefined ? fileHref(file) : versionHref(file, copy),
            );
          },
          path: version ?? location.path,
        }
      : undefined;

  /**
   * The row over what is up, and over the bookmarks bar, the one the pane
   * beside a chat draws: its arrows walk the page's own history or the
   * screen's trail, and its field sends a page somewhere else, or takes a
   * screen's tab to a site.
   */
  const row = (location: TabLocation) => {
    const versions = versionsOf(location);
    return (
      <FileVersionRows
        {...(versions
          ? { versions: { ...versions, isOverFile: version !== undefined } }
          : {})}
      >
        <TabLocationRow
          address={typedLoad.url ?? addressOfTab(up)}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          {...(location.kind === "file"
            ? { liveAddress: () => liveAddressOf(location.path) }
            : {})}
          {...(onNewTabBeside && (isPage || isFiles || isWebStart)
            ? { chat: <ChatBesideButton onClick={onNewTabBeside} /> }
            : {})}
          // A folder's list starts right under the row, so the row keeps its
          // rule there for the list's dividers to meet; every other screen
          // draws its own top.
          {...(isFiles && computerTab?.file === undefined
            ? {}
            : { className: "border-b-0" })}
          location={location}
          onBack={goBack}
          onForward={goForward}
          onSite={openTyped}
          onVisit={visitHere}
          {...(versions
            ? { placeNote: <FileVersionsButton {...versions} /> }
            : {})}
          tabId={up.id}
          {...(up.kind === "page" ? { title: up.title } : {})}
          {...rowProps}
          trailing={
            <>
              {/* The extensions' buttons go before the page's own controls. */}
              {location.kind === "page" && (
                <BrowserExtensionButtons targetId={targetId} />
              )}
              {rowProps.trailing}
            </>
          }
        />
      </FileVersionRows>
    );
  };

  // The ways the screen up reads of its tab and of the window, each one
  // function for as long as the tab is drawn: they close over the tabs as
  // they are, which change with every switch, and every row and tile on the
  // screen reads them.
  const tabWays = useSteadyCallbacks<
    Pick<GroupTab, "close" | "showPage" | "step"> &
      Pick<WindowContextValue, "openPage" | "openPath" | "openScreen"> & {
        openLinkedPage: (url: string, options?: OpenAsk) => void;
      }
  >({
    close: () => {
      closeTab(up.id);
    },
    // A link's page and path, as `PageOpenContext` and `FileOpenContext`
    // hand them on, from this tab as every open from the screen is.
    openLinkedPage: (url, options) => {
      openPageInWindow?.(url, openedHere(options));
    },
    openPage: (url, options) => appWindow.openPage(url, openedHere(options)),
    openPath: (path, options) => {
      openPathInWindow?.(path, openedHere(options));
    },
    // A chat's tasks and each task's page walk this tab in place,
    // unless it is the chat's own or a task's, which stay where they are.
    openScreen: (href, options) => {
      if (
        tasksOfHref(href) &&
        !asksOwnPlace(options) &&
        router &&
        !isChat &&
        !isTask
      ) {
        router.history.push(href);
        return;
      }
      appWindow.openScreen(href, openedHere(options));
    },
    showPage: (url) => {
      browser?.open(url, { group, replacing: up });
    },
    step: steps.go,
  });
  const groupTab: GroupTab = {
    close: tabWays.close,
    group,
    id: up.id,
    showPage: tabWays.showPage,
    step: tabWays.step,
    versionsOf: chatId,
  };

  /**
   * What the head draws over this tab, its row and bars, as part of the tab:
   * opens they ask for in a place of the window's own are asked from this
   * tab, as the screen's are, so they land on its side. The side panel is
   * the group's, and stays out.
   */
  const ofThisTab = (node: ReactNode) => (
    <GroupTabContext value={groupTab}>{node}</GroupTabContext>
  );

  // The group's side panel, drawn by the tab up on the side with the
  // keyboard, so a pick in it goes to this tab as a bookmark's does; by the
  // side that stays while that side is still opening (`drawsSidePanel`).
  const sidePanel =
    isShown && (drawsSidePanel ?? hasKeyboard) ? (
      <SidePanelHere
        group={group}
        onOpen={openHere}
        onVisit={takeOver}
        targetId={targetId}
      />
    ) : null;

  if (up.kind === "page") {
    const filePath = pageFilePath;
    const pageLocation: TabLocation =
      typedLoad.url !== undefined
        ? { isComing: true, kind: "page", url: typedLoad.url }
        : filePath === undefined
          ? { kind: "page", url: up.url ?? "" }
          : {
              asPage: true,
              kind: "file",
              name: shownName(filePath),
              path: filePath,
            };
    return (
      <Bare
        anchorRef={anchorRef}
        head={
          <>
            {ofThisTab(
              <>
                {row(pageLocation)}
                <BookmarksBar files onOpen={openHere} onVisit={takeOver} />
              </>,
            )}
            {sidePanel}
            {ofThisTab(
              <>
                <SiteSignInBar tabId={up.id} />
                <PlanSignInBar tabId={up.id} />
                <PageWaitBanner askingChat={chatId} tab={up}>
                  <SkillOffer tabId={up.id} url={up.url}>
                    <ConnectBanner tabId={up.id} url={up.url} />
                  </SkillOffer>
                </PageWaitBanner>
              </>,
            )}
          </>
        }
      >
        <div className="relative h-full">
          <div
            className="relative h-full"
            data-keyboard-home
            ref={onPageHost}
          />
          <PageAgentOverlay
            askingChat={chatId}
            hasKeyboard={hasKeyboard}
            tab={up}
          />
        </div>
        {ofThisTab(<TabFileInfo />)}
      </Bare>
    );
  }
  // Every other screen is a route of the window's own tree, under a router
  // of the tab's own; the folder says where it stands as its Finder reads it.
  // A new chat is a new tab, nowhere yet: its field is empty, with the chord
  // that takes the caret there, since the caret starts in the composer.
  const location = surfaceLocation(
    screenIdentity(up.href, { appsBySlug, chatTitles, taskTitles }).location,
    surface,
  );
  // A new tab hints at a browser with bare, quiet controls and no field,
  // since its own box takes an address; a chat is the app's own page and
  // has no row over it at all.
  // Open Location lays a field over the bare row, which stays under it so
  // nothing below moves.
  const head = !isShown ? null : isNewChat ? (
    <>
      {isFieldAsked && (
        <AskedField
          onLeft={() => {
            setFieldAsked(false);
          }}
        >
          <TabLocationRow
            location={location}
            onSite={openHere}
            onVisit={(href) => {
              windowTabs.visitHref(up.id, href);
            }}
          />
        </AskedField>
      )}
      <TabLocationRow
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        hasField={false}
        isBare
        trailing={rowProps.trailing}
        location={location}
        onBack={goBack}
        onForward={goForward}
        onSite={openHere}
        onVisit={(href) => {
          windowTabs.visitHref(up.id, href);
        }}
        reload={
          <TabRowControl
            chord="reloadPage"
            disabled
            icon={<ArrowClockwiseIcon className="size-4" />}
            label="Reload"
            onClick={noop}
          />
        }
      />
    </>
  ) : chatOfTab(up) === undefined && !isTask ? (
    row(location)
  ) : isFieldAsked ? (
    <AskedField
      onLeft={() => {
        setFieldAsked(false);
      }}
    >
      <TabLocationRow
        address={addressOfTab(up)}
        location={location}
        // The chat stays: what the field names is picked over it, which
        // leaves it open (`pickAskOf`), and a chat takes its place.
        onSite={(url) => {
          appWindow.openPage(url, pickAskOf("here", up.id));
        }}
        onVisit={(href) => {
          appWindow.openScreen(href, pickAskOf("here", up.id));
        }}
      />
    </AskedField>
  ) : null;
  const content = router ? (
    <NewTabBesideContext value={onNewTabBeside}>
      <RouterProvider
        key={`${groupTabRouterKey(router) ?? ""} ${reloads.toString()}`}
        router={router}
      />
    </NewTabBesideContext>
  ) : null;
  return (
    <Bare
      anchorRef={anchorRef}
      head={
        // A screen kept drawn out of sight has no rows over it: they are
        // the tab up's.
        isShown && (
          <>
            {ofThisTab(
              <>
                {head}
                {/* The bar belongs to the web: a page's, and the web's start,
                  which it always stands over. */}
                {isWebStart && (
                  <BookmarksBar
                    bleeds
                    files
                    // The start page's own panel says how to keep one.
                    hasHint={!showsNoBookmarksPanel}
                    isAlwaysShown
                    onOpen={openHere}
                    onVisit={takeOver}
                  />
                )}
              </>,
            )}
            {sidePanel}
            {drawsPage &&
              ofThisTab(<PageWaitBanner askingChat={chatId} tab={up} />)}
          </>
        )
      }
    >
      {drawsPage && (
        <PageAgentOverlay
          askingChat={chatId}
          hasKeyboard={hasKeyboard}
          tab={up}
        />
      )}
      <GroupTabContext key={visitIdOf(up)} value={groupTab}>
        <TabStandingContext value={{ hasKeyboard, isShown }}>
          <RowSlotsContext value={slots}>
            {/* A plain link no part of the screen answers is followed as the
            window's surface follows one, asked from this tab. */}
            <LinkSurface>
              <WindowContext
                value={{
                  ...appWindow,
                  openPage: tabWays.openPage,
                  openScreen: tabWays.openScreen,
                }}
              >
                {/* A chat opens at its end, as it always does, rather than where
              it was left. */}
                {/* One shape for every screen, so a tab moving between a chat
              and another screen keeps its page rather than drawing it
              afresh. */}
                <FileOpenContext value={openPathInWindow && tabWays.openPath}>
                  <PageOpenContext
                    value={openPageInWindow && tabWays.openLinkedPage}
                  >
                    <KeptScrolls
                      href={up.href}
                      isKept={!isChat && !isNewChat}
                      isShown={isShown}
                      {...(router ? { router } : {})}
                      tabId={up.id}
                      visitId={visitIdOf(up)}
                    >
                      <div
                        className={
                          isChat || isNewChat ? "relative h-full" : "contents"
                        }
                      >
                        {/* Out of sight, it waits as a window tab behind the one up
                      does: what it reads on a clock, it reads when it is back. */}
                        <ActiveTabProvider isActive={isActive && isShown}>
                          {content}
                        </ActiveTabProvider>
                      </div>
                    </KeptScrolls>
                    {isShown && !isFiles && <TabFileInfo />}
                  </PageOpenContext>
                </FileOpenContext>
              </WindowContext>
            </LinkSurface>
          </RowSlotsContext>
        </TabStandingContext>
      </GroupTabContext>
    </Bare>
  );
}

/** The screens Reload draws again: a chat, the built-in pages and the debug pages. */
const RELOADED_SCREENS = new Set<Screen["kind"]>([
  "activity",
  "apps",
  "bookmarks",
  "browser",
  "chat",
  "debug",
  "extensions",
  "chats",
  "help",
  "projects",
  "scheduled",
  "settings",
]);

/** A row laid over the head of a screen that draws none, with the caret in its field, until the caret leaves it. */
function AskedField({
  children,
  onLeft,
}: {
  children: ReactNode;
  onLeft: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current?.querySelector("input");
    if (box) {
      editField(box);
    }
  }, []);
  return (
    <div
      className="absolute inset-x-0 top-0 z-30"
      onKeyDown={(event) => {
        // Escape in an empty field, which has no place to go back to (a new
        // tab's), puts the field away as it does one showing its place.
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          event.target instanceof HTMLInputElement &&
          event.target.value === ""
        ) {
          leaveField(event.target);
        }
      }}
      onBlur={(event) => {
        // The window losing the keyboard takes it from the box only until
        // the window has it again.
        if (
          document.hasFocus() &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          onLeft();
        }
      }}
      ref={ref}
    >
      {children}
    </div>
  );
}

/** What a card holds, edge to edge with nothing around it: the pane's own look. */
function Bare({
  anchorRef,
  children,
  head,
}: {
  anchorRef?: Ref<HTMLDivElement>;
  children: ReactNode;
  head?: ReactNode;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  return (
    <div
      // Its own stack, so what a screen draws under everything (a project
      // page's wash) stays over its ground.
      className="relative isolate flex h-full flex-col bg-background"
      // Where what the pane shows finds the row over it (`PageErrorLayout`).
      data-tab-pane=""
      ref={anchorRef}
    >
      <PageFrameContext value={frameRef}>{head}</PageFrameContext>
      <div className="min-h-0 flex-1" ref={frameRef}>
        {children}
      </div>
    </div>
  );
}
