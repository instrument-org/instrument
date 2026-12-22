import {
  type LayoutChange,
  type LayoutSideName,
  type LayoutSnapshot,
  type LayoutTab,
} from "../../schemas/group-layout";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { tabAddressOf } from "@instrument-org/shared";
import { stripMarkdown } from "@instrument-org/shared/strip-markdown";

import { systemNote } from "./system-note";

const SIDE_NAMES = ["left", "right"] as const;

/**
 * The tab group the chat works in, every tab by its id: said whole the
 * first time, and again only when the chat is in another group. Later
 * layouts go with their changes, which say only what is different.
 */
export function groupLayoutModelNote(
  data: SessionMessageDataPart.GroupLayoutDataPart,
) {
  return systemNote`
    Your tab group (${data.group.id}):
    ${layoutLines(data)}
  `;
}

/**
 * A group's sides, one line each, tabs in strip order, the one each side
 * shows marked; and a line when the window shows another group.
 */
function layoutLines(layout: LayoutSnapshot): string {
  const isTwo = layout.sides.length === 2;
  const sides = layout.sides.map(({ tabs }, side) => {
    const line = tabs.map(tabWords).join(" · ");
    return isTwo ? `${SIDE_NAMES[side] ?? "left"}: ${line}` : line;
  });
  const sight = outOfSightWords(layout);
  return [
    ...sides,
    ...(sight === undefined
      ? layout.isShown === false
        ? [NOT_SHOWN]
        : []
      : [`${capitalized(sight)}, so none of this is on screen.`]),
  ].join("\n");
}

const NOT_SHOWN =
  "The window shows another tab group, so none of this is on screen.";

/** Why nothing of the app is on screen to show a group (`outOfSight`), in words. */
const OUT_OF_SIGHT = {
  hidden: "the window is hidden",
  minimized: "the window is minimized",
  noWindow: "no window is open",
} as const;

/**
 * Why nothing of the app is on screen to show a group, as a clause: the
 * window minimized or hidden, or no window open. Undefined while its window
 * is on screen.
 */
export function outOfSightWords(
  layout: Pick<LayoutSnapshot, "outOfSight">,
): string | undefined {
  return layout.outOfSight === undefined
    ? undefined
    : OUT_OF_SIGHT[layout.outOfSight];
}

