import { chatAddressOf } from "@instrument-org/shared";
import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { actionLog } from "../actions/log";
import { mayShareActions } from "../actions/sharing";
import { type PreferenceReads } from "../settings/preference-reads";
import { type TabHost } from "../tab-host";
import { NO_WINDOW_OPEN } from "../../schemas/window-tab";
import { readTabs, WINDOW_TAB_TIMEOUT_MS } from "./window-tab";

/** How far back the action log is read for when the person last looked at a chat. */
const SEEN_REACH_MS = ms("90 days");

/**
 * How live a chat is to the person on this computer, past what its records
 * say: up in a window now, open in a tab group, and when they last had it on
 * screen. A chat with none of these is closed here.
 */
export interface ChatLiveness {
  /** Its tab is up in a tab group a window shows. */
  onScreen: boolean;
  /** Its tab is in a tab group in any window. */
  open: boolean;
  /** When the person last brought it on screen, in ms; absent when the log has no such time or they keep what they do to themselves. */
  seenAt?: number;
}

const CLOSED: ChatLiveness = { onScreen: false, open: false };

/**
 * How the windows answered when asked for their tabs: with them (`read`), not
 * in time (`unanswered`), so which chats are open is not known, or there was
 * no window to ask (`none`).
 */
export type WindowsAnswer = "none" | "read" | "unanswered";

/**
 * Every chat's liveness on this computer, read once for a look across the
 * chats: the windows asked as `window list` asks them, and the action log
 * for the chats the person brought on screen. Without the windows' tabs
 * every chat is given as closed, and `windows` says why.
 */
export async function chatLiveness({
  askedBy,
  preferences,
  tabHost,
}: {
  askedBy: ChatId;
  preferences: Pick<PreferenceReads, "mayShareActions">;
  tabHost: Pick<TabHost, "tabs">;
}): Promise<{
  of: (chatId: ChatId) => ChatLiveness;
  windows: WindowsAnswer;
}> {
  const [{ tabs, windows }, seen] = await Promise.all([
    chatTabs(tabHost, askedBy),
    seenChats(preferences),
  ]);
  return {
    of: (chatId) => {
      const seenAt = seen.get(chatId);
      return {
        ...(tabs.get(chatAddressOf(chatId)) ?? CLOSED),
        ...(seenAt === undefined ? {} : { seenAt }),
      };
    },
    windows,
  };
}

/**
 * Whether a chat has a tab in any tab group of any window here, the ones no
 * window shows included, or why that can't be said.
 */
export async function chatOpenness(
  tabHost: Pick<TabHost, "tabs">,
  chatId: ChatId,
  askedBy: ChatId,
): Promise<"closed" | "open" | Exclude<WindowsAnswer, "read">> {
  const { tabs, windows } = await chatTabs(tabHost, askedBy);
  if (windows !== "read") {
    return windows;
  }
  return tabs.has(chatAddressOf(chatId)) ? "open" : "closed";
}

/** The chats with a tab in any window, by their address, and whether one is up where a window shows it. */
async function chatTabs(
  tabHost: Pick<TabHost, "tabs">,
  askedBy: ChatId,
): Promise<{
  tabs: Map<string, Omit<ChatLiveness, "seenAt">>;
  windows: WindowsAnswer;
}> {
  const tabs = new Map<string, Omit<ChatLiveness, "seenAt">>();
  const listed = await readTabs({
    action: { kind: "list" },
    askedBy,
    group: askedBy,
    tabHost,
    timeoutMs: WINDOW_TAB_TIMEOUT_MS,
  }).catch(() => undefined);
  // With no window open the app answers for itself, with no window in the
  // list. One that is open and says nothing in time is refused.
  if (listed === undefined || "refused" in listed) {
    return {
      tabs,
      windows: listed?.refused === NO_WINDOW_OPEN ? "none" : "unanswered",
    };
  }
  const { windows = [] } = listed.answer;
  if (windows.length === 0) {
    return { tabs, windows: "none" };
  }
  for (const window of windows) {
    for (const group of window.groups) {
      const groupShown =
        group.isShown !== false && group.outOfSight === undefined;
      for (const tab of group.sides.flatMap((side) => side.tabs)) {
        if (tab.kind !== "chat") {
          continue;
        }
        const onScreen = groupShown && tab.isUp === true;
        tabs.set(tab.address, {
          onScreen: onScreen || tabs.get(tab.address)?.onScreen === true,
          open: true,
        });
      }
    }
  }
  return { tabs, windows: "read" };
}

/** When the person last brought each chat on screen, as the action log keeps it, while they share what they do with chats. */
async function seenChats(
  preferences: Pick<PreferenceReads, "mayShareActions">,
): Promise<Map<string, number>> {
  const seen = new Map<string, number>();
  if (!mayShareActions(preferences)) {
    return seen;
  }
  const logged = await Promise.resolve()
    .then(() => actionLog().read({ since: Date.now() - SEEN_REACH_MS }))
    .catch(() => []);
  for (const action of logged) {
    if (action.kind === "chat") {
      seen.set(action.id, Date.parse(action.at));
    }
  }
  return seen;
}
