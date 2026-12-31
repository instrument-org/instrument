import { useIsLongWait } from "@/client/components/ui/delayed";
import { rpcClient } from "@/client/rpc/client";
import { expandHomePath } from "@instrument-org/shared";
import { type QueryClient, useQueries } from "@tanstack/react-query";
import { useState } from "react";

import { TITLED_NAME } from "./file-info";
import { matchScreen } from "@/shared/window/window-href";
import { type WindowTab } from "@/shared/window/window-tab";

/** What names a tab here: its id, and the screen it is on, none for a web page. */
interface NamedTab {
  href?: string;
  id: string;
}

/** A tab as `useFileTabTitles` takes it. */
export function namedTab(tab: WindowTab): NamedTab {
  return tab.kind === "page" ? { id: tab.id } : { href: tab.href, id: tab.id };
}

/**
 * The titles the pages open in `tabs` give themselves, by the file each
 * address names, read the way the List reads them, so a tab on a page is
 * named as its row is. Each file is read and kept on its own, so a title
 * already read stays up while tabs open and close around it.
 *
 * A file whose title is still being read is in it too, under the title its
 * tab last had, or none (`""`), so its name is not drawn for a moment and
 * then swapped for its title. One that takes long to read is left out and
 * goes by its name, as a file with no title does.
 */
export function useFileTabTitles(
  tabs: readonly NamedTab[],
): Map<string, string> | undefined {
  const files = [
    ...new Set(tabs.flatMap((tab) => titledFileOf(tab.href) ?? [])),
  ].toSorted();
  const read = useQueries({
    combine: (results) => ({
      titles: new Map(
        files.map((file, index) => [file, results[index]?.data] as const),
      ),
      unread: files.filter((_, index) => results[index]?.isPending),
    }),
    queries: files.map((file) => fileTitleOptions(file)),
  });
  const isLongWait = useIsLongWait(read.unread.length > 0);
  const [held, setHeld] = useState<ReadonlyMap<string, string>>(new Map());
  const lastTitles = new Map(
    tabs.flatMap(({ href, id }) => {
      const file = titledFileOf(href);
      if (file === undefined) return [];
      const title = read.unread.includes(file)
        ? held.get(id)
        : read.titles.get(file);
      return title ? [[id, title] as const] : [];
    }),
  );
  if (!sameTitles(held, lastTitles)) {
    setHeld(lastTitles);
  }
  const shown = new Map(
    tabs.flatMap(({ href, id }) => {
      const file = titledFileOf(href);
      if (file === undefined) return [];
      const title = read.unread.includes(file)
        ? isLongWait
          ? undefined
          : (held.get(id) ?? "")
        : read.titles.get(file);
      return typeof title === "string" ? [[file, title] as const] : [];
    }),
  );
  return shown.size > 0 ? shown : undefined;
}

/** The file `href` shows, where it is one that may give itself a title. */
function titledFileOf(href: string | undefined): string | undefined {
  if (href === undefined) return undefined;
  const screen = matchScreen(href);
  return screen.kind === "computer" &&
    screen.file !== undefined &&
    TITLED_NAME.test(screen.file)
    ? screen.file
    : undefined;
}

function sameTitles(
  one: ReadonlyMap<string, string>,
  other: ReadonlyMap<string, string>,
) {
  return (
    one.size === other.size &&
    [...one].every(([id, title]) => other.get(id) === title)
  );
}

/** The title one file's page gives itself, or `null` for a file with none. */
function fileTitleOptions(file: string) {
  const path = expandHomePath(file, window.api.homeDir);
  return rpcClient.workspace.computer.titles.queryOptions({
    input: { paths: [path] },
    retry: false,
    select: (found) => found[path] ?? null,
  });
}

/** The titles tabs have read of the files at `paths`, by path. */
export function titlesReadForTabs(
  queryClient: QueryClient,
  paths: readonly string[],
): Record<string, string> {
  return Object.fromEntries(
    paths.flatMap((path) =>
      Object.entries(
        queryClient.getQueryData(fileTitleOptions(path).queryKey) ?? {},
      ),
    ),
  );
}

/**
 * The titles many files give themselves, by path, asked for together. Every
 * file asked about is in the answer, as `null` where it has no title, which
 * tells it from one not read yet while the last answer stands in for the
 * next (`keepPreviousData`).
 */
export async function readFileTitles(
  paths: string[],
): Promise<Record<string, null | string>> {
  const found = await rpcClient.workspace.computer.titles.call({ paths });
  return Object.fromEntries(paths.map((path) => [path, found[path] ?? null]));
}
