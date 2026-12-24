import { FileSystemFolderGlyph } from "@/client/components/extend/file-system-icons";
import { type ChatId } from "@instrument-org/workspace/client";

import { computerTabOf } from "@/shared/window/file-tabs";
import { FilePicture } from "./file-picture";
import { isInVersionsFolder, VersionTabMark } from "./file-versions";
import { useProjectsById } from "./projects-by-id";
import { type ScreenNames, screenIdentity } from "./screen-presentation";
import { useViewersById } from "./tab-title";

/**
 * A screen's small mark: a picture itself, another file's type, or the number
 * of the version of it a chat's tab has up, a folder, or the screen's own icon.
 */
export function ScreenMark({
  appsBySlug,
  chatId,
  chatTitles,
  href,
}: {
  appsBySlug: ScreenNames["appsBySlug"];
  chatId: ChatId | undefined;
  chatTitles: ScreenNames["chatTitles"];
  href: string;
}) {
  const projects = useProjectsById();
  const viewers = useViewersById();
  // The strip and the sidebar draw a file that is no picture by its name
  // alone, with the number of the version a chat's tab has up over it, and a
  // folder as a folder.
  const { icon: own, location } = screenIdentity(href, {
    appsBySlug,
    chatTitles,
    projects,
    ...(viewers ? { viewers } : {}),
  });
  if (location.kind === "file") {
    const icon = (
      <FilePicture
        className="size-3.5"
        hostPath={location.path}
        name={location.name}
      />
    );
    // A copy is over its file, or in its place for a page's file.
    const copy =
      computerTabOf(href)?.version ??
      (isInVersionsFolder(location.path) ? location.path : undefined);
    return chatId === undefined || copy === undefined ? (
      icon
    ) : (
      <VersionTabMark chatId={chatId} copy={copy} fallback={icon} />
    );
  }
  if (location.kind === "folder") {
    return <FileSystemFolderGlyph className="h-3 w-auto" />;
  }
  return own;
}
