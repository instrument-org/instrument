import { shownName } from "@instrument-org/shared";
import { useLatest } from "@/client/hooks/use-latest";
import { type FileTab } from "@/client/atoms/window";
import { isWindowHeld } from "@/client/atoms/tab-navigation-block";
import {
  type FileSystemHandle,
  type FileSystemItem,
  type FileSystemView,
} from "@/client/components/extend/file-system-types";
import { isQuickLookPress } from "@/client/components/extend/file-system-keys";
import { useIsActiveTab, useTabId } from "@/client/hooks/use-active-tab";
import { drivePage, onPageEdge, pageHasLayer } from "@/client/lib/browser-pool";
import { giveKeyboardTo } from "@/client/lib/page-keyboard";
import { afterNextPaint } from "@/client/lib/tab-view-state";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { currentOs } from "@/client/lib/utils";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";
import { pictureHoldingKeyboard } from "@/client/lib/picture-keys";
import { rpcClient } from "@/client/rpc/client";
import { useQueryClient } from "@tanstack/react-query";

import { lookTargetOf, selectedRowIn } from "./computer-page-rows";
import { useWindow } from "./context";
import { type FileInfoItem, sizeOfSeveral } from "./file-info";
import { stackOf } from "./file-stack";
import { rowPress } from "./finder-actions";
import { useGroupTab } from "./group-tab";
import { useHostedPagePreview } from "./hosted-page";
import {
  hasPreviewRoom,
  type PreviewPick,
  scrollPreviewByScreen,
  useFilesPreview,
  useWidthOf,
} from "./files-preview";
import { lookPathOf, type LookTarget } from "./look-at";
import { isPageFile } from "./look-view";

/**
 * The List's preview beside the Computer page's rows, and Quick Look over
 * them: what is selected, and the keys that drive both.
 */
