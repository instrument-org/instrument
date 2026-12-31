import { BROWSER_HREF, type WindowTab } from "./window-tab";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { isWebPage, type OpenTarget } from "@/shared/open-target";
import { type SettingsSection } from "@/shared/instrument-screens";
import { type ChatId } from "@instrument-org/workspace/client";

import { computerTabOf } from "./file-tabs";
import {
  arriveAt,
  chatOfTab,
  type GroupLayout,
  groupLayoutOf,
  isChatTab,
  isHomeTab,
  isNewChatTab,
  isWrittenNewTab,
  linkedBack,
  moveTabTo,
  newTabHrefIn,
  openInGroup,
  raiseTab,
  replaceTab,
  sideIndexOf,
  tabShowing,
  type WindowTabs,
} from "./tab-model";
import { matchScreen, showsSame } from "./window-href";

/** What a tab shows, as the rule for where a click in it opens reads it. */
export type PageType =
  | "builtIn"
  | "chat"
  | "file"
  | "folder"
  | "list"
  | "newTab"
  | "website";

/**
 * The parts of Settings that list things to open, each a page of type
 * `list` (`pageTypeOf`). The rest set things rather than open them.
 */
const SETTINGS_LISTS: ReadonlySet<SettingsSection> = new Set([
  "apps",
  "computers",
  "memory",
  "skills",
  "storage",
]);

/**
 * Where a plain click opens what it names (`CLICK_PLACES`): across from the
 * tab it was clicked in, the other side made where the group has one
 * (`openBesideChat`); the same, in place of what the tab's last plain click
 * opened there while that is up, so a list keeps one place beside it for
 * what is picked from it (`replaceAcross`); a new tab right after that tab, in front; or in place,
 * where the window puts an open from the tab up (`placementOf`, which gives
 * a chat a tab of its own right after the tab up unless that is a blank New
 * Tab).
 */
export type ClickPlace = "across" | "here" | "newTab" | "replaceAcross";

/** What a plain click opens, as `CLICK_PLACES` tells them apart: a chat, a website, or anything else. */
export type ClickOpens = "chat" | "inApp" | "web";

/** What a plain click is on: a tab by what it shows, or the Markdown editor in one. */
export type ClickSurface = "editor" | PageType;

/**
 * Where a plain click on each surface opens each kind of thing: the one
 * table every plain click is placed by (`clickPlaceOf`). A chat keeps
 * itself in view; the editor never gives up its tab, so what a link in it
 * names opens in a new tab right after it, in front; a built-in page opens a website in a new tab right after
 * it, in front, as a browser's own pages do; a page listing things to open
 * (History, Bookmarks, a list in Settings) opens each across from it, the
 * next pick in place of the last, so the list stays put; everything else
 * opens in place.
 */
export const CLICK_PLACES = {
  builtIn: { chat: "here", inApp: "here", web: "newTab" },
  chat: { chat: "across", inApp: "across", web: "across" },
  editor: { chat: "newTab", inApp: "newTab", web: "newTab" },
  file: { chat: "here", inApp: "here", web: "here" },
  folder: { chat: "here", inApp: "here", web: "here" },
  list: { chat: "replaceAcross", inApp: "replaceAcross", web: "replaceAcross" },
  newTab: { chat: "here", inApp: "here", web: "here" },
  website: { chat: "here", inApp: "here", web: "here" },
} as const satisfies Record<ClickSurface, Record<ClickOpens, ClickPlace>>;

/** Where a plain click on `surface` opens what it names (`CLICK_PLACES`). */
export function clickPlaceOf(
  surface: ClickSurface,
  opens: ClickOpens,
): ClickPlace {
  return CLICK_PLACES[surface][opens];
}

/** Whether a place is across from the tab clicked in (`ClickPlace`). */
export function isAcross(place: ClickPlace): boolean {
  return place === "across" || place === "replaceAcross";
}

