import { visitIdOf } from "@/shared/window/tab-history";
import { ChatAskIcon } from "@/client/components/icons/chat-ask-icon";
import { type WindowTab } from "@/shared/window/window-tab";
import { PageFavicon } from "@/client/components/favicon";
import { SpeakerMuteIcon } from "@/client/components/icons/two-state-icons";
import { getGuest } from "@/client/lib/browser-pool";
import { dropdownMenuComponents } from "@/client/components/ui/menu-components";
import { draftsAtom } from "@/client/drafts/store";
import { useTargetsAgentActivity } from "@/client/hooks/use-target-agent-activity";
import { cn } from "@/client/lib/utils";
import {
  browserTargetOf,
  type ChatId,
  parseBrowserTargetId,
} from "@instrument-org/workspace/client";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { type ReactNode, useContext, useRef, useState } from "react";

import { AgentPointerMark } from "./agent-pointer-mark";
import { tabTooltip } from "./app-tab-strip";
import { useAppsBySlug } from "./apps-by-slug";
import {
  ChatTabItems,
  ChatTabRenameField,
  DraftTabItems,
} from "./chat-tab-menu";
import { chatListOptions } from "./chat-list-query";
import { ChatMark, WorkingMark } from "./chat-mark";
import { type Chat, type Project } from "./chats";
import { ShellContext } from "./shell-context";
import { useTasksOf } from "./child-tasks-query";
import { useComputerVolumes, useKnownICloudApps } from "./computer-volumes";
import { useDeleteChat } from "./delete-chat";
import { useTabPictures } from "./tab-pictures";
import { namedTab, useFileTabTitles } from "./file-tab-titles";
import { pageIdOfTab } from "./hosted-page";
import { CaptureTabIcon, usePageCaptures } from "./page-capture-mark";
import {
  MediaMarkIcon,
  mediaMarkOf,
  PageSoundButton,
  soundOf,
  usePageMedia,
  useSetPagesMuted,
} from "./page-media-mark";
import { BusyPageMark, useBusyPages } from "./page-busy-mark";
import { usePageWaits } from "./page-wait";
import { useProjectsById } from "./projects-by-id";
import { type ScreenNames } from "./screen-presentation";
import { tabTitle } from "./tab-title";
import { siteTabTitles } from "./site-tab-titles";
import { tasksOfHref } from "./tab-location";
import {
  type TabAction,
  useFrontTabActions,
  useTabActionsFor,
} from "./tab-actions";
import { chatOfTab, draftOfTab } from "@/shared/window/tab-model";
import { askChatHead } from "./chat-head-requests";
import { TabMenuAtPoint, TabMenuItems, TabPlaceItems } from "./tab-menu-items";
import { ScreenMark } from "./screen-mark";
import { type StripTab, TabStrip } from "./tab-strip";
import { GroupToMoveToRow, useGroupsToMoveTo } from "./move-to-group";
import { useChatsUpIn, useWindowTabs } from "./window-tabs";
import { isOnEmptySpace, WindowSpaceMenu } from "./window-space-menu";

/**
 * A tab group's tabs, across the head of the work's card: what its agent
 * browses and the person opened, oldest at the left, narrowing to icons when
 * there are many. They are the window's own strip, so they open, close,
 * reorder and answer the keyboard as the window's tabs do. The new tab
 * control follows them, and the row keeps what it is given at its right end.
 */
