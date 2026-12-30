import { type TablessPage } from "../../../types";
import { type TabHost } from "../../tab-host";

/** The tabless pages, as main reads them (`TabHost.tablessPages.list`), for the host to read synchronously. */
export interface TabHostState {
  tabs: {
    /** The pages agents opened with no tab in the window, oldest first. */
    tabless: TablessPage[];
  };
}

/** `TabHostState` read from the `tabHost` service's own functions, as a test has them. */
export function tabHostStateOf(
  tabHost: Pick<TabHost, "tablessPages">,
): TabHostState {
  return { tabs: { tabless: [...(tabHost.tablessPages?.list() ?? [])] } };
}

/** The tab host's synchronous reads, answered from `state`. */
export function tabHostReads(state: { current(): TabHostState }): {
  tablessPages: NonNullable<TabHost["tablessPages"]>;
} {
  return { tablessPages: { list: () => state.current().tabs.tabless } };
}
