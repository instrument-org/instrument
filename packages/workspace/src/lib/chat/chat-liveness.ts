import { chatAddressOf } from "@instrument-org/shared";
import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { actionLog } from "../actions/log";
import { mayShareActions } from "../actions/sharing";
import { type PreferenceReads } from "../settings/preference-reads";
import { type TabHost } from "../tab-host";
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
 * Every chat's liveness on this computer, read once for a look across the
 * chats: the windows asked as `window list` asks them, and the action log
 * for the chats the person brought on screen. No window to ask leaves every
 * chat closed; a window that does not answer in time is taken as none.
 */
export async function chatLiveness({
  askedBy,
  preferences,
  tabHost,
}: {
  askedBy: ChatId;
  preferences: Pick<PreferenceReads, "mayShareActions">;
  tabHost: Pick<TabHost, "tabs">;
}): Promise<(chatId: ChatId) => ChatLiveness> {
  const [tabs, seen] = await Promise.all([
    chatTabs(tabHost, askedBy),
    seenChats(preferences),
  ]);
  return (chatId) => {
    const address = chatAddressOf(chatId);
    const seenAt = seen.get(chatId);
    return {
      ...(tabs.get(address) ?? CLOSED),
      ...(seenAt === undefined ? {} : { seenAt }),
    };
  };
}

/** The chats with a tab in any window, by their address, and whether one is up where a window shows it. */
async function chatTabs(
  tabHost: Pick<TabHost, "tabs">,
  askedBy: ChatId,
): Promise<Map<string, Omit<ChatLiveness, "seenAt">>> {
  const tabs = new Map<string, Omit<ChatLiveness, "seenAt">>();
  const listed = await readTabs({
    action: { kind: "list" },
    askedBy,
    group: askedBy,
    tabHost,
    timeoutMs: WINDOW_TAB_TIMEOUT_MS,
  }).catch(() => undefined);
  const windows =
    listed !== undefined && "answer" in listed ? listed.answer.windows : [];
  for (const window of windows ?? []) {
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
  return tabs;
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