/** What an address of the app's own opens, as `CLICK_PLACES` reads it. */
function clickOpensOf(href: string): ClickOpens {
  return matchScreen(href).kind === "chat" ? "chat" : "inApp";
}

/** What a link's target opens, as `CLICK_PLACES` reads it. */
export function clickOpensOfTarget(target: OpenTarget): ClickOpens {
  if (target.kind === "page") {
    return isWebPage(target.url) ? "web" : "inApp";
  }
  return target.kind === "path" ? "inApp" : clickOpensOf(target.href);
}

/**
 * The tab a side panel pick of something at `href` (none for a site) opens
 * across from, by the rule for plain clicks (`clickPlaceOf`): the panel
 * belongs to the tab up on the side with the keyboard, so a pick in it is a
 * plain click there. Undefined for a pick that opens in that tab's place,
 * and for a chat, whose row brings up where the chat is open instead,
 * unless the tab is a new chat written in (`isWrittenNewTab`).
 */
export function panelPickBeside(
  layout: GroupLayout,
  href: string | undefined,
): string | undefined {
  const side = layout.sides[layout.focused];
  const tab = side?.tabs.find((entry) => entry.id === side.up);
  if (
    tab === undefined ||
    (href !== undefined &&
      matchScreen(href).kind === "chat" &&
      !isWrittenNewTab(tab))
  ) {
    return undefined;
  }
  return isAcross(
    clickPlaceOf(
      pageTypeOf(tab),
      href === undefined ? "web" : clickOpensOf(href),
    ),
  )
    ? tab.id
    : undefined;
}

/**
 * Whether a pick (`OpenFrom` `pick`) over a tab leaves it as it is rather
 * than going in its place: over a chat's or a task's tab, anything but a
 * chat; over a new chat written in (`isWrittenNewTab`), anything. It opens
 * across from a tab alone, and in a split as a new tab on that tab's side.
 */
export function pickKeepsTab(tab: WindowTab, opens: ClickOpens): boolean {
  return (
    isWrittenNewTab(tab) || (pageTypeOf(tab) === "chat" && opens !== "chat")
  );
}

/**
 * Whether a plain pick in ⌘K of a chat open in no tab group opens it as a
 * tab group of its own rather than over the tab up (`tab`), so what was up
 * stays where it was: over anything but a new tab. A blank new tab gives
 * its place, and a new chat written in keeps it (`pickKeepsTab`).
 */
export function chatPickMakesGroup(tab: undefined | WindowTab): boolean {
  return tab !== undefined && !isHomeTab(tab) && !pickKeepsTab(tab, "chat");
}

/**
 * What a tab shows (`PageType`). A task's tab is read as a chat's: it stays
 * on its task, and what it opens goes across from it. So is a new chat
 * written in (`isWrittenNewTab`), so what was written stays in view.
 */
export function pageTypeOf(tab: WindowTab): PageType {
  if (tab.kind === "page") {
    return hostPathOfFileUrl(tab.url) === undefined ? "website" : "file";
  }
  const screen = matchScreen(tab.href);
  if (
    screen.kind === "chat" ||
    screen.kind === "task" ||
    isWrittenNewTab(tab)
  ) {
    return "chat";
  }
  const computer = computerTabOf(tab.href);
  if (computer) {
    return computer.file === undefined ? "folder" : "file";
  }
  if (screen.kind === "inbox" || screen.kind === "browser") {
    return "newTab";
  }
  const isList =
    screen.kind === "activity" ||
    screen.kind === "bookmarks" ||
    screen.kind === "scheduled" ||
    (screen.kind === "settings" &&
      screen.section !== undefined &&
      SETTINGS_LISTS.has(screen.section));
  return isList ? "list" : "builtIn";
}

/**
 * What the person did to open something in a chat: a plain click; a
 * Cmd-click (Ctrl-click off the Mac) or a middle click, which asks for a tab
 * that waits behind; or a menu's Open in New Tab, or a Shift-click.
 */
export type ChatGesture = "background" | "click" | "newTab";

