import { displayLocale } from "@/client/lib/display-locale";
import { featuresAtom } from "@/client/atoms/features";
import { pastedAddressInField } from "@/client/lib/pasted-address";
import { noResultsFor } from "@/client/lib/no-results";
import { SystemThemeIcon } from "@/client/components/icons/system-theme-icon";
import { TabGroupIcon } from "@/client/components/icons/tab-group-icon";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import { RelativeTime } from "@/client/components/relative-time";
import { bookmarkedChatsAtom, keptPathsAtom } from "@/client/bookmarks/store";
import { InstrumentGlyph } from "@/client/components/wordmark";
import { AddressMark } from "@/client/components/window/app-chip";
import { type CloseChord } from "@/client/atoms/tab-navigation-block";
import {
  commandMenuAllTabsAtom,
  commandMenuBackAtom,
  commandMenuEscapeAtom,
  commandMenuOpenAtom,
  commandMenuMovingTabAtom,
} from "@/client/atoms/command-menu";
import { openBuiltInPage } from "@/client/atoms/page-requests";
import { openSettings } from "@/client/atoms/settings-modal";
import { SCREENS } from "@/shared/instrument-screens";
import { openClearBrowsingData } from "@/client/atoms/clear-browsing-data-modal";
import { type WindowTab } from "@/shared/window/window-tab";
import { openShortcutGuide } from "@/client/atoms/shortcut-guide-modal";
import { CHATS_HREF } from "@/client/atoms/window";
import { APPS_HREF } from "@/shared/window/window-tab";
import { openAddressBy } from "@/client/bookmarks/open-address";
import { noteHttpsByDefault } from "@/client/hooks/use-browser-history";
import { PageFavicon } from "@/client/components/favicon";
import { useSearchPicks } from "@/client/hooks/use-search-picks";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import {
  drawsEntry,
  SETTINGS_INDEX,
  settingsTabTitle,
} from "@/client/components/settings/settings-index";
import { useSettingsTabs } from "@/client/components/settings/use-settings-tabs";
import { fileHref, folderHref, missingPathHref } from "@/shared/computer-href";
import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import { useTheme } from "@/client/components/theme-provider";
import { CommandShortcut } from "@/client/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { AppIcon } from "@/client/components/window/app-icon";
import { FilePicture } from "@/client/components/window/file-picture";
import { AllTabsMenu } from "@/client/components/window/command-menu-all-tabs";
import {
  type AppsBySlug,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { useShowChatGroup } from "@/client/components/window/chat-group";
import { ChatMessageCount } from "@/client/components/window/chat-message-count";
import { ChatTypeIcon } from "@/client/components/window/chat-glyph";
import { ChatMark } from "@/client/components/window/chat-mark";
import {
  activityLabel,
  byLastUserMessage,
  type Chat,
  type Project,
  projectSearch,
} from "@/client/components/window/chats";
import { GroupRowLines } from "@/client/components/window/group-row-lines";
import { HoldMarks } from "@/client/components/window/hold-marks";
import { websiteOfApp } from "@/client/components/window/app-website";
import { type OpenGroupRow } from "@/client/components/window/open-group-rows";
import {
  useGroupsToMoveTo,
  useMoveTabToGroup,
  useMoveTabToNewGroup,
} from "@/client/components/window/move-to-group";
import { chatOfTab } from "@/shared/window/tab-model";
import { showsSame } from "@/shared/window/window-href";
import { settingsHrefOf } from "@/client/components/settings/settings-href";
import { useMinuteClock } from "@/client/components/window/use-minute-clock";
import { useWindowTabs } from "@/client/components/window/window-tabs";
import {
  findNamed,
  type Found,
  type Named,
  bestMatches,
  rangesOf,
} from "@/client/components/window/name-search";
import {
  type SearchThing,
  useSearchSources,
} from "@/client/components/window/search-sources";
import { FolderMark } from "@/client/components/window/folder-mark";
import { useShell } from "@/client/components/window/shell-context";
import { ScreenMark } from "@/client/components/window/app-chip";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { useFrontTabActions } from "@/client/components/window/tab-actions";
import { useMenuCommands } from "@/client/components/window/command-menu-commands";
import { useRestartToUpdate } from "@/client/components/update-status-indicator";
import { ProjectMark } from "@/client/components/window/project-mark";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import {
  locateTypedPath,
  type MissedPath,
  missedPathNotice,
  shownTypedPath,
  typedPathHere,
} from "@/client/lib/locate-typed-path";
import { typedFileName } from "@/shared/typed-path";
import { webSearchLabel, webSearchUrl } from "@/shared/resolve-url-or-search";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { typedAddress } from "@/client/lib/typed-address";
import { afterNextPaint } from "@/client/lib/tab-view-state";
import { cn } from "@/client/lib/utils";
import {
  bareAddress,
  isSearchWords,
  pastSearches,
} from "@/shared/window/omnibar-match";
import {
  foldWords,
  MATCH_STEPS,
  matchName,
  NO_MATCH,
} from "@/shared/name-match";
import { rememberedPicks } from "@/shared/remembered-picks";
import {
  ExcerptText,
  RowText,
  whereOfAddress,
} from "@/client/components/window/row-text";
import {
  isKnownSite,
  TypedAddressMark,
  typedAddressLabel,
  typedAddressName,
} from "@/client/components/window/typed-address-row";
import { rpcClient } from "@/client/rpc/client";
import { NEW_SKILL_ASK } from "@/client/lib/new-skill-ask";
import { NEW_SCHEDULED_CHAT_WORDS } from "@/shared/new-scheduled-chat";
import { isProvidedSource } from "@/client/lib/skill-source";
import { WindowContext } from "@/client/components/window/context";
import { SHORTCUTS, type ShortcutAccelerator } from "@/shared/shortcuts";
import {
  WINDOW_MENU_SHORTCUTS,
  WINDOW_SHORTCUTS,
} from "@/shared/window-shortcuts";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { BugIcon } from "@phosphor-icons/react/Bug";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { ArrowsInIcon } from "@phosphor-icons/react/ArrowsIn";
import { ArchiveIcon } from "@phosphor-icons/react/Archive";
import { StarIcon } from "@phosphor-icons/react/Star";
import { BroomIcon } from "@phosphor-icons/react/Broom";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react/ArrowsClockwise";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { FlaskIcon } from "@phosphor-icons/react/Flask";
import { KeyboardIcon } from "@phosphor-icons/react/Keyboard";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { MoonIcon } from "@phosphor-icons/react/Moon";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { SunIcon } from "@phosphor-icons/react/Sun";
import { TabsIcon } from "@phosphor-icons/react/Tabs";
import { WrenchIcon } from "@phosphor-icons/react/Wrench";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useChatsSaidIn } from "./use-chats-said-in";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type AccountFace,
  AccountIcon,
} from "@/client/components/window/account-mark";
import { fork } from "radashi";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useContext,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { parentSegmentFromPath, displayHostPath } from "@instrument-org/shared";
import { toast } from "@/client/lib/toast";
import { showChatsInPanel } from "@/client/components/window/chats-ask";
import { fileUrlOf } from "@/shared/file-url";
import { type PickPlace } from "@/client/components/window/open-ask";
import { useOpenPageTab } from "@/client/components/window/open-page-tab";
import { useOwnApps } from "@/client/components/window/use-own-apps";
import { appsOfPageFinder } from "@/shared/app-visits";
import { sameAddress } from "@/shared/bookmark-address";
import {
  pickPlaceOf,
  useHeldPickPlace,
} from "@/client/components/window/pick-keys";
import {
  PickPlaceLabel,
  SwitchToTabButton,
} from "@/client/components/window/switch-to-tab";
import { chatPickMakesGroup } from "@/shared/window/beside-chat";
import { TabMark } from "./row-half";
import { useRecentlyClosed } from "./window-space-menu";

/** The matches a search lists, which fit the menu without scrolling. */
const BEST_SHOWN = 9;

/** The closes a search looks through, newest first: the ones History's menu lists. */
const MOST_CLOSED_LISTED = 10;
/**
 * The tab groups listed before anything is typed, in the sidebar's order and
 * leaving out the one up: the rest are found by name.
 */
const GROUPS_SHOWN = 3;
/** The chats talked to last, listed before anything is typed. */
const RECENT_CHATS_SHOWN = 4;
/** Where the debug pages are listed, each picked from there. */
const DEBUG_INDEX_HREF = "/debug";

/**
 * The commands listed before anything is typed: the ones worth reaching
 * often, each with its chord, and Restart to Update while an update shows as
 * ready. The rest (the theme, clearing browsing data, checking for updates)
 * are found by typing.
 */
const LISTED_COMMANDS = new Set([
  "new-group",
  "new-tab",
  "restart-to-update",
  "settings",
]);
/**
 * How many actions for the tab in front are listed before anything is
 * typed. The rest are found by typing.
 */
const FRONT_ACTIONS_SHOWN = 5;

/**
 * A search's matched ranges, as start and end pairs, within the piece of a
 * label that starts at `start` and runs `length` letters, counted from the
 * piece's own start.
 */
function rangesWithin(ranges: null | number[], start: number, length: number) {
  if (!ranges) {
    return null;
  }
  const within: number[] = [];
  for (let at = 0; at + 1 < ranges.length; at += 2) {
    const from = Math.max(ranges[at] ?? 0, start);
    const to = Math.min(ranges[at + 1] ?? 0, start + length);
    if (from < to) {
      within.push(from - start, to - start);
    }
  }
  return within;
}

/** The chats asked for by what was said in them: more than are listed, since some already are by name. */
const MESSAGES_ASKED = 20;

/**
 * What people also type for a command or one of the app's own pages, by its
 * row's id. Found by the start of a word, as a word of its name is.
 */
const OTHER_WORDS: Partial<Record<string, string>> = {
  "clear-browsing-data": "cache cookies",
  "release-notes": "release notes changelog",
  "report-bug": "problem issue",
  "send-feedback": "contact support",
  settings: "preferences options",
  shortcuts: "hotkeys",
  "theme-dark": "dark mode night appearance",
  "theme-light": "light mode day appearance",
  "theme-system": "appearance",
};

const COMMAND_MENU_PLACEHOLDER = "Search or type an address";
const MOVE_TAB_PLACEHOLDER = "Move tab to tab group";
const ALL_TABS_PLACEHOLDER = "Search tabs";
const TAB_ACTIONS_PLACEHOLDER = "Search actions";

