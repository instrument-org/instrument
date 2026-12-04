import { type ChatGesture } from "./beside-chat";
import { gestureAsksOf, type OpenAsk } from "./open-ask";
import { isGroupScreenHref } from "./group-screen";
import { matchScreen } from "./window-href";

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

export type PagePlacement =
  /** Asked for in a new tab with no group on screen: the first tab of a new group. */
  | { behind: boolean; kind: "window-tab" }
  /** Into a group not on screen, the window staying where it is; up in that group when asked for a new tab in front. */
  | { activate: boolean; group: string; kind: "group-behind" }
  /** A tab of its own right after the one up in the group on screen, waiting behind it when asked. */
  | { behind: boolean; kind: "group-new-tab" }
  /** No group on screen: the first tab of a new group. */
  | { kind: "window-site" }
  /** The page up in the group on screen goes to the address. */
  | { kind: "navigate-up" }
  /** A tab of its own in the group on screen, or the file's tab already there. */
  | { kind: "own-tab" }
  /** A new page in the group on screen, in the up tab's place when it gives its place up. */
  | { kind: "new-page"; replacesUp: boolean };

/**
 * Where a page opens: asked for in a new tab, right after the tab up in
 * the group on screen, or the first tab of a new group with no group on
 * screen; into a group other than the one on screen, waiting there; the
 * first tab of a new group when no group is on screen; otherwise in the group on screen, where the
 * page up goes there, or a tab of its own is opened (a website again however
 * many tabs are on it, a file's tab brought forward), or the new page takes
 * the place of the tab up.
 */
export function pagePlacementOf(
  ask: OpenAsk,
  { groupOnScreen, up }: PlacementContext,
): PagePlacement {
  const { behind = false, newTab = false } = gestureAsksOf(ask);
  const into = ask.from?.kind === "group" ? ask.from.group : undefined;
  const ownTab = asksOwnTab(ask);
  if (newTab) {
    if (groupOnScreen === undefined) {
      return { behind, kind: "window-tab" };
    }
    return into === undefined || into === groupOnScreen
      ? { behind, kind: "group-new-tab" }
      : { activate: !behind, group: into, kind: "group-behind" };
  }
  if (into !== undefined && into !== groupOnScreen) {
    return { activate: false, group: into, kind: "group-behind" };
  }
  if (groupOnScreen === undefined) {
    return { kind: "window-site" };
  }
  if (!ownTab && up?.kind === "page") {
    return { kind: "navigate-up" };
  }
  const givesPlace = up?.givesPlace ?? false;
  if (ownTab && !givesPlace) {
    return { kind: "own-tab" };
  }
  return {
    kind: "new-page",
    replacesUp: up !== undefined && (!ownTab || givesPlace),
  };
}

/** Whether an open asks for a tab of its own in the group rather than the tab up: a chat's or a conversation's. */
export function asksOwnTab({ from }: OpenAsk): boolean {
  return from?.kind === "chat" || from?.kind === "conversation";
}

/** Whether an open from a chat comes up where it lands: every gesture's but one waiting behind. */
export function isShownFromChat(ask: OpenAsk): boolean {
  return ask.from?.kind === "chat" && ask.gesture !== "background";
}

export type ScreenPlacement =
  /** A tab of the window's own at the address. */
  | { behind: boolean; kind: "window-tab" }
  /** The window's tab up goes to the address, a step on. */
  | { kind: "window-navigate" }
  /** Into a group not on screen, the window staying where it is; up in that group when asked for a new tab in front. */
  | { group: string; kind: "group-behind"; select: boolean }
  /** A tab of its own right after the one up in the group on screen, waiting behind it when asked. */
  | { behind: boolean; kind: "group-new-tab" }
  /** A tab of the group on screen, opened beside none: it has nothing up to stand in place of. */
  | { kind: "group-open" }
  /** A tab of its own in the group on screen, or the one already at the address. */
  | { kind: "group-own-tab" }
  /** The group on screen's tab up goes to the address, a step on. */
  | { kind: "group-navigate" };

