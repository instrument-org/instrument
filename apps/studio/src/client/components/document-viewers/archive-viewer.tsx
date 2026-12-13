import { TOOLBAR_OUTLINED_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { displayLocale } from "@/client/lib/display-locale";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useFileOpenControl } from "@/client/hooks/use-file-open-control";
import {
  cancelZipExtraction,
  extractZip,
  type ZipExtraction,
} from "@/client/lib/extract-zip";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { showSelectedInFolder } from "@/client/lib/show-in-files";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { type FileEntry } from "@zip.js/zip.js";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "../extend/file-system-icons";
import { FileLoading } from "../file-loading";
import { readArchiveEntries } from "./archive";
import {
  archiveTree,
  matchingFiles,
  relativePath,
  visibleRows,
} from "./archive-tree";
import {
  ViewerCount,
  ViewerFindControl,
  ViewerToolbar,
  ViewerToolbarSpacer,
} from "./viewer-toolbar";

const ROW_HEIGHT = 28;

const INDENT = 16;

/**
 * What an archive holds, without unpacking it.
 *
 * Members are drawn as the folders they will unpack into, the way a file
 * manager lists a folder, with the one folder most archives wrap everything in
 * taken as the root. Find filters rather than walks the tree: a match is
 * reached wherever it sits, with its folders dimmed beside its name.
 *
 * Nothing here is clickable past a folder's disclosure. Reading a member means
 * inflating it, which the computer's own extractor does when Extract unpacks
 * the archive beside itself.
 */