type Item = {
  chord?: ShortcutAccelerator;
  detail?: string | undefined;
  /** The words around what was said in the chat the row opens, shown beside its title. */
  excerpt?: { isMatch: boolean; text: string }[];
  /** What a row ends with: a chat's marks and the day it was last talked to, or when a page was last visited. */
  ending?: ReactNode;
  /** The project the row's group names under its title, as its sidebar row does outside a well. */
  groupShownProject?: Project | undefined;
  /** The tab group the row is drawn as, as the sidebar draws it, in place of its icon and label. */
  groupRow?: OpenGroupRow;
  /** Whether the row is the group on screen. */
  isHere?: boolean;
  /** Whether what the row opens is kept as a bookmark, which its end marks with the chat list's star. */
  isBookmarked?: boolean;
  /** The chat the row is, or closed tabs led by one: its mark leads the row in place of an icon, and its name is in bold while it is unread. */
  chat?: Chat | undefined;
  icon?: ReactNode;
  id: string;
  /** A file's name, cut in its middle when the row is short of room, with its folder giving way first. */
  isFileName?: true;
  label: string;
  /**
   * Whether the row puts the menu away itself, once it knows it has gone
   * somewhere: a path is looked for first, and the menu stays with the words
   * when nothing is there.
   */
  leavesItself?: true;
  /**
   * Whether the row is somewhere to go (a page, a file, a folder, a chat
   * not open in a tab, an address, a search), which a held key opens where
   * it asks (`PickPlace`). Any other row does what it does whatever is
   * held: a command what its menu item does.
   */
  navigates?: true;
  ranges: null | number[];
  /** Opens the row: in place, or where a held key asks for a row that `navigates`. */
  run: (place?: PickPlace) => void;
  /**
   * Goes to the other tab of this window that the row's page or file is
   * open in, which its Switch to tab button does; `run` still opens it in
   * place.
   */
  switchTo?: () => void;
  /** Whether a plain pick goes to a tab already open rather than opening one, which the row's end says: an app whose website a tab is on. */
  switches?: true;
  type: "item";
};

/** Where a screen a row names opens: where a pick goes (`PickPlace`), or a tab group of its own (`newGroup`). */
export type ScreenPlace = "newGroup" | PickPlace;

/** Another word people type for a row, which finds it as a word of its name does (`Named.also`). */
function alsoOf(name: string | undefined): Pick<Named<unknown>, "also"> {
  return name === undefined
    ? {}
    : { also: { atBest: MATCH_STEPS.startsWords, name } };
}

/** A row made for what a search found, given what to draw as matched in its name. */
type ItemOf = (ranges: null | number[]) => Item;

type Row =
  /** A section's heading. */
  | { label: string; type: "header" }
  /** A line between sections, for one with no heading. */
  | { type: "divider" }
  | Item;

/**
 * Tabs by the one app whose site each is on: the pages in a tab group, other
 * than the one in front.
 */
function tabsByAppOf(
  tabs: readonly WindowTab[],
  apps: ReturnType<typeof useOwnApps>,
  front: string | undefined,
) {
  const appsOf = appsOfPageFinder(apps);
  const byApp = new Map<string, WindowTab[]>();
  for (const tab of tabs) {
    if (
      tab.kind !== "page" ||
      tab.url === undefined ||
      tab.group === undefined ||
      tab.id === front
    ) {
      continue;
    }
    const [app, ...others] = appsOf(tab.url);
    if (app !== undefined && others.length === 0) {
      byApp.set(app.slug, [...(byApp.get(app.slug) ?? []), tab]);
    }
  }
  return byApp;
}

/**
 * `tabsByAppOf` this window's tabs. A hook of its own so it is worked out
 * again only as the tabs or the apps change: called in `useCommandMenuRows`,
 * the React Compiler leaves it to run on every render.
 */
function useTabsByApp(
  allTabs: readonly WindowTab[],
  front: string | undefined,
) {
  const apps = useOwnApps();
  return tabsByAppOf(allTabs, apps, front);
}

/**
 * The menu's rows for the words typed: an address or a path the words are,
 * then what they find by name (`name-match.ts`) among this window's tab
 * groups and the tabs open in them, files and folders, chats, projects, the
 * apps set up here, pages,
 * and commands with the actions for the tab in front. The first is what the
 * person picked the last time they typed these words, or words that go on
 * from them, or else the best match of any kind when the words are its name
 * or start it. The best of every kind follow in one list with no headings
 * (`bestMatches`), the last of them a chat the words were said in that no
 * row lists by name. Each row says by itself what it is: only something of
 * the app's own (a command, a page of it) and a folder stand without a muted
 * word after the name. A name one wrong letter away is found only when
 * nothing else was. Under a line is a web search for words that are a
 * search. Before anything is typed,
 * the tab groups as the sidebar lists them, the chats talked to last that
 * none of them has open, what the tab in front offers (a chat, a
 * page or a file), and the commands worth reaching often.
 * Words
 * starting `!` reach the switches kept out of sight: `!dev` and `!beta`.
 *
 * The rows follow the words a beat behind while typing, so the field keeps
 * up with the keys; `words` in the result is what the rows are for.
 */
