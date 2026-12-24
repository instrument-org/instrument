import { useViewerList } from "@/client/hooks/use-viewers";
import { extensionOf } from "@/shared/rendered-kinds";
import { shownViewer, viewerIconUrl } from "@/shared/viewers";

/**
 * The icon files of this name's type wear: the one the viewer they are
 * shown with names (`shared/viewers.ts`), or undefined where it names none
 * or none shows them.
 */
export function useViewerIcon(fileName: string): string | undefined {
  const list = useViewerList();
  const extension = extensionOf(fileName);
  const viewer =
    list && shownViewer(list.viewers, extension, list.choices[extension]);
  return viewer?.iconVersion === undefined
    ? undefined
    : viewerIconUrl({ id: viewer.id, version: viewer.iconVersion });
}