/**
 * What a chat's agent asks of an open beside its chat, from least in the
 * person's way to most (`agentPlacementOf`):
 *
 * - `work`: a page it opens to work in (`window open`), which waits behind.
 * - `handOver`: a file a reply handed over, shown without the agent asking,
 *   which opens only where no tab the person opened is up across from the
 *   chat.
 * - `behind`: what it shows (`window show --behind`), which waits behind
 *   the tab the person is working in where it would otherwise open nowhere.
 * - `show`: what it shows (`window show`), up where that covers nothing of
 *   the person's and nowhere otherwise.
 * - `front`: what it shows (`window show --front`), up over the tab the
 *   person is working in.
 */
export type AgentOpen = "behind" | "front" | "handOver" | "show" | "work";

/** What an agent's `open` or `show` asks for, by the flags it came with (`AgentOpen`). */
export function agentOpenOf({
  behind = false,
  front = false,
  show,
}: {
  behind?: boolean;
  front?: boolean;
  show: boolean;
}): AgentOpen {
  if (!show) {
    return "work";
  }
  if (front) {
    return "front";
  }
  return behind ? "behind" : "show";
}

/** Whether an agent's open is one it shows the person: every one but a page it opens to work in. */
export function isShownByAgent(agent: AgentOpen | undefined): boolean {
  return agent !== undefined && agent !== "work";
}

/**
 * An open placed against a chat's tab: what the person opened in the chat
 * (`gesture`), or what the chat's agent opened (`agent`, a page to work in
 * where neither is given).
 */
export interface BesideAsk {
  /** What the chat's agent asked; left out for what the person opens. */
  agent?: AgentOpen;
  /** The chat's tab it is placed against. */
  chatTab: string;
  /** What the person did; left out for what the chat's agent opens. */
  gesture?: ChatGesture;
  /** False for a group no window has on screen, where what is shown comes up whatever is up (`agentPlacementOf`). */
  isOnScreen?: boolean;
  /** The agent's last page in the group, which its next one goes right after, in the same side. */
  previous?: string;
  /**
   * A list's plain click (`replaceAcross`): the tab its last one opened
   * across, which this one takes the place of while it is up there.
   */
  replaces?: string;
  /**
   * On a page given its tab as an agent acts in it: it waits behind whatever
   * is up across from the chat, and comes up only as its chat's own agent is
   * followed to it (`isFollowedTo`).
   */
  waits?: boolean;
}

/** Where an open beside a chat lands (`besidePlacementOf`). */
export type BesidePlacement =
  /** In place of the other side's only tab, an unwritten New Tab, with no history behind it. */
  | { kind: "replace"; tab: string }
  /** A new tab on a side, right after a tab or at the side's end; up there when `front`. */
  | { after: string | undefined; front: boolean; kind: "insert"; side: 0 | 1 }
  /** Nowhere: what an agent shows would wait behind, or split the window beside, the tab the person is working in (`agentPlacementOf`). */
  | { kind: "none" }
  /** The tab on the other side already showing the same thing, brought up. */
  | { kind: "show"; tab: string };

/**
 * Whether two tabs show the same thing, as a click from a chat reads it: the
 * same chat, file, folder or one-of-a-kind screen (`showsSame`), or a web
 * page at exactly the same address.
 */
function tabsShowSame(a: WindowTab, b: WindowTab): boolean {
  if (a.kind === "page" && b.kind === "page") {
    return a.url !== undefined && a.url === b.url;
  }
  const fileOf = (tab: WindowTab) =>
    tab.kind === "page"
      ? hostPathOfFileUrl(tab.url)
      : computerTabOf(tab.href)?.file;
  if (a.kind !== b.kind) {
    const file = fileOf(a);
    return file !== undefined && file === fileOf(b);
  }
  return (
    a.kind === "screen" && b.kind === "screen" && showsSame(a.href, b.href)
  );
}