export function useCommandMenuRows({
  active,
  closeGroups,
  done,
  movingTab,
  openPage,
  openScreen,
  showTab,
  words: typed,
}: {
  /** Whether the menu is on screen, for what it reads off the disk or asks the model. */
  active: boolean;
  /** The tab, by its id, whose tab group to move it to the rows list in place of their own (Move Tab to Tab Group…). */
  movingTab?: string | undefined;
  /** Closes the tab groups named, asking first when that stops a chat in them. */
  closeGroups: (groups: string[], keep?: string) => void;
  /** Wraps a row's action: the dialog gets out of the way first. */
  done: (run: (place?: PickPlace) => void) => (place?: PickPlace) => void;
  /** Opens a page where a pick goes (`PickPlace`). */
  openPage: (url: string, place?: PickPlace) => void;
  /** Opens a screen of the app's own where a pick goes (`ScreenPlace`). */
  openScreen: (href: string, place?: ScreenPlace) => void;
  /** Brings a tab of this window up with the keyboard, its group on screen. */
  showTab: (tab: WindowTab) => void;
  words: string;
}): {
  isBang: boolean;
  /** The commands a search looks through, and Start a chat, for what the agent is told of the menu. */
  commands: readonly { id: string; label: string }[];
  rows: Row[];
  words: string;
} {
  const words = useDeferredValue(typed);
  const shell = useShell();
  const { setTheme, theme } = useTheme();
  const developerMode = useDeveloperMode();
  // The apps set up here, by the names the window has for them: one only in
  // the directory is no place to go yet.
  const appsBySlug = useAppsBySlug();
  const installed = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  // The skills a person keeps, theirs and other agents', which open as
  // folders the way Settings' rows do; the ones Instrument ships have no
  // folder to open.
  const skillList = useQuery(
    rpcClient.workspace.skill.list.queryOptions({
      enabled: active,
      // Kept while the menu is closed, so an opening has the skills at once.
      gcTime: Number.POSITIVE_INFINITY,
    }),
  );
  const appWindow = useContext(WindowContext);
  const features = useAtomValue(featuresAtom);
  const sources = useSearchSources({ enabled: active, words });
  const recentlyClosed = useRecentlyClosed();
  const { bookmarkPages, chats, chatTitles, recentPages } = sources;
  const bookmarkedChats = useAtomValue(bookmarkedChatsAtom);
  const keptPaths = useAtomValue(keptPathsAtom);
  const bookmarkedUrls = new Set(bookmarkPages.map((page) => page.url));
  const picks = useSearchPicks({ enabled: active });
  const showChatGroup = useShowChatGroup();
  const { allTabs, select: selectTab } = useWindowTabs();
  const groupsToMoveTo = useGroupsToMoveTo(
    allTabs.find((tab) => tab.id === movingTab)?.group,
    {
      chatTitles: shell.chatTitles,
      enabled: movingTab !== undefined,
      projects: shell.projects,
    },
  );
  const moveTabToGroup = useMoveTabToGroup();
  const moveTabToNewGroup = useMoveTabToNewGroup();
  const now = useMinuteClock();
  // The pages and files open in this window's other tabs, whose rows end
  // with Switch to tab.
  const openTabOf = useOpenPageTab({ chatTitles, enabled: active });

  /** The group named by the row of a page or file open in another tab, and its Switch to tab button (`useOpenPageTab`). */
  const switchToOf = (url: string): Pick<Item, "detail" | "switchTo"> => {
    const openTab = openTabOf(url);
    const tab = allTabs.find((each) => each.id === openTab?.id);
    if (openTab === undefined || tab === undefined) {
      return {};
    }
    return {
      detail: openTab.group,
      switchTo: () => {
        showTab(tab);
      },
    };
  };

  const tabsByApp = useTabsByApp(allTabs, sources.frontTab?.id);
  /**
   * The tab of this window, other than the one in front, on an app's website:
   * one at the address its row opens, else any on the site. None where other
   * apps share the site (two accounts of a service), since nothing about a
   * page says which it is.
   */
  const tabOnSiteOf = (slug: string, website: string) => {
    const onSite = tabsByApp.get(slug) ?? [];
    return (
      onSite.find(
        (tab) =>
          tab.kind === "page" &&
          tab.url !== undefined &&
          sameAddress(tab.url, website),
      ) ?? onSite[0]
    );
  };

  const preferences = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setDeveloperMode = useMutation(
    rpcClient.preferences.setDeveloperMode.mutationOptions(),
  );
  const toggleDevTools = useMutation(
    rpcClient.debug.toggleDevTools.mutationOptions(),
  );
  const setAllTabs = useSetAtom(commandMenuAllTabsAtom);
  const setReleaseChannel = useMutation(
    rpcClient.preferences.setReleaseChannel.mutationOptions(),
  );
  const checkForUpdates = useMutation(
    rpcClient.preferences.checkForUpdates.mutationOptions(),
  );
  const simulateNoUpdate = useMutation(
    rpcClient.debug.trigger.testNoUpdateNotification.mutationOptions(),
  );
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const { restart } = useRestartToUpdate(updateState?.type);
  // Ready by the ?'s rule: one that installs by itself waits its day first.
  const readyUpdate =
    updateState?.type === "downloaded" && updateState.notifyUser
      ? updateState
      : undefined;

  // What the tab up on the side with the keyboard offers, under what it is.
  const { frontTab, titleOfTab } = sources;
  // The tab group a pick is made in, which closes behind the pick when it is
  // only a blank new tab.
  const pickedFrom =
    frontTab?.group === undefined ? {} : { from: frontTab.group };
  const front = useFrontTabActions({
    chats,
    tab: frontTab,
    title: frontTab === undefined ? "" : titleOfTab(frontTab),
  });
  const menuCommands = useMenuCommands({
    chats,
    closeGroups,
    developerMode,
    openPage: (url) => {
      openPage(url, "newTab");
    },
    tab: frontTab,
  });
  // A tab alone in its group draws no strip, so splitting it leads its actions.
  const frontActions: Omit<Item, "ranges" | "type">[] = [
    ...(menuCommands.split ? [menuCommands.split] : []),
    ...(front?.actions ?? []),
  ].map(({ chord, icon, id, label, run }) => ({
    ...(chord === undefined ? {} : { chord }),
    // A menu's action wears its icon at the size every row here does.
    icon: <span className="contents [&_svg]:size-4">{icon}</span>,
    id: `front:${id}`,
    label,
    run,
  }));
  // Every tab group in a list, in place of these rows (`AllTabsMenu`): the
  // menu stays up for it.
  const allTabsRow: Omit<Item, "ranges" | "type">[] =
    sources.groupRows.length > 0
      ? [
          {
            chord: WINDOW_SHORTCUTS.allTabs.accelerator,
            icon: <TabsIcon />,
            id: "all-tabs",
            label: WINDOW_SHORTCUTS.allTabs.label,
            leavesItself: true,
            run: () => {
              setAllTabs(true);
            },
          },
        ]
      : [];
  const commands: Omit<Item, "ranges" | "type">[] = [
    ...allTabsRow,
    {
      chord: WINDOW_SHORTCUTS.newChat.accelerator,
      icon: <TabGroupIcon />,
      id: "new-group",
      label: "New Tab Group",
      run: () => {
        shell.newGroup();
      },
    },
    {
      chord: WINDOW_SHORTCUTS.newTab.accelerator,
      icon: <PlusIcon />,
      id: "new-tab",
      label: "New Tab",
      run: () => {
        shell.newTab();
      },
    },
    ...(appWindow
      ? [
          {
            icon: <CubeIcon />,
            id: "new-skill",
            label: "New Skill",
            run: () => {
              appWindow.ask(NEW_SKILL_ASK);
            },
          },
        ]
      : []),
    ...(appWindow
      ? [
          {
            icon: <ClockIcon />,
            id: "new-scheduled-chat",
            label: "New Scheduled Chat…",
            run: () => {
              appWindow.ask(NEW_SCHEDULED_CHAT_WORDS);
            },
          },
        ]
      : []),
    {
      chord: WINDOW_MENU_SHORTCUTS.newWindow.accelerator,
      icon: <AppWindowIcon />,
      id: "new-window",
      label: "New Window",
      run: () => {
        void rpcClient.window.openNew.call().catch((error: unknown) => {
          toast.error("Couldn’t open a new window", { cause: error });
        });
      },
    },
    {
      icon: <ArrowsInIcon />,
      id: "merge-windows",
      label: "Merge All Windows",
      run: () => {
        void rpcClient.window.mergeAll.call().catch((error: unknown) => {
          toast.error("Couldn’t merge the windows", { cause: error });
        });
      },
    },
    {
      chord: WINDOW_SHORTCUTS.openShortcutGuide.accelerator,
      icon: <KeyboardIcon />,
      id: "shortcuts",
      label: "Keyboard Shortcuts",
      run: openShortcutGuide,
    },
    ...(developerMode
      ? [
          {
            icon: <WrenchIcon />,
            id: "turn-off-developer-mode",
            label: "Turn Off Developer Mode",
            run: () => {
              setDeveloperMode.mutate({ enabled: false });
              toast("Developer mode off");
            },
          },
          {
            icon: <WrenchIcon />,
            id: "open-developer-tools",
            label: "Inspect App",
            run: () => {
              toggleDevTools.mutate();
            },
          },
        ]
      : []),
    // Feedback about the chat in front names the chat, so that row stands
    // in for this one while it is offered.
    ...(front?.actions.some((action) => action.id === "feedback")
      ? []
      : [
          {
            icon: <ChatTeardropTextIcon />,
            id: "send-feedback",
            label: "Send Feedback…",
            run: () => {
              openReportDialog(
                feedbackReport({ surface: "command-menu", tag: undefined }),
              );
            },
          },
        ]),
    {
      icon: <BugIcon />,
      id: "report-bug",
      label: "Report a Bug",
      run: () => {
        openReportDialog(
          feedbackReport({ surface: "command-menu", tag: "bug" }),
        );
      },
    },
    {
      icon: <BroomIcon />,
      id: "clear-browsing-data",
      label: "Clear Browsing Data…",
      run: openClearBrowsingData,
    },
    // The themes but the one in use, which there is no switching to.
    ...(
      [
        { icon: <SunIcon />, label: "Use Light Theme", value: "light" },
        { icon: <MoonIcon />, label: "Use Dark Theme", value: "dark" },
        {
          icon: <SystemThemeIcon />,
          label: "Use System Theme",
          value: "system",
        },
      ] as const
    )
      .filter(({ value }) => value !== theme)
      .map(({ icon, label, value }) => ({
        icon,
        id: `theme-${value}`,
        label,
        run: () => {
          setTheme(value);
        },
      })),
    readyUpdate
      ? {
          detail: readyUpdate.updateInfo?.version,
          icon: <ArrowsClockwiseIcon />,
          id: "restart-to-update",
          label: "Restart to Update",
          run: () => {
            void restart();
          },
        }
      : {
          icon: <ArrowsClockwiseIcon />,
          id: "check-for-updates",
          label: "Check for Updates",
          run: () => {
            if (import.meta.env.DEV) {
              simulateNoUpdate.mutate(undefined);
            } else {
              checkForUpdates.mutate();
            }
          },
        },
  ];
  // The app's own pages, each found by its name among the pages.
  const settingsPage: Omit<Item, "ranges" | "type"> = {
    chord: SHORTCUTS.settings.accelerator,
    icon: <ScreenMark name="settings" />,
    id: "settings",
    label: "Settings",
    run: () => {
      openSettings();
    },
  };
  const ownPages: Omit<Item, "ranges" | "type">[] = [
    {
      icon: <ScreenMark name="chats" />,
      id: "chats",
      label: SCREENS.chats.title,
      run: () => {
        showChatsInPanel();
      },
    },
    {
      icon: <ScreenMark name="files" />,
      id: "files",
      label: SCREENS.files.title,
      run: () => {
        openBuiltInPage(SCREENS.files.href);
      },
    },
    {
      icon: <ScreenMark name="browser" />,
      id: "browser",
      label: SCREENS.browser.title,
      run: () => {
        openBuiltInPage(SCREENS.browser.href);
      },
    },
    settingsPage,
    {
      chord: WINDOW_SHORTCUTS.showActivity.accelerator,
      icon: <ScreenMark name="activity" />,
      id: "activity",
      label: "History",
      run: () => {
        openBuiltInPage(SCREENS.activity.href);
      },
    },
    {
      chord: WINDOW_SHORTCUTS.showBookmarks.accelerator,
      icon: <ScreenMark name="bookmarks" />,
      id: "bookmarks",
      label: "Bookmarks",
      run: () => {
        openBuiltInPage(SCREENS.bookmarks.href);
      },
    },
    {
      icon: <ScreenMark name="apps" />,
      id: "apps",
      label: "Apps",
      run: () => {
        openBuiltInPage(SCREENS.apps.href);
      },
    },
    {
      icon: <ScreenMark name="projects" />,
      id: "projects",
      label: SCREENS.projects.title,
      run: () => {
        openBuiltInPage(SCREENS.projects.href);
      },
    },
    {
      icon: <ScreenMark name="scheduled" />,
      id: "scheduled",
      label: "Scheduled Chats",
      run: () => {
        openBuiltInPage(SCREENS.scheduled.href);
      },
    },
    {
      icon: <ScreenMark name="help" />,
      id: "help",
      label: "Help",
      run: () => {
        openBuiltInPage(SCREENS.help.href);
      },
    },
    {
      icon: <ScreenMark name="release-notes" />,
      id: "release-notes",
      label: "What’s new",
      run: () => {
        openBuiltInPage(SCREENS["release-notes"].href);
      },
    },
    {
      icon: <ScreenMark name="extensions" />,
      id: "extensions",
      label: "Extensions",
      run: () => {
        openBuiltInPage(SCREENS.extensions.href);
      },
    },
  ];

  // A tab of the group on screen at one of these pages is left to the
  // page's own row, which brings that tab up, and so is the group's row when
  // the group goes by it; in another group the tab's row goes there and the
  // page's opens it here, so both are listed.
  const ownPageHrefs = [
    SCREENS.files.href,
    SCREENS.browser.href,
    settingsHrefOf({}),
    SCREENS.activity.href,
    SCREENS.bookmarks.href,
    SCREENS.apps.href,
    SCREENS.projects.href,
    SCREENS.scheduled.href,
    SCREENS.help.href,
    SCREENS["release-notes"].href,
    SCREENS.extensions.href,
  ];
  const isOwnPageHere = (tab: WindowTab) =>
    tab.kind === "screen" &&
    frontTab !== undefined &&
    tab.group === frontTab.group &&
    ownPageHrefs.some((href) => showsSame(tab.href, href));
  const openGroups = sources.named.groups.filter(
    ({ value: { row } }) => !isOwnPageHere(row.lead),
  );

  // The switches answer to their word alone, from three letters on, and
  // nothing else is listed beside them.
  const isBang = words.startsWith("!");
  const bangRows: Item[] = [];
  if (isBang && words.length >= 3) {
    const lower = words.toLowerCase();
    const isBeta = preferences.data?.releaseChannel === "beta";
    const switches = [
      {
        icon: <WrenchIcon />,
        id: "developer-mode",
        label: developerMode
          ? "Turn Off Developer Mode"
          : "Turn On Developer Mode",
        run: () => {
          setDeveloperMode.mutate({ enabled: !developerMode });
          toast(developerMode ? "Developer mode off" : "Developer mode on");
        },
        word: "!dev",
      },
      {
        icon: <FlaskIcon />,
        id: "beta-channel",
        label: isBeta ? "Leave the Beta Channel" : "Join the Beta Channel",
        run: () => {
          setReleaseChannel.mutate({ channel: isBeta ? undefined : "beta" });
          toast(isBeta ? "Beta channel removed" : "Beta channel enabled");
        },
        word: "!beta",
      },
    ];
    for (const { word, ...row } of switches) {
      if (word.startsWith(lower)) {
        bangRows.push({ ...row, ranges: null, type: "item" });
      }
    }
  }

  // Each part of Settings by name, found among the pages by typing it and
  // never listed before, so the empty menu stays short: the tabs the
  // Settings sidebar lists, but General, which is the Settings row itself.
  // A part named as one of the app's own pages says it is Settings', since
  // Apps alone is the Apps page and History the History page.
  const shownSettingsTabs = useSettingsTabs();
  const settingsTabs = shownSettingsTabs.filter((tab) => tab !== "General");
  const pageNames = new Set(ownPages.map((page) => page.label));
  const settingsRows = settingsTabs.map((tab) => ({
    detail: "Settings",
    icon: <ScreenMark name="settings" />,
    id: `settings-${tab}`,
    label: pageNames.has(settingsTabTitle(tab))
      ? `${settingsTabTitle(tab)} Settings`
      : settingsTabTitle(tab),
    run: () => {
      openSettings({ tab });
    },
  }));

  // What people also call a command or a page, once the words start it.
  const otherWordsOf = (id: string) => {
    const other = OTHER_WORDS[id];
    return hasThreeLetters && other !== undefined && startsWordsOf(other)
      ? other
      : undefined;
  };

  // Each row of Settings, beside its page's name, found once the words have three letters and each
  // starts a word of its title or of its other words, so a short or partial word doesn't bring up
  // a row of every page. It opens Settings at the row.
  const typedWords = words.toLowerCase().split(/\s+/).filter(Boolean);
  const hasThreeLetters = typedWords.join("").length >= 3;
  const startsWordsOf = (title: string) => {
    const titleWords = title.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return typedWords.every((word) =>
      titleWords.some((titleWord) => titleWord.startsWith(word)),
    );
  };
  const settingsEntryRows = !hasThreeLetters
    ? []
    : SETTINGS_INDEX.filter(
        (entry) =>
          shownSettingsTabs.includes(entry.tab) &&
          drawsEntry(entry, { developerMode, features }),
      )
        .filter(
          (entry) =>
            startsWordsOf(entry.title) ||
            ("otherWords" in entry && startsWordsOf(entry.otherWords)),
        )
        .map((entry) => ({
          otherWords: "otherWords" in entry ? entry.otherWords : undefined,
          row: {
            detail: `Settings › ${settingsTabTitle(entry.tab)}`,
            icon: <ScreenMark name="settings" />,
            id: `setting-${entry.id}`,
            label: entry.title,
            run: () => {
              openSettings({
                setting: "mark" in entry ? entry.mark : entry.id,
                tab: entry.tab,
              });
            },
          },
        }));

  // The debug pages' index, for a developer: each page is picked there.
  const debugIndex: Omit<Item, "ranges" | "type">[] = developerMode
    ? [
        {
          icon: <CodeIcon />,
          id: "debug-pages",
          label: "Debug Pages",
          run: () => {
            openBuiltInPage(DEBUG_INDEX_HREF);
          },
        },
      ]
    : [];

  const pages = [...bookmarkPages, ...recentPages];

  const isSearch = words !== "" && !isBang;
  // The archived chats are looked through apart, and only once no other chat
  // has the words, so none takes a place from the ones listed.
  const archivedIds = new Set(
    sources.archivedChats.map(({ value }) => value.id),
  );
  const saidIn = useChatsSaidIn({
    chatIds: chats.flatMap(({ id }) => (archivedIds.has(id) ? [] : [id])),
    enabled: active && isSearch,
    limit: MESSAGES_ASKED,
    words,
  });
  const archivedSaidIn = useChatsSaidIn({
    chatIds: [...archivedIds],
    enabled: active && isSearch && !saidIn?.length,
    words,
  });
  const typedPath = isSearch ? typedPathHere(words) : undefined;
  const typedFile = typedPath && typedFileName(typedPath);
  const address = isSearch && !typedPath ? typedAddress(words) : undefined;
  // A path pressed Return on that led nowhere, kept until the words change:
  // it answers that Return alone, so the same words typed again later are
  // looked for again.
  const [missedAt, setMissedAt] = useState<
    undefined | { outcome: MissedPath; typed: string }
  >();
  if (missedAt !== undefined && missedAt.typed !== typed.trim()) {
    setMissedAt(undefined);
  }
  // A path still being looked for, once the look has gone on long enough
  // to say so.
  const [looking, setLooking] = useState<string>();
  // The path Return was pressed on, until it opens. Other words, or the menu
  // closing, call it off.
  const pathPressed = useRef<string>(undefined);
  useEffect(
    () => () => {
      pathPressed.current = undefined;
    },
    [active, typed],
  );
  const missed =
    typedPath !== undefined && missedAt?.typed === typedPath.typed
      ? missedAt.outcome
      : undefined;
  // Where a typed path goes once the menu is out of the way: a folder, or a
  // place the system would not let the app read, to the folder view, which
  // says so and is where it is undone; a file to its own view; a path with
  // nothing at it to a tab at it that says it can't find it, unless the
  // words may as well be a search.
  const openTypedPath = async (place?: PickPlace) => {
    if (!typedPath) {
      return;
    }
    if (pathPressed.current === typedPath.typed) {
      return;
    }
    pathPressed.current = typedPath.typed;
    const located = await locateTypedPath(typedPath, {
      onSlow: () => {
        setLooking(typedPath.typed);
      },
    });
    setLooking(undefined);
    if (pathPressed.current !== typedPath.typed) {
      return;
    }
    pathPressed.current = undefined;
    if (
      located.kind === "failed" ||
      (located.kind === "missing" && typedPath.alsoSearch)
    ) {
      setMissedAt({ outcome: located, typed: typedPath.typed });
      return;
    }
    done(() => {
      openScreen(
        located.kind === "missing"
          ? missingPathHref(located.path, typedPath.written, {
              place: typedPath.place,
            })
          : located.kind === "file"
            ? fileHref(located.path, { place: typedPath.place })
            : folderHref(located.path),
        place,
      );
    })();
  };
  const startChatItem: Item = {
    icon: <InstrumentGlyph className="size-3.5" />,
    id: "start-chat",
    label: "Start a chat",
    ranges: null,
    run: () => {
      shell.startChatWith(words, pickedFrom);
    },
    type: "item",
  };
  const webSearchItem: Item = {
    icon: <MagnifyingGlassIcon />,
    id: "web-search",
    label: webSearchLabel(words),
    navigates: true,
    ranges: null,
    run: (place) => {
      openPage(webSearchUrl(words), place);
    },
    type: "item",
  };
  // Earlier searches the words start, under the web search, newest first.
  const pastSearchItems: Item[] = pastSearches(words, recentPages)
    .slice(0, 3)
    .map(({ at, searched }) => ({
      ending:
        at === undefined ? undefined : (
          <RelativeTime
            className="min-w-10 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums"
            date={new Date(at)}
            tooltip={false}
          />
        ),
      icon: <ClockCounterClockwiseIcon />,
      id: `searched:${searched}`,
      label: searched,
      navigates: true,
      ranges: null,
      run: (place) => {
        openPage(webSearchUrl(searched), place);
      },
      type: "item",
    }));
  const nearest = missed?.kind === "missing" ? missed.nearest : undefined;
  const pathSection: { items: Item[]; label: string }[] =
    typedPath === undefined
      ? []
      : missed
        ? [
            {
              // The first takes the place of the path's own row under the
              // same value, so the pick stays on the row Return now runs.
              items: [
                ...(nearest === undefined
                  ? []
                  : [
                      {
                        detail: "Closest folder",
                        icon: <FileSystemFolderGlyph className="h-3 w-auto" />,
                        id: "nearest-folder",
                        label: displayHostPath(nearest, window.api.homeDir),
                        navigates: true as const,
                        ranges: null,
                        run: (place?: PickPlace) => {
                          openScreen(folderHref(nearest), place);
                        },
                        type: "item" as const,
                      },
                    ]),
                webSearchItem,
              ].map((item, index) =>
                index === 0 ? { ...item, id: "open-path" } : item,
              ),
              label: missedPathNotice(missed, typedPath.shown),
            },
          ]
        : [
            {
              items: [
                {
                  ...(looking === typedPath.typed
                    ? { detail: "Looking…" }
                    : {}),
                  icon:
                    typedFile === undefined ? (
                      <FileSystemFolderGlyph className="h-3 w-auto" />
                    ) : (
                      <FileTypeIcon className="size-4" fileName={typedFile} />
                    ),
                  id: "open-path",
                  label: shownTypedPath(typedPath),
                  leavesItself: true,
                  navigates: true,
                  ranges: null,
                  run: (place) => {
                    void openTypedPath(place);
                  },
                  type: "item",
                },
                ...(typedPath.alsoSearch ? [webSearchItem] : []),
              ],
              label: "",
            },
          ];
  // A project is found by its name, and by the word for one: "project" alone
  // lists them all, and beside a name it is left out of what the name is
  // matched by, so "project reading" and "reading project" both find Reading.
  const projectAsk = projectSearch(words);
  const folded = foldWords(words);
  const thingsOf = (things: Named<SearchThing>[]): Named<ItemOf>[] =>
    things.map((entry) => ({
      ...entry,
      value: (ranges) => thingItem(entry.value, entry.id, ranges),
    }));
  // The apps set up here, each with its website where a pick opens that.
  const appRows = (installed.data?.apps ?? []).flatMap((record) => {
    const app = appsBySlug.get(record.slug);
    return app === undefined
      ? []
      : [
          {
            app: { ...app, name: app.title ?? app.name },
            slug: record.slug,
            website: websiteOfApp(record),
          },
        ];
  });
  const ownTitles = new Set([
    settingsPage.label,
    ...pageNames,
    ...shownSettingsTabs.map((tab) => `Settings › ${settingsTabTitle(tab)}`),
  ]);
  const readsAs = (name: string, where: string | undefined) =>
    `${name}\n${where ?? ""}`;
  const appsReadAs = new Set(
    appRows.map(({ app, website }) =>
      readsAs(app.name, website && whereOfAddress(website)),
    ),
  );
  // An action for the tab in front is found among the commands, and says
  // what it acts on.
  const searchedCommands = [
    ...frontActions.map((action) => ({
      ...action,
      detail: front && `This ${front.kind}`,
    })),
    ...menuCommands.commands
      .filter((command) => command.id !== menuCommands.split?.id)
      .map(({ chord, icon, id, label, leavesItself, run, scope }) => ({
        ...(chord === undefined ? {} : { chord }),
        detail: scope && `This ${scope}`,
        icon: <span className="contents [&_svg]:size-4">{icon}</span>,
        id: `command:${id}`,
        label,
        ...(leavesItself ? { leavesItself } : {}),
        run,
      })),
    ...commands,
  ];
  const commandNames = new Set(
    searchedCommands.map(({ label }) => label.toLowerCase()),
  );
  const searched: {
    entries: Named<ItemOf>[];
    /** Whether the words ask for the whole kind. */
    listsAll?: boolean;
    words?: ReturnType<typeof foldWords>;
  }[] = [
    {
      entries: thingsOf(openGroups),
    },
    // The tabs and tab groups closed lately, as History's menu lists them,
    // found by the same rule as Settings' rows. A chat closed by itself is
    // found as the chat.
    {
      entries: hasThreeLetters
        ? recentlyClosed
            .slice(0, MOST_CLOSED_LISTED)
            .filter(
              (entry) =>
                !(entry.tabCount === 1 && chatOfTab(entry.tab) !== undefined) &&
                startsWordsOf(titleOfTab(entry.tab)),
            )
            .map(
              (entry): Named<ItemOf> => ({
                id: `closed:${entry.id}`,
                name: titleOfTab(entry.tab),
                value: (ranges) => ({
                  chat: chats.find((each) => each.id === chatOfTab(entry.tab)),
                  detail:
                    entry.tabCount > 1
                      ? `Recently closed · ${entry.tabCount} tabs`
                      : "Recently closed",
                  icon: (
                    <TabMark
                      appsBySlug={appsBySlug}
                      chatTitles={chatTitles}
                      tab={entry.tab}
                    />
                  ),
                  id: `closed:${entry.id}`,
                  label: titleOfTab(entry.tab),
                  ranges,
                  run: () => {
                    shell.reopenClosed(entry.id, pickedFrom);
                  },
                  type: "item",
                }),
              }),
            )
        : [],
    },
    // The sidebar's folders and the files opened lately.
    {
      entries: thingsOf([...sources.named.folders, ...sources.named.files]),
    },
    { entries: thingsOf(sources.named.chats) },
    {
      entries: thingsOf(sources.named.projects),
      listsAll: projectAsk.name === "",
      words: foldWords(projectAsk.name),
    },
    {
      entries: appRows.map(({ app, slug, website }) => ({
        id: `app:${slug}`,
        name: app.name,
        value: (ranges) => appItem(slug, app, website, ranges),
      })),
    },
    {
      entries: (skillList.data ?? [])
        .filter((skill) => !isProvidedSource(skill.source))
        .map((skill) => ({
          also: { atBest: MATCH_STEPS.inside, name: skill.name },
          id: `skill:${skill.id}`,
          name: skill.title,
          // Its folder, as Settings' row opens it.
          value: (ranges) => ({
            detail: "Skill",
            icon: <CubeIcon />,
            id: `skill:${skill.id}`,
            label: skill.title,
            navigates: true,
            ranges,
            run: (place) => {
              openScreen(folderHref(skill.path), place);
            },
            type: "item",
          }),
        })),
    },
    {
      entries: [
        // A bookmark of one of these pages under the page's own name is left
        // to the page's row.
        ...thingsOf(
          sources.named.screens.filter(({ name }) => !ownTitles.has(name)),
        ),
        ...[...ownPages, ...debugIndex].map(
          (page): Named<ItemOf> => ({
            ...alsoOf(otherWordsOf(page.id)),
            id: page.id,
            name: page.label,
            value: (ranges) => ({ ...page, ranges, type: "item" }),
          }),
        ),
        // A part of Settings found by the word Settings is one that only
        // contains the words.
        ...settingsRows.map(
          (part): Named<ItemOf> => ({
            also: { atBest: MATCH_STEPS.inside, name: part.detail },
            id: part.id,
            name: part.label,
            value: (ranges) => ({ ...part, ranges, type: "item" }),
          }),
        ),
      ],
    },
    // Pages whose rows would read the same are one row, the best of them,
    // and one that would read as an app's row is left to the app. Its visits
    // don't put a site's page over Instrument's own page of the same name.
    {
      entries: thingsOf(
        sources.named.pages.flatMap((entry) => {
          const row = readsAs(entry.name, entry.value.where);
          return appsReadAs.has(row)
            ? []
            : [
                {
                  ...entry,
                  row,
                  use: ownTitles.has(entry.name) ? undefined : entry.use,
                },
              ];
        }),
      ),
    },
    // A command found by what it acts on is one that only contains the words.
    {
      entries: searchedCommands.map((command) => ({
        ...(command.detail === undefined
          ? {}
          : { also: { atBest: MATCH_STEPS.inside, name: command.detail } }),
        ...alsoOf(otherWordsOf(command.id)),
        id: command.id,
        name: command.label,
        value: (ranges) => ({ ...command, ranges, type: "item" }),
      })),
    },
    // After the commands, so words that name a command and a setting both
    // still put the command first. A setting named as a command is left to it.
    {
      entries: settingsEntryRows
        .filter(({ row }) => !commandNames.has(row.label.toLowerCase()))
        .map(
          ({ otherWords, row }): Named<ItemOf> => ({
            ...alsoOf(otherWords),
            id: row.id,
            name: row.label,
            value: (ranges) => ({ ...row, ranges, type: "item" }),
          }),
        ),
    },
  ];
  // Each kind's matches, each ready to be made its row: one that notes the
  // pick for these words as it runs.
  const find = (wrongLetter: boolean) =>
    searched.map((kind) => {
      const kindWords = kind.words ?? folded;
      const found: Found<ItemOf>[] =
        kind.listsAll === true
          ? kind.entries.map((entry) => ({
              entry,
              name: entry.name,
              position: 0,
              shownStep: NO_MATCH,
              step: MATCH_STEPS.startsWords,
            }))
          : findNamed(kind.entries, kindWords, wrongLetter);
      return {
        found: found.map(
          (each): Found<() => Item> => ({
            ...each,
            entry: {
              ...each.entry,
              value: () => {
                const item = each.entry.value(rangesOf(each, kindWords));
                const { switchTo } = item;
                return {
                  ...item,
                  run: (place) => {
                    picks.note(words, item.id);
                    item.run(place);
                  },
                  ...(switchTo
                    ? {
                        switchTo: () => {
                          picks.note(words, item.id);
                          switchTo();
                        },
                      }
                    : {}),
                };
              },
            },
          }),
        ),
      };
    });
  const exact = isSearch ? find(false) : [];
  // One wrong letter is forgiven only when the words find nothing as typed.
  const kinds =
    isSearch && exact.every((kind) => kind.found.length === 0)
      ? find(true)
      : exact;
  // The archived chats the words find are only counted, as the chat list
  // counts what its filter keeps out, and its search lists them.
  const archivedCount = isSearch
    ? new Set([
        ...findNamed(sources.archivedChats, folded).map(
          ({ entry }) => entry.value.id,
        ),
        ...(archivedSaidIn ?? []).map(({ chatId }) => chatId),
      ]).size
    : 0;
  const archivedItem: Item = {
    icon: <ArchiveIcon />,
    id: "archived-chats",
    label:
      archivedCount === 1
        ? "1 archived chat"
        : `${archivedCount.toLocaleString(displayLocale)} archived chats`,
    ranges: null,
    run: () => {
      showChatsInPanel({ place: "archived", search: words });
    },
    type: "item",
  };
  const bestNamed = (limit: number) =>
    bestMatches({
      kinds,
      limit,
      remembered: isSearch
        ? rememberedPicks(picks.log, words, sources.now)
        : [],
    }).map((found) => found.entry);
  // The chats the words were said in, but the ones a row lists already.
  const listedIds = new Set(bestNamed(BEST_SHOWN).map((entry) => entry.id));
  for (const row of sources.groupRows) {
    if (row.chat !== undefined && listedIds.has(`group:${row.entry.group}`)) {
      listedIds.add(`chat:${row.chat}`);
    }
  }
  const unlistedSaidIn = (saidIn ?? []).flatMap((said) => {
    const chat = chats.find((each) => each.id === said.chatId);
    return chat === undefined || listedIds.has(`chat:${said.chatId}`)
      ? []
      : [{ ...said, chat }];
  });
  // The best few of everything found, a chat found by what was said in it
  // among them whenever there is one.
  const namedItems = bestNamed(
    unlistedSaidIn.length > 0 ? BEST_SHOWN - 1 : BEST_SHOWN,
  ).map((entry) => entry.value());
  const listed = [
    ...namedItems,
    ...unlistedSaidIn.slice(0, BEST_SHOWN - namedItems.length).map(
      ({ at, chat, excerpt }): Item => ({
        ...chatItem(chat, null),
        ending: (
          <span className="min-w-10 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
            {activityLabel(new Date(at), now)}
          </span>
        ),
        excerpt,
      }),
    ),
  ];
  const bestItems =
    listed.length === 0 && archivedCount > 0 ? [archivedItem] : listed;
  // Words that are no address, or a name whose ending no site has, which may
  // as well be a search.
  const isDoubtedHost = address?.kind === "page" && address.doubt === "host";
  const isWebSearch =
    (address === undefined || isDoubtedHost) && isSearchWords(words);
  // A file whose whole name is what was typed goes over the site the words
  // may be, so Return opens it.
  const typedName = words.trim().toLowerCase();
  const [namedFiles, otherItems] = fork(
    bestItems,
    (item) =>
      isDoubtedHost &&
      item.isFileName === true &&
      item.label.toLowerCase() === typedName,
  );

  // The chats this window's groups have a tab on.
  const openChats = new Set(
    sources.groupRows.flatMap((row) =>
      row.sides.flatMap((side) => side.tabs.map(chatOfTab)),
    ),
  );

  const recentChats = byLastUserMessage(
    chats.filter((chat) => !chat.archived && !openChats.has(chat.id)),
  ).slice(0, RECENT_CHATS_SHOWN);

  const sections: {
    /** Set apart from the sections over it by a line, in place of a heading. */
    divided?: boolean;
    items: Item[];
    label: string;
  }[] = isBang
    ? [{ items: bangRows, label: "Switches" }]
    : words === ""
      ? [
          {
            // All tabs under them is the way to the rest, and to each one's
            // tabs.
            items: [
              ...sources.groupRows
                .filter((row) => row.entry.group !== frontTab?.group)
                .slice(0, GROUPS_SHOWN)
                .map((row) => groupItem(row, `group:${row.entry.group}`)),
              ...allTabsRow.map((row) => ({
                ...row,
                ranges: null,
                type: "item" as const,
              })),
            ],
            // copy: neil
            label: "Open tabs",
          },
          {
            // In the chat list's order, less the ones the groups over them
            // have a tab on. All chats under them is the way to the rest;
            // alone, it is set apart by a line rather than headed.
            items: [
              ...recentChats.map((chat) => chatItem(chat, null)),
              {
                icon: <ScreenMark name="chats" />,
                id: "all-chats",
                label: "All chats",
                ranges: null,
                run: () => {
                  showChatsInPanel();
                },
                type: "item" as const,
              },
            ],
            divided: recentChats.length === 0,
            label: recentChats.length > 0 ? "Recent chats" : "",
          },
          {
            items: frontActions
              .slice(0, FRONT_ACTIONS_SHOWN)
              .map((action) => ({ ...action, ranges: null, type: "item" })),
            // A tab that is no chat, page or file offers only to split.
            label: front
              ? `This ${front.kind}`
              : frontActions.length > 0
                ? "This tab"
                : "",
          },
          {
            divided: true,
            items: [...commands, settingsPage]
              .filter((command) => LISTED_COMMANDS.has(command.id))
              .map((command) => ({ ...command, ranges: null, type: "item" })),
            label: "",
          },
        ]
      : [
          ...pathSection,
          { items: namedFiles, label: "" },
          ...(address
            ? [
                {
                  items: [
                    {
                      icon: (
                        <TypedAddressMark
                          address={address}
                          isKnown={
                            address.kind === "page" &&
                            isKnownSite(address.url, pages)
                          }
                        />
                      ),
                      id: `open:${address.kind === "page" ? address.url : address.address}`,
                      label: typedAddressLabel(
                        typedAddressName(address, { appsBySlug, chatTitles }),
                      ),
                      navigates: true as const,
                      ranges: null,
                      // A page loads in a tab, and one of the app's own
                      // opens the screen it names.
                      run: (place?: PickPlace) => {
                        if (address.kind === "page" && address.httpsByDefault) {
                          noteHttpsByDefault(address.url);
                        }
                        openAddressBy(
                          address.kind === "page"
                            ? address.url
                            : address.address,
                          undefined,
                          {
                            openPage: (url) => {
                              openPage(url, place);
                            },
                            openScreen: (href) => {
                              openScreen(href, place);
                            },
                          },
                        );
                      },
                      type: "item" as const,
                    },
                  ],
                  label: "",
                },
              ]
            : []),
          { divided: typedPath !== undefined, items: otherItems, label: "" },
          {
            divided: otherItems.length > 0,
            items: isWebSearch
              ? [
                  webSearchItem,
                  // Past searches take the room the matches leave.
                  ...pastSearchItems.slice(
                    0,
                    Math.max(0, BEST_SHOWN - bestItems.length),
                  ),
                  startChatItem,
                ]
              : [],
            label: "",
          },
        ];

  function appItem(
    slug: string,
    app: {
      face?: AccountFace | undefined;
      icon?: string | undefined;
      name: string;
      site: string | undefined;
    },
    website: string | undefined,
    ranges: null | number[],
  ): Item {
    const openTab =
      website === undefined ? undefined : tabOnSiteOf(slug, website);
    return {
      detail: website === undefined ? "App" : whereOfAddress(website),
      icon: (
        <AccountIcon face={app.face}>
          <AppIcon icon={app.icon} name={app.name} site={app.site} size="sm" />
        </AccountIcon>
      ),
      id: `app:${slug}`,
      label: app.name,
      navigates: true,
      ranges,
      // Its website where it has one, in the tab already on it for a plain
      // pick, and its page in Instrument otherwise.
      run: (place = "here") => {
        if (website === undefined) {
          openScreen(`${APPS_HREF}/${slug}`, place);
        } else if (openTab !== undefined && place === "here") {
          showTab(openTab);
        } else {
          openPage(website, place);
        }
      },
      type: "item",
      ...(openTab === undefined ? {} : { switches: true }),
    };
  }

  function thingItem(
    thing: SearchThing,
    id: string,
    ranges: null | number[],
  ): Item {
    switch (thing.kind) {
      case "chat": {
        return chatItem(thing.chat, ranges);
      }
      case "file": {
        return fileItem(thing.file, ranges);
      }
      case "group": {
        return groupItem(thing.row, id, { found: { ranges } });
      }
      case "folder": {
        return {
          detail: thing.where,
          icon: <FolderMark path={thing.folder.path} />,
          id: `folder:${thing.folder.path}`,
          isBookmarked: keptPaths.has(thing.folder.path),
          label: thing.folder.name,
          navigates: true,
          ranges,
          run: (place) => {
            openScreen(folderHref(thing.folder.path), place);
          },
          type: "item",
        };
      }
      case "page": {
        return pageItem(thing.page, ranges);
      }
      case "project": {
        return projectItem(thing.project, ranges);
      }
      // One of the app's own places kept as a bookmark, opened as its
      // bookmark opens it.
      case "screen": {
        const { title } = thing.screen;
        const kept = thing.screen.address;
        return {
          icon: <AddressMark address={kept} />,
          id,
          isBookmarked: true,
          label: title,
          navigates: true,
          ranges,
          run: (place) => {
            openAddressBy(kept, undefined, {
              openPage: (url) => {
                openPage(url, place);
              },
              openScreen: (href) => {
                openScreen(href, place);
              },
            });
          },
          type: "item",
        };
      }
    }
  }

  // A page's row ends with how long ago it was last visited, and one open in
  // another tab with Switch to tab, naming its group.
  function pageItem(
    page: {
      at?: number | undefined;
      favicon?: string | undefined;
      title: string;
      url: string;
    },
    ranges: null | number[],
  ): Item {
    return {
      detail: page.title ? whereOfAddress(page.url) : undefined,
      ending:
        page.at === undefined ? undefined : (
          <RelativeTime
            className="min-w-10 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums"
            date={new Date(page.at)}
            tooltip={false}
          />
        ),
      icon: <PageFavicon favicon={page.favicon} url={page.url} />,
      id: `page:${page.url}`,
      isBookmarked: bookmarkedUrls.has(page.url),
      label: page.title || bareAddress(page.url),
      navigates: true,
      ranges,
      run: (place) => {
        openPage(page.url, place);
      },
      type: "item",
      ...switchToOf(page.url),
    };
  }

  function fileItem(
    file: { chat?: Chat | undefined; name: string; path: string },
    ranges: null | number[],
  ): Item {
    return {
      detail: parentSegmentFromPath(file.path),
      ...(file.chat && {
        ending: (
          <span className="flex max-w-[45%] min-w-0 shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <ChatTypeIcon chat={file.chat} className="size-3.5 shrink-0" />
            <span className="truncate">{file.chat.title}</span>
          </span>
        ),
      }),
      icon: <FilePicture hostPath={file.path} name={file.name} />,
      id: `file:${file.path}`,
      isBookmarked: keptPaths.has(file.path),
      isFileName: true,
      label: file.name,
      navigates: true,
      ranges,
      run: (place) => {
        openScreen(fileHref(file.path), place);
      },
      type: "item",
      ...switchToOf(fileUrlOf(file.path)),
    };
  }

  // A chat's row is the address field's: the mark and dot of its tab, its
  // title, then the tab group it is open in, as a page's row names it, or
  // else the project it is filed under, ending with the marks of what
  // it holds and its day, as the chat list has them. It brings up the open
  // tab group the chat is in, whatever key is held for one open in a tab. A
  // chat in none opens where a held key asks, and a plain pick opens it as a
  // tab group of its own unless the tab up is a new tab (`chatPickMakesGroup`).
  function chatItem(chat: Chat, ranges: null | number[]): Item {
    const project = shell.projects.find((each) => each.id === chat.project);
    const isOpen = allTabs.some(
      (tab) => tab.group !== undefined && chatOfTab(tab) === chat.id,
    );
    const openIn = sources.groupRows.find((row) =>
      row.sides.some((side) =>
        side.tabs.some((tab) => chatOfTab(tab) === chat.id),
      ),
    );
    return {
      detail:
        openIn?.name ??
        project?.name ??
        (chat.archived ? "Archived" : undefined),
      isBookmarked: bookmarkedChats.has(chat.id),
      chat,
      ending: <ChatEnding appsBySlug={appsBySlug} chat={chat} now={now} />,
      id: `chat:${chat.id}`,
      label: chat.title,
      ...(isOpen ? {} : { navigates: true as const }),
      ranges,
      run: (place = "here") => {
        if ((place === "here" || isOpen) && showChatGroup(chat.id)) {
          return;
        }
        openScreen(
          `${CHATS_HREF}/${chat.id}`,
          place === "here" && chatPickMakesGroup(frontTab) ? "newGroup" : place,
        );
      },
      type: "item",
    };
  }

  // A tab group's row is the sidebar's. Before anything is typed it brings
  // the group up as it was left, as a press in the sidebar does; found by
  // its name, it brings up the tab it goes by.
  function groupItem(
    row: OpenGroupRow,
    id: string,
    {
      found,
    }: {
      found?: { ranges: null | number[] };
    } = {},
  ): Item {
    const { group } = row.entry;
    const here = frontTab?.group;
    return {
      groupRow: row,
      icon: null,
      id,
      isHere: group === here,
      label: row.name,
      ranges: row.name === row.title ? (found?.ranges ?? null) : null,
      run: () => {
        // Another window's group comes up there as it was left.
        if (found && !row.isElsewhere) {
          selectTab(row.lead.id);
        }
        shell.showGroup(group, here === undefined ? {} : { from: here });
      },
      type: "item",
    };
  }

  function projectItem(project: Project, ranges: null | number[]): Item {
    return {
      detail: "Project",
      icon: <ProjectMark project={project} />,
      id: `project:${project.id}`,
      label: project.name,
      ranges,
      run: () => {
        shell.openProject(project.id, pickedFrom);
      },
      type: "item",
    };
  }

  // Move Tab to Tab Group… lists, in place of everything else, a new group
  // and the window's other groups as the sidebar orders them, found by the
  // group's title or its project's name.
  const moving = allTabs.find((tab) => tab.id === movingTab);
  const movingFrom = moving?.group;
  const fromCount = allTabs.filter((tab) => tab.group === movingFrom).length;
  const moveRows: Item[] =
    moving === undefined || movingFrom === undefined
      ? []
      : [
          ...(fromCount > 1 &&
          (words === "" || matchName("New Tab Group", folded) !== null)
            ? [
                {
                  icon: <PlusIcon />,
                  id: "move-to:new",
                  label: "New Tab Group",
                  ranges: null,
                  run: () => {
                    moveTabToNewGroup(moving.id, movingFrom);
                  },
                  type: "item" as const,
                },
              ]
            : []),
          ...groupsToMoveTo.flatMap((target): Item[] => {
            const { row } = target;
            const title = words === "" ? null : matchName(row.name, folded);
            const project =
              words === "" || target.project === undefined
                ? null
                : matchName(target.project.name, folded);
            if (words !== "" && title === null && project === null) {
              return [];
            }
            return [
              {
                groupShownProject: target.shownProject,
                groupRow: row,
                icon: null,
                id: `move-to:${row.entry.group}`,
                label: row.name,
                ranges: row.name === row.title ? (title?.ranges ?? null) : null,
                run: () => {
                  moveTabToGroup(moving.id, row.entry.group);
                },
                type: "item",
              },
            ];
          }),
        ];
  const rows: Row[] = (
    moving === undefined ? sections : [{ items: moveRows, label: "" }]
  )
    .filter((section) => section.items.length > 0)
    .flatMap((section, index): Row[] => [
      // A section with no name has no heading, and nothing else sets it
      // apart from the rows over it; the first has no rows over it.
      ...(section.label !== ""
        ? [{ label: section.label, type: "header" as const }]
        : section.divided && index > 0
          ? [{ type: "divider" as const }]
          : []),
      ...section.items.map((item) => ({
        ...item,
        run: item.leavesItself ? item.run : done(item.run),
        ...(item.switchTo ? { switchTo: done(item.switchTo) } : {}),
      })),
    ]);

  return {
    commands: [...searchedCommands, startChatItem],
    isBang,
    rows,
    words,
  };
}

