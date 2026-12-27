import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { type Refused } from "../../schemas/refused";
import {
  type AgentTabs,
  type TabAsk,
  WINDOW_DID_NOT_ANSWER,
  type WindowTabAnswer,
} from "../../schemas/window-tab";

/** What a stand-in for the app says to an ask: nothing is a window that never answered. */
type Said = Refused | undefined | WindowTabAnswer;

/** The app's tabs (`WorkspaceConfig.tabs`) with `answer` saying what each ask comes to. */
export function tabsAnswering(
  answer: (ask: TabAsk) => Promise<Said> | Said,
): AgentTabs {
  return {
    act: async (ask) => {
      const said = await answer(ask);
      return said === undefined ? { noAnswer: true } : endingOf(said);
    },
    read: async (ask) => {
      const said = await answer(ask);
      return said === undefined
        ? { refused: WINDOW_DID_NOT_ANSWER }
        : endingOf(said);
    },
  };
}

function endingOf(said: Refused | WindowTabAnswer) {
  return "refused" in said ? said : { answer: said };
}

/** Stands `answer` in for the app's tabs in the workspace's config until the function answered is called. */
export function answerTabs(
  answer: (ask: TabAsk) => Promise<Said> | Said,
): () => void {
  const before = getWorkspaceConfig().tabs;
  setTabs(tabsAnswering(answer));
  return () => {
    setTabs(before);
  };
}

function setTabs(tabs: AgentTabs | undefined) {
  setWorkspaceConfig({ ...getWorkspaceConfig(), tabs });
}