/**
 * The side across from a chat's tab, where what opens from the chat goes so
 * the chat stays in view: the left for a chat on the right, else the right,
 * made where the group has one side. Its tabs, none when it is to be made.
 */
function acrossFrom(
  layout: GroupLayout,
  chatTab: string,
): { side: 0 | 1; tabs: readonly WindowTab[]; up: string | undefined } {
  const side = sideIndexOf(layout, chatTab) === 1 ? 0 : 1;
  const across = layout.sides.length === 2 ? layout.sides[side] : undefined;
  return { side, tabs: across?.tabs ?? [], up: across?.up };
}

/** The tab a side has alone when it is an unwritten New Tab, which an open takes the place of. */
function onlyHomeTab(tabs: readonly WindowTab[]): WindowTab | undefined {
  const only = tabs.length === 1 ? tabs[0] : undefined;
  return only !== undefined && isHomeTab(only) ? only : undefined;
}

/**
 * Where something the person opens in a chat lands: across from the chat
 * (`acrossFrom`), so the chat stays in view.
 *
 * - A plain click comes up there, in place of an unwritten New Tab that is
 *   all that side has, or of the tab up there a list's last click opened
 *   (`replaces`), else right after the tab up there; a tab there already
 *   showing the same thing (`tabsShowSame`) comes up instead.
 * - Open in New Tab and a Shift-click always open a new tab right after
 *   the tab up there, in front.
 * - A Cmd-click or a middle click opens one there waiting behind. A chat
 *   alone keeps it on its own side, right after the chat, since a side made
 *   for it would be up.
 *
 * A folder on the right side opens what it names on its own side instead,
 * right after it, so what is on the left (a chat, most often) stays in view.
 * So does a page that lists things to open, on either side, while a chat it
 * did not open (`replaces`) is up across from it.
 */
function personPlacementOf(
  layout: GroupLayout,
  {
    chatTab,
    gesture,
    replaces,
  }: Pick<BesideAsk, "chatTab" | "replaces"> & { gesture: ChatGesture },
  opening: WindowTab,
): BesidePlacement {
  const own = sideIndexOf(layout, chatTab) ?? 0;
  const asking = layout.sides[own]?.tabs.find((tab) => tab.id === chatTab);
  const across = acrossFrom(layout, chatTab);
  const upAcross = across.tabs.find((tab) => tab.id === across.up);
  const type = asking === undefined ? undefined : pageTypeOf(asking);
  if (
    (type === "folder" && own === 1) ||
    (type === "list" &&
      upAcross !== undefined &&
      upAcross.id !== replaces &&
      pageTypeOf(upAcross) === "chat")
  ) {
    const same =
      gesture === "click"
        ? layout.sides[own]?.tabs.find((tab) => tabsShowSame(tab, opening))
        : undefined;
    return same === undefined
      ? {
          after: chatTab,
          front: gesture !== "background",
          kind: "insert",
          side: own,
        }
      : { kind: "show", tab: same.id };
  }
  if (gesture === "background") {
    return layout.sides.length === 1
      ? { after: chatTab, front: false, kind: "insert", side: 0 }
      : { after: across.up, front: false, kind: "insert", side: across.side };
  }
  if (gesture === "click") {
    const same = across.tabs.find((tab) => tabsShowSame(tab, opening));
    if (same !== undefined) {
      return { kind: "show", tab: same.id };
    }
    if (replaces !== undefined && replaces === across.up) {
      return { kind: "replace", tab: replaces };
    }
    const blank = onlyHomeTab(across.tabs);
    if (blank !== undefined) {
      return { kind: "replace", tab: blank.id };
    }
  }
  return { after: across.up, front: true, kind: "insert", side: across.side };
}

