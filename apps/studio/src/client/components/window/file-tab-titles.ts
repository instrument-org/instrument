import { rpcClient } from "@/client/rpc/client";
import { expandHomePath } from "@instrument-org/shared";
import { type QueryClient, useQueries } from "@tanstack/react-query";
import { safe } from "@orpc/client";

import { TITLED_NAME } from "./file-info";
import { matchScreen } from "@/shared/window/window-href";

type Hrefs = readonly (string | undefined)[];

/**
 * The titles the pages open in `hrefs` give themselves, by the file each
 * address names, read the way the List reads them, so a tab on a page is
 * named as its row is. Each file is read and kept on its own, so a title
 * already read stays up while tabs open and close around it.
 */
export function useFileTabTitles(
  hrefs: Hrefs,
): Map<string, string> | undefined {
  const files = titledFilesOf(hrefs);
  return useQueries({
    combine: (results) =>
      byFile(
        files,
        results.map((result) => result.data),
      ),
    queries: files.map((file) => titleOf(file)),
  });
}

/** The same titles, read now for one use rather than watched. */
export async function readFileTabTitles(
  queryClient: QueryClient,
  hrefs: Hrefs,
): Promise<Map<string, string> | undefined> {
  const files = titledFilesOf(hrefs);
  if (files.length === 0) return undefined;
  const found = await Promise.all(
    files.map(async (file) => {
      const { data } = await safe(queryClient.fetchQuery(titleOf(file)));
      return data?.[expandHomePath(file, window.api.homeDir)];
    }),
  );
  return byFile(files, found);
}

/** The files in `hrefs` a page may give a title of its own. */
function titledFilesOf(hrefs: Hrefs): string[] {
  return [
    ...new Set(
      hrefs.flatMap((href) => {
        if (href === undefined) return [];
        const screen = matchScreen(href);
        return screen.kind === "computer" &&
          screen.file !== undefined &&
          TITLED_NAME.test(screen.file)
          ? [screen.file]
          : [];
      }),
    ),
  ].toSorted();
}

/** The title one file's page gives itself, or `null` for a file with none. */
function titleOf(file: string) {
  const path = expandHomePath(file, window.api.homeDir);
  return rpcClient.workspace.computer.titles.queryOptions({
    input: { paths: [path] },
    retry: false,
    select: (found) => found[path] ?? null,
  });
}

/** The titles found, by each file as its address names it. */
function byFile(
  files: readonly string[],
  found: readonly (string | null | undefined)[],
): Map<string, string> | undefined {
  const titles = new Map(
    files.flatMap((file, index) => {
      const title = found[index];
      return title ? [[file, title] as const] : [];
    }),
  );
  return titles.size > 0 ? titles : undefined;
}
