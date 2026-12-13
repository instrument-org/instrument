import { type FileTab } from "@/client/atoms/window";
import {
  type FileSystemFileItem,
  type FileSystemItem,
} from "@/client/components/extend/file-system-types";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { useLatest } from "@/client/hooks/use-latest";
import { extractZip } from "@/client/lib/extract-zip";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import { siblingPath } from "./computer-folder-paths";
import { fileTabOf, hostPathOfItem } from "./finder-actions";
import { nameOf } from "./host-path";

/** One zip being extracted, as main tells every window of it. */
type Extraction =
  RPCOutput["files"]["live"]["extractions"] extends AsyncIterable<
    (infer Each)[]
  >
    ? Each
    : never;

/** How long an extraction runs before its row shows a ring, so a small zip that is done at once shows none. */
const RING_AFTER_MS = 300;

/** Metadata a row standing in for an extraction carries, so opening it does nothing until it is real. */
const EXTRACTING = "extracting";

/** Whether a row stands for something a zip is still extracting into. */
export function isExtractingItem(item: FileSystemItem | undefined) {
  return item?.metadata?.[EXTRACTING] === "1";
}

/**
 * Zips extracted from the folder on screen, as the Finder extracts one on a
 * double-click: the row of what it will make appears at once beside the zip,
 * selected, with a ring on its glyph once it has run a moment, and Escape
 * stops it. When it is done the real row takes its place, still selected.
 * A password-protected zip opens where any file would, in its viewer, which
 * says why it cannot be extracted.
 */
export function useZipExtractions({
  focusBrowser,
  items,
  onOpenFile,
  reread,
  selectedPath,
  setSelectedPath,
}: {
  focusBrowser: () => void;
  items: readonly FileSystemItem[];
  onOpenFile: (file: FileTab) => void;
  reread: () => void;
  selectedPath: null | string;
  setSelectedPath: (next: null | string) => void;
}) {
  const isActiveTab = useIsActiveTab();
  const latestSelected = useLatest(selectedPath);
  const { data: extractions = [] } = useQuery(
    rpcClient.files.live.extractions.experimental_liveOptions(),
  );
  // Kept current while a ring is still to come, so its row gains one on time.
  const [now, setNow] = useState(() => Date.now());
  const nextRingAt = Math.min(
    ...extractions
      .map((each) => each.startedAt + RING_AFTER_MS)
      .filter((at) => at > now),
  );
  useEffect(() => {
    if (!Number.isFinite(nextRingAt)) {
      return;
    }
    const timer = setTimeout(
      () => {
        setNow(Date.now());
      },
      Math.max(0, nextRingAt - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [nextRingAt]);

  const rowOf = (extraction: Extraction): FileSystemItem | undefined => {
    const zip = items.find(
      (item) => hostPathOfItem(item) === extraction.archive,
    );
    if (!zip) {
      return undefined;
    }
    const name = nameOf(extraction.destination);
    const progress =
      now - extraction.startedAt >= RING_AFTER_MS
        ? extraction.total === 0
          ? 0
          : extraction.written / extraction.total
        : undefined;
    const common = {
      metadata: { [EXTRACTING]: "1", hostPath: extraction.destination },
      name,
      ...(progress === undefined ? {} : { progress }),
    };
    return extraction.isFolder
      ? { ...common, kind: "folder", path: `${siblingPath(zip.path, name)}/` }
      : { ...common, kind: "file", path: siblingPath(zip.path, name) };
  };
  const listed = new Set(items.map((item) => item.path));
  const extractingRows = extractions.flatMap((extraction) => {
    const row = rowOf(extraction);
    return row && !listed.has(row.path) ? [row] : [];
  });

  const extract = async (file: FileSystemFileItem) => {
    const tab = fileTabOf(file);
    if (!tab) {
      return;
    }
    // The row of what it will make is selected as it starts, as the Finder
    // selects it.
    let expected: string | undefined;
    const made = await extractZip(tab.hostPath, {
      onStart: ({ destination, isFolder }) => {
        const at = siblingPath(file.path, nameOf(destination));
        expected = isFolder ? `${at}/` : at;
        setSelectedPath(expected);
        focusBrowser();
      },
    });
    if (made === "encrypted") {
      onOpenFile(tab);
      return;
    }
    if (!made) {
      // Canceled or failed: the zip is selected again in place of the row
      // that stood for what it would make.
      if (
        made === undefined &&
        expected !== undefined &&
        latestSelected.current === expected
      ) {
        setSelectedPath(file.path);
      }
      return;
    }
    reread();
    // What was made is left selected, as the Finder leaves it, unless the
    // person has picked something else meanwhile.
    const at = siblingPath(file.path, nameOf(made.path));
    const selected = latestSelected.current;
    if (
      selected === null ||
      selected === file.path ||
      selected === at ||
      selected === `${at}/`
    ) {
      setSelectedPath(made.isFolder ? `${at}/` : at);
      focusBrowser();
    }
  };

  // Escape stops the extraction whose row is selected, as long as nothing
  // else on the page took the key first.
  const selectedExtraction = extractions.find(
    (extraction) => rowOf(extraction)?.path === selectedPath,
  );
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      !selectedExtraction
    ) {
      return;
    }
    event.preventDefault();
    rpcClient.files.cancelExtract
      .call({ path: selectedExtraction.archive })
      .catch((error: unknown) => {
        toast.error("Couldn’t stop extracting", { cause: error });
      });
  });
  useEffect(() => {
    if (!isActiveTab || !selectedExtraction) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      onEscape(event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isActiveTab, selectedExtraction]);

  return { extract, extractingRows };
}
