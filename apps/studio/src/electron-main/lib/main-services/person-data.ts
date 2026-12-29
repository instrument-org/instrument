import { type PersonDataService } from "@instrument-org/workspace/workspace-host-protocol";

import { agentBookmarks } from "@/electron-main/bookmarks/agent-bookmarks";
import { removeChatBookmarks } from "@/electron-main/bookmarks/remove-chat-bookmarks";
import {
  browserHasSiteData,
  browserSites,
} from "@/electron-main/browser-view/browser-sites";
import { personHistory } from "@/electron-main/browser-view/person-history";
import { approximateLocation } from "@/electron-main/platform-api/location";

/** What the app knows of the person: their bookmarks, history, sites, and location. */
export function personDataService(): Required<PersonDataService> {
  return {
    approximateLocation,
    bookmarks: agentBookmarks,
    readBrowserSites: browserSites,
    browserHasSiteData,
    onChatRemoved: removeChatBookmarks,
    readPersonHistory: async (range) => personHistory(range),
  };
}
