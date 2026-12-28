import { base } from "../../../rpc/base";
import { agentDownloadsFolders } from "../../chat/page-downloads";
import { onTabActsChange } from "../../tab-activity";
import { mapChanges } from "../map-changes";

/** What main asks of the agents' work in the in-app browser. */
export const browser = {
  live: {
    /**
     * The downloads folder of the chat whose session last acted in a tab, by
     * each page that may draw one (`agentDownloadsFolders`): all of them,
     * then the pages whose folder changed each time a session acts in a tab
     * or a page is named drawing one.
     */
    agentDownloadsFolders: base.handler(({ signal }) =>
      mapChanges({
        onChange: onTabActsChange,
        read: agentDownloadsFolders,
        signal,
      }),
    ),
  },
};
