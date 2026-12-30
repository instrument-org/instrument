import { type TabHostService } from "@instrument-org/workspace/workspace-host-protocol";

import { guideStepOf } from "@/electron-main/browser-view/page-guides";
import { isChatInFront } from "@/electron-main/lib/chat-in-front";
import { agentPages } from "@/electron-main/windows/agent-pages";
import { agentTabs } from "@/electron-main/windows/agent-tab-asks";
import { windowCamera } from "@/electron-main/windows/window-camera";

/**
 * The windows and tabs a chat's agent works in, as one run's link reaches
 * them: the pages it still has opening, or blank, go once `closed` aborts
 * (`agentPages`).
 */
export function tabHostService(closed: AbortSignal): Required<TabHostService> {
  return {
    guideStepOf,
    isChatInFront: (chatId) => Promise.resolve(isChatInFront(chatId)),
    pages: agentPages(closed),
    tabs: agentTabs,
    windowCamera,
  };
}
