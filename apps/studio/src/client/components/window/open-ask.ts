import { type ChatId } from "@instrument-org/workspace/client";

/**
 * What the person did to open something:
 *
 * - `click`: a plain click, placed by its surface's row of `CLICK_PLACES`.
 * - `background`: a Cmd-click (Ctrl-click off the Mac) or a middle click, a
 *   new tab waiting behind.
 * - `newTab`: Open in New Tab, a new tab in front.
 * - `newWindow`: a Shift-click, a window of its own; inside the window, a
 *   new tab in front.
 * - `browserPage`: how a browser opens its own pages, in place of a blank
 *   New Tab up and in a new tab in front otherwise.
 * - `split`, `newGroup`, `window`: a menu's Open in Split, Open in New Tab
 *   Group and Open in New Window.
 */
export type OpenGesture =
  | "background"
  | "browserPage"
  | "click"
  | "newGroup"
  | "newTab"
  | "newWindow"
  | "split"
  | "window";

/** Where an open was asked from. */
type OpenFrom =
  /** The app on its own, with nobody pressing anything, or a surface opening in its own tab: in the tab up, whatever it shows. */
  | { kind: "app" }
  /**
   * A bookmark, whose new tab goes at the end of its side, as a browser
   * opens one: the side of the tab `tab` names (the tab whose bar or page it
   * was opened from), else the side with the keyboard.
   */
  | { kind: "bookmark"; tab?: string }
  /**
   * A chat: beside its tab, the one `tab` names or else the chat's tab the
   * person last sent from (`openBesideChat`), up there unless it waits
   * behind; a tab of its own where the chat has none.
   */
  | { chat: ChatId; kind: "chat"; tab?: string }
  /** A conversation or an agent, with no chat's tab named: a tab of its own beside the one up rather than in its place. */
  | { kind: "conversation" }
  /** A tab group not on screen, by its id, where it waits behind. */
  | { group: string; kind: "group" }
  /** A group's tab, by its id, which it opens beside as a click in a chat opens what it names (`openBesideChat`). */
  | { kind: "besideTab"; tab: string }
  /** A group's tab, by its id: a click in it is placed by what it shows (`clickPlaceOf`), and Open in Split opens across from it. */
  | { kind: "tab"; tab: string }
  /**
   * A pick in ⌘K, the address field or a new tab's box, made over the tab
   * `tab` names or else the tab up: in that tab's place, as a click on a
   * bookmark goes in a browser. A pick over a chat that is no chat goes
   * across from the chat instead, in place of the tab up there
   * (`openBesideChat`), so the chat stays on screen, and so does any pick
   * over a new chat written in (`pickGoesAcross`).
   */
  | { kind: "pick"; tab?: string };

/**
 * Where a pick in ⌘K, the address field or a new tab's box goes, by the
 * keys held as it is made: in place (`pick`), a new tab right after the tab
 * up, or a window of its own.
 */
export type PickPlace = "here" | "newTab" | "newWindow";

/** The open a pick asks for (`PickPlace`), made over the tab `tab` names or else the tab up. */
export function pickAskOf(place: PickPlace, tab?: string): OpenAsk {
  if (place === "newTab") {
    return { gesture: "newTab" };
  }
  if (place === "newWindow") {
    return { gesture: "window" };
  }
  return { from: { kind: "pick", ...(tab === undefined ? {} : { tab }) } };
}

/**
 * Where in a file its page opens, as a link named it: a PDF's page
 * (`#page=4`), or a query and fragment (`?frame=2`); or the moment a video
 * starts at, in seconds, as a reply's card was pressed on.
 */
export interface FileAt {
  page?: number;
  place?: string;
  time?: number;
}

/** One open as it was asked: what the person did, and where. */
export interface OpenAsk {
  /** A plain click where left out. */
  gesture?: OpenGesture;
  /** The tab up, with the keyboard, where left out. */
  from?: OpenFrom;
}

/**
 * What each gesture asks of where its open lands: a tab of the window's own
 * (`newTab`, `"reuseBlank"` for a browser's own pages), waiting behind
 * (`behind`), a window of its own (`newWindow`), or a place a menu picked
 * (`into`): the other side of the group it was asked from (`split`), the
 * first tab of a new tab group (`group`) or of a new window (`window`). A
 * plain click asks none of these, and its surface's row of `CLICK_PLACES`
 * places it.
 */
