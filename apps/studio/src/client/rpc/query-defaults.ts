import { OFFER_SNAPSHOT_OPTIONS } from "@/client/lib/billing-offer-snapshot";

// A request only a server can answer waits out being offline, unlike one this
// computer answers (`local-rpc-defaults.ts`): trying could only replace what
// the window shows with a failure, or cache an empty answer as the server's.
// The server's answer can change at any time, so a mount reads it again.
export const REMOTE = { networkMode: "online", staleTime: 0 } as const;

// Read again on each mount: what these answer changes with nothing in the app
// to invalidate them, where a one-shot read otherwise stays as first read
// (`local-rpc-defaults.ts`).
export const ON_EACH_MOUNT = { queryOptions: { staleTime: 0 } } as const;

/**
 * How the queries of main's routes read by default. `retry: 3` is for the
 * ones a server answers: the default is 0, since most RPC calls are local and
 * a retry fixes none of those.
 */
export const MAIN_QUERY_DEFAULTS = {
  // Sites visited since the Apps page last opened, and rows another
  // window closed there.
  apps: { fromBrowser: ON_EACH_MOUNT, readyToSetUpClosed: ON_EACH_MOUNT },
  billing: {
    offer: {
      queryOptions: {
        ...REMOTE,
        ...OFFER_SNAPSHOT_OPTIONS,
        // Kept with no one reading it, so a sheet opened long after the
        // window's prefetch has the server's answer, not the snapshot.
        gcTime: Number.POSITIVE_INFINITY,
        retry: 3,
      },
    },
    status: { queryOptions: REMOTE },
  },
  browser: { searchSuggestions: { queryOptions: REMOTE } },
  // Whether a capture's original is still there, and the captures taken
  // in other windows (developer tools).
  captures: { hasOriginal: ON_EACH_MOUNT, list: ON_EACH_MOUNT },
  // A folder that grew, a file rewritten at the same path.
  files: { folderSize: ON_EACH_MOUNT, probeMedia: ON_EACH_MOUNT },
  releases: {
    list: {
      queryOptions: {
        ...REMOTE,
        retry: 3,
      },
    },
    notesFor: { queryOptions: REMOTE },
  },
  // The log's tail, each time the viewer opens.
  utils: { readDiagnosticLog: ON_EACH_MOUNT },
  workspaces: {
    // iCloud Drive turned on in System Settings since.
    iCloudDrive: ON_EACH_MOUNT,
    // A workspace's size as it grows (developer tools).
    sizes: ON_EACH_MOUNT,
  },
} as const;
