import { type TabHostService } from "@instrument-org/workspace/workspace-host-protocol";

import { guideStepOf } from "@/electron-main/browser-view/page-guides";
import { tablessPages } from "@/electron-main/stores/workspace/tabless-pages";
import { answerAgentTabAsk } from "@/electron-main/windows/agent-tab-asks";
import { windowCamera } from "@/electron-main/windows/window-camera";

/** The windows and tabs a chat's agent works in. */
export function tabHostService(): TabHostService {
  return {
    answerTabAsk: answerAgentTabAsk,
    tablessPages,
    windowCamera,
    guideStepOf,
  };
}
