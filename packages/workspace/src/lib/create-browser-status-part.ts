import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { type BrowserTargetId } from "../types";
import { type LayoutSnapshot } from "../schemas/group-layout";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { BLANK_PAGE_URL } from "./browser-state";
import { agentSpellingOfFileUrls } from "./local-page-address";
import { sessionLayout } from "./session-layout";
import {
  agentTabIdOf,
  type ChatPageTab,
  chatTabs,
  takeClosedTabs,
} from "./chat/chat-tabs";
import { liveTabTitles, tabPage } from "./chat/tab-page";
import { getChatState } from "./chat-record";
import { chatDir } from "./record-folders";
import { tabLifetime } from "../machines/window-browser";
import { getWorkspaceConfig } from "./workspace-config";
import { report } from "./reporter";
import { listChildTasks } from "./chat/children";
import { isWorkingNow } from "./chat/chat-tabs";
import { actsIn } from "./tab-activity";

/**
 * The chat's pages as a session is told them, with the tab group itself
 * (`withGroup`) for a task's first message: a task starts from the chat's
 * history, which never had the group's layout said to it as it stands now.
 */
export async function createBrowserStatusPart({
  createdAt,
  messageId,
  sessionId,
  chatId,
  withGroup = false,
}: {
  createdAt: Date;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
  chatId: ChatId;
  withGroup?: boolean;
}): Promise<SessionMessagePart.Type | undefined> {
  try {
    // The model hears a page on this computer by its own path for it, never
    // by where the file sits on the person's disk.
    const layout = await sessionLayout({ chatId, sessionId });
    const spell = (url: string) => agentSpellingOfFileUrls(url, layout);
    const read = await chatTabsStatus(chatId, spell);
    if (read === null) {
      return undefined;
    }
    const group = withGroup ? read.layout : undefined;
    const closed = (await takeClosedTabs(chatId, sessionId)).map(
      ({ id, reason, title, url }) => ({
        id,
        reason,
        ...(title ? { title } : {}),
        url: spell(url),
      }),
    );
    return createPart({
      createdAt,
      data: {
        ...(closed.length > 0 ? { closed } : {}),
        ...(group ? { group } : {}),
        status: "tabs",
        tabs: read.tabs,
      },
      messageId,
      sessionId,
    });
  } catch (error) {
    report(error);
    return undefined;
  }
}

function createPart({
  createdAt,
  data,
  messageId,
  sessionId,
}: {
  createdAt: Date;
  data: Extract<
    SessionMessagePart.Type,
    { type: "data-browserStatus" }
  >["data"];
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): SessionMessagePart.Type {
  return {
    data,
    metadata: {
      createdAt,
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    },
    type: "data-browserStatus",
  };
}

/**
 * The chat's tabs, every session's to drive, as the session names them: one
 * whose page is unloaded too, by the title and address the window keeps for
 * it; with the chat's tab group where the window answered with it. Null
 * where nothing true can be said: no window answered, so which tabs are open
 * is unknown, or there is none (the eval harness), where a session browses
 * in a browser of its own.
 */
async function chatTabsStatus(
  chatId: ChatId,
  spell: (url: string) => string,
): Promise<null | {
  layout?: LayoutSnapshot;
  tabs: SessionMessageDataPart.BrowserStatusDataPart["tabs"];
}> {
  const { answerTabAsk, browser, windowForChat } = getWorkspaceConfig();
  if (
    browser.hasNoWindow ||
    (answerTabAsk === undefined && windowForChat?.(chatId) === undefined)
  ) {
    return null;
  }
  const [answer, titles, { openedTabs }, tasks] = await Promise.all([
    chatTabs(chatId),
    liveTabTitles(browser),
    getChatState(chatDir(chatId)),
    listChildTasks(chatId),
  ]);
  if (answer === undefined) {
    return null;
  }
  // A session by its task's handle; the chat's own has none.
  const sessionRef = (session: StoreId.Session) => {
    const task = tasks.find((each) => each.id === session);
    return task ? { handle: task.handle, session } : { session };
  };
  const listed = answer.pages;
  const tabs = await Promise.all(
    listed.map(async (tab) => {
      const { targetId } = tab;
      const loaded = browser.getTargetMeta(targetId) !== null;
      const { title, url } = tabPage(browser, targetId, {
        listed: loaded ? undefined : tab,
        titles,
      });
      const standing = loaded ? tabStanding(targetId, listed) : undefined;
      // Kept by the tab's id, or by its page's, as an earlier build kept it.
      const opened = openedTabs.find(
        (each) => each.id === tab.id || each.id === targetId,
      );
      const lastAct = actsIn(tab.id).find((act) => act.chatId === chatId);
      const worker = lastAct && sessionRef(lastAct.sessionId);
      return {
        id: tab.id,
        ...(opened ? { openedBy: "task" as const } : {}),
        ...(opened?.openedIn ? { openedIn: sessionRef(opened.openedIn) } : {}),
        ...(worker
          ? {
              workedIn:
                worker.handle === undefined
                  ? worker
                  : {
                      ...worker,
                      working: isWorkingNow({
                        chatId,
                        sessionId: worker.session,
                      }),
                    },
            }
          : {}),
        ...(title ? { title } : {}),
        url: spell(url || BLANK_PAGE_URL),
        ...(tab.tabless ? { tabless: true as const } : {}),
        ...(standing ?? { unloaded: true }),
      };
    }),
  );
  return answer.layout ? { layout: answer.layout, tabs } : { tabs };
}

/**
 * Where a tab stands and what it costs, coarse enough that the note reads
 * the same from turn to turn while nothing much changes: memory to 100 MB,
 * CPU to 10 percent and none under 10. How long until an unused page
 * unloads is left out, since it changes with every minute that passes.
 */
function tabStanding(
  targetId: BrowserTargetId,
  listed: ChatPageTab[] | undefined,
) {
  const { browser } = getWorkspaceConfig();
  const life = tabLifetime(targetId);
  const cost = browser.guestCost(targetId);
  const cpu = cost ? Math.round(cost.cpuPercent / 10) * 10 : 0;
  return {
    ...(life ? { onScreen: life.drawn } : {}),
    ...(browser.isGuestAsleep(targetId) ? { asleep: true } : {}),
    ...(cost
      ? { memoryMb: Math.max(100, Math.round(cost.memoryBytes / 1e8) * 100) }
      : {}),
    ...(cpu >= 10 ? { cpuPercent: cpu } : {}),
    ...(cost && cost.sharedWith.length > 0
      ? { sharedWith: cost.sharedWith.map((id) => agentTabIdOf(listed, id)) }
      : {}),
  };
}