/**
 * Where what a chat's agent opens lands, a page it opens or what it shows.
 *
 * A chat alone keeps a page the agent opens to work in on its own side,
 * behind it, right after the agent's previous page there or else right
 * after the chat, as a Cmd-click does; the page comes across once the agent
 * clicks or types in it (`sideAcrossFromChat`). What it shows gets a side
 * made for it, up there, while the chat is up, unless asked to wait behind
 * (`behind`), which places it as a page it opens. While another tab is up over
 * the chat, a side made would halve what the person is looking at, so what
 * it shows opens nowhere, as it does across from a chat on the side with the
 * keyboard below: behind that tab when asked to (`behind`), and over it when
 * asked to (`front`). A file a reply handed over comes up over the agent's
 * own page there and opens nowhere over another.
 *
 * Otherwise across from the chat (`acrossFrom`), so the chat stays in view:
 *
 * - Its later pages go right after its previous one there.
 * - Else in place of an unwritten New Tab that is all that side has, else
 *   as that side's last tab.
 *
 * It comes up when shown, or when what is up there is the agent's own page
 * it opened to work in and never showed the person (`wasShownToPerson`),
 * and never while the keyboard is on that side, so a tab the person has up,
 * or one the agent showed them, stays up. There a page the agent opens to
 * work in waits behind, and what it shows opens nowhere, since a tab nobody
 * sees is no way in to it: only when asked to (`behind`) does it open there
 * and wait behind as well, and only when asked to (`front`) does it come up
 * over the tab the person is working in.
 *
 * A file a reply handed over (`handOver`) is shown without the agent
 * having asked for it, so it opens only where nothing of the person's is
 * up across from the chat: over the agent's own page there, and nowhere
 * over a tab the person opened, wherever the keyboard is. The reply's card
 * is the way in.
 *
 * In a group no window has on screen (`isOnScreen`) nobody is looking at
 * any of it, so what the agent shows, and a file a reply handed over, comes
 * up on its side whatever is up there, for the person to find in front when
 * they come back to the group: across from the chat, or over the tab up
 * over a chat alone. A page it opens to work in is placed as above.
 */
export function agentPlacementOf(
  layout: GroupLayout,
  {
    agent = "work",
    chatTab,
    isOnScreen = true,
    previous,
    waits = false,
  }: BesideAsk,
): BesidePlacement {
  const isShown = isShownByAgent(agent);
  const isHandedOver = agent === "handOver";
  const behind = agent === "behind";
  const isAskedInFront = agent === "front";
  const across = acrossFrom(layout, chatTab);
  const chatTabEntry = layout.sides
    .flatMap((side) => side.tabs)
    .find((tab) => tab.id === chatTab);
  const chat = chatTabEntry === undefined ? undefined : chatOfTab(chatTabEntry);
  if (layout.sides.length === 1) {
    const own = layout.sides[0]?.tabs ?? [];
    const overChat = own.find(
      (tab) => tab.id === layout.sides[0]?.up && tab.id !== chatTab,
    );
    if (isShown && overChat === undefined && !behind) {
      return { after: undefined, front: true, kind: "insert", side: 1 };
    }
    // Another tab is up over the chat: the person's view is that tab, which
    // a side made beside it would halve.
    if (isShown && overChat !== undefined) {
      const isOwnOver = chat !== undefined && overChat.openedBy === chat;
      if (!isOnScreen || (isHandedOver ? isOwnOver : isAskedInFront)) {
        return { after: overChat.id, front: true, kind: "insert", side: 0 };
      }
      if (isHandedOver || !behind) {
        return { kind: "none" };
      }
    }
    return {
      after:
        previous !== undefined && own.some((tab) => tab.id === previous)
          ? previous
          : chatTab,
      front: false,
      kind: "insert",
      side: 0,
    };
  }
  const upTab = across.tabs.find((tab) => tab.id === across.up);
  const isOwnUp = chat !== undefined && upTab?.openedBy === chat;
  // What the agent showed the person stays up over a page it opens to work
  // in, as a tab of theirs does.
  const isOwnScratchUp =
    upTab !== undefined && isOwnUp && !wasShownToPerson(upTab);
  const isWorkedOn = layout.focused === across.side;
  const front = isShown
    ? !isOnScreen || !isWorkedOn || isAskedInFront
    : !waits && !isWorkedOn && isOwnScratchUp;
  const isAfterPrevious =
    previous !== undefined && across.tabs.some((tab) => tab.id === previous);
  const blank = isAfterPrevious ? undefined : onlyHomeTab(across.tabs);
  if (blank !== undefined) {
    return { kind: "replace", tab: blank.id };
  }
  if (isHandedOver && !isOwnUp && isOnScreen) {
    return { kind: "none" };
  }
  if (isShown && isWorkedOn && isOnScreen && !behind && !isAskedInFront) {
    return { kind: "none" };
  }
  return {
    after: isAfterPrevious ? previous : across.tabs.at(-1)?.id,
    front,
    kind: "insert",
    side: across.side,
  };
}

