import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "../crossing";

/** What the person did and where they are: the rows main serves the host, by their place in the config. */
export const personDataRows = rowTable<WorkspaceConfig>()({
  approximateLocation: "call",
  browserHasSiteData: "call",
  lookUpSentLinkTitles: "notice",
  readBrowserSites: "call",
  readPersonHistory: "call",
});

/**
 * What the person did and where they are, as the host reaches them through
 * main. `readPersonHistory` is left out where main has no history to read
 * (`hasPersonHistory`), as main leaves it out of its own config.
 */
export function personDataFromMain({
  config,
  say,
  start,
}: FromMain): Pick<
  WorkspaceInput,
  | "approximateLocation"
  | "browserHasSiteData"
  | "lookUpSentLinkTitles"
  | "readBrowserSites"
  | "readPersonHistory"
> {
  const { readPersonHistory, ...rows } = rowsFromMain<
    WorkspaceConfig,
    typeof personDataRows
  >(personDataRows, config, say);
  return {
    ...rows,
    ...(start.hasPersonHistory && { readPersonHistory }),
  };
}