/**
 * Runs a row where the keys held say (`PickPlace`): a row that `navigates`
 * where a held key asks, any other in its own way. On its Switch to tab
 * button (`isSwitch`), in place is that other tab. Each pick is logged by
 * the kind of row, the part of its id before a colon, never what it names.
 */
function runItem(
  item: Item | undefined,
  place: PickPlace,
  { by, isSwitch = false }: { by: "click" | "key"; isSwitch?: boolean },
) {
  if (item === undefined) {
    return;
  }
  const isPressed = isSwitch && place === "here" && item.switchTo !== undefined;
  rpcClient.window.noteCommandMenuPick
    .call({
      by,
      otherGroup: item.groupRow !== undefined && !item.isHere,
      place,
      row: (item.id.split(":", 1)[0] ?? item.id).slice(0, 64),
      switchToTab: isPressed || (place === "here" && item.switches === true),
    })
    .catch(() => {
      // The log line is all it is for.
    });
  if (isPressed) {
    item.switchTo?.();
    return;
  }
  item.run(item.navigates ? place : "here");
}

/** The row Return runs, and what the field and the list do to move it. */
interface Selection {
  /** The row Return runs: the one picked for these words, else the first. */
  id: string | undefined;
  /** Whether the pick came from a key, which the list scrolls to follow. */
  isKeyed: boolean;
  /** Whether Tab has moved the keyboard onto the picked row's Switch to tab button, which Return then presses. */
  isSwitchKeyed: boolean;
  /** The field's keys: the arrows move the pick, Return runs it. */
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** The pointer moving over a row picks it; a move to where it already was does not. */
  onPointerMove: (id: string, event: MouseEvent) => void;
}

