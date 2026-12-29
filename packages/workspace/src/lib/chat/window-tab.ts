import { ulid } from "ulid";

import { getWorkspaceConfig } from "../workspace-config";
import { publisher } from "../../rpc/publisher";
import {
  type WindowTabAction,
  type WindowTabAnswer,
} from "../../schemas/window-tab";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type TablessPage } from "../../types";

/**
 * The chat's pages with no tab in the window, as the host keeps them
 * (`WorkspaceConfig.tablessPages`), oldest first.
 */
export function tablessPagesOf(chatId: ChatId): TablessPage[] {
  return (getWorkspaceConfig().tablessPages?.list() ?? []).filter(
    (page) => page.chatId === chatId,
  );
}

/** The page with no tab an id names, by the id agents name it by or its page's own. */
export function tablessPageNamed(id: string): TablessPage | undefined {
  const pages = getWorkspaceConfig().tablessPages?.list() ?? [];
  return (
    pages.find((page) => page.tabId === id) ??
    pages.find((page) => page.targetId === id)
  );
}

/**
 * How long an ask waits for the window's answer. The window answers in
 * milliseconds; the wait is for a conversation with no window on it (an
 * eval), where nothing ever answers.
 */
export const WINDOW_TAB_TIMEOUT_MS: number = 2000;

/**
 * Asks the window to act on its tabs and waits for its answer, or for the
 * wait to run out, which answers undefined: no window is there to ask. The
 * answer is listened for before the ask goes out, so a window that answers at
 * once is not missed. What the host answers itself from the tabs it keeps
 * (`WorkspaceConfig.answerTabAsk`) goes to no window, and neither does what
 * an ask comes to for a page of the chat's with no tab (`actOnTablessPages`).
 *
 * `group` is the chat the tab belongs to.
 */
