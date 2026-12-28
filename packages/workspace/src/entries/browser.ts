// What main needs of the workspace to run its pages for the agent: the CDP
// commands, a page's clocks and lifetime, loading a new tab, and what is read
// of a site.
export { BROWSER_FOLDER_NAMES } from "../constants";
export { CdpCommandTimeoutError } from "../lib/cdp-command-timeout-error";
export {
  type CdpMethod,
  cdpMethodsHandled,
  isKnownCdpMethod,
} from "../lib/cdp-methods";
export { type PagePicker } from "../lib/chat/page-pickers";
export { USE_MARK_RETRY_MS } from "../lib/chat/person-used-tabs";
export { DocumentChangedError } from "../lib/document-changed-error";
export { createEventStream } from "../lib/event-stream";
export { loadInNewTab, onFirstAddress, whyNoPage } from "../lib/new-tab-load";
export {
  createPageClocks,
  type PageClocks,
  type PageReads,
} from "../lib/page-clocks";
export {
  DRIVEN_SLEEP_AFTER_MS,
  type MemoryLevel,
  SLEEP_AFTER_MS,
  SLEEP_RECHECK_MS,
} from "../lib/page-lifetime";
export { type Bitmap } from "../lib/pictures/png";
export {
  runningScriptAskedFor,
  scriptStillRunningMessage,
} from "../lib/running-page-script";
export {
  emptyLeftOnPage,
  frameAutoAttach,
  isPageWork,
  type LeftOnPage,
  noteLeftOnPage,
  noteSetting,
  undoLeftOnPage,
} from "../logic/server/routes/cdp-page-commands";
export { type BrowserSiteRead } from "../schemas/browser-site";
export { type SignInCookieSite } from "../schemas/session/message-data-part";