export function PaneTabs({
  carriedKey,
  side = 0,
  split,
  chatTitles,
  chords,
  className,
  chosenId,
  heldAt,
  lead,
  onClose,
  onDuplicate,
  onNew,
  onSelect,
  newMenu,
  onTabPress,
  pressedId,
  reopen,
  tabs,
  taskTitles,
  trailing,
}: {
  /** A tab being carried off the row, by its strip key, which gives its place up to the tabs beside it. */
  carriedKey?: string | undefined;
  chatTitles: ScreenNames["chatTitles"];
  /** The keys that pick each tab, by tab id, while their modifier is held. */
  chords?: ReadonlyMap<string, string> | undefined;
  chosenId: string | undefined;
  /** The row's ground and the room at its ends, as the card it heads draws them. */
  className?: string;
  /** A tab in the pointer's hand, by its strip key, drawn with its left edge `grabX` left of the pointer. */
  heldAt?: { grabX: number; key: string } | undefined;
  /** What stands ahead of the tabs: room for the traffic lights while the sidebar is closed, and the chat's tab while the chat is the whole group. */
  lead?: ReactNode;
  onClose: (id: string) => void;
  /** A copy of the tab beside it in the pane: a page at its address, a screen at its own. */
  onDuplicate: (tab: WindowTab) => void;
  /** A new tab in the group. */
  onNew: () => void;
  onSelect: (id: string) => void;
  /** A press on a tab, by its strip key, which may become a drag. */
  onTabPress?: (key: string, event: React.PointerEvent<HTMLElement>) => void;
  /** A tab whose page a press put up ahead of the render, drawn selected in the strip until the render makes it `chosenId`. */
  pressedId?: string | undefined;
  /** What a right click on the plus offers: the tabs and groups closed lately (`RecentlyClosedMenu`). */
  newMenu?: ReactNode;
  /** The last thing the window closed back, as Shift+Cmd+T does; with it, the row's empty space has the window's menu. */
  reopen?: (() => void) | undefined;
  /** Which side of its group the strip heads, which a drag along it reads it by (`data-group-tabs`). */
  side?: 0 | 1;
  /** What a tab's menu does with the group's sides; none for a strip of no group's. */
  split?: SplitMenuActions;
  tabs: readonly WindowTab[];
  taskTitles: ScreenNames["taskTitles"];
  /** What the row keeps at its right end: the room for the caption buttons off the Mac. */
  trailing?: ReactNode;
}) {
  const appsBySlug = useAppsBySlug();
  // The chat whose versions of a file a tab may have up: the one its group
  // has up, as the tab's row reads it.
  const groups = [
    ...new Set(
      tabs.flatMap((tab) => (tab.group === undefined ? [] : [tab.group])),
    ),
  ].join("\n");
  const chatsUp = useChatsUpIn(groups);
  const volumes = useComputerVolumes();
  const iCloudApps = useKnownICloudApps();
  const fileTitles = useFileTabTitles(tabs.map(namedTab));
  const captures = usePageCaptures();
  const media = usePageMedia();
  const busy = useBusyPages();
  const pictures = useTabPictures(tabs);
  const { data: chats } = useQuery(chatListOptions());
  // The page each tab draws, a file tab's included (`pageIdOfTab`).
  const { allTabs } = useWindowTabs();
  const pageIds = tabs.map((tab) => pageIdOfTab(allTabs, tab));
  const driven = useTargetsAgentActivity(
    // A bookmark held over the strip stands in as a page with no browser
    // view of its own, under an id that is no tab's.
    pageIds.flatMap((id) => {
      const target = id === undefined ? null : parseBrowserTargetId(id);
      return target ? [target] : [];
    }),
  );
  // The one tab each working agent is on now, of those it used this turn.
  const { data: inUse } = useQuery(
    rpcClient.workspace.browser.live.inUse.experimental_liveOptions(),
  );
  const taskOf = (tab: WindowTab) =>
    tab.kind === "page" ? undefined : tasksOfHref(tab.href);
  const tasks = useTasksOf(
    tabs.flatMap((tab) => {
      const named = taskOf(tab);
      return named?.chat === undefined
        ? []
        : [{ chat: named.chat, id: named.task }];
    }),
  );
  // The pages a chat waits on the person in, asked of the chat the page's
  // banner asks: the one whose agent opened it, else the chat up in its group.
  const waiting = usePageWaits(
    tabs.flatMap((tab, index) => {
      if (pageIds[index] === undefined) {
        return [];
      }
      const chat =
        tab.openedBy ??
        (tab.group === undefined
          ? undefined
          : chatsUp[groups.split("\n").indexOf(tab.group)]);
      return chat === undefined
        ? []
        : [{ chat, id: tab.id, tabAgentId: tab.id }];
    }),
  );
  const [menu, setMenu] = useState<{ key: string; x: number; y: number }>();
  const [spaceMenu, setSpaceMenu] = useState<{ x: number; y: number }>();
  // What a row of the menu does once the menu has let go of the keyboard,
  // for a row that puts it somewhere of its own: a rename's field.
  const afterMenu = useRef<(() => void) | null>(null);
  // The chat tab being renamed in place, by its strip key.
  const [renaming, setRenaming] = useState<string>();
  const deleteChat = useDeleteChat();
  const projects = useProjectsById();
  const tabOf = (key: string) => tabs.find((tab) => tab.id === key);
  // Worked out after the hooks, so the React Compiler keeps the tabs as drawn
  // until one of these changes.
  const chatUpIn = (group: string) =>
    chatsUp[groups.split("\n").indexOf(group)];
  const names = {
    appsBySlug,
    chatTitles,
    ...(fileTitles ? { fileTitles } : {}),
    projects,
    taskTitles,
    iCloudApps,
    ...(volumes ? { volumes } : {}),
  };

  const whole = tabs.map((tab) => {
    const key = tab.id;
    if (tab.kind === "page") {
      const url = tab.url ?? tab.openedUrl;
      return { key, title: tabTitle(tab, names), url };
    }
    return { key, title: tabTitle(tab, names) };
  });
  // Pages of one site say only what tells them apart, as the window's do.
  const short = siteTabTitles(whole);
  const drivenIds: ReadonlySet<string> = new Set(driven.keys());
  const upId = pressedId ?? chosenId;
  const presented = tabs.map((tab, index): StripTab => {
    const named = whole[index] ?? { key: tab.id, title: "" };
    let tooltip: StripTab["tooltip"];
    if (tab.kind !== "page") {
      tooltip = tabTooltip(tab.href, named);
    } else if (named.url !== undefined) {
      tooltip = tabTooltip("", named);
    }
    // The tab up on its side is there to look at.
    const picture = tab.id === chosenId ? undefined : pictures.get(tab.id);
    const chat = chatOfTab(tab);
    const listed =
      chat === undefined ? undefined : chats?.find((each) => each.id === chat);
    let icon: ReactNode = null;
    // A page using the microphone or camera wears that in place of its
    // favicon, so the tab in a call is the one to look for.
    const capture =
      tab.kind === "page"
        ? captures.find(
            ({ sharing, targetId, using }) =>
              (using.audio || using.video || sharing !== null) &&
              targetId === browserTargetOf(visitIdOf(tab)),
          )
        : undefined;
    // A page a chat waits on the person in wears the asking bubble in place
    // of its favicon, as the page's banner does.
    const isWaiting = waiting.has(tab.id);
    // A chat or a task at work shows the spinner in its mark's place and
    // shimmers its tab's name, as a page its agent is using does, the tab up
    // included. A chat with a question waiting is not at work: its mark's
    // dot asks instead.
    const task = taskOf(tab);
    const isScreenWorking =
      listed?.status === "working" ||
      (task !== undefined && tasks.get(task.task)?.working === true);
    const target =
      (tab.kind === "page" && parseBrowserTargetId(visitIdOf(tab))) ||
      undefined;
    // What its page plays, after its name, where Chromium puts it.
    const mediaMark =
      target === undefined ? undefined : mediaMarkOf(media, [target]);
    // A page that keeps using a lot of CPU, before what it plays.
    const isBusy = target !== undefined && busy.includes(target);
    if (capture) {
      icon = (
        <CaptureTabIcon
          paused={capture.paused}
          sharing={capture.sharing}
          using={capture.using}
        />
      );
    } else if (isWaiting) {
      icon = <ChatAskIcon className="size-3.5 shrink-0" />;
    } else if (tab.kind === "page") {
      icon = (
        <PageFavicon
          className="size-3.5"
          favicon={tab.favicon}
          hasTooltip={false}
          url={tab.url ?? tab.openedUrl ?? ""}
        />
      );
    } else if (chat !== undefined) {
      icon = <ChatMark chat={listed} />;
    } else if (isScreenWorking) {
      icon = <WorkingMark />;
    } else {
      icon = (
        <ScreenMark
          appsBySlug={appsBySlug}
          chatId={tab.group === undefined ? undefined : chatUpIn(tab.group)}
          chatTitles={chatTitles}
          href={tab.href}
        />
      );
    }
    // The tab up shows the agent's pointer in its page. A page in a call or
    // waiting on the person keeps its own mark whole.
    const pageId = pageIds[index];
    if (
      tab.id !== upId &&
      !capture &&
      !isWaiting &&
      pageId !== undefined &&
      inUse?.some(({ targetId }) => targetId === browserTargetOf(pageId))
    ) {
      icon = <AgentPointerMark>{icon}</AgentPointerMark>;
    }
    const chord = chords?.get(tab.id);
    return {
      ...(chord === undefined ? {} : { chord }),
      ...(chat !== undefined && renaming === named.key
        ? {
            field: (
              <ChatTabRenameField
                chatId={chat}
                onDone={() => {
                  setRenaming(undefined);
                }}
              />
            ),
          }
        : {}),
      ...(isWaiting && !capture
        ? {
            glintIcon: <ChatAskIcon className="size-3.5 shrink-0" />,
            isWaiting: true,
          }
        : {}),
      ...((mediaMark || isBusy) && target !== undefined
        ? {
            badge: (
              <>
                {isBusy && <BusyPageMark className="size-5" />}
                {mediaMark === "pictureInPicture" ? (
                  <span className="grid size-4 shrink-0 place-items-center">
                    <MediaMarkIcon className="size-3.5" mark={mediaMark} />
                  </span>
                ) : (
                  mediaMark && (
                    // The X's 20px box and hover.
                    <PageSoundButton
                      className="size-5 hover:bg-foreground/10"
                      targetId={target}
                    />
                  )
                )}
              </>
            ),
          }
        : {}),
      icon,
      // A page waiting on the person is not at work: its bubble glints instead.
      isWorking:
        !isWaiting && (isScreenWorking || drivenIds.has(pageIds[index] ?? "")),
      key: named.key,
      title: short.get(named.key) ?? named.title,
      ...(tooltip || picture !== undefined
        ? {
            tooltip: {
              title: named.title,
              ...tooltip,
              ...(picture === undefined ? {} : { picture }),
            },
          }
        : {}),
    };
  });
  const chosen = tabs.find((tab) => tab.id === upId);
  const menuTab = menu ? tabOf(menu.key) : undefined;

  return (
    <div
      className={cn(
        "window-controls flex h-10 shrink-0 items-center pr-1.5 [-webkit-app-region:drag] [&_[role=tab]]:[-webkit-app-region:no-drag] [&_button]:[-webkit-app-region:no-drag]",
        className,
      )}
      data-group-tabs={side}
      onContextMenu={
        reopen &&
        ((event) => {
          if (!isOnEmptySpace(event)) {
            return;
          }
          event.preventDefault();
          setSpaceMenu({ x: event.clientX, y: event.clientY });
        })
      }
    >
      {lead}
      <TabStrip
        carriedKey={carriedKey}
        heldAt={heldAt}
        // The first tab starts where the location row's back button does:
        // 4px in, as far as it is from the pane's top, or past the toggle.
        className={cn("min-w-0 flex-1 pr-0", lead ? "pl-1.5" : "pl-1")}
        {...(split ? { groupKey: split.group } : {})}
        label={
          split?.hasOtherSide
            ? side === 0
              ? "Left side tabs"
              : "Right side tabs"
            : "Tabs"
        }
        {...(newMenu ? { newMenu } : {})}
        onNew={onNew}
        onClose={(key) => {
          const tab = tabOf(key);
          if (tab) {
            onClose(tab.id);
          }
        }}
        onContextMenu={(key, event) => {
          event.preventDefault();
          setMenu({ key, x: event.clientX, y: event.clientY });
        }}
        {...(onTabPress ? { onTabPress } : {})}
        onSelect={(key) => {
          const tab = tabOf(key);
          if (tab) {
            onSelect(tab.id);
          }
        }}
        selectedKey={chosen ? chosen.id : undefined}
        tabs={presented}
      />
      {trailing}
      <TabMenuAtPoint
        // Down once its tab is gone, so no empty menu is left open.
        at={menuTab ? menu : undefined}
        onCloseAutoFocus={(event) => {
          const next = afterMenu.current;
          if (next) {
            afterMenu.current = null;
            event.preventDefault();
            next();
          }
        }}
        onDismiss={() => {
          setMenu(undefined);
        }}
      >
        {menuTab && (
          <PaneTabMenu
            isChosen={menuTab.id === chosenId}
            onClose={onClose}
            onDelete={deleteChat}
            onDuplicate={onDuplicate}
            onRename={() => {
              const key = menuTab.id;
              afterMenu.current = () => {
                setRenaming(key);
              };
            }}
            {...(split ? { split } : {})}
            tab={menuTab}
            tabs={tabs}
            title={whole[tabs.indexOf(menuTab)]?.title ?? ""}
          />
        )}
      </TabMenuAtPoint>
      {reopen && (
        <TabMenuAtPoint
          at={spaceMenu}
          onDismiss={() => {
            setSpaceMenu(undefined);
          }}
        >
          <WindowSpaceMenu
            kind="tab"
            onNew={onNew}
            onReopenLast={reopen}
            sides={
              split && {
                hasKeyboard: split.hasKeyboard,
                onCloseSplit: split.onCloseSplit,
                onJoinSides: split.onJoinSides,
                onNewTabInSplit: split.onNewChatInSplit,
              }
            }
          />
        </TabMenuAtPoint>
      )}
    </div>
  );
}

