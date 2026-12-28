import type { ChatId } from "../schemas/chat-id";
import type { SessionMessageDataPart } from "../schemas/session/message-data-part";
import type { AgentTabs } from "../schemas/window-tab";
import type { AgentPages, TablessPage, WindowCamera } from "../types";

/** The app's windows, tabs and pages, as an agent reads and changes them. */
export interface TabHost {
  /**
   * Whether the person has the chat in front of them: up in the window that
   * has the keyboard. Absent where there is no window.
   */
  isChatInFront?: (chatId: ChatId) => Promise<boolean>;
  /** Opens pages for agents to work in with no tab in the window. Absent where the app keeps no tabs. */
  pages?: AgentPages;
  /**
   * The pages agents opened to work in with no tab in the window
   * (`pages.open`), which the app keeps as page tabs in no group, each its
   * chat's, until its page goes or an ask gives it its tab (`tabs`): `list`
   * reads them, oldest first. None outlives a relaunch. Absent where the
   * app keeps no tabs.
   */
  tablessPages?: { list: () => readonly TablessPage[] };
  /** The app's tabs, as an agent reads and changes them. Absent where the app keeps none. */
  tabs?: AgentTabs;
  /** Takes the picture of a window `instrument window look` shows the agent. Absent where there is no window to take one of. */
  windowCamera?: WindowCamera;
  /**
   * The guide step a draft's request was written by, read as a message
   * from that draft is written, for the note on it (`data-guideStep`).
   * Undefined for a draft no guide wrote into, and for one whose words no
   * longer open with the guide's quote.
   */
  guideStepOf?: (sent: {
    draftId: string;
    prompt: string;
  }) => Promise<SessionMessageDataPart.GuideStepDataPart | undefined>;
}
