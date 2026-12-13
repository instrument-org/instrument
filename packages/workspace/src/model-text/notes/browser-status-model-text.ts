import { AGENT_PAGE_LAYOUT_WIDTH } from "@instrument-org/shared";
import { CHAT_HIDDEN_TAB_CAP } from "../../schemas/chat-state";
import {
  type LayoutSnapshot,
  type LayoutTab,
} from "../../schemas/group-layout";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { layoutTabName, outOfSightWords } from "./group-layout-model-text";
import { systemNote } from "./system-note";

type Status = SessionMessageDataPart.BrowserStatusDataPart;
type Tab = Status["tabs"][number];

/**
 * The pages of the chat's tab group, whole: grouped by site, a Google
 * account apart by its `u/N`, each by its id and title with who opened and
 * works in it, and, where the part carries the group (a task's first
 * message), what is on screen and the group's tabs that are not pages.
 * `reader` is the session the note is for, which reads itself as "you".
 * What a page costs is stored, never told.
 */
export function browserStatusModelNote(data: Status, reader?: string) {
  const closed = closedNote(data.closed ?? []);
  const screen =
    data.group === undefined ? [] : [onScreenLine(data.group, data)];
  const others = otherTabsLines(data);
  if (data.tabs.length === 0) {
    const lines = [
      ...screen,
      `The user's tab group has no pages open now.${closed}`,
      ...others,
    ];
    return systemNote`
      ${lines.join("\n")}
    `;
  }
  const bySite = new Map<string, Tab[]>();
  for (const tab of data.tabs) {
    const site = siteOf(tab.url);
    bySite.set(site, [...(bySite.get(site) ?? []), tab]);
  }
  const lines = [
    ...screen,
    `Tab group pages (${data.tabs.length}), open until someone closes them:`,
    ...[...bySite].map(
      ([site, tabs]) =>
        `- ${site}: ${tabs.map((tab) => tabWords(tab, data, reader)).join("; ")}`,
    ),
    ...others,
  ];
  return systemNote`
    ${`${lines.join("\n")}${closed}`}
  `;
}

/**
 * The line an `agent-browser` result ends with when the app zoomed the page
 * out to its desktop layout before the command ran.
 */
export function narrowPageZoomedModelNote({
  onScreen,
  tab,
  width,
  zoom,
}: {
  onScreen: boolean;
  tab: string;
  width: number;
  zoom: number;
}): string {
  const zoomed = `where most sites show a tablet layout that hides navigation and content behind menus, so the app zoomed it to ${Math.round(zoom * 100)}% to show its ${AGENT_PAGE_LAYOUT_WIDTH} px desktop layout before this command.`;
  return onScreen
    ? `Tab ${tab} laid out about ${width} px wide, ${zoomed} The user sees that on the address field and can undo it, and the page goes back to their zoom once it is out of sight.\n`
    : `Tab ${tab} was out of sight, laid out about ${width} px wide, ${zoomed} If the user brings it up, they see that on the address field and can undo it.\n`;
}

/**
 * The site a page is grouped under: its host without `www.`, with the
 * Google account (`u/0`) where a Google address names one; `files` for a
 * page on this computer.
 */
export function siteOf(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.protocol === "file:") {
    return "files";
  }
  if (parsed.hostname === "") {
    return parsed.protocol.replace(/:$/, "");
  }
  const host = parsed.hostname.replace(/^www\./, "");
  const account =
    host === "google.com" || host.endsWith(".google.com")
      ? (/\/u\/(\d+)(?:\/|$)/.exec(parsed.pathname)?.[1] ??
        parsed.searchParams.get("authuser"))
      : null;
  return account === null ? host : `${host} (u/${account})`;
}

/** The longest a title runs before it is cut. */
const TITLE_LIMIT = 80;

/** A page's title in quotes, cut when long, or its address where it has none. */
function titleOf(tab: Pick<Tab, "title" | "url">): string {
  const title = tab.title?.trim();
  if (!title) {
    return untitled(tab.url);
  }
  return `"${title.length > TITLE_LIMIT ? `${title.slice(0, TITLE_LIMIT - 1)}…` : title}"`;
}

/**
 * A page with no title, by what its site does not already say: its path on
 * a website, its whole address otherwise.
 */
function untitled(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname === "" || parsed.protocol === "file:") {
    return url.replace(/^file:\/\//, "");
  }
  const path = `${parsed.pathname}${parsed.search}`;
  return path === "/" ? "(untitled)" : path;
}

/** A session in a note, from the reader's side: you, a task by its handle, or the chat. */
function who(ref: { handle?: string; session: string }, reader?: string) {
  if (ref.session === reader) {
    return "you";
  }
  return ref.handle ?? "the chat";
}

