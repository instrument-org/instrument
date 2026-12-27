import { type AppListsState } from "@instrument-org/workspace/workspace-host-protocol";

import { appUse } from "@/electron-main/lib/app-use";
import { macIconStyle } from "@/electron-main/lib/mac-icon-style";
import { publisher } from "@/electron-main/rpc/publisher";

import { readOnChange } from "./read-on-change";

/**
 * The style main renders Mac apps' icons in: a new one is told only once the
 * icons of the last are dropped (`watchMacIconStyle`), so an address that
 * names it is never answered with one of those.
 */
let style: string | undefined;

/** What main has that a list of apps is made with, as the host reads it. */
export const appListsState = readOnChange<AppListsState>({
  onChange: (readSoon) => {
    const stops = [
      publisher.subscribe("apps.mac-icons-restyled", () => {
        style = macIconStyle();
        readSoon();
      }),
      publisher.subscribe("apps.use-updated", readSoon),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  },
  read: () => {
    style ??= macIconStyle();
    return {
      appLists: {
        ...(style === undefined ? {} : { macIconStyle: style }),
        use: appUse(),
      },
    };
  },
});
