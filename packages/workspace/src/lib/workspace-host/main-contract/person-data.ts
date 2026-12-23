import { type WorkspaceInput } from "../../../machines/workspace";
import { type FromMain } from "./from-main";

/**
 * What the person did and where they are, as the host reaches them through
 * main. `readPersonHistory` is left out where main has no history to read
 * (`hasPersonHistory`), as main leaves it out of its own service.
 */
export function personDataFromMain({
  client,
  start,
}: FromMain): Pick<
  WorkspaceInput,
  | "approximateLocation"
  | "browserHasSiteData"
  | "lookUpSentLinkTitles"
  | "readBrowserSites"
  | "readPersonHistory"
> {
  const { readPersonHistory, ...rows } = client.personData;
  return {
    ...rows,
    ...(start.hasPersonHistory && { readPersonHistory }),
  };
}
