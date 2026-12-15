import { rpcClient } from "@/client/rpc/client";
import { extensionOf } from "@/shared/rendered-kinds";
import { viewerIconUrl } from "@/shared/viewers";
import { atom, useAtomValue } from "jotai";

const POLL_MS = 3000;

/**
 * The icon each extension's files wear where a turned-on viewer that opens
 * them names one (`shared/viewers.ts`), by extension. Read while anything
 * draws a file's icon, and again every few seconds, so a viewer turned on,
 * off or given a new icon shows on every file.
 */
const viewerIconsAtom = atom<Partial<Record<string, string>>>({});

viewerIconsAtom.onMount = (setAtom) => {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    try {
      const icons: Partial<Record<string, string>> = {};
      const opened = new Set<string>();
      // The first turned on, by id, opens a type; its icon or none is the type's.
      for (const viewer of await rpcClient.viewers.list.call()) {
        if (!viewer.enabled) {
          continue;
        }
        for (const extension of viewer.extensions) {
          if (opened.has(extension)) {
            continue;
          }
          opened.add(extension);
          if (viewer.iconVersion !== undefined) {
            icons[extension] = viewerIconUrl({
              id: viewer.id,
              version: viewer.iconVersion,
            });
          }
        }
      }
      if (!stopped) {
        setAtom((current) =>
          JSON.stringify(current) === JSON.stringify(icons) ? current : icons,
        );
      }
    } catch {
      // The next read tries again.
    }
    if (!stopped) {
      timer = setTimeout(() => void read(), POLL_MS);
    }
  };
  void read();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};

/** The icon a turned-on viewer gives files of this name's type, or undefined where none does. */
export function useViewerIcon(fileName: string): string | undefined {
  const extension = extensionOf(fileName);
  const icons = useAtomValue(viewerIconsAtom);
  return extension === "" ? undefined : icons[extension];
}