const GESTURE_ASKS = {
  background: { behind: true, newTab: true },
  browserPage: { newTab: "reuseBlank" },
  click: {},
  newGroup: { into: "group" },
  newTab: { newTab: true },
  newWindow: { newWindow: true },
  split: { into: "split" },
  window: { into: "window" },
} as const satisfies Record<
  OpenGesture,
  {
    behind?: true;
    into?: "group" | "split" | "window";
    newTab?: "reuseBlank" | true;
    newWindow?: true;
  }
>;

/** The gesture of a menu's place: Open in New Tab Group, Open in Split, Open in New Window. */
export function gestureOfMenuPlace(
  into: "group" | "split" | "window",
): OpenGesture {
  return into === "group" ? "newGroup" : into;
}

/** What an open's gesture asks (`GESTURE_ASKS`). */
export function gestureAsksOf({ gesture = "click" }: OpenAsk): {
  behind?: true;
  into?: "group" | "split" | "window";
  newTab?: "reuseBlank" | true;
  newWindow?: true;
} {
  return GESTURE_ASKS[gesture];
}

/** The tab an open was asked from, by its id: the tab clicked in, or the chat's tab named. */
export function fromTabOf({ from }: OpenAsk): string | undefined {
  return from?.kind === "tab" || from?.kind === "chat" ? from.tab : undefined;
}

/** The chat an open was asked from, if one was. */
export function fromChatOf({ from }: OpenAsk): ChatId | undefined {
  return from?.kind === "chat" ? from.chat : undefined;
}

/**
 * The part of an open that asks for a place of the window's own, a tab or a
 * window, which a surface drawing things in its own place passes on as it
 * was asked, with the tab it was asked from: a new tab lands right after
 * that tab, and a split opens across from it. Nothing for an open the
 * surface answers itself.
 */
export function ownPlaceOf(ask?: OpenAsk): OpenAsk | undefined {
  const gesture = ask?.gesture ?? "click";
  if (!OWN_PLACE_GESTURES.has(gesture)) {
    return undefined;
  }
  const tab = ask === undefined ? undefined : fromTabOf(ask);
  return {
    gesture,
    ...(tab === undefined ? {} : { from: { kind: "tab", tab } }),
  };
}

/** The gestures that ask for a place of the window's own (`ownPlaceOf`). */
const OWN_PLACE_GESTURES = new Set<OpenGesture>([
  "background",
  "newGroup",
  "newTab",
  "newWindow",
  "split",
  "window",
]);

/** Whether an open asks for a tab or a window of the window's own rather than the surface's place. */
export function asksOwnPlace(ask?: OpenAsk): boolean {
  return ownPlaceOf(ask) !== undefined;
}

/** An open asked from a group's tab, unless it names where it was asked from already. */
export function askedFromTab(ask: OpenAsk = {}, tab: string): OpenAsk {
  return ask.from === undefined ? { ...ask, from: { kind: "tab", tab } } : ask;
}

/**
 * An open asked from inside a chat: beside the chat's tab, as the gesture
 * says (`openBesideChat`), unless it asks for a place of the window's own.
 * Open in Split, New Tab Group and New Window keep the tab they were asked
 * from. `newTabs` says whether a new tab, in front or behind, also opens
 * beside the chat (a chat's screen) or a tab of the window's own (a chat's
 * row elsewhere).
 */
export function askedFromChat(
  ask: OpenAsk = {},
  chat: { chat: ChatId; tab?: string },
  { newTabs }: { newTabs: "beside" | "own" },
): OpenAsk {
  const own = ownPlaceOf(ask);
  const inChat: OpenFrom = { kind: "chat", ...chat };
  if (own === undefined) {
    return { from: inChat };
  }
  const gesture = own.gesture ?? "click";
  if (
    newTabs === "beside" &&
    (gesture === "background" ||
      gesture === "newTab" ||
      gesture === "newWindow")
  ) {
    return {
      from: inChat,
      gesture: gesture === "background" ? "background" : "newTab",
    };
  }
  return own;
}

/**
 * An open asked of a bookmark, whose new tab goes at the end of the side of
 * the tab it was asked from, as a browser's does. A plain click opens where
 * any click does.
 */
export function askedOfBookmark(ask: OpenAsk): OpenAsk {
  const gesture = ask.gesture ?? "click";
  if (
    gesture !== "newTab" &&
    gesture !== "background" &&
    gesture !== "browserPage"
  ) {
    return ask;
  }
  const tab = fromTabOf(ask);
  return {
    ...ask,
    from: { kind: "bookmark", ...(tab === undefined ? {} : { tab }) },
  };
}