/**
 * Which row Return runs, kept by the menu rather than read off the list on
 * screen, so it answers to the words alone. Each new search starts on its
 * first row, which is what the words name. A key or the pointer picks
 * another for as long as those words stand and the row is listed. The
 * pointer picks only by moving: the rows changing under a pointer at rest
 * make the browser send a move to the place it already was, and that leaves
 * the pick where it is. Before anything is typed, the first row is the
 * first that is not where the person already is. Return pressed
 * before the rows have caught up with the words waits for them, so it runs
 * a row for what was typed rather than for the letters before it. Return
 * runs the row where the keys held say (`pickPlaceOf`), and Tab moves onto
 * the row's Switch to tab button and Shift-Tab back off it.
 */
function useSelection({
  active,
  rows,
  typed,
  words,
}: {
  /** Whether the menu is on screen: each opening starts from its first row. */
  active: boolean;
  rows: Row[];
  /** The words in the field, which `words` follows a beat behind. */
  typed: string;
  /** The words the rows are for. */
  words: string;
}): Selection {
  const [picked, setPicked] = useState<{
    id: string;
    isKeyed: boolean;
    words: string;
  }>();
  // The words Return was pressed for before the rows had caught up, and
  // where the keys held then said to open the row.
  const returnFor = useRef<{ place: PickPlace; words: string }>(undefined);
  // The row whose Switch to tab button Tab moved onto, for these words.
  const [switchKeyed, setSwitchKeyed] = useState<{
    id: string;
    words: string;
  }>();
  // Where the pointer last moved to on the list, across searches.
  const pointer = useRef<{ x: number; y: number }>(undefined);
  // An opening forgets the last one's pick and pointer: the list comes up
  // under a pointer at rest, whose first move is where it already was, not
  // a move to a row.
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) {
      setPicked(undefined);
    }
  }
  useEffect(() => {
    if (active) {
      pointer.current = undefined;
    }
  }, [active]);
  const items = rows.filter((row) => row.type === "item");
  const ids = items.map((item) => item.id);
  const first =
    words === "" ? (items.find((item) => !item.isHere)?.id ?? ids[0]) : ids[0];
  const id =
    picked?.words === words && ids.includes(picked.id) ? picked.id : first;

  const pickedItem = items.find((item) => item.id === id);
  const isSwitchKeyed =
    pickedItem?.switchTo !== undefined &&
    switchKeyed !== undefined &&
    switchKeyed.id === id &&
    switchKeyed.words === words;
  const runPicked = (place: PickPlace) => {
    runItem(pickedItem, place, { by: "key", isSwitch: isSwitchKeyed });
  };
  // Other words, or the menu closing, call off a Return still waiting.
  useEffect(() => {
    if (!active || returnFor.current?.words !== typed) {
      returnFor.current = undefined;
    }
  }, [active, typed]);
  const runWaiting = useEffectEvent(() => {
    if (returnFor.current?.words === words) {
      const { place } = returnFor.current;
      returnFor.current = undefined;
      runPicked(place);
    }
  });
  useEffect(() => {
    runWaiting();
  }, [words]);

  // Only the arrows move the highlight: a Control letter is the field's own
  // text editing (Control-K deletes to the end of the line on a Mac).
  const step = ({ key }: KeyboardEvent<HTMLInputElement>) =>
    key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;

  return {
    id,
    isKeyed: id !== undefined && id === picked?.id && picked.isKeyed,
    isSwitchKeyed,
    onKeyDown: (event) => {
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const place = pickPlaceOf(event);
        if (words === typed) {
          runPicked(place);
        } else {
          returnFor.current = { place, words: typed };
        }
        return;
      }
      if (
        event.key === "Tab" &&
        id !== undefined &&
        pickedItem?.switchTo &&
        event.shiftKey === isSwitchKeyed
      ) {
        event.preventDefault();
        setSwitchKeyed(event.shiftKey ? undefined : { id, words });
        return;
      }
      const by = step(event);
      if (by === 0 || ids.length === 0) {
        return;
      }
      event.preventDefault();
      const at = id === undefined ? -1 : ids.indexOf(id);
      // Cmd with an arrow goes to that end of the list.
      const next = event.metaKey
        ? by > 0
          ? ids.length - 1
          : 0
        : Math.max(0, Math.min(ids.length - 1, at + by));
      const nextId = ids[next];
      if (nextId !== undefined) {
        setPicked({ id: nextId, isKeyed: true, words });
        setSwitchKeyed(undefined);
      }
    },
    onPointerMove: (rowId, event) => {
      const last = pointer.current;
      pointer.current = { x: event.screenX, y: event.screenY };
      const hasMoved =
        last !== undefined &&
        (last.x !== event.screenX || last.y !== event.screenY);
      if (!hasMoved || rowId === id) {
        return;
      }
      setPicked({ id: rowId, isKeyed: false, words });
      setSwitchKeyed(undefined);
    },
  };
}