const NO_CHATS: readonly never[] = [];
const NO_CHAT_TITLES = new Map<ChatId, string>();
const NO_PROJECTS: readonly Project[] = [];

/** What a tab's menu does with the sides of its group, each for the tab it was raised on. */
export interface SplitMenuActions {
  /** Whether the group has a second side. */
  hasOtherSide: boolean;
  /** The group this strip is a side of. */
  group: string;
  /** The group's two sides made one; none for a group of one side. */
  onJoinSides: (() => void) | undefined;
  /** The tab to a new tab group of its own, up in the window; none for a group's only tab, which would make the same group again. */
  onMoveToNewGroup: ((tab: WindowTab) => void) | undefined;
  /** The tab to a window of its own; none for the window's only tab. */
  onMoveToNewWindow: ((tab: WindowTab) => void) | undefined;
  /** The tab to the other side, made where the group has one side. */
  onMoveToOtherSide: (tab: WindowTab) => void;
  /** The tab to the end of another of the window's tab groups, the window staying where it is (`useMoveTabToGroup`). */
  onMoveToGroup: (tab: WindowTab, group: string) => void;
  /** The tab to another open window, by its id. */
  onMoveToWindow: (tab: WindowTab, windowId: string) => void;
  /** A new chat on the other side, made where the group has one side. */
  onNewChatInSplit: () => void;
  /** This strip's whole side closed; none for a group of one side. */
  onCloseSplit: (() => void) | undefined;
  /** This strip's side has the keyboard, so the side chords are its. */
  hasKeyboard: boolean;
  /** A copy of the tab on the other side, made where the group has one side. */
  onOpenInSplit: (tab: WindowTab) => void;
  /** The group's two sides traded; none for a group of one side. */
  onSwapSides: (() => void) | undefined;
}

