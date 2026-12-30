import { moveBookmarks } from "../bookmarks/serve-bookmarks";
import { moveOutsideLinks } from "../outside-links/serve-outside-links";
import { moveDownloads } from "../browser-view/download-list";
import { moveDraftPaths } from "../drafts/serve-drafts";
import { getHistoryStore } from "../browser-view/history-store";
import { getBrowserViewManager } from "../browser-view/manager";
import { getMachinePreferences } from "../stores/machine/preferences";
import { moveKeptPaths } from "../stores/workspace/kept-state";
import { moveFavorites } from "@/shared/favorite-places";
import { pathAfterMoves } from "@/shared/window/host-path";
import { type PathMove } from "@instrument-org/workspace/launch";

import { logger } from "./electron-logger";
import { type AgentReader } from "./follow-agent";

/**
 * What the app keeps by path, carried along with the files and folders one
 * action renamed or moved while the app runs, in the stores as they are open:
 * the recents, downloads, Favorites, drafts, bookmarks and links from
 * outside, each written once however many moved, and every window's tabs. A move made at launch, before
 * they open, is written into their files instead (`registerAppStoredPaths`).
 * The files have moved by now, so a store that fails is logged and the rest
 * still follow.
 *
 * `exceptTab` is the Files tab a rename or move was made in, which is left
 * where it stands, the rest of its history following: it follows a rename
 * itself (`files-step.ts`), and stays in its folder as a row is dragged out
 * of it.
 *
 * The permissions are the host's, which writes them itself for a project's
 * folder and as `followInPermissions` asks for a move made in Files.
 */
export function followMove(
  moves: readonly PathMove[],
  { exceptTab }: { exceptTab?: string | undefined } = {},
) {
  if (moves.length === 0) {
    return;
  }
  const where = pathAfterMoves(moves);
  follow("recents", () => getHistoryStore().moveFiles(moves));
  follow("downloads", () => {
    moveDownloads(where);
  });
  follow("Favorites", () => {
    const preferences = getMachinePreferences();
    preferences.set(
      "favoriteChanges",
      moveFavorites(preferences.get("favoriteChanges"), where),
    );
  });
  void moveDraftPaths(where).catch((error: unknown) => {
    couldNotFollow("drafts", error);
  });
  follow("bookmarks", () => {
    void moveBookmarks(moves);
  });
  void moveOutsideLinks(where).catch((error: unknown) => {
    couldNotFollow("links opened from outside", error);
  });
  follow("tabs", () => {
    // Ahead of the tabs: a window reads a file tab's address back from the
    // page it draws, and sends a page standing elsewhere to the tab's file.
    getBrowserViewManager().movePages(where);
    moveKeptPaths(where, { exceptTab, moves });
  });
}

/** Follows each project's folder as the workspace says it renamed one. */
export const projectFolderReader: AgentReader = {
  news: (news) => {
    if (news.type === "projectFolderMoved") {
      followMove([news]);
    }
  },
  what: "the folders of renamed projects",
};

function follow(what: string, move: () => void) {
  try {
    move();
  } catch (error) {
    couldNotFollow(what, error);
  }
}

function couldNotFollow(what: string, error: unknown) {
  logger.error(`Could not write the ${what} where a folder went`, error);
}
