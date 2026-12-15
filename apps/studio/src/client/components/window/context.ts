import { type DraftAttachment } from "@/shared/drafts";
import { type ChatId } from "@instrument-org/workspace/client";
import { createContext, useContext } from "react";

import { type BrowserTabsHandle } from "./browser-tabs";
import { type FileAt, type OpenAsk } from "./open-ask";

/** One tab of several opened together (`WindowContextValue.openAll`): a site, or a screen of the app's own. */
export type OpenAllTab =
  | { kind: "page"; url: string }
  | { href: string; kind: "screen" };

/** One tab of several opened beside a chat together (`WindowContextValue.openTabs`): a site, or a path the chat named. */
export type OpenTabsTarget =
  | { kind: "page"; url: string }
  | { kind: "path"; path: string };

/** What every screen of the window shares. */
export interface WindowContextValue {
  /**
   * Opens a draft of a new chat with the line already in it, to be read and
   * sent by the person; inside a chat, sends the line there. Asked from a
   * group's tab (`from`) with a chat or a new chat up beside it, the line
   * goes on the end of that box instead, which takes the caret; with
   * anything else beside, the draft opens beside that tab, as a click in a
   * chat opens what it names (`openBesideChat`). `attach` goes with a
   * draft it opens as files given to its composer, a chip each; a box
   * already beside the tab takes the words alone, the tab across going
   * with its message as it is.
   */
  ask: (
    prompt: string,
    options?: { attach?: DraftAttachment[]; from?: string },
  ) => void;
  /** The window's browser, mounted once by the layout and kept across screens; null until it is. */
  browser: BrowserTabsHandle | null;
  /**
   * Opens a new draft and moves these staged asks into it as pills, for a
   * file with no chat beside it; inside a draft, moves them into that one.
   * Asked from a group's tab (`from`), the draft opens beside it, as `ask`'s does.
   */
  moveAsksToDraft?: (ids: string[], options?: { from?: string }) => void;
  /**
   * Opens several things as one new tab group, up in this window or as a
   * window of its own: a tab each, in the order given, the first up. What a
   * bookmark folder's Open All asks.
   */
  openAll?: (tabs: readonly OpenAllTab[], into: "group" | "window") => void;
  /**
   * Opens several pages and paths beside the chat the ask is from, together:
   * the first in front across from the chat and the rest waiting behind it,
   * in the order given.
   */
  openTabs?: (targets: readonly OpenTabsTarget[], ask?: OpenAsk) => void;
  /** Opens a page where the ask lands (`OpenAsk`). Answers the tab the page is in, by its id, where it opened in one. */
  openPage: (url: string, ask?: OpenAsk) => string | undefined;
  /** Opens a path the conversation named: a file in its viewer, a folder as the folder view standing in it. */
  openPath: (path: string, ask?: OpenAsk & FileAt) => void;
  /** As `openPage`, for a screen of the app. */
  openScreen: (href: string, ask?: OpenAsk) => void;
  /** Brings a tab the window has up in its group, and its group on screen; false when no such tab is open. */
  showTab?: (id: string) => boolean;
  /** The end of the field in the tab's row, where a screen says something about what it shows in passing; null until the row is up. */
  rowField?: HTMLElement | null;
  /** After the star in the tab's row, where a screen draws the menu for the place it shows (Files' ⋯, a file's ⋮); null until the row is up. */
  rowMenu?: HTMLElement | null;
  /** Beside the arrows in the tab's row, where a page drawn inside a screen puts its reload; null until the row is up. */
  rowReload?: HTMLElement | null;
  /** The tail of the tab's row, where a screen draws what it can do with what it shows; null until the row is up. */
  rowTail?: HTMLElement | null;
  /** The chat a surface is drawn inside, when it is one; absent at the top level, where `ask` opens a draft. */
  chatId?: ChatId;
}

export const WindowContext = createContext<null | WindowContextValue>(null);

export function useWindow(): WindowContextValue {
  const value = useContext(WindowContext);
  if (!value) {
    throw new Error("useWindow is only for screens of the app window");
  }
  return value;
}