/**
 * Where a tab's menu can put the tab, for the tab it was raised on: to the
 * other side, or, for its side's only tab, the sides swapped, since moving
 * it over would join them; a copy on the other side where the group has one
 * side and one tab; the sides joined; another tab group or a new one;
 * another window or a new one.
 */
function useTabPlacing({
  split,
  tab,
  tabs,
}: {
  split: SplitMenuActions | undefined;
  tab: WindowTab;
  /** The tabs of the side the tab is on. */
  tabs: readonly WindowTab[];
}) {
  const otherWindows = useQuery(
    rpcClient.window.live.others.experimental_liveOptions(),
  ).data;
  // A strip drawn outside the app window's shell has no window's groups to
  // list.
  const shell = useContext(ShellContext);
  const groups = useGroupsToMoveTo(split?.group, {
    chatTitles: shell?.chatTitles ?? NO_CHAT_TITLES,
    enabled: shell !== null,
    projects: shell?.projects ?? NO_PROJECTS,
  });
  if (split === undefined) {
    return {
      moveToGroup: undefined,
      moveToWindow: undefined,
      onJoinSides: undefined,
      onMoveToNewGroup: undefined,
      onMoveToNewWindow: undefined,
      onMoveToOtherSide: undefined,
      onOpenInSplit: undefined,
      onSwapSides: undefined,
    };
  }
  const {
    hasOtherSide,
    onJoinSides,
    onMoveToGroup,
    onMoveToNewGroup,
    onMoveToNewWindow,
    onMoveToWindow,
    onSwapSides,
  } = split;
  // A side's only tab moved over would leave the side it was on empty:
  // beside another side the sides trade places instead, and alone in its
  // group a copy goes over.
  const isOnlyOnSide = tabs.length < 2;
  return {
    moveToGroup: {
      groups: (shell === null ? [] : groups).map(({ shownProject, row }) => ({
        group: row.entry.group,
        row: <GroupToMoveToRow shownProject={shownProject} row={row} />,
      })),
      onMove: (group: string) => {
        onMoveToGroup(tab, group);
      },
    },
    moveToWindow:
      otherWindows && otherWindows.length > 0
        ? {
            onMove: (windowId: string) => {
              onMoveToWindow(tab, windowId);
            },
            windows: otherWindows,
          }
        : undefined,
    onJoinSides,
    onMoveToNewGroup:
      onMoveToNewGroup &&
      (() => {
        onMoveToNewGroup(tab);
      }),
    onMoveToNewWindow:
      onMoveToNewWindow &&
      (() => {
        onMoveToNewWindow(tab);
      }),
    onMoveToOtherSide: isOnlyOnSide
      ? undefined
      : () => {
          split.onMoveToOtherSide(tab);
        },
    onOpenInSplit:
      isOnlyOnSide && !hasOtherSide
        ? () => {
            split.onOpenInSplit(tab);
          }
        : undefined,
    onSwapSides: isOnlyOnSide ? onSwapSides : undefined,
  };
}

