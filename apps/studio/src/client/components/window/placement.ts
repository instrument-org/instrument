import { type ChatGesture } from "@/shared/window/beside-chat";
import { gestureAsksOf, type OpenAsk } from "./open-ask";
import { isGroupScreenHref } from "./group-screen";
import { matchScreen } from "@/shared/window/window-href";

/**
 * Where an open lands, decided from the ask and the window as it stands,
 * before anything is opened. `useOpeners` applies the answer.
 */
export interface PlacementContext {
  /** The group on screen: the key of the one the window's tab up stands on. */
  groupOnScreen: string | undefined;
  /** Whether the group on screen is a chat, whose tabs are beside it in a pane. */
  isChatOnScreen: boolean;
  /** The tab the group on screen has up. */
  up:
    | undefined
    | {
        /**
         * A blank new tab in a group of one side, which what is opened takes
         * the place of. One on a side of a split keeps its place.
         */
        givesPlace: boolean;
        kind: "page" | "screen";
      };
}

/** What an open puts in a tab: a page by its url, an address of the app's own, or a chat. */
export type Opening =
  | { href: string; kind: "screen" }
  | { kind: "chat" }
  | { kind: "page" };

/**
 * The tab an open asked from a tab is placed against (`placeOf` in
 * `useOpeners`): beside it (`openBesideChat`), or right after it.
 */
export interface AskedPlace {
  after: string;
  group: string;
  isBeside: boolean;
  isFromList?: true;
  /** A pick's, which opens a new tab after that tab even where another tab of the group shows the same thing. */
  opensAnew?: true;
  replaces?: string;
}

/** Where an open lands (`placementOf`). */
export type Placement =
  /** The place a menu's Open in Split, New Tab Group or New Window picked. */
  | { into: "group" | "split" | "window"; kind: "menu" }
  /** Beside the tab it was asked from (`openBesideChat`), the group brought on screen first when `bringUp`. */
  | { bringUp: boolean; kind: "beside"; place: AskedPlace }
  /** Right after the tab it was asked from, which places nothing beside it: up there when `up`, the group brought on screen first when `bringUp`. */
  | { bringUp: boolean; kind: "after"; place: AskedPlace; up: boolean }
  /** A tab of its own right after the one up in the group on screen, waiting behind it when asked. */
  | { behind: boolean; kind: "new-tab" }
  /** Into a group not on screen, the window staying where it is; up in that group when `up`. */
  | { group: string; kind: "other-group"; up: boolean }
  /** The first tab of a new group, for a window with no group on screen. */
  | { kind: "new-group" }
  /** The tab up in the group on screen goes there, in place. */
  | { kind: "navigate-up" }
  /** A tab of its own in the group on screen, or the one already showing it. */
  | { kind: "own-tab" }
  /** A page only: a new page in the group on screen, in the up tab's place when it gives its place up. */
  | { kind: "new-page"; replacesUp: boolean }
  /** A screen only: the tab already at the address in the group on screen, or a new one, up. */
  | { kind: "focus" }
  /** A screen only: an address no group's tab can stand at (the release notes), the window's own. */
  | { kind: "window-navigate" };

/**
 * Where an open lands, by one ordered set of rules for a page, a screen and
 * a chat alike, read from the ask (`asked`, as it lands in the window), the
 * tab it was asked from (`place`), and the window as it stands:
 *
 * 1. A menu's place (Open in Split, New Tab Group, New Window) is the place
 *    it picked. A screen no group's tab can stand at takes none.
 * 2. Asked from a tab that places it, beside or right after that tab. What a
 *    chat asked for comes up and brings its group on screen, unless it
 *    waits behind; a chat opened there never brings its group up.
 * 3. A page or screen asked for in a new tab: right after the tab up, or
 *    into the group it was asked for, waiting there unless in front; the
 *    first tab of a new group with no group on screen.
 * 4. A page or screen asked into a group not on screen waits there.
 * 5. With no group on screen, the first tab of a new group.
 * 6. Otherwise, in the group on screen, by what is opened:
 *    - a page goes in the page up, or a tab of its own when one is asked
 *      for (a chat's or a conversation's open), or takes the place of a
 *      screen up;
 *    - a screen goes in the tab up, or a tab of its own when one is asked
 *      for, and an app comes up where it is, in place of a blank New Tab;
 *    - a chat goes in place of the tab up for a pick, or of a blank New Tab
 *      for a plain click, and otherwise in a tab of its own right after the
 *      tab up.
 */
