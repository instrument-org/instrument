import { arrivalViewOf } from "@/client/components/window/computer-folder-paths";
import { FilesScreen } from "@/client/components/window/files-screen";
import { settleArrival } from "@/client/components/window/files-step";
import { rpcClient } from "@/client/rpc/client";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

export const Route = createFileRoute("/_app/files")({
  // An address with no layout is one arriving from outside the tab. It is
  // settled here, once, into the step it stands for, so back to it shows it
  // the way it was even after the folder's own layout or the last one chosen
  // moves on.
  beforeLoad: ({ search }) => {
    if (search.view === undefined) {
      throw redirect({
        replace: true,
        search: settleArrival(search, arrivalViewOf),
        to: "/files",
      });
    }
  },
  component: ComputerRoute,
  validateSearch: z.object({
    /** The file the tab shows, by where it is on the computer. */
    file: z.string().optional(),
    /**
     * The file is one a link from outside named while nothing was at it: a
     * page is drawn only once the system's downloaded mark is found not on it.
     */
    fromLink: z.boolean().optional().catch(undefined),
    /** The page a PDF opens at, as a link's `#page=4` names it. */
    page: z.number().int().positive().optional().catch(undefined),
    /** The folder open under the root, as a prefix: `Documents/Instrument/`. */
    path: z.string().default(""),
    /**
     * The place in a page's file a link named, its query and fragment
     * (`?frame=2#notes`), which the page loads at. Anything else is no place.
     */
    place: z.string().regex(/^[?#]/).optional().catch(undefined),
    /** The moment in seconds a video starts at, as a reply's card was pressed on. */
    time: z.number().nonnegative().optional().catch(undefined),
    /**
     * What the folder is searched for in this step of the tab's history,
     * kept as it is typed, so back to the step finds the folder searched as
     * it was left.
     */
    query: z.string().optional().catch(undefined),
    /** Where the browser is rooted: `~` for the home folder, or a folder's own path. */
    root: z.string().default("~"),
    /**
     * What the folder opens with selected, as a path under the root:
     * `report.pdf`. Kept as the selection moves, so back to a folder finds
     * selected what was opened from it. An address written without quoting a name the router
     * reads as JSON (`2024`, `true`) arrives as that value and is read back
     * as the name; anything else it cannot be selects nothing.
     */
    select: z
      .union([z.string(), z.number(), z.boolean(), z.null()])
      .transform(String)
      .optional()
      .catch(undefined),
    /** A page's file shown as its text rather than as the page: view source. */
    source: z.boolean().optional().catch(undefined),
    /**
     * A copy a chat kept of the file, shown over the file, which stays open
     * underneath: Restore takes the copy in there before the copy goes.
     */
    version: z.string().optional(),
    /**
     * The layout this step of the tab's history shows the folder in, so back
     * and forward show each folder the way it looked. Absent on an address
     * that arrives at a folder directly (a place, a new tab, a typed path),
     * which `beforeLoad` settles. A layout this build does not know, from an
     * old bookmark or a typed address, reads as absent rather than failing
     * the route.
     */
    view: z
      .enum(["columns", "icons", "list", "table"])
      .optional()
      .catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ file: search.file }),
  // A file the tab shows that is still in the cloud starts downloading here,
  // which is also how a tab opened behind another gets its file before it
  // comes up (`useGroupTabRouters` preloads it). Not waited on: the screen
  // draws as it would without it, and its own reads wait on the download.
  loader: ({ context: { queryClient }, deps: { file } }) => {
    if (file !== undefined) {
      void queryClient.prefetchQuery(
        rpcClient.files.downloadFromCloud.queryOptions({
          input: { path: file },
        }),
      );
    }
  },
});

function ComputerRoute() {
  // Settled already by `beforeLoad`; read again so the step is typed as one.
  return <FilesScreen step={settleArrival(Route.useSearch(), arrivalViewOf)} />;
}
