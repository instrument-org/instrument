import { type WindowTab } from "@/shared/window/window-tab";
import { targetOfAddress } from "@/shared/bookmark-address";
import { bookmarkedChatsAtom, keptPathsAtom } from "@/client/bookmarks/store";
import { useFilesHandedOver } from "@/client/hooks/use-files-handed-over";
import {
  useOpenedFilesWith,
  useRecentFiles,
} from "@/client/hooks/use-recent-files";
import { rpcClient } from "@/client/rpc/client";
import { NO_FAVORITE_CHANGES, favoritePlaces } from "@/shared/favorite-places";
import {
  shownName,
  parentSegmentFromPath,
  instrumentLinkOf,
} from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { chatListOptions } from "./chat-list-query";
import { type Chat, type Project, shownBesideTitle } from "./chats";
import { useKnownPages } from "./known-pages";
import { type Named, usageOf } from "./name-search";
import { searchedWordsOf } from "@/shared/resolve-url-or-search";

import { bareAddress, type OfferedPage } from "@/shared/window/omnibar-match";
import { whereOfAddress } from "./row-text";
import { useShell } from "./shell-context";
import { type OpenGroupRow, useOpenGroupRows } from "./open-group-rows";
import { chatOfTab } from "@/shared/window/tab-model";
import { useTabTitle } from "./tab-title";
import { useMinuteClock } from "./use-minute-clock";
import { matchScreen } from "@/shared/window/window-href";
import { useWindowTabs } from "./window-tabs";

/**
 * Something the command menu and a new tab's box both find by name, with
 * what its row says after the name (`where`).
 */
export type SearchThing =
  | { chat: Chat; kind: "chat"; where: string | undefined }
  | {
      file: { chat?: Chat | undefined; name: string; path: string };
      kind: "file";
      where: string | undefined;
    }
  | {
      folder: { name: string; path: string };
      kind: "folder";
      where: string | undefined;
    }
  | {
      kind: "group";
      row: OpenGroupRow;
      where: undefined;
    }
  | { kind: "page"; page: OfferedPage; where: string | undefined }
  | { kind: "project"; project: Project; where: undefined }
  | {
      kind: "screen";
      screen: { address: string; title: string };
      where: undefined;
    };

/** Fewer typed letters than this would bring up old files for nearly anything. */
const FEWEST_LETTERS_FOR_OLDER_FILES = 3;

type NamedOf<Kind extends SearchThing["kind"]> = Named<
  Extract<SearchThing, { kind: Kind }>
>;

/**
 * What the command menu and a new tab's box search by name, each kind ready
 * for `findNamed`: this window's tab groups but the ones of blank new tabs
 * and the one that goes by a page or file in front, each found by its own
 * name, the chats but the ones a group goes by and the archived ones not
 * kept as a bookmark, the projects, the
 * Files sidebar's folders, the files opened lately, and the bookmarks and
 * pages visited. A tab group another open window has is found too, but listed
 * apart from this window's (`groupRows`). A bookmark is listed as what it
 * opens: a page under the pages, a file or folder among the files and
 * folders, one of the app's own places as itself (`screen`). A tab is found
 * only by its group's name, so a page or file
 * open in another group is listed as itself. Pinned is what the person
 * marked: a bookmarked chat, a pinned group, a folder in the sidebar's
 * Favorites, a bookmark. Open is
 * what a tab of this window shows. Use is how lately and how often each was
 * opened (`usageOf`). A chat is also found by what its row in the chat list
 * shows besides its title (`shownBesideTitle`). Pages and files older than
 * the recent ones are found too when the title and address, or the name and
 * folder, have every word typed; files from three letters on. Read off the disk and history only while `enabled`.
 */