/**
 * The menu's field, which keeps the caret while the list under it answers
 * the keys: the arrows move the row picked and Return runs it.
 */
function CommandMenuField({
  activeId,
  className,
  containerClassName,
  listId,
  onBack,
  onKeyDown,
  onValueChange,
  placeholder,
  ref,
  value,
}: {
  /** The row picked in the list the field drives, by its element's id. */
  activeId: string | undefined;
  className?: string;
  containerClassName?: string;
  /** The list the field drives. */
  listId: string;
  /** Goes back to the list this one was opened from, by a button in the glass's place. */
  onBack?: (() => void) | undefined;
  /** The field's keys: the arrows move the pick, Return runs it. */
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onValueChange: (value: string) => void;
  placeholder: string;
  ref?: Ref<HTMLInputElement>;
  value: string;
}) {
  return (
    // The glass and the words start where a row's icon and name do.
    <div
      className={cn("flex h-9 items-center gap-2 px-4.5", containerClassName)}
    >
      {onBack ? (
        <button
          aria-label="Back"
          className="-m-1.5 shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-foreground/6 hover:text-foreground"
          onClick={onBack}
          // The caret stays in the field, whose Escape does the same.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          tabIndex={-1}
          type="button"
        >
          <CaretLeftIcon className="size-4" />
        </button>
      ) : (
        <MagnifyingGlassIcon className="size-4 shrink-0 text-muted-foreground" />
      )}
      <input
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        aria-label={placeholder}
        aria-controls={listId}
        aria-expanded
        autoComplete="off"
        autoCorrect="off"
        // The field of every tab group's list takes the place of the menu's
        // own, and each takes the keyboard as it comes.
        autoFocus
        className={cn(
          "h-full w-full min-w-0 bg-transparent text-[15px] outline-hidden placeholder:text-muted-foreground/70",
          className,
        )}
        onChange={(event) => {
          onValueChange(event.currentTarget.value);
        }}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          const address = pastedAddressInField(
            event.currentTarget,
            event.clipboardData.getData("text/plain"),
          );
          if (address !== undefined) {
            event.preventDefault();
            onValueChange(address);
          }
        }}
        placeholder={placeholder}
        ref={ref}
        role="combobox"
        spellCheck={false}
        type="text"
        value={value}
      />
    </div>
  );
}