/**
 * Where a screen opens (a chat, a memory, a skill and a chat's tasks are
 * placed before this): the window's tab up for an app not asked for in a tab of its own nor picked, and for any screen no
 * group's tab stands on (the release notes); asked for in a new tab, right
 * after the tab up in the group on screen, or a window tab of its own with
 * no group on screen; into a group other than the one on screen, waiting there;
 * the window's tab up outside a chat; otherwise in the chat on screen, where
 * the tab up goes there, or a tab of its own opens, or one opens with
 * nothing up.
 */
export function screenPlacementOf(
  href: string,
  ask: OpenAsk,
  { groupOnScreen, isChatOnScreen, up }: PlacementContext,
): ScreenPlacement {
  const { behind = false, newTab = false } = gestureAsksOf(ask);
  const into = ask.from?.kind === "group" ? ask.from.group : undefined;
  const ownTab = asksOwnTab(ask);
  // An app comes up where it already is, unless asked for in a tab of its
  // own or picked, and takes the place of a blank New Tab up.
  const isApp = matchScreen(href).kind === "app" && ask.from?.kind !== "pick";
  if (
    isApp &&
    !newTab &&
    groupOnScreen !== undefined &&
    up?.givesPlace === true
  ) {
    return { kind: "group-navigate" };
  }
  if (!isGroupScreenHref(href) || (isApp && !newTab)) {
    return { kind: "window-navigate" };
  }
  if (newTab) {
    if (groupOnScreen === undefined) {
      return { behind, kind: "window-tab" };
    }
    return into === undefined || into === groupOnScreen
      ? { behind, kind: "group-new-tab" }
      : { group: into, kind: "group-behind", select: !behind };
  }
  if (into !== undefined && into !== groupOnScreen) {
    return { group: into, kind: "group-behind", select: false };
  }
  if (!isChatOnScreen) {
    return { kind: "window-navigate" };
  }
  if (!up) {
    return { kind: "group-open" };
  }
  return ownTab && !up.givesPlace
    ? { kind: "group-own-tab" }
    : { kind: "group-navigate" };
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

/** Where a chat opened from inside the window goes (`chatPlacementOf`). */
export type ChatPlacement =
  /** From the chat it was clicked in (`openBesideChat`). */
  | { chatTab: string; gesture: ChatGesture; kind: "beside" }
  /** Right after the tab it was clicked in, which is no chat. */
  | { after: string; behind: boolean; group: string; kind: "after" }
  /** Right after the tab up in the group on screen. */
  | { behind: boolean; kind: "group-new-tab" }
  /** In the place of the tab up in the group on screen: a pick, or a blank New Tab. */
  | { kind: "in-place" }
  /** The place a menu's Open in Split, New Tab Group or New Window picked. */
  | { into: "group" | "split" | "window"; kind: "menu" }
  /** A group of its own, for a window with no group up to put a tab in. */
  | { kind: "own-group" };

/**
 * Where a chat opened from inside the window goes: a tab, never a group of
 * its own unless a menu asked for one or the window has no group up. From
 * the chat it was clicked in (`place`, from a chat's `OpenFrom`) by the
 * person's gesture, else in place of the tab up for a pick (`OpenFrom`
 * `pick`) or of a blank New Tab up for a plain click, else right after the
 * tab up, in front unless asked to wait behind.
 */
export function chatPlacementOf(
  asked: OpenAsk,
  place: undefined | { after: string; group: string; isBeside: boolean },
  { groupOnScreen, up }: Pick<PlacementContext, "groupOnScreen" | "up">,
): ChatPlacement {
  const { behind = false, into } = gestureAsksOf(asked);
  if (into) {
    return { into, kind: "menu" };
  }
  if (place?.isBeside === true) {
    return { chatTab: place.after, gesture: gestureOf(asked), kind: "beside" };
  }
  if (place !== undefined) {
    return { after: place.after, behind, group: place.group, kind: "after" };
  }
  if (groupOnScreen === undefined) {
    return { kind: "own-group" };
  }
  return asked.from?.kind === "pick" ||
    (up?.givesPlace === true && gestureOf(asked) === "click")
    ? { kind: "in-place" }
    : { behind, kind: "group-new-tab" };
}
