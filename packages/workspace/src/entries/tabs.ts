// What an agent asks of a window's tabs and of the bookmarks, and what each
// answers.
export {
  BOOKMARKS_NOT_READ,
  BOOKMARKS_READ_WAIT_MS,
} from "../model-text/commands/bookmarks-command";
export { type AgentBookmarks } from "../schemas/bookmark-change";
export {
  type AgentTabs,
  NO_PAGE_OPENED,
  NO_WINDOW_OPEN,
  type TabAct,
  type TabAsk,
  type TabRead,
  WINDOW_DID_NOT_ANSWER,
  type WindowTabAction,
  type WindowTabAnswer,
  WindowTabAnswerSchema,
} from "../schemas/window-tab";
