/**
 * The files open in this window with edits their person has not saved, by
 * path, each by the way to read the file as it is on screen, for what a menu
 * does with an open file (printing it, saving a copy).
 */
const readers = new Map<
  string,
  () => Promise<null | Uint8Array<ArrayBuffer>>
>();

/** The file as it is on screen, or null where that is the file on disk. */
export async function unsavedCopyOf(hostPath: string) {
  return (await readers.get(hostPath)?.()) ?? null;
}

/** Makes an editor's unsaved copy reachable by path; returns the way to withdraw it. */
export function registerUnsavedCopy(
  hostPath: string,
  read: () => Promise<null | Uint8Array<ArrayBuffer>>,
) {
  readers.set(hostPath, read);
  return () => {
    if (readers.get(hostPath) === read) {
      readers.delete(hostPath);
    }
  };
}