/**
 * The menu's list, as tall as its rows up to a height it scrolls past. It
 * hangs from the field, which stays where it is whatever the list does.
 */
function CommandMenuList({
  className,
  held,
  isBang,
  itemClassName,
  listId,
  rows,
  selection,
  words,
}: {
  className: string;
  /** Where a pick made now would go by the keys held (`useHeldPickPlace`). */
  held: PickPlace;
  isBang: boolean;
  /** The rows' padding, which the dialog sets a touch roomier than the page. */
  itemClassName: string;
  listId: string;
  rows: Row[];
  selection: Selection;
  words: string;
}) {
  return (
    // A press on a row must not take the caret from the field.
    <div
      aria-label="Suggestions"
      className={cn("overflow-hidden", className)}
      id={listId}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      role="listbox"
    >
      {rows.length > 0 ? (
        // A list of its own per search: a fresh scroller starts at the top,
        // where the first row is picked.
        <ResultRows
          held={held}
          itemClassName={itemClassName}
          key={words}
          listId={listId}
          rows={rows}
          selection={selection}
        />
      ) : words !== "" && !(isBang && words.length < 3) ? (
        <div className="flex h-24 flex-col items-center justify-center gap-1 text-[13px] text-muted-foreground">
          {noResultsFor(words)}
        </div>
      ) : null}
    </div>
  );
}

/** A tab group in the list, as its row in the sidebar (`GroupRowLines`). */
function GroupRowText({
  shownProject,
  ranges,
  row,
}: {
  shownProject: Project | undefined;
  ranges: null | number[];
  row: OpenGroupRow;
}) {
  const { chatTitles } = useShell();
  const own = useWindowTabs().groupOwn[row.entry.group];
  return (
    <GroupRowLines
      shownProject={shownProject}
      chatTitles={chatTitles}
      end={
        row.isElsewhere ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            Other window
          </span>
        ) : undefined
      }
      held={own?.lead}
      name={own?.name}
      sides={row.sides}
      titleRanges={ranges}
    />
  );
}

/** What a chat's row ends with: the marks of what it holds, as the chat list has them but for the row to press, how long it is, then the day it was last talked to. */
function ChatEnding({
  appsBySlug,
  chat,
  now,
}: {
  appsBySlug: AppsBySlug;
  chat: Chat;
  now: Date;
}) {
  return (
    <>
      <span className="ml-auto flex shrink-0" inert>
        <HoldMarks appsBySlug={appsBySlug} holds={chat.holds} />
      </span>
      <ChatMessageCount chat={chat} />
      <span className="min-w-10 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
        {activityLabel(new Date(chat.lastUserMessageAt), now)}
      </span>
    </>
  );
}

/** What the window does with what the command menu picks. */
type CommandMenuPicks = {
  /** Closes the tab groups named, asking first when that stops a chat in them; `chord` is the close chord pressed. */
  closeGroups: (groups: string[], keep?: string, chord?: CloseChord) => void;
  /** Opens a page where a pick goes (`PickPlace`). */
  openPage: (url: string, place: PickPlace) => void;
  /** Opens a screen of the app's own where a pick goes (`ScreenPlace`). */
  openScreen: (href: string, place: ScreenPlace) => void;
  /** Brings a tab of this window up with the keyboard, its group on screen. */
  showTab: (tab: WindowTab) => void;
};

/**
 * The window's command menu (Cmd+K), over whatever is on screen. Every
 * window has one, closed nearly always, so what lists its rows is in
 * `CommandMenuBody`, which is there only while the menu is on screen.
 */
export function CommandMenu(picks: CommandMenuPicks) {
  const [open, setOpen] = useAtom(commandMenuOpenAtom);
  const allTabs = useAtomValue(commandMenuAllTabsAtom);
  const store = useStore();
  const close = () => {
    setOpen(false);
  };
  useModalBack(close, open);

  return (
    <Dialog
      onOpenChange={(value) => {
        if (value) {
          setOpen(true);
        } else {
          close();
        }
      }}
      open={open}
    >
      <DialogHeader className="sr-only">
        <DialogTitle>Command menu</DialogTitle>
        <DialogDescription>
          Search for anything, or type an address.
        </DialogDescription>
      </DialogHeader>
      <DialogContent
        // Held by its top, so the field stays put as the list under it grows
        // and shrinks.
        className="top-[12%] translate-y-0 overflow-hidden rounded-2xl p-0 motion-safe:transition-[max-width] motion-safe:ease-out"
        closesForLink
        // Every tab group with the one picked beside the list takes more room.
        maxWidth={allTabs ? "60rem" : "40rem"}
        // Escape goes back where there is a list to go back to. Read as it
        // is pressed, so a chord that has just closed the menu is not held
        // up by it.
        onEscapeKeyDown={(event) => {
          if (
            store.get(commandMenuOpenAtom) &&
            store.get(commandMenuEscapeAtom)
          ) {
            event.preventDefault();
            store.set(commandMenuEscapeAtom);
          }
        }}
        showCloseButton={false}
      >
        <CommandMenuBody close={close} open={open} {...picks} />
      </DialogContent>
    </Dialog>
  );
}

