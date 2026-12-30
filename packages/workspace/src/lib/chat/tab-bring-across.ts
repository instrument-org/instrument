import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { sessionOfChat } from "../record-folders";
import { type TabHost } from "../tab-host";
import { runningTurnBeganAt } from "../turn-context";
import { actOnTabs } from "./act-on-tabs";

/** The tabs asked to come across once already, never asked again. */
const asked = new Set<string>();

/**
 * Whether a tab can still come across from behind its chat as an agent
 * clicks or types in it (`bringAcrossOnInput`): once per tab, so a tab the
 * person puts back or hides afterwards stays where they put it.
 */
export function comesAcrossOnInput(tabId: string): boolean {
  return !asked.has(tabId);
}

/**
 * Asks the window to bring a tab an agent just clicked or typed in across
 * from its chat (`bringAcross`): a page with no tab gets its tab first, and
 * the window moves it to a side made for it,
 * up there, only while it is out of sight behind the chat on the chat's own
 * side of a group of one side. Asked at most once per tab.
 */
export async function bringAcrossOnInput(
  tabHost: Pick<TabHost, "tabs">,
  chatId: ChatId,
  tabId: string,
): Promise<void> {
  if (asked.has(tabId)) {
    return;
  }
  asked.add(tabId);
  await actOnTabs({
    action: { kind: "bringAcross", tabId },
    askedBy: chatId,
    group: chatId,
    tabHost,
  });
}

/**
 * Asks the window to bring up the tab a chat's own agent just clicked or
 * typed in (`follow`), so the person sees the page it works in. A task's
 * session never asks, since several can work at once, and neither does a
 * command that outlived its turn.
 */
export async function followOnInput(
  tabHost: Pick<TabHost, "tabs">,
  chatId: ChatId,
  sessionId: StoreId.Session,
  tabId: string,
): Promise<void> {
  const since = runningTurnBeganAt({ id: chatId, sessionId });
  if (since === undefined || sessionOfChat(chatId) !== sessionId) {
    return;
  }
  await actOnTabs({
    action: { kind: "follow", since, tabId },
    askedBy: chatId,
    group: chatId,
    tabHost,
  });
}
