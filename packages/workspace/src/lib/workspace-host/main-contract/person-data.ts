import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** What the person did and where they are: the rows main serves the host, by their place in the config (S8-person-printing). */
export const personDataRows = rowTable<WorkspaceConfig>()({});

/** What the person did and where they are, as the host reaches them through main (S8-person-printing). */
export function personDataFromMain(
  _main: FromMain,
): Pick<
  WorkspaceInput,
  | "approximateLocation"
  | "browserHasSiteData"
  | "lookUpSentLinkTitles"
  | "readBrowserSites"
  | "readPersonHistory"
> {
  return {
    approximateLocation: notServedYet("approximateLocation"),
    browserHasSiteData: notServedYet("browserHasSiteData"),
    lookUpSentLinkTitles: notServedYet("lookUpSentLinkTitles"),
    readBrowserSites: notServedYet("readBrowserSites"),
    readPersonHistory: notServedYet("readPersonHistory"),
  };
}