/**
 * A group tab's menu (`TabMenuItems`): where it can put the tab
 * (`useTabPlacing`), then what copies it and closes it or the tabs around
 * it. A chat's tab has the chat's own
 * items after those, and a new chat's tab with a draft has the draft's.
 */
function PaneTabMenu({
  isChosen,
  onClose,
  onDelete,
  onDuplicate,
  onRename,
  split,
  tab,
  tabs,
  title,
}: {
  isChosen: boolean;
  onClose: (id: string) => void;
  /** Asks before the chat a chat tab is on goes to the trash. */
  onDelete: (chat: Chat) => void;
  onDuplicate: (tab: WindowTab) => void;
  /** Renames the chat a chat tab is on, in the tab, once the menu is down. */
  onRename: () => void;
  split?: SplitMenuActions;
  tab: WindowTab;
  tabs: readonly WindowTab[];
  /** What the tab is called, which a bookmark of it is named. */
  title: string;
}) {
  const offered = useTabActionsFor()(tab, title);
  const front = useFrontTabActions({ chats: NO_CHATS, tab, title });
  const page =
    tab.kind === "page" ? browserTargetOf(visitIdOf(tab)) : undefined;
  const sound = soundOf(usePageMedia(), page === undefined ? [] : [page]);
  const setMuted = useSetPagesMuted();
  // A page that is not loaded has nothing to reload, and loads afresh as its
  // tab comes up.
  const actions: TabAction[] = [
    ...(front?.kind === "file"
      ? front.actions
      : page !== undefined && !getGuest(page)
        ? offered.filter((action) => action.id !== "reload")
        : offered),
    ...(sound
      ? [
          {
            icon: <SpeakerMuteIcon className="size-4" isMuted={!sound.mutes} />,
            id: "sound",
            label: sound.mutes ? "Mute Tab" : "Unmute Tab",
            run: () => {
              setMuted(sound.targetIds, sound.mutes);
            },
          },
        ]
      : []),
  ];
  const index = tabs.findIndex((each) => each.id === tab.id);
  const closing = (closed: readonly WindowTab[]) =>
    closed.length === 0
      ? undefined
      : () => {
          for (const each of closed) {
            onClose(each.id);
          }
        };
  const placing = useTabPlacing({ split, tab, tabs });
  const chat = chatOfTab(tab);
  const draftId = draftOfTab(tab);
  const draft = useAtomValue(draftsAtom).find((each) => each.id === draftId);
  return (
    <TabMenuItems
      {...placing}
      actions={actions}
      components={dropdownMenuComponents}
      isSelected={isChosen}
      onClose={() => {
        onClose(tab.id);
      }}
      onCloseOthers={closing(tabs.filter((each) => each.id !== tab.id))}
      onCloseToLeft={closing(tabs.slice(0, Math.max(index, 0)))}
      onCloseToRight={closing(index === -1 ? [] : tabs.slice(index + 1))}
      onDuplicate={() => {
        onDuplicate(tab);
      }}
      onNewChatInSplit={split?.onNewChatInSplit}
      onCloseSplit={split?.onCloseSplit}
      own={
        chat !== undefined ? (
          <ChatTabItems
            chatId={chat}
            components={dropdownMenuComponents}
            onArchived={() => {
              onClose(tab.id);
            }}
            onDelete={onDelete}
            onRename={onRename}
          />
        ) : draft !== undefined ? (
          <DraftTabItems components={dropdownMenuComponents} draft={draft} />
        ) : undefined
      }
    />
  );
}

