import { folderLabel } from "@/client/lib/path-utils";
import { withoutWww, expandHomePath } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";

import { chatListOptions } from "./chat-list-query";
import { Peek } from "./chat-row";
import { filesLocationOf } from "@/shared/window/file-tabs";
import { folderOf, parentFolderOf } from "@/shared/window/host-path";
import { type StripTab } from "./tab-strip";
import { matchScreen } from "@/shared/window/window-href";

/**
 * What hovering a window tab says: its name over where it is, a line each.
 * A page's site, the name of the folder a file or folder is in, a chat's
 * latest line. A tab that says all it has (Chats, Apps, Browser, a new tab) keeps
 * the bare name.
 */
export function tabTooltip(
  href: string,
  presentation: { title: string; url?: string | undefined } | undefined,
): StripTab["tooltip"] {
  if (!presentation) {
    return undefined;
  }
  const { title, url } = presentation;
  if (url !== undefined) {
    return { detail: hostOf(url), title };
  }
  const screen = matchScreen(href);
  if (screen.kind === "chat") {
    return { detail: <ChatTabLine chat={screen.chat} />, title };
  }
  if (screen.kind !== "computer") {
    return undefined;
  }
  const home = window.api.homeDir;
  let folder: null | string;
  if (screen.file !== undefined) {
    folder = folderOf(expandHomePath(screen.file, home));
  } else {
    const location = filesLocationOf(screen, home);
    // The computer and Recents are no folder, so they are in none.
    if (location.kind !== "folder") {
      return undefined;
    }
    // The top of a disk is in no folder either.
    folder = parentFolderOf(location.path);
  }
  if (folder === null) {
    return undefined;
  }
  return { detail: folderLabel(folder), title };
}

/** A page's site, or its whole address where it has none. */
function hostOf(url: string): string {
  return (URL.canParse(url) && withoutWww(new URL(url).hostname)) || url;
}

/** A chat's latest line, as its row in the inbox says it. */
function ChatTabLine({ chat }: { chat: ChatId }) {
  const { data: found } = useQuery({
    ...chatListOptions(),
    select: (chats) => chats.find((each) => each.id === chat),
  });
  return found ? <Peek chat={found} /> : null;
}
