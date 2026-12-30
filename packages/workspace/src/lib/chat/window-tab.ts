import { type ChatId } from "../../schemas/chat-id";
import {
  type AgentTabs,
  NO_WINDOW_OPEN,
  type TabAsk,
  type TabRead,
  type WindowTabAction,
} from "../../schemas/window-tab";
import { type TablessPage } from "../../types";
import { type TabHost } from "../tab-host";

/**
 * The chat's pages with no tab in the window, as the host keeps them
 * (`TabHost.tablessPages`), oldest first.
 */
export function tablessPagesOf(
  tabHost: Pick<TabHost, "tablessPages">,
  chatId: ChatId,
): TablessPage[] {
  return (tabHost.tablessPages?.list() ?? []).filter(
    (page) => page.chatId === chatId,
  );
}

/** The page with no tab an id names, by the id agents name it by or its page's own. */
export function tablessPageNamed(
  tabHost: Pick<TabHost, "tablessPages">,
  id: string,
): TablessPage | undefined {
  const pages = tabHost.tablessPages?.list() ?? [];
  return (
    pages.find((page) => page.tabId === id) ??
    pages.find((page) => page.targetId === id)
  );
}

/**
 * How long an ask waits for a window to answer, which takes one
 * milliseconds: past it a window that has not begun does nothing for it.
 */
export const WINDOW_TAB_TIMEOUT_MS: number = 2000;

/** One ask of the app's tabs, as a chat's agent makes it. */
export interface Asking<Action extends WindowTabAction> {
  action: Action;
  askedBy: ChatId;
  /** The chat the tabs are of, none for one that is gone. */
  group: ChatId | undefined;
  /** The call the ask is part of, whose Stop takes it back. */
  signal?: AbortSignal | undefined;
  timeoutMs?: number;
  /** The window to ask, by its web contents, in place of the chat's. */
  window?: number;
}

/**
 * Reads something from the app's tabs (`TabHost.tabs`), or says why
 * it could not: no window is open, or the window did not answer.
 */
export async function readTabs({
  tabHost,
  ...asking
}: Asking<TabRead> & {
  tabHost: Pick<TabHost, "tabs">;
}): ReturnType<AgentTabs["read"]> {
  const { tabs } = tabHost;
  return tabs === undefined
    ? { refused: NO_WINDOW_OPEN }
    : tabs.read(askOf(asking), asking.signal);
}

/** An ask as the app takes it, its deadline set from now. */
export function askOf<Action extends WindowTabAction>({
  action,
  askedBy,
  group,
  timeoutMs = WINDOW_TAB_TIMEOUT_MS,
  window,
}: Asking<Action>): TabAsk<Action> {
  return {
    action,
    askedBy,
    deadline: Date.now() + timeoutMs,
    ...(group === undefined ? {} : { chatId: group }),
    ...(window === undefined ? {} : { window }),
  };
}

/**
 * The tab group a chat works in, as its window reads it now; nothing with no
 * window open, or where none answers within `timeoutMs`.
 */
export async function layoutNow(
  tabHost: Pick<TabHost, "tabs">,
  chatId: ChatId,
  timeoutMs: number,
) {
  const listed = await readTabs({
    action: { kind: "list" },
    askedBy: chatId,
    group: chatId,
    tabHost,
    timeoutMs,
  }).catch(() => undefined);
  const read =
    listed !== undefined && "answer" in listed ? listed.answer.read : undefined;
  return read?.layout.outOfSight === "noWindow" ? undefined : read;
}
