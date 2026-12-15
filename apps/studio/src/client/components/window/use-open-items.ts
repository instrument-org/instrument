import { type FileTab } from "@/client/atoms/window";
import {
  type FileSystemFileItem,
  type FileSystemItem,
} from "@/client/components/extend/file-system-types";
import { isZipName, zipOpensInPlace } from "@/client/lib/extract-zip";
import { opensInSystemApp } from "@/client/lib/get-file-type";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { useMutation } from "@tanstack/react-query";

import { openInNewWindow } from "./app-tabs";
import { useWindow } from "./context";
import { fileTabOf, hostPathOfItem } from "./finder-actions";
import { useGroupTab } from "./group-tab";

/**
 * Opening what the Computer page lists: a file where it opens, and several at
 * once in tabs or a window of their own.
 */
export function useOpenItems({
  extractZip,
  onOpenFile,
  packagePaths,
}: {
  /** Extracts a zip beside itself, which opening one does where the system's file manager does that. */
  extractZip: (file: FileSystemFileItem) => void;
  onOpenFile: (file: FileTab) => void;
  packagePaths: ReadonlySet<string>;
}) {
  const { openScreen } = useWindow();
  const groupTab = useGroupTab();
  // A type with no viewer here goes to the app the computer would use, the way
  // a double-click in the system's file manager does: a disk image mounts and
  // shows its window. Where that fails, the tab's card says why and offers
  // what is left.
  //
  // An app is launched too. `opensInSystemApp` holds back what runs the moment
  // it opens, since nothing about such a file says it is a program; an app the
  // Finder lists as one is drawn with its own icon and called an Application,
  // so opening it is asking to run it.
  const handOff = useMutation(rpcClient.utils.openPath.mutationOptions());
  const isApp = (tab: { hostPath: string; name: string }) =>
    /\.app$/i.test(tab.name) && packagePaths.has(tab.hostPath);
  const opensOutside = (tab: { hostPath: string; name: string }) =>
    opensInSystemApp(tab.name) || isApp(tab);
  const extracts = (tab: { name: string }) =>
    isZipName(tab.name) && !zipOpensInPlace();
  const openFile = (file: FileSystemFileItem) => {
    const tab = fileTabOf(file);
    if (!tab) {
      return;
    }
    if (extracts(tab)) {
      extractZip(file);
      return;
    }
    if (opensOutside(tab)) {
      handOff.mutate(
        { filepath: tab.hostPath },
        {
          onError: () => {
            onOpenFile(tab);
          },
        },
      );
      return;
    }
    onOpenFile(tab);
  };
  // Several opened at once cannot all stand in this tab, so each comes up in
  // a tab of its own: the first in front when they were opened, every one
  // behind this when they were opened in new tabs.
  const openInTabs = (
    picked: FileSystemItem[],
    { behind }: { behind: boolean },
  ) => {
    let isFirst = true;
    for (const item of picked) {
      const itemPath = hostPathOfItem(item);
      if (!itemPath) {
        continue;
      }
      openScreen(
        item.kind === "folder" ? folderHref(itemPath) : fileHref(itemPath),
        { gesture: behind || !isFirst ? "background" : "newTab" },
      );
      isFirst = false;
    }
  };
  // Opening in a window of their own: each a tab there, the first up.
  const openInWindow = (picked: FileSystemItem[]) => {
    const hrefs = picked.flatMap((item) => {
      const itemPath = hostPathOfItem(item);
      if (!itemPath) {
        return [];
      }
      return [
        item.kind === "folder" ? folderHref(itemPath) : fileHref(itemPath),
      ];
    });
    if (hrefs.length > 0) {
      void openInNewWindow(...hrefs);
    }
  };
  // Opening several, as a double-click or ⌘O on a selection does: each file
  // goes where opening it alone would, and the rest come up in tabs. In a
  // group, the files open across from this tab, as one does, the first in
  // front and the rest behind it; what else there is opens in tabs behind.
  const openSeveral = (picked: FileSystemItem[]) => {
    const inTabs = picked.filter((item) => {
      const tab = item.kind === "file" ? fileTabOf(item) : undefined;
      if (item.kind === "file" && tab && (opensOutside(tab) || extracts(tab))) {
        openFile(item);
        return false;
      }
      return true;
    });
    if (!groupTab) {
      openInTabs(inTabs, { behind: false });
      return;
    }
    const [first, ...rest] = inTabs.flatMap((item) => {
      const tab = item.kind === "file" ? fileTabOf(item) : undefined;
      return tab ? [tab.hostPath] : [];
    });
    if (first !== undefined) {
      const from = { kind: "besideTab", tab: groupTab.id } as const;
      openScreen(fileHref(first), { from });
      // Each behind goes right after the one up across, so the last goes
      // first to leave them in the order picked.
      for (const behind of rest.toReversed()) {
        openScreen(fileHref(behind), { from, gesture: "background" });
      }
    }
    openInTabs(
      inTabs.filter((item) => item.kind !== "file"),
      { behind: first !== undefined },
    );
  };
  return {
    handOff,
    isApp,
    openFile,
    openInTabs,
    openInWindow,
    openSeveral,
    opensOutside,
  };
}