/**
 * The menu of a side's only tab, which draws no strip, for a right click on
 * its row's field: what the tab's menu in a strip offers (`PaneTabMenu`),
 * its chat renamed in the chat's head.
 */
export function OneTabMenu({
  onClose,
  onDuplicate,
  split,
  tab,
  title,
}: {
  onClose: (id: string) => void;
  onDuplicate: (tab: WindowTab) => void;
  split: SplitMenuActions;
  tab: WindowTab;
  title: string;
}) {
  const deleteChat = useDeleteChat();
  return (
    <PaneTabMenu
      isChosen
      onClose={onClose}
      onDelete={deleteChat}
      onDuplicate={onDuplicate}
      onRename={() => {
        askChatHead(tab.id, "rename");
      }}
      split={split}
      tab={tab}
      tabs={[tab]}
      title={title}
    />
  );
}

/** Where the menu of a side's only tab can put it, for the top of its page's ⋮ menu (`TabPlaceItems`). */
export function OneTabPlaceItems({
  split,
  tab,
}: {
  split: SplitMenuActions;
  tab: WindowTab;
}) {
  const placing = useTabPlacing({ split, tab, tabs: [tab] });
  return (
    <TabPlaceItems
      components={dropdownMenuComponents}
      moveToGroup={placing.moveToGroup}
      moveToWindow={placing.moveToWindow}
      onJoinSides={placing.onJoinSides}
      onMoveToNewGroup={placing.onMoveToNewGroup}
      onMoveToNewWindow={placing.onMoveToNewWindow}
      onSwapSides={placing.onSwapSides}
    />
  );
}