/**
 * Whether a tab an agent opened was one it showed the person: a page it
 * opened with `window show` (`shownToPerson`), or a screen, which an agent
 * opens only to show (a file, folder or app address it showed, a file a
 * reply handed over). A page it opened to work in is not, even once it
 * brought it up by its id, which no tab keeps.
 */
function wasShownToPerson(tab: WindowTab): boolean {
  return tab.kind === "screen" || tab.shownToPerson === true;
}

/**
 * The side a tab goes to before it comes up, so it does not cover its chat:
 * across from the chat's tab (`acrossFrom`), the other side made where the
 * group has one, for a tab on the chat's own side while the chat is up
 * there. Undefined for any other tab, which comes up where it is.
 */
export function sideAcrossFromChat(
  layout: GroupLayout,
  chatTab: string,
  tabId: string,
): 0 | 1 | undefined {
  const at = sideIndexOf(layout, chatTab);
  if (
    tabId === chatTab ||
    at === undefined ||
    sideIndexOf(layout, tabId) !== at ||
    layout.sides[at]?.up !== chatTab
  ) {
    return undefined;
  }
  return acrossFrom(layout, chatTab).side;
}

/**
 * The side a tab the person brings up goes to first (`sideAcrossFromChat`),
 * when a chat's tab is up on its own side: a tab behind a chat comes up
 * across from it, never over it. Undefined for any other tab.
 */
export function sideAcrossFromChatUp(
  layout: GroupLayout,
  tabId: string,
): 0 | 1 | undefined {
  const at = sideIndexOf(layout, tabId);
  const side = at === undefined ? undefined : layout.sides[at];
  const up = side?.tabs.find((tab) => tab.id === side.up);
  return up === undefined || !isChatTab(up)
    ? undefined
    : sideAcrossFromChat(layout, up.id, tabId);
}

/**
 * Whether a tab an agent brings up by its id would come up over the tab the
 * person is working in: it is not up already, and the side it comes up on
 * has the keyboard, with another tab up there. That side is its own, or the
 * one across from its chat for a tab moved there first (`chatTab`,
 * `sideAcrossFromChat`), where a side made for it covers nothing.
 */
export function comesUpOverWorkedIn(
  layout: GroupLayout,
  tabId: string,
  { chatTab }: { chatTab?: string } = {},
): boolean {
  const own = sideIndexOf(layout, tabId);
  if (own === undefined) {
    return false;
  }
  const side =
    (chatTab === undefined
      ? undefined
      : sideAcrossFromChat(layout, chatTab, tabId)) ?? own;
  const up = layout.sides[side]?.up;
  return layout.focused === side && up !== undefined && up !== tabId;
}

/**
 * Whether the tab a chat's agent just clicked or typed in comes up, so the
 * person sees the page it works in: only over another page that agent opened
 * to work in and never showed the person (`wasShownToPerson`), on a side
 * without the keyboard, and never over one that is the person's by now
 * (`isPersons`). It comes up on its own side of its own group, whatever
 * group a window shows. Only a page tab does, since one of the app's own
 * screens coming up is logged as the person's view of it.
 */