export function useSearchSources({
  enabled,
  words,
}: {
  enabled: boolean;
  words: string;
}) {
  const shell = useShell();
  const now = useMinuteClock().getTime();
  const { bookmarkPages, recentPages, visited } = useKnownPages({ enabled });
  const typedWords = words.toLowerCase().split(/\s+/).filter(Boolean);
  const { data: pagesWithWords = [] } = useQuery(
    rpcClient.history.live.find.experimental_liveOptions({
      input:
        enabled && typedWords.length > 0
          ? { words: typedWords.slice(0, 8) }
          : skipToken,
      placeholderData: keepPreviousData,
    }),
  );
  // Described only while asked for: each file is looked at on the disk.
  const recentFiles = useRecentFiles({ enabled }).files;
  const recentPaths = new Set(recentFiles.map((file) => file.path));
  const olderFiles = useOpenedFilesWith(
    enabled && typedWords.join("").length >= FEWEST_LETTERS_FOR_OLDER_FILES
      ? typedWords
      : [],
  ).filter((file) => !recentPaths.has(file.path));
  const handedOver = useFilesHandedOver({ enabled });
  const places = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const preferences = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const { data: chats = [] } = useQuery({
    ...chatListOptions(),
    subscribed: enabled,
  });
  const keptPaths = useAtomValue(keptPathsAtom);
  const chatTitles = new Map(chats.map((chat) => [chat.id, chat.title]));
  const { active: frontTab, allTabs } = useWindowTabs();
  // This window's groups, each as its row in the sidebar has it.
  const everyGroupRow = useOpenGroupRows({
    chatTitles,
    elsewhere: true,
    enabled,
  });
  const groupRows = everyGroupRow.filter((row) => !row.isElsewhere);
  const titleOfTab = useTabTitle(chatTitles);
  const projectNames = new Map(
    shell.projects.map((project) => [project.id, project.name]),
  );
  const chatTexts = new Map(
    chats.map((chat) => [
      chat.id,
      shownBesideTitle(chat, projectNames).join("\n"),
    ]),
  );

  const recentUrls = new Set(visited.map((page) => page.url));
  const olderVisits = pagesWithWords.filter(
    (page) => !recentUrls.has(page.url),
  );
  const olderPages: OfferedPage[] = olderVisits.map((page) => ({
    at: page.at,
    favicon: page.favicon,
    title: page.title,
    url: page.url,
  }));
  const visitsByUrl = new Map(
    [...visited, ...olderVisits].map((page) => [page.url, page]),
  );
  const openedFiles = [...recentFiles, ...olderFiles];
  const filesByPath = new Map(openedFiles.map((file) => [file.path, file]));
  const bookmarkedUrls = new Set(bookmarkPages.map((page) => page.url));
  const bookmarkedChats = useAtomValue(bookmarkedChatsAtom);
  // Each bookmark by what it opens. A file or a chat that the files or the
  // chats already list is left to that row.
  const listedFiles = new Set(openedFiles.map((file) => file.path));
  const listedChats = new Set<string>(chats.map((chat) => chat.id));
  const keptFiles: { name: string; path: string }[] = [];
  const keptFolders: { name: string; path: string }[] = [];
  const keptScreens: { address: string; title: string }[] = [];
  const keptPages: OfferedPage[] = [];
  // Read apart from what the words change, so typing reads no address again.
  const bookmarkTargets = bookmarkPages.map((page) => ({
    page,
    target: targetOfAddress(page.url),
  }));
  for (const { page, target } of bookmarkTargets) {
    if (target?.kind === "path") {
      if (!listedFiles.has(target.path)) {
        (target.isFolder ? keptFolders : keptFiles).push({
          name: page.title || shownName(target.path),
          path: target.path,
        });
      }
    } else if (target?.kind === "screen") {
      const link = instrumentLinkOf(page.url);
      if (!(link?.kind === "chat" && listedChats.has(link.name))) {
        keptScreens.push({ address: page.url, title: page.title });
      }
    } else {
      keptPages.push(page);
    }
  }
  // A results page is listed as the search it made, under Web.
  const isListedPage = (page: OfferedPage) =>
    searchedWordsOf(page.url) === undefined && !bookmarkedUrls.has(page.url);
  const listedRecentPages = recentPages.filter(isListedPage);
  // Bookmarks, then the pages visited.
  const listedPages = [
    ...keptPages.map((page) => ({ isPinned: true, page })),
    ...[...listedRecentPages, ...olderPages.filter(isListedPage)].map(
      (page) => ({ isPinned: false, page }),
    ),
  ];
  // What a tab shows, and how it is pinned and used for it.
  const standingOf = (tab: WindowTab) => {
    const url = tab.kind === "page" ? tab.url : undefined;
    const screen = tab.kind === "screen" ? matchScreen(tab.href) : undefined;
    const path = screen?.kind === "computer" ? screen.file : undefined;
    const visits = url === undefined ? undefined : visitsByUrl.get(url);
    const file = path === undefined ? undefined : filesByPath.get(path);
    return {
      path,
      pinned:
        (url !== undefined && bookmarkedUrls.has(url)) ||
        (path !== undefined && keptPaths.has(path)),
      url,
      use: visits
        ? usageOf({ at: visits.at, count: visits.visitCount }, now)
        : file
          ? usageOf({ at: file.openedAt, count: file.openCount }, now)
          : 0,
    };
  };
  // A group that goes by a chat is remembered as that chat, so a pick of the
  // chat holds whether or not its group is open.
  const chatsLeading = new Set<ChatId>();
  const groups: NamedOf<"group">[] = everyGroupRow.flatMap((row) => {
    if (row.isBlank) {
      return [];
    }
    // Like the tab in front, a group that goes by it has nowhere to go to.
    if (row.chat === undefined && row.lead.id === frontTab?.id) {
      return [];
    }
    const chat =
      row.chat === undefined || chatsLeading.has(row.chat)
        ? undefined
        : chats.find((each) => each.id === row.chat);
    if (chat) {
      chatsLeading.add(chat.id);
    }
    const standing = standingOf(row.lead);
    return [
      {
        id: chat ? `chat:${chat.id}` : `group:${row.entry.group}`,
        name: row.name,
        open: true,
        row: `group:${row.entry.group}`,
        ...(chat ? { text: chatTexts.get(chat.id) } : {}),
        pinned:
          row.entry.pinned ||
          (chat ? bookmarkedChats.has(chat.id) : standing.pinned),
        use: chat ? usageOf({ at: chat.lastUserMessageAt }, now) : standing.use,
        value: { kind: "group", row, where: undefined },
      },
    ];
  });

  // The chats, pages and files the tabs of this window's groups show, but
  // the one in front, which a pick has nowhere to go to.
  const otherTabs = allTabs.filter(
    (tab) => tab.group !== undefined && tab.id !== frontTab?.id,
  );
  const openChats = new Set(otherTabs.map(chatOfTab));
  const openUrls = new Set<string>();
  const openPaths = new Set<string>();
  for (const tab of otherTabs) {
    const { path, url } = standingOf(tab);
    if (url !== undefined) {
      openUrls.add(url);
    }
    if (path !== undefined) {
      openPaths.add(path);
    }
  }

  // An archived chat is found in the chat list's search, unless it is kept
  // as a bookmark: here it is only counted (`archivedChats`).
  const isListedChat = (chat: Chat) =>
    !chat.archived || bookmarkedChats.has(chat.id);
  const archivedChats: Named<Chat>[] = chats
    .filter((chat) => !isListedChat(chat))
    .map((chat) => ({
      id: `chat:${chat.id}`,
      name: chat.title,
      text: chatTexts.get(chat.id),
      value: chat,
    }));
  const chatsNamed: NamedOf<"chat">[] = chats
    .filter((chat) => !chatsLeading.has(chat.id) && isListedChat(chat))
    .map((chat) => ({
      id: `chat:${chat.id}`,
      name: chat.title,
      open: openChats.has(chat.id),
      pinned: bookmarkedChats.has(chat.id),
      text: chatTexts.get(chat.id),
      use: usageOf({ at: chat.lastUserMessageAt }, now),
      value: {
        chat,
        kind: "chat",
        where:
          shell.projects.find((each) => each.id === chat.project)?.name ??
          (chat.archived ? "Archived" : undefined),
      },
    }));

  const projects: NamedOf<"project">[] = shell.projects
    .filter((project) => !project.retired)
    .map((project) => ({
      id: `project:${project.id}`,
      name: project.name,
      value: { kind: "project", project, where: undefined },
    }));

  // The folders the Files sidebar lists, in its order: the Instrument
  // folder, then Favorites as the person left it, then the disks and the cloud
  // services' folders.
  const favoriteChanges =
    preferences.data?.favoriteChanges ?? NO_FAVORITE_CHANGES;
  const instrumentPlace = places.data?.favorites.find(
    (place) => place.kind === "output",
  );
  const favoriteFolders = favoritePlaces(
    (places.data?.favorites ?? []).filter((place) => place !== instrumentPlace),
    favoriteChanges,
    (path) => ({ name: shownName(path), path }),
  );
  const sidebarFolders = [
    ...(instrumentPlace ? [{ isPinned: false, place: instrumentPlace }] : []),
    ...favoriteFolders.map((place) => ({ isPinned: true, place })),
    ...(places.data?.volumes ?? []).map((place) => ({
      isPinned: false,
      place,
    })),
  ];
  // Then the folders kept as bookmarks that the sidebar doesn't list.
  const sidebarPaths = new Set(sidebarFolders.map(({ place }) => place.path));
  const listedFolders = [
    ...sidebarFolders,
    ...keptFolders
      .filter((folder) => !sidebarPaths.has(folder.path))
      .map((place) => ({ isPinned: true, place })),
  ];
  // Two folders of one name each say which folder they are in.
  const folderNames = listedFolders.map(({ place }) => place.name);
  const folders: NamedOf<"folder">[] = listedFolders.map(
    ({ isPinned, place }) => ({
      id: `folder:${place.path}`,
      name: place.name,
      pinned: isPinned || keptPaths.has(place.path),
      value: {
        folder: { name: place.name, path: place.path },
        kind: "folder",
        where:
          folderNames.indexOf(place.name) ===
          folderNames.lastIndexOf(place.name)
            ? undefined
            : parentSegmentFromPath(place.path),
      },
    }),
  );

  // The files the chats handed over, each with the chat that did last. One
  // never opened is found by its name too.
  const chatsById = new Map(chats.map((chat) => [chat.id, chat]));
  const chatOfFile = new Map<string, Chat>();
  for (const { chatId, hostPath } of handedOver) {
    const chat = chatsById.get(chatId);
    if (chat && !chatOfFile.has(hostPath)) {
      chatOfFile.set(hostPath, chat);
    }
  }
  const keptFilePaths = new Set(keptFiles.map((file) => file.path));
  const files: NamedOf<"file">[] = [
    ...openedFiles.map((file) => ({
      id: `file:${file.path}`,
      name: file.name,
      open: openPaths.has(file.path),
      pinned: keptPaths.has(file.path),
      place: parentSegmentFromPath(file.path),
      use: usageOf({ at: file.openedAt, count: file.openCount }, now),
      value: {
        file: {
          chat: chatOfFile.get(file.path),
          name: file.name,
          path: file.path,
        },
        kind: "file" as const,
        where: parentSegmentFromPath(file.path),
      },
    })),
    ...keptFiles.map((file) => ({
      id: `file:${file.path}`,
      name: file.name,
      open: openPaths.has(file.path),
      pinned: true,
      place: parentSegmentFromPath(file.path),
      value: {
        file: { ...file, chat: chatOfFile.get(file.path) },
        kind: "file" as const,
        where: parentSegmentFromPath(file.path),
      },
    })),
    ...[...chatOfFile]
      .filter(([path]) => !listedFiles.has(path) && !keptFilePaths.has(path))
      .map(([path, chat]) => ({
        id: `file:${path}`,
        name: shownName(path),
        open: openPaths.has(path),
        place: parentSegmentFromPath(path),
        value: {
          file: { chat, name: shownName(path), path },
          kind: "file" as const,
          where: parentSegmentFromPath(path),
        },
      })),
  ];

  const screens: NamedOf<"screen">[] = keptScreens.map((screen) => ({
    id: `screen:${screen.address}`,
    name: screen.title,
    pinned: true,
    value: { kind: "screen", screen, where: undefined },
  }));

  const pages: NamedOf<"page">[] = listedPages.map(({ isPinned, page }) => {
    const visits = visitsByUrl.get(page.url);
    return {
      also: { name: bareAddress(page.url) },
      id: `page:${page.url}`,
      name: page.title || bareAddress(page.url),
      open: openUrls.has(page.url),
      pinned: isPinned,
      place: bareAddress(page.url),
      use:
        visits === undefined
          ? 0
          : usageOf({ at: visits.at, count: visits.visitCount }, now),
      value: {
        kind: "page",
        page,
        where: page.title ? whereOfAddress(page.url) : undefined,
      },
    };
  });

  return {
    archivedChats,
    bookmarkPages,
    chatTitles,
    chats,
    frontTab,
    groupRows,
    named: {
      chats: chatsNamed,
      files,
      folders,
      groups,
      pages,
      projects,
      screens,
    },
    now,
    recentFiles,
    recentPages,
    titleOfTab,
    visited,
  };
}
