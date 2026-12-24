import { type OpenTarget } from "@/shared/open-target";
import { osConventions } from "@/client/lib/utils";
import { COMPUTER_ROOT, folderHref } from "@/shared/computer-href";
import {
  type ScreenName,
  SETTINGS_SECTIONS,
} from "@/shared/instrument-screens";
import { type ViewerInfo } from "@/shared/viewers";
import { expandHomePath, namesFromHome } from "@instrument-org/shared";
import {
  type ChatId,
  ChatIdSchema,
  type StoreId,
} from "@instrument-org/workspace/client";

import type { BuiltInApp } from "./app-chip";
import {
  isInside,
  joinHostPath,
  parentFolderOf,
  segmentsOf,
  separatorOf,
} from "@/shared/window/host-path";
import {
  chatHref,
  LINK_ADDRESSES,
  matchScreen,
  pathOf,
  SCREEN_ROUTES,
} from "@/shared/window/window-href";

/** One part of the place the field shows. */
export interface LocationCrumb {
  /** What it says: a name along a path, or the screen the place sits under. */
  label: string;
  /** Where a press on it goes; absent on the last, which is where the tab is. */
  to?: OpenTarget;
  /** The folder it names, or the file for the last part of a file's path, for a path on the computer. */
  path?: string;
}

/** A disk or a cloud service's folder, by the name the sidebar lists it under. */
export interface Volume {
  name: string;
  path: string;
}

/** An app's iCloud container, by the name the Finder shows it under in iCloud Drive. */
export type ICloudApp = { name: string; path: string };

type PathPlaces = { home: string; iCloudApp?: ICloudApp; volumes: Volume[] };

/**
 * The address of one task's page: its session, and the chat whose store
 * holds it.
 */
export function taskHref(id: StoreId.Session, chat: ChatId): string {
  return `${pathOf(SCREEN_ROUTES.task, { sessionId: id })}?chat=${chat}`;
}

/**
 * The address of a chat's Context page: what the session's next request is
 * made of, for the model the next message goes to.
 */
export function contextHref(
  chat: ChatId,
  { model, session }: { model?: string; session: StoreId.Session },
): string {
  const search = new URLSearchParams({
    ...(model !== undefined && { model }),
    session,
  });
  return `${pathOf(SCREEN_ROUTES.context, { id: chat })}?${search}`;
}

/** The chat a task's address names; none for no chat or one that is not a chat's id. */
export function chatOfTaskAddress(chat: unknown): ChatId | undefined {
  const parsed = ChatIdSchema.safeParse(chat);
  return parsed.success ? parsed.data : undefined;
}

/** The address of one memory, by its name. */
export function memoryHref(name: string): string {
  return pathOf(LINK_ADDRESSES.memory, { name });
}

/** The address of one skill, by the name a task loads it by. */
export function skillHref(name: string): string {
  return pathOf(LINK_ADDRESSES.skill, { name });
}

/** What the tab on screen is showing, in the terms that page has for itself. */
export type TabLocation =
  | {
      /** Shown as a page in a guest rather than in a viewer, so its source is the other way to look at it. */
      asPage?: boolean;
      kind: "file";
      name: string;
      /** Where the file sits on the computer, which makes the folders above it places the tab can go. */
      path: string;
    }
  | {
      /** The chat the task was started in, which its crumb goes back to. */
      chat?: { id: ChatId; title: string };
      kind: "task";
      title: string;
    }
  /** A chat's Context page (Labs), under the chat it reads. */
  | { chat: { id: ChatId; title: string }; kind: "context" }
  | { icon?: string; kind: "app"; name: string; site?: string }
  /** The Apps page, at the part of it shown where one is (a category, what is ready to set up), by the name the field reads it by. */
  | { kind: "apps"; part?: string }
  /**
   * A built-in page of the app, by its name in `SCREENS` (Settings,
   * Memory, Skills, Chats, Activity, the browser's extensions): the part
   * of it shown where it has parts (a part of Settings, what History is
   * showing), by the name the field reads it by.
   */
  | {
      kind: "builtin";
      part?: string;
      screen: ScreenName;
    }
  | { kind: "chat"; title: string }
  /** A viewer's page, under Skills, where its skill is. */
  | {
      kind: "viewer";
      name: string;
      viewer: Pick<ViewerInfo, "iconVersion" | "id">;
    }
  /** A debug page, at the address the field shows and takes (`debugAddressOf`). */
  | { address: string; kind: "debug" }
  /** A page that doesn't exist, at the address it was asked for (`askedAddressOf`). */
  | { address: string; kind: "missing" }
  /** Every chat, open or not: the index Chat's chip goes to. */
  | { kind: "chats" }
  /**
   * A chat not started yet: a new tab, which is nowhere yet. It becomes the
   * chat once something is sent from it, or the page or file put in it.
   */
  | { kind: "newChat" }
  | {
      /** Where the folder really is, when that is not where it was walked to: an iCloud Drive app folder. */
      hostPath?: string;
      kind: "folder";
      path: string;
      /** The one item selected in the folder, by host path, which the system's file manager shows selected when the folder is handed to it. */
      selected?: string;
    }
  | { kind: "newTab" }
  | { kind: "page"; url: string };