export async function askWindow({
  action,
  askedBy,
  group,
  timeoutMs = WINDOW_TAB_TIMEOUT_MS,
  window = getWorkspaceConfig().windowForChat?.(group),
}: {
  action: WindowTabAction;
  askedBy: ChatId;
  group: ChatId | undefined;
  timeoutMs?: number;
  /** The window to ask, by its web contents, in place of the chat's. */
  window?: number | undefined;
}): Promise<undefined | WindowTabAnswer> {
  const requestId = ulid();
  const tabless = await actOnTablessPages(action, askedBy);
  if (tabless !== undefined && "answer" in tabless) {
    return { ...tabless.answer, requestId };
  }
  const answered = await getWorkspaceConfig().answerTabAsk?.({
    action,
    ...(group ? { chatId: group } : {}),
  });
  if (answered !== undefined) {
    return { ...answered, requestId };
  }
  const chatTab =
    group === undefined ? undefined : getWorkspaceConfig().chatTabOf?.(group);
  const controller = new AbortController();
  const answers = publisher.subscribe("window.tabDone", {
    signal: controller.signal,
  });
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  publisher.publish("window.tab", {
    action,
    id: askedBy,
    requestId,
    ...(group ? { chatId: group } : {}),
    ...(chatTab === undefined ? {} : { chatTab }),
    ...(window === undefined ? {} : { window }),
  });
  let heard: undefined | WindowTabAnswer;
  try {
    for await (const answer of answers) {
      if (answer.requestId === requestId) {
        heard = answer;
        break;
      }
    }
  } catch {
    // The wait ran out: no window answered.
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  // A page given its tab for a show the window refused has none again.
  if (heard?.unshown === true && tabless?.given !== undefined) {
    getWorkspaceConfig().tablessPages?.backToNoGroup(tabless.given);
  }
  return heard;
}

/**
 * The tab group a chat works in, as its window reads it now; nothing when
 * the app has no window to ask, or none answers within `timeoutMs`.
 */
export async function layoutNow(chatId: ChatId, timeoutMs: number) {
  if (getWorkspaceConfig().windowForChat?.(chatId) === undefined) {
    return undefined;
  }
  const answer = await askWindow({
    action: { kind: "list" },
    askedBy: chatId,
    group: chatId,
    timeoutMs,
  }).catch(() => undefined);
  return answer?.read;
}

/**
 * What an ask naming a page of the chat's with no tab (`tablessPagesOf`)
 * comes to before it goes on: a close closes the page, whose tab the host
 * lets go of as the page goes, a page brought back
 * is up already, and any other ask that acts on the tab (showing it,
 * bringing it across, stepping, replacing or moving it) first gives the
 * page its tab (`giveTablessPageItsTab`), then goes on to the window as
 * asked, naming the page it gave a tab (`given`) so a show the window
 * refuses leaves it with none again. An `answer` is the ask's whole answer;
 * undefined for an ask that goes on as it is.
 */
async function actOnTablessPages(
  action: WindowTabAction,
  chatId: ChatId,
): Promise<
  | undefined
  | { answer: Omit<WindowTabAnswer, "requestId"> }
  | { given: StoreId.Tab }
> {
  const own = (id: string) => {
    const page = tablessPageNamed(id);
    return page?.chatId === chatId ? page : undefined;
  };
  switch (action.kind) {
    case "close": {
      const page = own(action.tabId);
      if (page === undefined) {
        return undefined;
      }
      await getWorkspaceConfig()
        .browser.closeTarget(page.targetId)
        .catch(() => undefined);
      return { answer: { tabId: page.tabId } };
    }
    case "restore": {
      const page = own(action.tabId);
      return page && { answer: { tabId: page.tabId, targetId: page.targetId } };
    }
    case "bringAcross":
    case "replace":
    case "show":
    case "step": {
      const page = own(action.tabId);
      return page !== undefined &&
        (await giveTablessPageItsTab(chatId, page.tabId, {
          waits: action.kind === "bringAcross",
        }))
        ? { given: page.tabId }
        : undefined;
    }
    case "groupTabs":
    case "moveTabs":
    case "newWindow": {
      for (const id of action.tabIds) {
        if (own(id) !== undefined) {
          await giveTablessPageItsTab(chatId, id);
        }
      }
      return undefined;
    }
    default: {
      return undefined;
    }
  }
}

/**
 * Gives a page of the chat's with no tab its tab in the chat's group, as
 * the window places a page an agent opened to work in (`adopt`): behind the
 * chat on its own side where the chat is alone, across from it otherwise,
 * keeping its id so nothing loads again. With `waits`, it stays behind any
 * tab up across from the chat. Answers whether the page has its tab now; one
 * the host gave none stays without.
 */
export async function giveTablessPageItsTab(
  chatId: ChatId,
  tabId: string,
  { waits = false }: { waits?: boolean } = {},
): Promise<boolean> {
  const page = tablessPageNamed(tabId);
  if (page?.chatId !== chatId) {
    return false;
  }
  const given = await askWindow({
    action: {
      kind: "adopt",
      tabId: page.tabId,
      url:
        getWorkspaceConfig().browser.getTargetAddress(page.targetId) ??
        "about:blank",
      ...(waits ? { waits } : {}),
    },
    askedBy: chatId,
    group: chatId,
  });
  if (given?.tabId === undefined) {
    return false;
  }
  await windowHasTab(chatId, page.tabId);
  return true;
}

/** How often `windowHasTab` asks again, and for how long. */
const WINDOW_HAS_TAB_EVERY_MS = 50;
const WINDOW_HAS_TAB_FOR_MS = 2000;

/**
 * Waits until the window lists a tab main just gave a page (`adopt`), which
 * reaches the window a moment after main answers, so an ask that follows at
 * once (a show) finds it; gives up after `WINDOW_HAS_TAB_FOR_MS`.
 */
async function windowHasTab(chatId: ChatId, tabId: string): Promise<void> {
  const until = Date.now() + WINDOW_HAS_TAB_FOR_MS;
  while (Date.now() < until) {
    const listed = await askWindow({
      action: { kind: "list" },
      askedBy: chatId,
      group: chatId,
      timeoutMs: WINDOW_HAS_TAB_FOR_MS,
    });
    if (listed?.pages === undefined) {
      return;
    }
    if (listed.pages.some((tab) => tab.id === tabId)) {
      return;
    }
    await new Promise((resolve) =>
      setTimeout(resolve, WINDOW_HAS_TAB_EVERY_MS),
    );
  }
}
