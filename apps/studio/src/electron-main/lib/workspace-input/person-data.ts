import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import {
  browserHasSiteData,
  browserSites,
} from "@/electron-main/browser-view/browser-sites";
import { personHistory } from "@/electron-main/browser-view/person-history";
import { lookUpSentLinkTitles } from "@/electron-main/browser-view/sent-link-titles";
import { approximateLocation } from "@/electron-main/platform-api/location";

/** What the app knows of the person: their history, sites, and location. */
export function personDataInput(): Pick<
  WorkspaceInput,
  | "approximateLocation"
  | "browserHasSiteData"
  | "lookUpSentLinkTitles"
  | "readBrowserSites"
  | "readPersonHistory"
> {
  return {
    lookUpSentLinkTitles,
    approximateLocation,
    readBrowserSites: browserSites,
    browserHasSiteData,
    readPersonHistory: async (range) => personHistory(range),
  };
}
