import type { PersonLocation } from "../schemas/person-location";
import type { AgentBookmarks } from "../schemas/bookmark-change";
import type { BrowserSiteRead } from "../schemas/browser-site";
import type { ChatId } from "../schemas/chat-id";
import type { HistoryAction } from "./actions/schema";

/** What the app knows of the person: their bookmarks, history, sites and location. */
export interface PersonData {
  /** The person's bookmarks, as `instrument bookmarks` reads and changes them. Absent where the app keeps none. */
  bookmarks?: AgentBookmarks;
  /**
   * What the person did that the app's history and download list keep
   * rather than the action log (`lib/actions/`): the pages they visited in
   * their own tabs, the files they opened, in the app or in another app from
   * it, and the files they downloaded. Those from
   * `since` to `until`, both included, newest first and with one opened again
   * within a minute kept once, the latest: `limit` of them, or all where there
   * are fewer. Absent, there are none.
   */
  readPersonHistory?: (range: {
    limit: number;
    since: number;
    until: number;
  }) => Promise<HistoryAction[]>;
  /**
   * Every site the in-app browser has cookies, site data or visits for,
   * read from its profile and history, which only the app can open: `window
   * sites` lists them. Absent where no app is behind the workspace.
   */
  readBrowserSites?: () => Promise<BrowserSiteRead[]>;
  /**
   * Where the person's computer is, by its own position where the system
   * lets the app have it and otherwise by the platform's lookup of its
   * internet address, kept by the app a while and forgotten when the
   * computer wakes from sleep: `instrument location` reads it, and only the
   * agent of a chat allowed it hears it. Undefined when neither found a
   * place; absent where no app is behind the workspace.
   */
  personLocation?: () => Promise<PersonLocation | undefined>;
  /**
   * Whether the in-app browser keeps anything for the sites of these
   * addresses (a cookie, session ones included, Local Storage or IndexedDB),
   * where any sign-in to them would be. Absent where no app is behind the
   * workspace.
   */
  browserHasSiteData?: (addresses: readonly string[]) => Promise<boolean>;
  /**
   * Takes away what the app keeps elsewhere that leads to a chat being
   * removed for good, its bookmarks. Told again where it throws. Absent where
   * no app is behind the workspace.
   */
  onChatRemoved?: (chat: ChatId) => Promise<void>;
}
