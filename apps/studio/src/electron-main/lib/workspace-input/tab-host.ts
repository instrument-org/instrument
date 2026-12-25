import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { guideStepOf } from "@/electron-main/browser-view/page-guides";
import { tablessPages } from "@/electron-main/stores/workspace/tabless-pages";
import {
  agentChatTab,
  answerAgentTabAsk,
} from "@/electron-main/windows/agent-tab-asks";
import { appWindowForChat } from "@/electron-main/windows/app-window";
import { windowCamera } from "@/electron-main/windows/window-camera";

/** The windows and tabs a chat's agent works in. */
export function tabHostInput(): Pick<
  WorkspaceInput,
  | "answerTabAsk"
  | "chatTabOf"
  | "guideStepOf"
  | "tablessPages"
  | "windowCamera"
  | "windowForChat"
> {
  return {
    windowForChat: appWindowForChat,
    answerTabAsk: answerAgentTabAsk,
    chatTabOf: agentChatTab,
    tablessPages,
    windowCamera,
    guideStepOf,
  };
}