function capitalized(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** A tab in a note: you, or its name and id; marked when its side shows it. */
function tabWords(
  tab: Pick<
    LayoutTab,
    "address" | "id" | "isThisChat" | "isUp" | "kind" | "title"
  >,
): string {
  const name = tab.isThisChat ? "you" : `${layoutTabName(tab)} [${tab.id}]`;
  return tab.isUp ? `${name} (showing)` : name;
}

/**
 * What the user sees of a group, in words that cannot be misread: each side's
 * tab showing, where it stands against this chat, and whether this chat is
 * hidden, the window shows another group, or nothing of the app is on
 * screen (`outOfSightWords`).
 */
export function showingLine(layout: LayoutSnapshot): string {
  const isTwo = layout.sides.length === 2;
  const chatSide = layout.sides.findIndex(({ tabs }) =>
    tabs.some((tab) => tab.isThisChat),
  );
  const isChatShown =
    chatSide !== -1 &&
    layout.sides[chatSide]?.tabs.some((tab) => tab.isThisChat && tab.isUp) ===
      true;
  const shown = layout.sides.map(({ tabs }, side) => {
    const up = tabs.find((tab) => tab.isUp);
    const where = isTwo ? ` on the ${SIDE_NAMES[side] ?? "left"}` : "";
    if (up === undefined) {
      return `nothing${where}`;
    }
    if (up.isThisChat) {
      return isTwo ? `you${where}` : "only you";
    }
    const name = layoutTabName(up);
    if (side === chatSide) {
      return `${name}${where}, covering you`;
    }
    return isChatShown ? `${name}${where}, beside you` : `${name}${where}`;
  });
  const sight = outOfSightWords(layout);
  if (sight !== undefined) {
    return `${capitalized(sight)}, so none of this is on screen. This group shows: ${shown.join("; ")}.`;
  }
  if (layout.isShown === false) {
    return `The window shows another tab group now, so none of this is on screen. This group shows: ${shown.join("; ")}.`;
  }
  const hidden =
    chatSide !== -1 && !isChatShown
      ? " The user cannot see this chat now."
      : "";
  return `Showing: ${shown.join("; ")}.${hidden}`;
}

/**
 * Where one tab of a group stands, as a clause for a command's result:
 * which side, whether it shows or is hidden behind another tab, and how it
 * stands against this chat, and why it is not on screen where nothing of
 * the app is (`outOfSightWords`). A tab behind this chat in a group of one side
 * says it comes up beside the chat on input when `comesAcross` says it still
 * will (`comesAcrossOnInput`). Undefined for a tab the group does not have.
 */
export function tabPlace(
  layout: LayoutSnapshot,
  tabId: string,
  { comesAcross = false }: { comesAcross?: boolean } = {},
): string | undefined {
  const side = layout.sides.findIndex(({ tabs }) =>
    tabs.some((tab) => tab.id === tabId),
  );
  const tabs = layout.sides[side]?.tabs;
  const tab = tabs?.find((each) => each.id === tabId);
  if (tabs === undefined || tab === undefined) {
    return;
  }
  const isTwo = layout.sides.length === 2;
  const name = SIDE_NAMES[side] ?? "left";
  const chatSide = layout.sides.findIndex((each) =>
    each.tabs.some((other) => other.isThisChat),
  );
  const isChatUp =
    layout.sides[chatSide]?.tabs.some(
      (other) => other.isThisChat && other.isUp,
    ) === true;
  const where = !isTwo
    ? "in the group's one side"
    : side === chatSide
      ? `on your side, the ${name}`
      : isChatUp
        ? `on the ${name} side, beside you`
        : `on the ${name} side`;
  const up = tabs.find((each) => each.isUp);
  const place = tab.isUp
    ? side === chatSide
      ? `showing ${where}, covering this chat, which is hidden until the user switches back to it`
      : `showing ${where}`
    : `hidden ${where}, behind ${up === undefined ? "another tab" : up.isThisChat ? "you" : layoutTabName(up)}${layout.focused === side && side !== chatSide ? ", since the user is working on that side" : ""}${!isTwo && up?.isThisChat === true && comesAcross ? "; it comes up beside you when you click or type in it" : ""}`;
  const sight = outOfSightWords(layout);
  if (sight !== undefined) {
    return `${place}; ${sight}, so it is not on screen`;
  }
  return layout.isShown === false
    ? `${place}; the window shows another tab group now, so it is not on screen`
    : place;
}

/**
 * Where a page of the chat's with no tab stands (`WorkspaceConfig.tablessPages`), as
 * `tabPlace` words a tab's: out of the user's sight until the agent clicks
 * or types in it or shows it.
 */
export function tablessPlace(tabId: string): string {
  return `in no tab, out of the user's sight; it gets a tab beside you when you click or type in it, or with \`instrument window show ${tabId}\``;
}

/**
 * Why `window show` opened nothing: the user is working on the side across
 * from this chat, named with the tab up there, where a tab opened would wait
 * behind theirs, or in a tab up over this chat in a group of one side, whose
 * view a tab opened would split in half. Says the way a reply gives them in
 * instead, by what was to be shown, and the command (`again`) with the
 * flags that open it there anyway: over their tab when their message asked
 * to see it now, else behind it. Where the chat is up on its own side, says
 * that side shows the chat and nothing opens there. A layout that does not
 * say the side leaves it unnamed.
 */
export function notOpenedBehind(
  layout: LayoutSnapshot | undefined,
  { again, shows }: { again: string; shows: "file" | "folder" | "link" },
): string {
  const chatSide =
    layout?.sides.findIndex(({ tabs }) => tabs.some((tab) => tab.isThisChat)) ??
    -1;
  const overChat =
    layout?.sides.length === 1
      ? layout.sides[0]?.tabs.find((tab) => tab.isUp && !tab.isThisChat)
      : undefined;
  const side = chatSide === -1 ? undefined : chatSide === 1 ? 0 : 1;
  const otherSide = side === undefined ? undefined : layout?.sides[side];
  const up = otherSide?.tabs.find((tab) => tab.isUp);
  const chatSideName =
    layout?.sides[chatSide]?.tabs.find((tab) => tab.isUp)?.isThisChat === true
      ? SIDE_NAMES[chatSide]
      : undefined;
  const where =
    overChat !== undefined
      ? `the user is working in ${layoutTabName(overChat)}, which is up over this chat, and opening it would split their view in half`
      : side === undefined || up === undefined
        ? "the user is working on the side it would open on, and a tab opened there would wait behind theirs unseen"
        : `the user is working on the ${SIDE_NAMES[side]} side, in ${layoutTabName(up)}, and a tab opened there would wait behind it unseen${chatSideName === undefined ? "" : `; the ${chatSideName} side shows this chat, and nothing opens there`}`;
  const wayIn =
    shows === "link"
      ? "Link it in your reply and they open it from there."
      : `Put the ${shows} in your reply's files fence and they open it from there.`;
  return `Not opened: ${where}. ${wayIn} When their message asked to see it now: ${again} --front (over their tab); to open it out of their way: ${again} --behind (behind it)`;
}

/**
 * Why `window show <tab id>` brought nothing up: the tab would come up over
 * the tab the user is working in, named with its side, and with its group
 * (`inGroup`, as a result line names one) where that is not this chat's.
 * Says the link a reply gives them in by, and the command that brings it up
 * over their tab when their message asked to see it now (`again`). A layout that does not say the tab up on the side with
 * the keyboard leaves it unnamed.
 */
export function notShownOver(
  layout: LayoutSnapshot | undefined,
  { again, inGroup, tabId }: { again: string; inGroup?: string; tabId: string },
): string {
  const up = layout?.sides[layout.focused]?.tabs.find((tab) => tab.isUp);
  const side =
    layout?.sides.length === 2 ? SIDE_NAMES[layout.focused] : undefined;
  const place =
    side === undefined
      ? inGroup === undefined
        ? ""
        : ` in the tab group ${inGroup},`
      : ` on the ${side} side${inGroup === undefined ? "" : ` of the tab group ${inGroup}`},`;
  const where =
    up === undefined
      ? `the user is working in the tab up on its side, and ${tabId} would come up over it`
      : `the user is working${place} in ${up.isThisChat ? "this chat" : layoutTabName(up)}, and ${tabId} would come up over it`;
  return `Not shown: ${where}. Link it in your reply (${tabAddressOf(tabId)}) and they open it from there. When their message asked to see it now: ${again} (over their tab)`;
}

/**
 * Why a command left a tab as it was: it is the tab the user is working in,
 * named with its side where its group has two, and its group (`inGroup`, as
 * a result line names one) where that is not this chat's. Says what to do
 * instead (`instead`, else asking in the reply) and the command that does it
 * all the same (`again`). A layout that does not have the tab names it by
 * its id alone.
 */
export function notChangedWorkedIn(
  layout: LayoutSnapshot | undefined,
  {
    again,
    done,
    inGroup,
    instead,
    tabId,
    verb,
  }: {
    again: string;
    done: string;
    inGroup?: string;
    instead?: string;
    tabId: string;
    verb: string;
  },
): string {
  const at =
    layout?.sides.findIndex(({ tabs }) =>
      tabs.some((tab) => tab.id === tabId),
    ) ?? -1;
  const tab = layout?.sides[at]?.tabs.find((each) => each.id === tabId);
  const side =
    layout?.sides.length === 2 && at !== -1 ? SIDE_NAMES[at] : undefined;
  const name =
    tab === undefined
      ? tabId
      : `${tab.isThisChat ? "this chat" : layoutTabName(tab)} (${tabId})`;
  const group = inGroup === undefined ? "" : `the tab group ${inGroup}`;
  const place =
    side === undefined
      ? group && ` in ${group}`
      : ` on the ${side} side${group && ` of ${group}`}`;
  return `Not ${done}: the user is working in ${name}${place}. ${instead ?? `Ask them in your reply before you ${verb}.`} To ${verb} anyway: ${again}`;
}

/**
 * A group that is this chat and nothing else but unwritten new chats:
 * nothing to say until it had something.
 */
export function isChatAlone(data: SessionMessageDataPart.GroupLayoutDataPart) {
  return data.sides.every(({ tabs }) =>
    tabs.every((tab) => tab.isThisChat || tab.kind === "newChat"),
  );
}

/** A tab as the agent reads it in a layout: its address, or its kind and title where the address does not say. */
export function layoutTabName(tab: LayoutTab): string {
  switch (tab.kind) {
    case "builtIn": {
      // Instrument's page about a connected app names the app's slug, so it
      // reads as a page about the app and the slug is at hand for its commands.
      return tab.address.startsWith("instrument://app/")
        ? `[app] ${tab.title} · ${tab.address}`
        : `[app] ${tab.title}`;
    }
    case "chat": {
      return `[chat] ${stripMarkdown(tab.title)}`;
    }
    case "file": {
      return tab.address;
    }
    case "folder": {
      return `[folder] ${tab.address}`;
    }
    case "newChat": {
      return "New Tab";
    }
    case "website": {
      return shortAddress(tab.address);
    }
  }
}

/** The longest a website's address runs before it is cut. */
const ADDRESS_LIMIT = 80;

/** A website's address without its scheme, `www.` and a bare trailing slash, cut when long. */
function shortAddress(address: string): string {
  const short = address
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/$/, "");
  return short.length > ADDRESS_LIMIT
    ? `${short.slice(0, ADDRESS_LIMIT - 1)}…`
    : short;
}