/** The command menu's field and rows, from its opening until it has faded out. */
function CommandMenuBody({
  close,
  closeGroups,
  open,
  openPage,
  openScreen,
  showTab,
}: CommandMenuPicks & {
  close: () => void;
  /** False while the menu fades out. */
  open: boolean;
}) {
  const movingTab = useAtomValue(commandMenuMovingTabAtom);
  const [search, setSearch] = useState("");

  // Each opening starts empty, even where the last one is still on its way
  // out; so does the list of groups to move a tab to.
  const [wasOpen, setWasOpen] = useState(open);
  const [wasMoving, setWasMoving] = useState(movingTab);
  if (open !== wasOpen || movingTab !== wasMoving) {
    setWasOpen(open);
    setWasMoving(movingTab);
    if (open) {
      setSearch("");
    }
  }

  const typed = search.trim();
  const { isBang, rows, words } = useCommandMenuRows({
    active: open,
    closeGroups,
    // A row's action, run once the menu has started to fade, which drawing
    // what the row opens would otherwise hold up.
    done: (run) => (place) => {
      close();
      void afterNextPaint().then(() => {
        run(place);
      });
    },
    openPage: (url, place = "here") => {
      openPage(url, place);
    },
    openScreen: (href, place = "here") => {
      openScreen(href, place);
    },
    movingTab,
    showTab,
    words: typed,
  });

  return (
    <CommandMenuPanel
      close={close}
      closeGroups={closeGroups}
      isBang={isBang}
      isMovingTab={movingTab !== undefined}
      onSearch={setSearch}
      open={open}
      rows={rows}
      search={search}
      showTab={showTab}
      typed={typed}
      words={words}
    />
  );
}

/**
 * The menu's field over its rows, or every tab group's list in their place.
 * It keeps which row is picked and the keys held, so an arrow or the pointer
 * renders the list alone: working out the rows (`useCommandMenuRows`) reads
 * every chat, page and tab there is.
 */
function CommandMenuPanel({
  close,
  closeGroups,
  isBang,
  isMovingTab,
  onSearch,
  open,
  rows,
  search,
  showTab,
  typed,
  words,
}: Pick<CommandMenuPicks, "closeGroups" | "showTab"> & {
  close: () => void;
  isBang: boolean;
  /** The rows are the tab groups to move a tab to. */
  isMovingTab: boolean;
  onSearch: (search: string) => void;
  /** False while the menu fades out. */
  open: boolean;
  rows: Row[];
  /** What the field holds, `typed` without the spaces around it. */
  search: string;
  typed: string;
  /** The words the rows are for, a beat behind `typed`. */
  words: string;
}) {
  // Where a pick made now would go by the keys held, which the picked row says.
  const held = useHeldPickPlace(open);
  const [allTabs, setAllTabs] = useAtom(commandMenuAllTabsAtom);
  const [hasBack, goBack] = useAtom(commandMenuBackAtom);
  const listId = useId();
  const selection = useSelection({ active: open, rows, typed, words });
  const pickedAt = rows.findIndex(
    (row) => row.type === "item" && row.id === selection.id,
  );

  const shown = (
    <>
      {allTabs ? (
        <AllTabsMenu
          back={() => {
            setAllTabs(false);
          }}
          close={close}
          closeGroups={closeGroups}
          field={({ isActions, ...field }) => (
            <CommandMenuField
              containerClassName="h-13"
              listId={listId}
              onBack={hasBack ? goBack : undefined}
              placeholder={
                isActions ? TAB_ACTIONS_PLACEHOLDER : ALL_TABS_PLACEHOLDER
              }
              {...field}
            />
          )}
          listId={listId}
          showTab={showTab}
        />
      ) : (
        <>
          <CommandMenuField
            activeId={
              pickedAt === -1 ? undefined : `${listId}-${pickedAt.toString()}`
            }
            containerClassName="h-13"
            listId={listId}
            onKeyDown={selection.onKeyDown}
            onValueChange={onSearch}
            placeholder={
              isMovingTab ? MOVE_TAB_PLACEHOLDER : COMMAND_MENU_PLACEHOLDER
            }
            value={search}
          />
          <CommandMenuList
            className="max-h-[min(30rem,calc(100vh-132px))]"
            held={held}
            isBang={isBang}
            itemClassName="py-2"
            listId={listId}
            rows={rows}
            selection={selection}
            words={words}
          />
        </>
      )}
    </>
  );
  return (
    <div
      className="flex size-full flex-col overflow-hidden bg-popover text-popover-foreground"
      // The field has the keyboard until the menu is gone.
      onKeyDownCapture={(event) => {
        if (!open && event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <StillWhileClosing open={open}>{shown}</StillWhileClosing>
    </div>
  );
}

/**
 * What the menu showed as it closed, kept while it fades out: its rows answer
 * to the tab in front, which a pick has changed by then.
 */
function StillWhileClosing({
  children,
  open,
}: {
  children: ReactNode;
  open: boolean;
}) {
  const [last, setLast] = useState(children);
  if (open && last !== children) {
    setLast(children);
  }
  return open ? children : last;
}

/**
 * Every section in one virtualized, single-scroll region, so a workspace with
 * thousands of chats keeps the menu a normal height and a quick render.
 */
function ResultRows({
  held,
  itemClassName,
  listId,
  rows,
  selection,
}: {
  /** Where a pick made now would go by the keys held, which the picked row that `navigates` says. */
  held: PickPlace;
  itemClassName: string;
  listId: string;
  rows: Row[];
  selection: Selection;
}) {
  const parentRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual's functions can't be memoized; the compiler skips this component
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    estimateSize: (i) => {
      const row = rows[i];
      return row?.type === "header"
        ? i === 0
          ? 28
          : 40
        : row?.type === "divider"
          ? 17
          : row?.type === "item" && row.groupRow
            ? 52
            : 36;
    },
    getScrollElement: () => parentRef.current,
    // Rows on the first render, before the scroller is measured.
    initialRect: { height: 512, width: 0 },
    measureElement: (el) => el.offsetHeight,
    overscan: 8,
  });

  // A row picked by a key is brought into view; the first row brings its
  // section's heading with it. One the pointer picked is already there.
  const at = rows.findIndex(
    (row) => row.type === "item" && row.id === selection.id,
  );
  const firstItem = rows.findIndex((row) => row.type === "item");
  useEffect(() => {
    if (selection.isKeyed && at !== -1) {
      virtualizer.scrollToIndex(at === firstItem ? 0 : at);
    }
  }, [at, firstItem, selection.isKeyed, virtualizer]);

  return (
    <div
      className="max-h-[inherit] overflow-y-auto scroll-fade-y p-2"
      ref={parentRef}
    >
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualItem) => {
          const row = rows[virtualItem.index];
          if (!row) {
            return null;
          }
          const isPicked = row.type === "item" && row.id === selection.id;
          return (
            <div
              className="absolute top-0 left-0 w-full"
              data-index={virtualItem.index}
              key={virtualItem.key}
              ref={virtualizer.measureElement}
              style={{ transform: `translateY(${virtualItem.start}px)` }}
            >
              {row.type === "header" ? (
                // Over a row's icon, with more room above than below, so a
                // heading reads as its own rows' and apart from the last ones.
                <div
                  className={cn(
                    "px-2.5 pb-1 text-xs leading-4 font-medium text-muted-foreground",
                    virtualItem.index === 0 ? "pt-2" : "pt-5",
                  )}
                >
                  {row.label}
                </div>
              ) : row.type === "divider" ? (
                <div className="px-2.5 py-2">
                  {/* A border, which is drawn one screen pixel thin. */}
                  <div className="h-px border-t-[0.5px]" />
                </div>
              ) : (
                <div
                  aria-selected={row.id === selection.id}
                  className={cn(
                    // A name as a tab group's row writes its title, so the
                    // two kinds of row read as one list.
                    "relative flex cursor-default items-center gap-2 rounded-lg px-2.5 text-[13px] leading-5 font-medium text-foreground/85 outline-hidden select-none data-[selected=true]:bg-foreground/6 data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
                    // A column, as the sidebar's row is, so a group with no second
                    // line is as short here as there.
                    row.groupRow
                      ? "flex-col items-stretch py-1.5"
                      : itemClassName,
                    row.chat?.unread && "font-semibold text-foreground",
                  )}
                  data-selected={row.id === selection.id}
                  id={`${listId}-${virtualItem.index}`}
                  onClick={(event) => {
                    runItem(row, pickPlaceOf(event), { by: "click" });
                  }}
                  onMouseMove={(event) => {
                    selection.onPointerMove(row.id, event);
                  }}
                  role="option"
                >
                  {row.groupRow ? (
                    <GroupRowText
                      shownProject={row.groupShownProject}
                      ranges={row.ranges}
                      row={row.groupRow}
                    />
                  ) : (
                    <>
                      {row.chat ? (
                        <ChatMark
                          chat={row.chat}
                          className="opacity-60"
                          size={16}
                        />
                      ) : (
                        <span className="flex size-4 shrink-0 items-center justify-center opacity-60">
                          {row.icon}
                        </span>
                      )}
                      {row.excerpt ? (
                        <ExcerptText excerpt={row.excerpt} title={row.label} />
                      ) : (
                        <RowText
                          name={
                            row.isFileName ? (
                              <MiddleTruncate
                                className="max-w-full"
                                extension
                                renderText={(piece, start) => (
                                  <FuzzyHighlight
                                    ranges={rangesWithin(
                                      row.ranges,
                                      start,
                                      piece.length,
                                    )}
                                    text={piece}
                                  />
                                )}
                                text={row.label}
                              />
                            ) : (
                              <FuzzyHighlight
                                ranges={row.ranges}
                                text={row.label}
                              />
                            )
                          }
                          where={row.detail}
                        />
                      )}
                      {isPicked && held !== "here" && row.navigates ? (
                        <PickPlaceLabel place={held} />
                      ) : row.switches ? (
                        <PickPlaceLabel place="openTab" />
                      ) : row.switchTo ? (
                        <SwitchToTabButton
                          isKeyed={isPicked && selection.isSwitchKeyed}
                          isLit={isPicked}
                          onPress={(event) => {
                            runItem(row, pickPlaceOf(event), {
                              by: "click",
                              isSwitch: true,
                            });
                          }}
                        />
                      ) : (
                        row.ending
                      )}
                      {row.isBookmarked ? (
                        <StarIcon
                          aria-label="Bookmarked"
                          className="size-4 text-warning-500"
                          role="img"
                          weight="fill"
                        />
                      ) : null}
                      {row.chord === undefined ? null : (
                        <CommandShortcut className="pl-2 font-normal text-muted-foreground/80">
                          {formatAcceleratorText(row.chord)}
                        </CommandShortcut>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