export function placementOf(
  opening: Opening,
  asked: OpenAsk,
  place: AskedPlace | undefined,
  { groupOnScreen, isChatOnScreen, up }: PlacementContext,
): Placement {
  const isOutsideGroups =
    opening.kind === "screen" && !isGroupScreenHref(opening.href);
  const options = opening.kind === "chat" ? asked : inGroup(asked);
  const { behind = false, into: menu, newTab = false } = gestureAsksOf(options);
  if (menu && !isOutsideGroups) {
    return { into: menu, kind: "menu" };
  }
  if (place !== undefined && !isOutsideGroups) {
    if (opening.kind === "chat") {
      return place.isBeside
        ? { bringUp: false, kind: "beside", place }
        : { bringUp: false, kind: "after", place, up: !behind };
    }
    const isShown = isShownFromChat(asked);
    return place.isBeside
      ? { bringUp: isShown, kind: "beside", place }
      : {
          bringUp: isShown,
          kind: "after",
          place,
          up: !behind && (isShown || place.group === groupOnScreen),
        };
  }
  if (opening.kind === "chat") {
    if (groupOnScreen === undefined) {
      return { kind: "new-group" };
    }
    return (asked.from?.kind === "pick" && gestureOf(asked) === "click") ||
      (up?.givesPlace === true && gestureOf(asked) === "click")
      ? { kind: "navigate-up" }
      : { behind, kind: "new-tab" };
  }
  // The window's own tab up, for an address no group's tab stands at, and
  // otherwise the tab at the address in the group on screen, up.
  const inWindow = (): Placement => {
    if (isOutsideGroups) {
      return { kind: "window-navigate" };
    }
    return groupOnScreen === undefined
      ? { kind: "new-group" }
      : { kind: "focus" };
  };
  // An app comes up where it already is, unless asked for in a tab of its
  // own or picked, and takes the place of a blank New Tab up.
  const isApp =
    opening.kind === "screen" &&
    matchScreen(opening.href).kind === "app" &&
    asked.from?.kind !== "pick";
  if (isApp && !newTab) {
    return groupOnScreen !== undefined && up?.givesPlace === true
      ? { kind: "navigate-up" }
      : inWindow();
  }
  if (isOutsideGroups) {
    return inWindow();
  }
  const into = options.from?.kind === "group" ? options.from.group : undefined;
  if (newTab) {
    if (groupOnScreen === undefined) {
      return { kind: "new-group" };
    }
    return into === undefined || into === groupOnScreen
      ? { behind, kind: "new-tab" }
      : { group: into, kind: "other-group", up: !behind };
  }
  if (into !== undefined && into !== groupOnScreen) {
    return { group: into, kind: "other-group", up: false };
  }
  if (groupOnScreen === undefined) {
    return { kind: "new-group" };
  }
  const ownTab = asksOwnTab(options);
  const givesPlace = up?.givesPlace ?? false;
  if (opening.kind === "page") {
    if (!ownTab && up?.kind === "page") {
      return { kind: "navigate-up" };
    }
    if (ownTab && !givesPlace) {
      return { kind: "own-tab" };
    }
    return {
      kind: "new-page",
      replacesUp: up !== undefined && (!ownTab || givesPlace),
    };
  }
  if (!isChatOnScreen) {
    return inWindow();
  }
  if (!up) {
    return { kind: "own-tab" };
  }
  return ownTab && !givesPlace ? { kind: "own-tab" } : { kind: "navigate-up" };
}

/** Whether an open asks for a tab of its own in the group rather than the tab up: a chat's or a conversation's. */
export function asksOwnTab({ from }: OpenAsk): boolean {
  return from?.kind === "chat" || from?.kind === "conversation";
}

/** Whether an open from a chat comes up where it lands: every gesture's but one waiting behind. */
function isShownFromChat(ask: OpenAsk): boolean {
  return ask.from?.kind === "chat" && ask.gesture !== "background";
}

/**
 * An open asking for a new tab the way a browser opens its own pages
 * (`browserPage`), as it lands: in place of a blank New Tab up, which has
 * nothing worth keeping beside it, and a new tab in front otherwise.
 */
export function reuseBlankOf(
  ask: OpenAsk,
  { up }: Pick<PlacementContext, "up">,
): OpenAsk {
  if (ask.gesture !== "browserPage") {
    return ask;
  }
  return { ...ask, gesture: up?.givesPlace === true ? "click" : "newTab" };
}

/**
 * An open as it lands inside the window, where only a menu's Open in New Tab
 * Group or Open in New Window makes a group: a Shift-click's window of its
 * own is a new tab in front.
 */
export function inGroup(ask: OpenAsk): OpenAsk {
  return ask.gesture === "newWindow" ? { ...ask, gesture: "newTab" } : ask;
}

/**
 * What the person did, as an open beside a chat reads it: a tab asked to
 * wait behind (a Cmd-click, a middle click), a new tab asked for in front
 * (Open in New Tab, a Shift-click), or a plain click.
 */
export function gestureOf({ gesture = "click" }: OpenAsk): ChatGesture {
  if (gesture === "background") {
    return "background";
  }
  return gesture === "newTab" || gesture === "newWindow" ? "newTab" : "click";
}

/**
 * Whether an open is a plain click on something a tab shows: one asking for
 * no place of its own (a tab, a window, a menu's place, a group, the tab up
 * whatever it is, a tab of its own), which the rule for plain clicks places
 * (`clickPlaceOf`).
 */
export function isPlainClick({ from, gesture = "click" }: OpenAsk): boolean {
  return (
    gesture === "click" &&
    from?.kind !== "app" &&
    from?.kind !== "chat" &&
    from?.kind !== "conversation" &&
    from?.kind !== "group"
  );
}