/**
 * The tab group as a message finds it: what changed since the agent last
 * heard, or the whole group where there is nothing it heard before to
 * change from (the first layout, or one in another group). Nothing when
 * neither part is on the message.
 */
export function tabGroupModelNote({
  changes,
  layout,
}: {
  changes?: SessionMessageDataPart.LayoutChangesDataPart;
  layout?: SessionMessageDataPart.GroupLayoutDataPart;
}): string | undefined {
  const isMoved = changes?.changes.some((one) => one.change === "chatMoved");
  if (layout !== undefined && (changes === undefined || isMoved === true)) {
    return groupLayoutModelNote(layout);
  }
  return changes === undefined ? undefined : layoutChangesModelNote(changes);
}

/** What changed in the group since the agent last heard, theirs or its own, in one line. */
export function layoutChangesModelNote(
  data: SessionMessageDataPart.LayoutChangesDataPart,
) {
  return systemNote`
    Tab group changes: ${data.changes.map(changeWords).join("; ")}.
  `;
}

function changeWords(change: LayoutChange): string {
  switch (change.change) {
    case "chatMoved": {
      return `you moved to the tab group ${change.to}`;
    }
    case "closed": {
      return `closed ${tabWords({ ...change.tab, isUp: false })}`;
    }
    case "groupShown": {
      return change.isShown
        ? "the window shows this group again"
        : "the window shows another tab group, so none of this one is on screen";
    }
    case "moved": {
      const where =
        change.from === change.to
          ? change.after === undefined
            ? "to the front of its side"
            : `after ${change.after}`
          : change.to === undefined
            ? "into the one side"
            : `to the ${change.to}`;
      return `moved ${tabWords(change.tab)} ${where}`;
    }
    case "movedIn": {
      return `${tabWords(change.tab)} moved in from the tab group ${change.from}${onSide(change.side)}`;
    }
    case "movedOut": {
      return `${tabWords(change.tab)} moved out to the tab group ${change.to}`;
    }
    case "navigated": {
      return `${change.tab.id} went to ${layoutTabName(change.tab)}`;
    }
    case "opened": {
      return `opened ${tabWords(change.tab)}${onSide(change.side)}`;
    }
    case "shown": {
      const shown = tabWords({ ...change.tab, isUp: false });
      return change.side === undefined
        ? `now showing ${shown}`
        : `the ${change.side} shows ${shown}`;
    }
  }
}

/** Where a tab now stands, after its name, in a group of two sides. */
function onSide(side: LayoutSideName): string {
  return side === undefined ? "" : ` on the ${side}`;
}
