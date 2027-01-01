import { cn } from "@/client/lib/utils";
import { useOutline, useOutlineState } from "@embedpdf/react/outline";
import { useDocuments } from "@embedpdf/react/runtime";
import { useStage as usePdfStage, useStageState } from "@embedpdf/react/stage";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { useEffect } from "react";

import { goToPlace } from "./pdf-places";

/**
 * Whether the PDF has a table of contents (its bookmarks, in PDF's own word),
 * which starts with its top level showing and the rest folded, however much
 * of it the file asks to have open.
 */
export function usePdfHasContents() {
  const outline = useOutline();
  useEffect(() => {
    let isGone = false;
    outline.ensureLoaded().then(
      () => {
        if (isGone) {
          return;
        }
        outline.collapseAll();
        // A single entry at the top is the document's own title, with its
        // chapters under it.
        const [first, second] = outline.getChildren(null);
        if (first && !second) {
          outline.expand(first.ref);
        }
      },
      () => {
        // The rail has the thumbnails either way.
      },
    );
    return () => {
      isGone = true;
    };
  }, [outline]);
  return useOutlineState(({ items }) => items.length > 0);
}

/** The PDF's table of contents. */
export function PdfContents() {
  const documents = useDocuments();
  const outline = useOutline();
  const stage = usePdfStage();
  const outlineRows = useOutlineState((state) => state.rows);
  const currentPageIndex = useStageState((state) => state.currentPageIndex);

  const rows = outlineRows.map((row) => {
    const { target } = row.item;
    const destination = target?.kind === "goto" ? target.destination : null;
    const pageIndex = destination
      ? documents.getPageIndex(destination.page)
      : -1;
    return { ...row, destination, pageIndex };
  });
  const current = rows.findLast(
    ({ pageIndex }) => pageIndex >= 0 && pageIndex <= currentPageIndex,
  )?.item.ref.objectNumber;

  return (
    <ul className="h-full overflow-y-auto overscroll-contain scroll-fade-y px-1.5 pb-2">
      {rows.map(
        ({ depth, destination, expanded, hasChildren, item, pageIndex }) => {
          const id = item.ref.objectNumber;
          const title = item.title.trim() || "Untitled";
          const toggle = () => {
            outline.toggle(item.ref);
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
              {hasChildren ? (
                <button
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} what’s in ${title}`}
                  className="grid h-7 w-5 shrink-0 place-items-center text-muted-foreground hover:text-foreground"
                  onClick={toggle}
                  type="button"
                >
                  <CaretRightIcon
                    className={cn("size-3", expanded && "rotate-90")}
                  />
                </button>
              ) : (
                <span className="w-5 shrink-0" />
              )}
              <button
                aria-current={id === current ? "location" : undefined}
                className="flex min-w-0 flex-1 items-start gap-2 py-1 pr-2 text-left"
                onClick={() => {
                  if (destination && pageIndex >= 0) {
                    goToPlace(stage, destination);
                  } else if (hasChildren) {
                    toggle();
                  }
                }}
                type="button"
              >
                <span className="line-clamp-2 min-w-0 flex-1 break-words">
                  {title}
                </span>
                {pageIndex >= 0 && (
                  <span className="shrink-0 text-xs/5 text-muted-foreground tabular-nums">
                    {pageIndex + 1}
                  </span>
                )}
              </button>
            </li>
          );
        },
      )}
    </ul>
  );
}
