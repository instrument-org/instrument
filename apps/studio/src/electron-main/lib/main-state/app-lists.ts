import { type AppListsState } from "@instrument-org/workspace/workspace-host-protocol";

import { appUse } from "@/electron-main/lib/app-use";
import { macIconStyle } from "@/electron-main/lib/mac-icon-style";
import { systemCountry } from "@/electron-main/lib/system-country";
import { publisher } from "@/electron-main/rpc/publisher";

import { readOnChange } from "./read-on-change";

/**
 * The style main renders Mac apps' icons in: a new one is told only once the
 * icons of the last are dropped (`watchMacIconStyle`), so an address that
 * names it is never answered with one of those.
 */
let style: string | undefined;

/**
 * The country the directory's services are listed for, read once as main's
 * own copy of the directory is (`startAppCatalog`), so the two list the same
 * sites.
 */
let country: string | undefined;
let isCountryRead = false;

function directoryCountry(): string | undefined {
  if (!isCountryRead) {
    country = systemCountry();
    isCountryRead = true;
  }
  return country;
}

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
    const listedFor = directoryCountry();
    return {
      appLists: {
        ...(listedFor === undefined ? {} : { country: listedFor }),
        ...(style === undefined ? {} : { macIconStyle: style }),
        use: appUse(),
      },
    };
  },
});
