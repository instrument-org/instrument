import { ulid } from "ulid";

import { getWorkspaceConfig } from "../workspace-config";
import { publisher } from "../../rpc/publisher";
import { StoreId } from "../../schemas/store-id";
import {
  type WindowTabAction,
  type WindowTabAnswer,
} from "../../schemas/window-tab";
import { type ChatId } from "../../schemas/chat-id";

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
 * (`WorkspaceConfig.answerTabAsk`) goes to no window.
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
  try {
    for await (const answer of answers) {
      if (answer.requestId === requestId) {
        return answer;
      }
    }
  } catch {
    // The wait ran out: no window answered.
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return undefined;
}

/**
 * Asks the window for a page tab and returns its id, why the window opened
 * none (a chat with no tab gets none, never a group of its own), or
 * undefined when no window answered. The tab lands where the window puts
 * what the chat's agent opens (`agentPlacementOf`): with `show`, across from
 * the chat, on a side made for it where the chat is alone; without, as every
 * tab an agent opens for its own work arrives, behind the chat on its own
 * side where the chat is alone, until the agent first clicks or types in it,
 * and across from the chat otherwise.
 */
export async function requestWindowTab({
  askedBy,
  group,
  show,
  timeoutMs,
  url,
}: {
  askedBy: ChatId;
  group: ChatId | undefined;
  show: boolean;
  timeoutMs?: number;
  url?: string;
}): Promise<StoreId.Tab | undefined | { error: string }> {
  const answer = await askWindow({
    action: {
      kind: "open",
      show,
      target: { kind: "page", ...(url ? { url } : {}) },
    },
    askedBy,
    group,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  if (answer?.error !== undefined) {
    return { error: answer.error };
  }
  const tabId = StoreId.TabSchema.safeParse(answer?.tabId);
  return tabId.success ? tabId.data : undefined;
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
