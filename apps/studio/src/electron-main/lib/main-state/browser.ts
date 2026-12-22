import {
  type BrowserState,
  type MainStateSource,
} from "@instrument-org/workspace/electron";

/** Main's state of the in-app browser views the browser-view manager keeps, as the host reads it (S2-browser-mirror). */
export const browserState: MainStateSource<BrowserState> = {
  changes: () => () => undefined,
  full: () => ({}),
};