export function isFollowedTo(
  layout: GroupLayout,
  tabId: string,
  { chat, isPersons }: { chat: ChatId; isPersons: (tab: WindowTab) => boolean },
): boolean {
  const index = sideIndexOf(layout, tabId);
  const side = index === undefined ? undefined : layout.sides[index];
  if (side === undefined || index === layout.focused || side.up === tabId) {
    return false;
  }
  const tab = side.tabs.find((each) => each.id === tabId);
  const up = side.tabs.find((each) => each.id === side.up);
  return (
    tab?.kind === "page" &&
    up !== undefined &&
    up.openedBy === chat &&
    !wasShownToPerson(up) &&
    !isPersons(up)
  );
}

/** Where an open from a chat lands: the person's (`personPlacementOf`) or the agent's (`agentPlacementOf`). */
function besidePlacementOf(
  layout: GroupLayout,
  ask: BesideAsk,
  opening: WindowTab,
): BesidePlacement {
  return ask.gesture === undefined
    ? agentPlacementOf(layout, ask)
    : personPlacementOf(
        layout,
        {
          chatTab: ask.chatTab,
          gesture: ask.gesture,
          ...(ask.replaces === undefined ? {} : { replaces: ask.replaces }),
        },
        opening,
      );
}

/**
 * The agent's last tab in a group: of the tabs its chat opened there, the
 * last in strip order, since each opens right after the one before.
 */
export function previousOpenedIn(
  state: WindowTabs,
  group: string,
  chat: string,
): string | undefined {
  return state.tabs.findLast(
    (tab) => tab.group === group && tab.openedBy === chat,
  )?.id;
}

/**
 * A tab opened from a chat's tab, where `besidePlacementOf` puts it: the
 * one function every open from a chat goes through, the person's and the
 * agent's. Answers the tab that shows it (a tab already showing it, on a
 * plain click beside the chat) and whether it is up on its side, or no tab
 * for what opens nowhere (`BesidePlacement`'s `none`). What the
 * person opens in front takes the keyboard to its side; a Cmd-click or a
 * middle click, and anything an agent opens (`openedBy`), never moves the
 * keyboard. A tab an agent opens goes after its last one in the group
 * (`previousOpenedIn`). Nothing happens for a chat's tab no group has.
 */
export function openBesideChat(
  state: WindowTabs,
  tab: WindowTab,
  ask: Omit<BesideAsk, "previous">,
): { front: boolean; id: string | undefined; state: WindowTabs } {
  const group = state.tabs.find((entry) => entry.id === ask.chatTab)?.group;
  if (group === undefined) {
    return { front: false, id: tab.id, state };
  }
  const layout = groupLayoutOf(state, group);
  const { side: _side, ...placed } = { ...tab, group };
  const previous =
    tab.openedBy === undefined
      ? undefined
      : previousOpenedIn(state, group, tab.openedBy);
  const placement = besidePlacementOf(
    layout,
    { ...ask, ...(previous === undefined ? {} : { previous }) },
    placed,
  );
  if (placement.kind === "none") {
    return { front: false, id: undefined, state };
  }
  let next: WindowTabs;
  let id = tab.id;
  if (placement.kind === "show") {
    id = placement.tab;
    next = state;
  } else if (placement.kind === "replace") {
    next = replaceTab(state, placement.tab, placed);
    if (ask.gesture !== undefined) {
      next = linkedBack(next, tab.id, ask.chatTab);
    }
  } else {
    next = openInGroup(state, placed, {
      ...(placement.after === undefined ? {} : { after: placement.after }),
      ...(ask.gesture === undefined
        ? {}
        : { from: { reason: "link", tab: ask.chatTab } }),
      group,
      isFront: placement.front,
      side: placement.side,
    });
    if (placement.front) {
      next = raiseTab(next, tab.id);
    }
  }
  if (ask.gesture !== undefined && ask.gesture !== "background") {
    next = arriveAt(next, id);
  }
  const after = groupLayoutOf(next, group);
  const front = after.sides.some((side) => side.up === id);
  return { front, id, state: next };
}