export function useFolderPreview({
  browserRef,
  fileSystemRef,
  infoItems,
  isRecents,
  onOpenFile,
  onQuickLook,
  onQuickLookFollow,
  quickLookOpen,
  selectedItem,
  view,
}: {
  browserRef: RefObject<HTMLDivElement | null>;
  fileSystemRef: RefObject<FileSystemHandle | null>;
  /** Everything selected, in the order it is listed. */
  infoItems: readonly FileInfoItem[];
  isRecents: boolean;
  onOpenFile: (file: FileTab) => void;
  onQuickLook:
    | ((target: LookTarget, from?: () => Element | null) => void)
    | undefined;
  onQuickLookFollow:
    | ((target: LookTarget, from?: () => Element | null) => void)
    | undefined;
  quickLookOpen: boolean;
  selectedItem: FileSystemItem | undefined;
  view: FileSystemView;
}) {
  const { openPage } = useWindow();
  const queryClient = useQueryClient();
  const isActiveTab = useIsActiveTab();
  const groupTab = useGroupTab();
  // Space on a selected file or folder, the way the Finder shows one over
  // everything.
  const quickLookTab = selectedItem ? lookTargetOf(selectedItem) : undefined;
  const quickLookKey = quickLookTab && lookPathOf(quickLookTab);

  // The List's preview beside its rows, where the folder is wide enough for
  // both: what is selected, the way Quick Look shows it.
  const [browserBox, setBrowserBox] = useState<HTMLDivElement | null>(null);
  const folderWidth = useWidthOf(browserBox);
  const hasPreviewSpace = !isRecents && hasPreviewRoom(view, folderWidth);
  const previewPick: PreviewPick = !hasPreviewSpace
    ? { kind: "none" }
    : infoItems.length > 1
      ? {
          count: infoItems.length,
          kind: "several",
          size: sizeOfSeveral(infoItems),
          stack: stackOf(infoItems),
        }
      : quickLookTab
        ? { kind: "look", target: quickLookTab }
        : { kind: "none" };
  const appTabId = useTabId();
  const preview = useFilesPreview({
    drawnIn: { surface: `preview-${groupTab?.id ?? appTabId}` },
    isActive: isActiveTab && hasPreviewSpace,
    pick: previewPick,
  });
  const previewPage = preview.pageTarget;
  const [previewBody, setPreviewBody] = useState<HTMLDivElement | null>(null);
  // A link followed in the preview's page opens beside the folder, as a file
  // double-clicked there does, and the preview stays on the file.
  useHostedPagePreview(previewPage, preview.pageUrl, (step) => {
    if (step.kind === "site") {
      openPage(
        step.url,
        groupTab
          ? { from: { kind: "besideTab", tab: groupTab.id } }
          : { gesture: "newTab" },
      );
      return;
    }
    onOpenFile({
      hostPath: step.path,
      name: shownName(step.path),
    });
  });
  // The arrows a page in the preview had no use for walk the folder, and the
  // keyboard goes on into the page the next file shows as; an Escape it had
  // no use for hands the keyboard back to the folder.
  const latestLook = useLatest(quickLookTab);
  useEffect(() => {
    if (previewPage === undefined) {
      return;
    }
    return onPageEdge(previewPage, (edge) => {
      if (edge === "escape") {
        fileSystemRef.current?.focusSelection();
        return;
      }
      if (fileSystemRef.current?.step(edge) !== true) {
        return;
      }
      // After the step has put the keyboard on the row it landed on.
      void afterNextPaint().then(() => {
        const next = latestLook.current;
        if (next?.kind === "file" && isPageFile(next.tab.name)) {
          giveKeyboardTo(previewPage);
        }
      });
    });
  }, [fileSystemRef, latestLook, previewPage]);
  // With the keyboard in the folder, the preview is driven from here, the
  // way a remote drives a screen: Escape closes what its page has open.
  // Space is `quickLookPress`'s and the arrows are the listing's
  // (`onArrowBesideFile`). Caught on the way down, ahead of the folder's
  // own Escape.
  const previewPress = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    if (
      !(target instanceof Element) ||
      !browserRef.current?.contains(target) ||
      previewBody?.contains(target) ||
      target.closest("[data-file-system-listing]") === null ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isTypingTarget(target)
    ) {
      return;
    }
    if (
      event.key === "Escape" &&
      !event.shiftKey &&
      previewPage !== undefined &&
      pageHasLayer(previewPage)
    ) {
      event.preventDefault();
      event.stopPropagation();
      drivePage(previewPage, { type: "close-layer" });
    }
  });
  useEffect(() => {
    if (!hasPreviewSpace || !isActiveTab) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      previewPress(event);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isActiveTab, hasPreviewSpace]);
  const quickLookPress = useEffectEvent((event: KeyboardEvent) => {
    if (!quickLookTab || !onQuickLook) {
      return;
    }
    if (
      !isQuickLookPress(event, currentOs()) ||
      isTypingTarget(event.target) ||
      // A dialog over the folder keeps its own Space.
      isWindowHeld()
    ) {
      return;
    }
    // Beside the preview, Space and ⇧Space page through the file it already
    // shows, and Quick Look stays shut; its own shortcut still opens it.
    if (hasPreviewSpace && event.key === " ") {
      const { target } = event;
      if (target instanceof Node && previewBody?.contains(target)) {
        return;
      }
      event.preventDefault();
      const previewShown = preview.shown;
      if (previewShown.kind !== "look" || previewShown.target.kind !== "file") {
        return;
      }
      const by = event.shiftKey ? -1 : 1;
      if (previewPage === undefined) {
        scrollPreviewByScreen(previewBody, by);
      } else {
        drivePage(previewPage, { by, type: "scroll" });
      }
      return;
    }
    event.preventDefault();
    onQuickLook(quickLookTab, () => selectedRowIn(browserRef.current));
  });
  const hasQuickLook = quickLookKey !== undefined && onQuickLook !== undefined;
  useEffect(() => {
    // No panel to show one in, no key taken from the rest of the page, and
    // none from a tab that is not up.
    if (!hasQuickLook || !isActiveTab) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      quickLookPress(event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [hasQuickLook, isActiveTab]);

  // Quick Look stays up while the arrows walk the folder, and shows whatever
  // the selection lands on. The panel holds the keyboard, so the keys are
  // handed to the browser's selected row, which answers them as its own;
  // only the user's own presses are forwarded, not the copies.
  useEffect(() => {
    if (!quickLookOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !event.isTrusted ||
        !event.key.startsWith("Arrow") ||
        // A zoomed picture's arrows move around it, and its menu's walk the menu.
        pictureHoldingKeyboard()?.canPan()
      ) {
        return;
      }
      const row = selectedRowIn(browserRef.current);
      if (!row) {
        return;
      }
      event.preventDefault();
      row.dispatchEvent(rowPress(event));
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [browserRef, quickLookOpen]);
  const followQuickLook = useEffectEvent(() => {
    if (quickLookOpen && quickLookTab) {
      onQuickLookFollow?.(quickLookTab, () =>
        selectedRowIn(browserRef.current),
      );
    }
  });
  // The tab is rebuilt with the items on every re-read; its path is its identity.
  useEffect(() => {
    followQuickLook();
  }, [quickLookKey, quickLookOpen, onQuickLookFollow]);
  // The files either side of the one shown in the preview or Quick Look start
  // downloading where a cloud service keeps them by name only, so an arrow to
  // either shows it without waiting on the download (`cloud-download.ts` in
  // main). The listing also loads the pictures beside it.
  const downloadBeside = useEffectEvent(() => {
    const isShown = quickLookOpen || previewPick.kind === "look";
    if (!isShown || selectedItem?.kind !== "file") {
      return;
    }
    for (const row of fileSystemRef.current?.rowsBeside(selectedItem.path) ??
      []) {
      const target = lookTargetOf(row);
      if (target?.kind === "file") {
        void queryClient.prefetchQuery(
          rpcClient.files.downloadFromCloud.queryOptions({
            input: { path: target.tab.hostPath },
          }),
        );
      }
    }
  });
  useEffect(() => {
    downloadBeside();
  }, [quickLookKey, quickLookOpen, previewPick.kind]);
  return {
    folderWidth,
    hasPreviewSpace,
    preview,
    previewBody,
    previewPage,
    setBrowserBox,
    setPreviewBody,
  };
}
