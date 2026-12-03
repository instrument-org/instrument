import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import {
  AGENT_PAGE_LAYOUT_WIDTH,
  AGENT_PAGE_MIN_ZOOM,
} from "@instrument-org/shared";
import { type BrowserTargetId, type PageLayout } from "../types";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { BLANK_PAGE_URL } from "./browser-state";
import { agentSpellingOfFileUrls } from "./local-page-address";
import { sessionLayout } from "./session-layout";
import {
  agentTabIdOf,
  type ChatPageTab,
  chatPageTabs,
  takeClosedTabs,
} from "./chat/chat-tabs";
import { liveTabTitles, tabPage } from "./chat/tab-page";
import { getChatState } from "./chat-record";
import { chatDir } from "./record-folders";
import { tabLifetime } from "../machines/window-browser";
import { getWorkspaceConfig } from "./workspace-config";

export async function createBrowserStatusPart({
  createdAt,
  messageId,
  sessionId,
  chatId,
}: {
  createdAt: Date;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
  chatId: ChatId;
}): Promise<SessionMessagePart.Type | undefined> {
  try {
    // The model hears a page on this computer by its own path for it, never
    // by where the file sits on the person's disk.
    const layout = await sessionLayout({ chatId, sessionId });
    const spell = (url: string) => agentSpellingOfFileUrls(url, layout);
    const held = await chatTabsStatus(chatId, spell);
    if (held === null) {
      return undefined;
    }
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
        status: "tabs",
        tabs: held,
      },
      messageId,
      sessionId,
    });
  } catch (error) {
    getWorkspaceConfig().captureException(error);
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
 * it. Null where there is no window (the eval harness): a
 * session browses in a browser of its own there, so there is nothing true
 * to tell it.
 */
async function chatTabsStatus(
  chatId: ChatId,
  spell: (url: string) => string,
): Promise<null | SessionMessageDataPart.BrowserStatusDataPart["tabs"]> {
  const { browser } = getWorkspaceConfig();
  if (browser.hasNoWindow) {
    return null;
  }
  // With no page up anywhere there is no window to ask.
  const titles = await liveTabTitles(browser);
  if (titles.size === 0) {
    return [];
  }
  const [listed, { openedTabs }] = await Promise.all([
    chatPageTabs(chatId),
    getChatState(chatDir(chatId)),
  ]);
  return await Promise.all(
    (listed ?? []).map(async (tab) => {
      const { targetId } = tab;
      const loaded = browser.getTargetMeta(targetId) !== null;
      const { title, url } = tabPage(browser, targetId, {
        listed: loaded ? undefined : tab,
        titles,
      });
      const standing = loaded ? tabStanding(targetId, listed) : undefined;
      // A page out of sight lays out at the size it is parked at, which no
      // person set.
      const layout =
        standing !== undefined &&
        standing.onScreen !== false &&
        !standing.asleep
          ? await browser.pageLayout?.(targetId)
          : undefined;
      return {
        id: tab.id,
        // Kept by the tab's id, or by its page's, as an earlier build kept it.
        ...(openedTabs.some(
          (opened) => opened.id === tab.id || opened.id === targetId,
        )
          ? { openedBy: "task" as const }
          : {}),
        ...(title ? { title } : {}),
        url: spell(url || BLANK_PAGE_URL),
        ...(standing ?? { unloaded: true }),
        ...(layout ? narrowLayout(layout) : {}),
      };
    }),
  );
}

/**
 * What the note says of a page's layout: its width while under the desktop
 * width, down to a multiple of 50 so a side dragged a little reads the same,
 * with the person's zoom when it is theirs. A page the agent's side zoomed is
 * at the width it asked for or as near the desktop width as reads.
 */
export function narrowLayout({ width, zoom, zoomedBy }: PageLayout) {
  if (width >= AGENT_PAGE_LAYOUT_WIDTH) {
    return {};
  }
  const layoutWidth = Math.floor(width / 50) * 50;
  return zoomedBy === "person"
    ? { layoutWidth, personZoom: Math.round(zoom * 100) }
    : { layoutWidth };
}

/**
 * Whether the agent's `set viewport` at the desktop width would help a page
 * and still read: it lays out narrower at 100%, no one's zoom, in a side wide
 * enough to show the desktop width at a readable zoom.
 */
export function zoomsOutReadably({ width, zoom, zoomedBy }: PageLayout) {
  return (
    zoomedBy === undefined &&
    width < AGENT_PAGE_LAYOUT_WIDTH &&
    width * zoom >= AGENT_PAGE_LAYOUT_WIDTH * AGENT_PAGE_MIN_ZOOM
  );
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