/**
 * The place the field shows, as the parts a person reads it in.
 *
 * One rule everywhere: the last part is what you are looking at, and everything
 * the place sits under is somewhere you can go. A file is under its folders, an
 * app page under Apps. An address is not one of these:
 * a site is one thing you type rather than a trail you walk, so a page has no
 * parts and the field says it whole.
 */
export function locationCrumbs(
  location: TabLocation,
  {
    home,
    iCloudApp,
    iCloudApps,
    volumes = [],
  }: {
    home: string;
    /** The app whose iCloud container the path is in, when it is in one. */
    iCloudApp?: ICloudApp | undefined;
    /** Apps whose containers are known (`useKnownICloudApps`), for a caller naming many paths; the one the path is in names it. */
    iCloudApps?: readonly ICloudApp[];
    volumes?: Volume[];
  },
): LocationCrumb[] {
  const inApp =
    iCloudApp ??
    (location.kind === "file" || location.kind === "folder"
      ? iCloudApps?.find((app) =>
          isInside(expandHomePath(location.path, home), app.path),
        )
      : undefined);
  const places = { home, ...(inApp ? { iCloudApp: inApp } : {}), volumes };
  switch (location.kind) {
    // An app's page is under Apps, which the field's chip says, as a part
    // of the Apps page is, and Apps itself is the chip alone.
    case "app": {
      return [{ label: location.name }];
    }
    case "apps": {
      return location.part === undefined ? [] : [{ label: location.part }];
    }
    case "builtin": {
      return location.part === undefined ? [] : [{ label: location.part }];
    }
    // A viewer's page is under Skills, which goes to Settings › Skills.
    case "viewer": {
      return [
        {
          label: SETTINGS_SECTIONS.skills,
          to: {
            href: pathOf(SCREEN_ROUTES.settings, { section: "skills" }),
            kind: "screen",
          },
        },
        { label: location.name },
      ];
    }
    // A chat hangs from the chat beside the tabs rather than from a screen
    // under one, so there is nothing above it the field could go to.
    case "chat": {
      return [{ label: location.title }];
    }
    // A path reads the same whichever screen said it: the folder browser
    // hands over a path with the home folder as `~`, and a file arrives as it
    // sits on the disk.
    case "file": {
      return pathCrumbs(location.path, places);
    }
    case "folder": {
      if (location.path === COMPUTER_ROOT) {
        return [{ label: osConventions().computer }];
      }
      return pathCrumbs(location.path, places);
    }
    case "chats":
    case "debug":
    case "missing":
    case "newChat":
    case "newTab":
    case "page": {
      return [];
    }
    // The Context page is under the chat it reads, which the crumb goes
    // back to.
    case "context": {
      return [
        {
          label: location.chat.title,
          to: { href: chatHref(location.chat.id), kind: "screen" as const },
        },
        { label: "Context" },
      ];
    }
    // A task is under the chat it was started in, which the crumb goes
    // back to.
    case "task": {
      return [
        ...(location.chat === undefined
          ? []
          : [
              {
                label: location.chat.title,
                to: {
                  href: chatHref(location.chat.id),
                  kind: "screen" as const,
                },
              },
            ]),
        { label: location.title },
      ];
    }
  }
}

/**
 * What the bar sets between the names of where you are: "\" through a path
 * on Windows, as File Explorer writes it, and "/" everywhere else. Read off
 * the path itself, so it says how that path is written whatever the app
 * runs on.
 */
export function locationSeparator(location: TabLocation, home: string) {
  switch (location.kind) {
    case "file": {
      return separatorOf(location.path);
    }
    case "folder": {
      return separatorOf(
        location.hostPath ?? expandHomePath(location.path, home),
      );
    }
    default: {
      return "/";
    }
  }
}

/**
 * Which of the app's own apps a location is in, whose chip leads the field:
 * Chat for a chat, a task and the index of chats, Files for a file or a folder, Apps for an
 * app's page, and each built-in page its own. A website, a debug page, a
 * page that doesn't exist and a new tab, a new chat among them, have none.
 */
export function locationChip(location: TabLocation): BuiltInApp | undefined {
  switch (location.kind) {
    case "app":
    case "apps": {
      return "apps";
    }
    case "builtin": {
      return location.screen;
    }
    case "chat":
    case "chats":
    case "context":
    case "task": {
      return "chat";
    }
    case "file":
    case "folder": {
      return "files";
    }
    case "debug":
    case "missing":
    case "newChat":
    case "newTab":
    case "page":
    case "viewer": {
      return undefined;
    }
  }
}