/**
 * A file a chat's reply handed over, opened beside the chat as its turn ends:
 * the chat's group's tab already showing it brought up on its side
 * (`tabShowing`), the keyboard staying where it is, one of the agent's own
 * waiting behind a chat alone moved across first (`sideAcrossFromChat`), or else a tab of the
 * agent's own (`openedBy`), placed as `agentPlacementOf` places what is
 * handed over. In a group a window has on screen (`isOnScreen`), neither
 * covers a tab the person opened: a tab showing the file comes up only over
 * the agent's own page on its side, and a new one opens only where nothing
 * of the person's is up across from the chat. The reply's card is the way
 * in otherwise. `isNew` says which, and no `id` that none opened or came
 * up; nothing happens for a chat's tab no group has.
 */
export function handOverBesideChat(
  state: WindowTabs,
  {
    chatTab,
    href,
    id,
    isOnScreen,
    openedBy,
  }: {
    chatTab: string;
    href: string;
    id: string;
    isOnScreen?: boolean;
    openedBy: ChatId;
  },
): {
  front: boolean;
  id: string | undefined;
  isNew: boolean;
  state: WindowTabs;
} {
  const group = state.tabs.find((tab) => tab.id === chatTab)?.group;
  if (group === undefined) {
    return { front: false, id, isNew: false, state };
  }
  const showing = tabShowing(state, [group], href);
  if (showing !== undefined) {
    const layout = groupLayoutOf(state, group);
    // The agent's own page waiting behind a chat alone, as one it opened to
    // check the file, comes across to a side made for it, as a click in it
    // or `window show` brings it.
    const across =
      layout.sides.length === 1 && showing.openedBy === openedBy
        ? sideAcrossFromChat(layout, chatTab, showing.id)
        : undefined;
    if (across !== undefined) {
      return {
        front: true,
        id: showing.id,
        isNew: false,
        state: raiseTab(
          moveTabTo(state, { group, id: showing.id, side: across }),
          showing.id,
        ),
      };
    }
    const index = sideIndexOf(layout, showing.id);
    const side = index === undefined ? undefined : layout.sides[index];
    const up = side?.tabs.find((tab) => tab.id === side.up);
    if (
      isOnScreen !== false &&
      up?.id !== showing.id &&
      up?.openedBy !== openedBy
    ) {
      return { front: false, id: undefined, isNew: false, state };
    }
    return {
      front: true,
      id: showing.id,
      isNew: false,
      state: arriveAt(state, showing.id, { keepsKeyboard: true }),
    };
  }
  const placed = openBesideChat(
    state,
    { group, href, id, kind: "screen", openedBy },
    {
      chatTab,
      agent: "handOver",
      ...(isOnScreen === undefined ? {} : { isOnScreen }),
    },
  );
  return { ...placed, isNew: placed.id !== undefined };
}

/** Whether a tab is a conversation: a chat, a task, or a new chat, written in or not. */
function isConversation(tab: WindowTab): boolean {
  return pageTypeOf(tab) === "chat" || isNewChatTab(tab);
}

/**
 * The address a new tab on a side of a group opens at (`side` 1 for the
 * side it makes where the group has one): the browser's start page where it
 * stands across from a conversation and its own side shows none, since the
 * chat is already in view beside it; else the group's own new tab
 * (`newTabHrefIn`).
 */
export function newTabHrefOn(
  state: WindowTabs,
  group: string,
  side: 0 | 1,
): string {
  const { sides } = groupLayoutOf(state, group);
  const upOn = (at: 0 | 1) => {
    const up = sides[at]?.up;
    return state.tabs.find((tab) => tab.id === up);
  };
  const across = upOn(side === 0 ? 1 : 0);
  const here = upOn(side);
  return across !== undefined &&
    isConversation(across) &&
    (here === undefined || !isConversation(here))
    ? BROWSER_HREF
    : newTabHrefIn(state.groups, group);
}
