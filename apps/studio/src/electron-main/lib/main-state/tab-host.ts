import {
  type TabHostState,
  type MainStateSource,
} from "@instrument-org/workspace/electron";

/** Main's state of which window and tab each chat works in, and the tabless pages, as the host reads it (S3-tab-host). */
export const tabHostState: MainStateSource<TabHostState> = {
  changes: () => () => undefined,
  full: () => ({}),
};
