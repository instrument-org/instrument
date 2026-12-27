import { type TabsModel } from "@/shared/tabs";
import {
  type ChatId,
  type Refused,
  type TabFile,
  type WindowTabAction,
  type WindowTabAnswer,
} from "@instrument-org/workspace/client";

/**
 * The IPC channels by which main has a window do, or read, what an agent
 * asks of its tabs: `told` carries each ask and each ask taken back, in
 * order, and `answer` sends an ask's id back with what came of it.
 */
export const AGENT_TAB_CHANNEL = {
  answer: "agent-tab:answer",
  told: "agent-tab:told",
} as const;

/** An open window's tab groups, as main keeps them. */
export interface WindowGroups {
  groups: string[];
  /** Whether it is the window told. */
  isThisWindow: boolean;
  outOfSight?: "hidden" | "minimized";
  /** The group it has up. */
  shown?: string;
}

/** What the pages in every window's tabs are marked with. */
export interface PageMarks {
  /** Pages that could not be reached, by their guests' ids. */
  unreached: string[];
  /** Pages using the microphone or camera. */
  using: {
    camera: boolean;
    microphone: boolean;
    paused: boolean;
    targetId: string;
  }[];
}

/** One ask an agent makes of a window's tabs, with all main knows that the window needs to answer it. */
export interface AgentTabAsk {
  action: WindowTabAction;
  /** The chat whose tabs it is about; the window's own, where main names none. */
  chatId?: ChatId;
  /** The tab the chat's agent works from, as main reads it. */
  chatTab?: string;
  /** For a chat's history: what the other open windows have on their closed lists. */
  closedElsewhere?: TabsModel["recentlyClosed"];
  /** When main stops waiting, on this computer's clock: nothing is begun from then on. */
  deadline: number;
  /** Where the path the action names is; absent where nothing is there. */
  file?: TabFile;
  id: string;
  /** For a list: what each page is marked with. */
  pageMarks?: PageMarks;
  /** Every open window's groups, the one in front first. */
  windows: WindowGroups[];
}

/** What main tells a window on `told`: an ask, or the id of one taken back, which is not begun. */
export type AgentTabTold = AgentTabAsk | { withdrawn: string };

/** What a window sends back for an ask. */
export type AgentTabAnswer = Refused | WindowTabAnswer;