/**
 * The task an address names, by its session, and the chat it is in when the
 * address carries one. Nothing for any other address, and nothing for an id
 * that is not one.
 */
export function tasksOfHref(
  href: string,
): undefined | { chat?: ChatId; task: StoreId.Session } {
  const screen = matchScreen(href);
  if (screen.kind !== "task") {
    return undefined;
  }
  const { kind: _tasks, ...tasks } = screen;
  return tasks;
}

/** A name that is a whole volume on Windows, which is where a path there starts. */
function isDrive(name: string) {
  return /^[a-z]:$/i.test(name);
}

/** The path a name goes on the end of, however the one it goes on ends. */
function join(base: string, name: string, separator: string) {
  return base.endsWith(separator)
    ? `${base}${name}`
    : `${base}${separator}${name}`;
}

/**
 * A path as its names, each above the last a way to that folder.
 *
 * A path in the home folder starts at that folder, called by its own name the
 * way the file manager calls it, rather than at the disk or at `~`. Anywhere
 * else it starts at the disk it is on, by the disk's name, so the top of the
 * boot disk is "Macintosh HD" rather than nothing at all. Where a name goes is
 * the path the computer knows, so `~` is written out there. A path that names
 * no place on the computer -- a prefix under a root -- is names alone with
 * nowhere to go.
 */
function pathCrumbs(path: string, places: PathPlaces): LocationCrumb[] {
  const { home, iCloudApp, volumes } = places;
  const hostPath = expandHomePath(path, home);
  if (iCloudApp && isInside(hostPath, iCloudApp.path)) {
    return iCloudAppCrumbs(hostPath, iCloudApp, volumes);
  }
  // A place kept inside the home folder, iCloud Drive or a cloud service's
  // folder, is named for itself rather than walked to from home.
  const named = volumeOf(hostPath, volumes);
  const fromHome =
    named && named.path !== home && isInside(named.path, home)
      ? undefined
      : namesFromHome(path, home);
  const volume = fromHome ? undefined : named;
  const separator = separatorOf(hostPath);
  // The names below a disk are read off the whole path, which is what says
  // whether a backslash separates them; the part past `C:\` alone starts with
  // no drive, so it would read as one name.
  const names =
    fromHome ??
    (volume
      ? [
          volume.name,
          ...segmentsOf(hostPath).slice(segmentsOf(volume.path).length),
        ]
      : segmentsOf(hostPath));
  const first = names[0] ?? "";
  const rooted =
    fromHome !== undefined ||
    volume !== undefined ||
    hostPath.startsWith("/") ||
    isDrive(first);
  let at = "";
  return names.map((name, index) => {
    at =
      index === 0
        ? fromHome
          ? home
          : (volume?.path ?? startOf(name, separator))
        : join(at, name, separator);
    if (!rooted) {
      return { label: name };
    }
    return index === names.length - 1
      ? { label: name, path: at }
      : { label: name, path: at, to: { href: folderHref(at), kind: "screen" } };
  });
}

/**
 * A path in an app's iCloud container as the Finder shows it: in iCloud
 * Drive, under the app's name, which stands for the container's Documents
 * folder, so that folder is not named again.
 */
function iCloudAppCrumbs(
  hostPath: string,
  app: ICloudApp,
  volumes: Volume[],
): LocationCrumb[] {
  const drivePath = joinHostPath(
    parentFolderOf(app.path) ?? app.path,
    "com~apple~CloudDocs",
  );
  const drive = volumes.find((volume) => volume.path === drivePath);
  const [first, ...rest] = segmentsOf(hostPath).slice(
    segmentsOf(app.path).length,
  );
  const inDocuments = first === "Documents";
  const below = inDocuments
    ? rest
    : [first, ...rest].filter((name) => name !== undefined);
  const appFolder = inDocuments
    ? joinHostPath(app.path, "Documents")
    : app.path;
  const parts = [
    ...(drive ? [{ label: drive.name, path: drive.path }] : []),
    { label: app.name, path: appFolder },
  ];
  let at = appFolder;
  for (const name of below) {
    at = joinHostPath(at, name);
    parts.push({ label: name, path: at });
  }
  return parts.map((part, index) =>
    index === parts.length - 1
      ? part
      : {
          ...part,
          to: { href: folderHref(part.path), kind: "screen" as const },
        },
  );
}

/** Where a walk down a path on no known disk starts: a drive, or the root. */
function startOf(name: string, separator: string) {
  return isDrive(name) ? `${name}${separator}` : `${separator}${name}`;
}

/** The disk a path is on: the innermost one mounted at or above it. */
function volumeOf(hostPath: string, volumes: Volume[]) {
  return volumes
    .filter((volume) => isInside(hostPath, volume.path))
    .toSorted((a, b) => b.path.length - a.path.length)[0];
}
