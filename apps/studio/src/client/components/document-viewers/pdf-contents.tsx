import { cn } from "@/client/lib/utils";
import {
  type PdfBookmarkObject,
  type PdfDestinationObject,
  type PdfDocumentObject,
  type PdfEngine,
} from "@embedpdf/models";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { useEffect, useState } from "react";

import { destinationOf } from "./pdf-destination";

interface ContentsEntry {
  children: ContentsEntry[];
  destination: PdfDestinationObject | undefined;
  /** Its place in the list, as the indexes down to it: "2.0.1". */
  id: string;
  title: string;
}

/**
 * The table of contents a PDF carries (its bookmarks, in PDF's own word),
 * read once `isWanted`; empty for a PDF with none.
 */
export function usePdfContents({
  document,
  engine,
  isWanted,
}: {
  document: PdfDocumentObject;
  engine: PdfEngine;
  isWanted: boolean;
}) {
  const [entries, setEntries] = useState<ContentsEntry[]>([]);
  useEffect(() => {
    if (!isWanted) {
      return;
    }
    let isGone = false;
    engine.getBookmarks(document).wait(
      ({ bookmarks }) => {
        if (!isGone) {
          setEntries(entriesOf(bookmarks));
        }
      },
      () => {
        // The rail has the thumbnails either way.
      },
    );
    return () => {
      isGone = true;
    };
  }, [document, engine, isWanted]);
  return entries;
}

function entriesOf(
  bookmarks: PdfBookmarkObject[],
  parent = "",
): ContentsEntry[] {
  return bookmarks.map((bookmark, index) => {
    const id = `${parent}${index}`;
    return {
      children: entriesOf(bookmark.children ?? [], `${id}.`),
      destination: destinationOf(bookmark.target),
      id,
      title: bookmark.title.trim() || "Untitled",
    };
  });
}

/** The PDF's table of contents, its top level showing and the rest folded. */
export function PdfContents({
  currentPage,
  entries,
  onGoTo,
}: {
  /** The page on screen, counted from 1. */
  currentPage: number;
  entries: ContentsEntry[];
  onGoTo: (destination: PdfDestinationObject) => void;
}) {
  // A single entry at the top is the document's own title, with its chapters
  // under it.
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(
    () => new Set(entries.length === 1 ? ["0"] : []),
  );
  const rows = shownRows(entries, openIds);
  const current = rows.findLast(
    ({ entry }) =>
      entry.destination && entry.destination.pageIndex < currentPage,
  )?.entry.id;

  return (
    <ul className="h-full overflow-y-auto overscroll-contain scroll-fade-y px-1.5 pb-2">
      {rows.map(({ depth, entry }) => {
        const { children, destination, id, title } = entry;
        const isOpen = openIds.has(id);
        const toggle = () => {
          setOpenIds((open) => {
            const next = new Set(open);
            if (!next.delete(id)) {
              next.add(id);
            }
            return next;
          });
        };
        return (
          <li
            className={cn(
              "flex items-start rounded-md text-[13px]/5",
              id === current ? "bg-accent" : "hover:bg-muted",
            )}
            key={id}
            style={{ paddingLeft: depth * 12 }}
          >
            {children.length > 0 ? (
              <button
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Hide" : "Show"} what’s in ${title}`}
                className="grid h-7 w-5 shrink-0 place-items-center text-muted-foreground hover:text-foreground"
                onClick={toggle}
                type="button"
              >
                <CaretRightIcon
                  className={cn("size-3", isOpen && "rotate-90")}
                />
              </button>
            ) : (
              <span className="w-5 shrink-0" />
            )}
            <button
              aria-current={id === current ? "location" : undefined}
              className="flex min-w-0 flex-1 items-start gap-2 py-1 pr-2 text-left"
              onClick={() => {
                if (destination) {
                  onGoTo(destination);
                } else if (children.length > 0) {
                  toggle();
                }
              }}
              type="button"
            >
              <span className="line-clamp-2 min-w-0 flex-1 break-words">
                {title}
              </span>
              {destination && (
                <span className="shrink-0 text-xs/5 text-muted-foreground tabular-nums">
                  {destination.pageIndex + 1}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function shownRows(
  entries: ContentsEntry[],
  openIds: ReadonlySet<string>,
  depth = 0,
): { depth: number; entry: ContentsEntry }[] {
  return entries.flatMap((entry) => [
    { depth, entry },
    ...(openIds.has(entry.id)
      ? shownRows(entry.children, openIds, depth + 1)
      : []),
  ]);
}