export function ArchiveViewer({ file }: { file: ViewerFile }) {
  const [query, setQuery] = useState("");
  const [activeMatch, setActiveMatch] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);

  const {
    data: entries,
    error,
    isLoading,
  } = useQuery({
    queryFn: () => readArchiveEntries(file.url),
    queryKey: ["archive-file", file.url],
    retry: false,
  });

  // The system extractors cannot ask for a password, so a zip with any
  // member locked by one is extracted by the computer's own archive tool.
  const isEncrypted = entries?.some((entry) => entry.encrypted) ?? false;
  const { data: extractions = [] } = useQuery(
    rpcClient.files.live.extractions.experimental_liveOptions(),
  );
  const running = extractions.find(
    (extraction) => extraction.archive === file.hostPath,
  );
  const root = useMemo(
    () => archiveTree(meaningfulEntries(entries ?? [])),
    [entries],
  );

  // Matching walks every member, so it trails the field rather than keeping
  // pace with it, the same way the data grid's own find does.
  const deferredQuery = useDeferredValue(query);
  const isFinding = deferredQuery !== "";
  const rows = useMemo(
    () =>
      isFinding
        ? matchingFiles(root, deferredQuery).map((node) => ({
            depth: 0,
            node,
          }))
        : visibleRows(root, expanded),
    [deferredQuery, expanded, isFinding, root],
  );

  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: () => ROW_HEIGHT,
    getScrollElement: () => scrollRef.current,
    overscan: 12,
  });

  // While finding, every row is a match, so the active one is a row index.
  const activeIndex = rows.length === 0 ? 0 : activeMatch % rows.length;
  useEffect(() => {
    if (isFinding && rows.length > 0) {
      virtualizer.scrollToIndex(activeIndex, { align: "center" });
    }
  }, [activeIndex, isFinding, rows.length, virtualizer]);

  if (isLoading) {
    return <FileLoading />;
  }

  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`,
  // which owns the "preview unavailable" card for every viewer.
  if (error) {
    throw error;
  }

  const goToMatch = (delta: number) => {
    if (!isFinding || rows.length === 0) {
      return;
    }
    const next = (activeIndex + delta) % rows.length;
    setActiveMatch(next < 0 ? next + rows.length : next);
  };

  const toggle = (path: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });
  };

  return (
    // Escape anywhere in the viewer stops its extraction, as it does on the
    // extracting row in Files, unless a field took the key for itself.
    <div
      className="contents"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          running &&
          !event.defaultPrevented &&
          !isTypingTarget(event.target)
        ) {
          event.preventDefault();
          cancelZipExtraction(file.hostPath);
        }
      }}
    >
      <ViewerToolbar>
        <ViewerCount>
          {root.fileCount.toLocaleString(displayLocale)}{" "}
          {root.fileCount === 1 ? "item" : "items"}
          {/* Sizes are what the archive says about itself, which is exactly
              what a compression bomb overstates, so the total is labeled as a
              claim rather than presented as a measurement. */}
          {` · ${formatByteSize(root.size)} uncompressed`}
        </ViewerCount>
        <ViewerToolbarSpacer />
        <ExtractButton encrypted={isEncrypted} file={file} running={running} />
        <ViewerFindControl
          activeMatch={activeIndex}
          matchCount={isFinding ? rows.length : 0}
          onNextMatch={() => {
            goToMatch(1);
          }}
          onPreviousMatch={() => {
            goToMatch(-1);
          }}
          onQueryChange={(next) => {
            setQuery(next);
            setActiveMatch(0);
          }}
          query={query}
        />
      </ViewerToolbar>

      {isEncrypted ? (
        <p className="border-b px-3 py-2 text-sm text-muted-foreground">
          This archive is password-protected.
        </p>
      ) : null}
      <div
        className="min-h-0 flex-1 overflow-auto scroll-fade-y py-1"
        ref={scrollRef}
      >
        {isFinding && rows.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            Nothing in this archive matches “{deferredQuery}”.
          </p>
        ) : null}
        <div
          className="relative"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const row = rows[virtualRow.index];
            if (!row) {
              return null;
            }
            const { depth, node } = row;
            const isFolder = node.kind === "folder";
            const isOpen = isFolder && expanded.has(node.path);
            const path = relativePath(root, node);
            return (
              <div
                aria-expanded={isFolder ? isOpen : undefined}
                className={cn(
                  "absolute inset-x-1 flex items-center gap-1.5 rounded-md pr-3 text-[0.8125rem]",
                  isFolder && "hover:bg-accent/60",
                  isFinding &&
                    virtualRow.index === activeIndex &&
                    "bg-yellow-500/40",
                )}
                // The virtual row rather than the member's name: a zip may list
                // the same path twice, and two rows sharing a key leaves them
                // drawn on top of each other.
                key={virtualRow.key}
                onClick={
                  isFolder
                    ? () => {
                        toggle(node.path);
                      }
                    : undefined
                }
                role={isFolder ? "button" : undefined}
                style={{
                  height: virtualRow.size,
                  paddingLeft: 4 + depth * INDENT,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                title={path}
              >
                <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                  {isFolder ? (
                    <CaretRightIcon
                      className={cn(
                        "size-3 transition-transform",
                        isOpen && "rotate-90",
                      )}
                      weight="bold"
                    />
                  ) : null}
                </span>
                {isFolder ? (
                  <FileSystemFolderGlyph className="h-3.5 w-4 shrink-0 object-contain" />
                ) : (
                  <FileTypeIcon
                    className="size-4 shrink-0"
                    fileName={node.name}
                  />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {/* While finding, the folders a match sits in are dimmed
                      beside it: the name is what someone is looking for, and
                      the path is how they find it again once it is unpacked. */}
                  {isFinding ? (
                    <span className="text-muted-foreground">
                      {dirname(path)}
                    </span>
                  ) : null}
                  {node.name}
                </span>
                {node.kind === "file" && node.entry.encrypted ? (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    Encrypted
                  </span>
                ) : null}
                <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                  {isFolder
                    ? `${node.fileCount.toLocaleString(displayLocale)} ${node.fileCount === 1 ? "item" : "items"}`
                    : formatByteSize(node.entry.uncompressedSize)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Extracts the zip beside itself, in the app, and shows what it made
 * selected in Files. While it runs it says how far it has got, beside a
 * Cancel that stops it, wherever it was started from. A password-protected zip goes to the computer's own
 * archive tool instead, which can ask for the password, and the button names
 * that app.
 */
function ExtractButton({
  encrypted,
  file,
  running,
}: {
  encrypted: boolean;
  file: ViewerFile;
  running: ZipExtraction | undefined;
}) {
  const control = useFileOpenControl(file, { loadCandidates: false });
  const [isAsked, setIsAsked] = useState(false);
  if (encrypted) {
    return control.showOpen ? (
      <button
        className={cn(TOOLBAR_OUTLINED_BUTTON_CLASSNAME, "min-w-0")}
        onClick={control.open}
        type="button"
      >
        <span className="truncate">{control.openLabel}</span>
      </button>
    ) : null;
  }
  if (isAsked || running) {
    const percent =
      running && running.total > 0
        ? Math.floor((running.written / running.total) * 100)
        : undefined;
    return (
      <>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {percent === undefined ? "Extracting…" : `Extracting… ${percent}%`}
        </span>
        <button
          // Extract gives way to this, so the keyboard stays in the viewer
          // and Escape there still reaches it.
          autoFocus={isAsked}
          className={cn(TOOLBAR_OUTLINED_BUTTON_CLASSNAME, "min-w-0")}
          onClick={() => {
            cancelZipExtraction(file.hostPath);
          }}
          type="button"
        >
          <span className="truncate">Cancel</span>
        </button>
      </>
    );
  }
  return (
    <button
      className={cn(TOOLBAR_OUTLINED_BUTTON_CLASSNAME, "min-w-0")}
      onClick={async () => {
        setIsAsked(true);
        const made = await extractZip(file.hostPath);
        setIsAsked(false);
        if (made && made !== "encrypted") {
          await showSelectedInFolder(made.path, { isFolder: made.isFolder });
        }
      }}
      type="button"
    >
      <span className="truncate">Extract</span>
    </button>
  );
}

function basename(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function dirname(path: string) {
  return path.slice(0, path.lastIndexOf("/") + 1);
}

/**
 * Archives written on macOS carry a parallel `__MACOSX` tree of resource forks
 * and a `.DS_Store` per folder. They are an artifact of how the archive was
 * made rather than anything the sender meant to include, and listing them
 * roughly doubles the apparent contents of an everyday zip.
 */
function meaningfulEntries(entries: FileEntry[]) {
  return entries.filter(
    (entry) =>
      !entry.filename.startsWith("__MACOSX/") &&
      basename(entry.filename) !== ".DS_Store",
  );
}