/**
 * Who opened a page and who worked in it last, where the part says: a task
 * at work in it now, or one that was and is idle.
 */
function peopleWords(tab: Tab, reader?: string): string[] {
  const opener =
    tab.openedIn === undefined
      ? tab.openedBy === "task"
        ? "an agent"
        : undefined
      : who(tab.openedIn, reader);
  const opened = opener === undefined ? [] : [`opened by ${opener}`];
  const worked = tab.workedIn;
  if (worked === undefined) {
    return opened;
  }
  const worker = who(worked, reader);
  const state =
    worker === "you" || worked.handle === undefined
      ? "worked in it last"
      : worked.working === true
        ? "at work in it"
        : "worked in it, idle now";
  // The one who opened it is the subject already.
  const isOpener = tab.openedIn?.session === worked.session;
  return [...opened, isOpener ? state : `${worker} ${state}`];
}

/** Where a page stands: in no tab, on screen, on which side where the part has the group, asleep or unloaded. */
function placeWords(tab: Tab, data: Status): string[] {
  if (tab.unloaded) {
    return ["page unloaded"];
  }
  if (tab.tabless) {
    return ["no tab", ...(tab.asleep ? ["asleep"] : [])];
  }
  const side =
    data.group === undefined ? undefined : upSide(data.group, tab.id);
  const shown =
    side === undefined
      ? data.group === undefined && tab.onScreen === true
        ? ["on screen"]
        : []
      : [side === "" ? "on screen" : `showing on the ${side}`];
  return [...shown, ...(tab.asleep ? ["asleep"] : []), ...widthWords(tab)];
}

/** How wide a page lays out, while under the desktop width. */
function widthWords(tab: Tab): string[] {
  if (tab.layoutWidth === undefined) {
    return [];
  }
  const zoom =
    tab.personZoom === undefined
      ? ""
      : ` at the person's ${tab.personZoom}% zoom`;
  return [`laid out about ${tab.layoutWidth} px wide${zoom}`];
}

function tabWords(tab: Tab, data: Status, reader?: string): string {
  const words = [...peopleWords(tab, reader), ...placeWords(tab, data)];
  return `${tab.id} ${titleOf(tab)}${words.length === 0 ? "" : ` (${words.join(", ")})`}`;
}

const SIDE_NAMES = ["left", "right"] as const;

/**
 * The side a tab is up on while its group is on screen: `left` or `right`,
 * `""` in a group of one side; undefined where it is not up or the group is
 * not on screen.
 */
function upSide(group: LayoutSnapshot, tabId: string): string | undefined {
  if (group.isShown === false || group.outOfSight !== undefined) {
    return undefined;
  }
  const side = group.sides.findIndex(({ tabs }) =>
    tabs.some((tab) => tab.id === tabId && tab.isUp === true),
  );
  if (side === -1) {
    return undefined;
  }
  return group.sides.length === 2 ? (SIDE_NAMES[side] ?? "left") : "";
}

/** What is on screen of the group: the tab up on each side, the chat by name. */
function onScreenLine(group: LayoutSnapshot, data: Status): string {
  const sight = outOfSightWords(group);
  if (sight !== undefined) {
    return `Nothing on screen: ${sight}.`;
  }
  if (group.isShown === false) {
    return "Nothing on screen: the window shows another tab group.";
  }
  const isTwo = group.sides.length === 2;
  const shown = group.sides.map(({ tabs }, side) => {
    const up = tabs.find((tab) => tab.isUp === true);
    const where = isTwo ? ` on the ${SIDE_NAMES[side] ?? "left"}` : "";
    return `${up === undefined ? "nothing" : upName(up, data)}${where}`;
  });
  return `On screen: ${shown.join(", ")}.`;
}

function upName(tab: LayoutTab, data: Status): string {
  if (tab.isThisChat === true) {
    return "the chat";
  }
  const page = data.tabs.find((each) => each.id === tab.id);
  return page === undefined
    ? `${layoutTabName(tab)} [${tab.id}]`
    : `${siteOf(page.url)} ${page.id} ${titleOf(page)}`;
}

/**
 * The group's tabs that are not pages, the chat or a new chat (files,
 * folders, other chats, the app's own pages), where the part has the group.
 */
function otherTabsLines(data: Status): string[] {
  const pages = new Set(data.tabs.map((tab) => tab.id));
  const others = (data.group?.sides ?? [])
    .flatMap(({ tabs }) => tabs)
    .filter(
      (tab) =>
        tab.isThisChat !== true && tab.kind !== "newChat" && !pages.has(tab.id),
    );
  return others.length === 0
    ? []
    : [
        `Also in the tab group: ${others.map((tab) => `${layoutTabName(tab)} [${tab.id}]`).join("; ")}`,
      ];
}

