/**
 * Decide whether a clipboard file item should be attached on paste.
 *
 * Apps like Word/PowerPoint on macOS place both `text/plain` and an image
 * rendering of the selected text on the clipboard. When usable text is present
 * we skip image representations so pasting text never lands as a PNG, while
 * still attaching genuinely-copied files (and image-only pastes with no text).
 *
 * A file copied in the Finder, Files or the file viewer leaves its name as
 * text too, but its item is a file on disk with a path, which a rendering of
 * copied text never has, so `isOnDisk` attaches it, an image included.
 */
export const shouldAttachClipboardItem = ({
  hasText,
  isOnDisk,
  item,
}: {
  hasText: boolean;
  isOnDisk: boolean;
  item: Pick<DataTransferItem, "kind" | "type">;
}) => {
  if (item.kind !== "file") {
    return false;
  }
  if (hasText && item.type.startsWith("image/") && !isOnDisk) {
    return false;
  }
  return true;
};

/**
 * The files of a Finder-style copy a paste event left out. Electron's paste
 * carries only the first of several copied files, so the rest come from the
 * computer's own list (`files.clipboardFiles`), less those the event had.
 */
export function clipboardFilesBeyondEvent<Item extends { path: string }>(
  fromComputer: readonly Item[],
  eventPaths: readonly string[],
) {
  const had = new Set(eventPaths);
  return fromComputer.filter((file) => !had.has(file.path));
}