/** What of a page is news when it changes: where it is, who works in it, and how wide it lays out. */
function changeKey(tab: Tab) {
  return {
    address: tab.url.replace(/#.*$/, ""),
    width: widthWords(tab).join(),

    worker: tab.workedIn?.session,
    working: tab.workedIn?.working === true,
  };
}

/**
 * The pages that changed since the note before, in the whole note's words:
 * one opened, one gone, one that went to another address (its fragment
 * aside), one whose worker changed, started or stopped, and one that lays
 * out at another width. Its title, its place on screen, sleep and what it
 * costs are no news, so nothing (an empty string) is said for them alone.
 */
export function browserStatusChangesModelNote(
  before: Status,
  now: Status,
  reader?: string,
): string {
  const was = new Map(before.tabs.map((tab) => [tab.id, tab]));
  const changed = now.tabs.flatMap((tab) => {
    const earlier = was.get(tab.id);
    const words = [...peopleWords(tab, reader), ...widthWords(tab)];
    const clause = words.length === 0 ? "" : ` (${words.join(", ")})`;
    const page = `${siteOf(tab.url)} ${tab.id} ${titleOf(tab)}`;
    if (earlier === undefined) {
      return [`new ${page}${clause}`];
    }
    const then = changeKey(earlier);
    const key = changeKey(tab);
    if (then.address !== key.address) {
      return [`${tab.id} went to ${siteOf(tab.url)} ${titleOf(tab)}${clause}`];
    }
    if (
      then.worker !== key.worker ||
      then.working !== key.working ||
      then.width !== key.width
    ) {
      const full =
        then.width !== key.width && key.width === "" ? ["full width now"] : [];
      const said = [...words, ...full];
      return said.length === 0 ? [] : [`${page} (${said.join(", ")})`];
    }
    return [];
  });
  const gone = before.tabs
    .filter((tab) => !now.tabs.some((other) => other.id === tab.id))
    .map((tab) => `gone ${siteOf(tab.url)} ${tab.id} ${titleOf(tab)}`);
  const said = [...changed, ...gone];
  const closed = closedNote(now.closed ?? []);
  if (said.length === 0 && closed === "") {
    return "";
  }
  return systemNote`
    ${`${said.length === 0 ? "" : `Tab group pages: ${said.join("; ")}.`}${closed}`.trim()}
  `;
}

/** What a session is told of tabs the app closed, for the end of a browser command's result. */
export function closedTabsModelText(closed: NonNullable<Status["closed"]>) {
  return closedNote(closed).trim();
}

function closedNote(closed: NonNullable<Status["closed"]>) {
  const named = (tabs: typeof closed) =>
    tabs
      .map(
        (tab) =>
          `${tab.id}${tab.url ? ` at ${tab.url}` : ""}${tab.title ? ` ("${tab.title}")` : ""}`,
      )
      .join("; ");
  const byChat = closed.filter((tab) => tab.reason === "chat");
  const movedOut = closed.filter((tab) => tab.reason === "movedOut");
  const overCap = closed.filter((tab) => tab.reason === "tabCap");
  const atTurnEnd = closed.filter((tab) => tab.reason === "turnEnd");
  return [
    byChat.length === 0
      ? ""
      : ` The chat closed ${byChat.length === 1 ? "a tab" : "tabs"} you were working in, ${named(byChat)}. Open the address again if the work still needs it.`,
    movedOut.length === 0
      ? ""
      : ` The chat moved ${movedOut.length === 1 ? "a tab" : "tabs"} you were working in to another tab group, out of agent-browser's reach, ${named(movedOut)}. Open the address again if the work still needs it.`,
    overCap.length === 0
      ? ""
      : ` The app closed ${overCap.length === 1 ? "a tab" : "tabs"} this chat's agents opened, ${named(overCap)}: the chat had more than ${CHAT_HIDDEN_TAB_CAP} tabs its agents opened out of the user's sight, and the one left alone longest that the user never used closes first.`,
    atTurnEnd.length === 0
      ? ""
      : ` The app closed ${atTurnEnd.length === 1 ? "a tab" : "tabs"} this chat's agents opened that nobody was working in and the user never used, ${named(atTurnEnd)}, as your last turn ended. Open the address again if the work needs it.`,
    overCap.length + atTurnEnd.length === 0
      ? ""
      : " Tabs the user used stay until someone closes them, so close the tabs you opened once you are done with them.",
  ].join("");
}
