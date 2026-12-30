import {
  hostPathWithin,
  namesStream,
  openedHostPath,
} from "@instrument-org/workspace/host-path";
import { type PageFiles } from "@instrument-org/workspace/workspace-host-protocol";
import { type Session, type WebContents } from "electron";
import { fileURLToPath } from "node:url";

/**
 * What the pages the agent's `printers` commands print may load: files on
 * this computer the chat may read, `data:` and `blob:` addresses, and nothing
 * from the network. The windows share a session, so each request is judged by
 * the window that made it.
 */

/** Each print window's files and those it was refused, by its contents' id. */
const pages = new Map<number, { files: PageFiles; leftOut: Set<string> }>();

/** Holds every print window of `printing` to the files its page may load. */
export function confinePrintPages(printing: Session): void {
  printing.webRequest.onBeforeRequest((details, callback) => {
    if (!details.url.startsWith("file:")) {
      callback({ cancel: !/^(?:data|blob):/.test(details.url) });
      return;
    }
    // The page itself: main names it, and a page's own navigations are
    // prevented.
    if (details.resourceType === "mainFrame") {
      callback({});
      return;
    }
    const page =
      details.webContentsId === undefined
        ? undefined
        : pages.get(details.webContentsId);
    const asked = pathOfUrl(details.url);
    const allowed =
      page !== undefined && asked !== undefined && mayLoad(page.files, asked);
    if (!allowed) {
      page?.leftOut.add(asked ?? details.url);
    }
    callback({ cancel: !allowed });
  });
}

/**
 * Sets what the page in `contents` may load, before it loads, until the
 * window is gone. Answers the files it was refused so far.
 */
export function setPrintPageFiles(
  contents: WebContents,
  files: PageFiles,
): () => string[] {
  const { id } = contents;
  const leftOut = new Set<string>();
  pages.set(id, { files, leftOut });
  contents.on("destroyed", () => {
    pages.delete(id);
  });
  return () => [...leftOut];
}

/** The path a `file:` address names; nothing for one that names no path here. */
function pathOfUrl(url: string): string | undefined {
  try {
    return fileURLToPath(url);
  } catch {
    return undefined;
  }
}

function mayLoad(files: PageFiles, asked: string): boolean {
  if (namesStream(asked)) {
    return false;
  }
  // Looking at a file on a share signs in to its computer, so one is looked
  // at only where its name is already in a folder the page may read.
  if (/^[\\/]{2}/.test(asked) && !isReadable(files, asked)) {
    return false;
  }
  return isReadable(files, openedHostPath(asked));
}

/** Whether the deepest folder of `files` holding a path is one it may read. */
function isReadable(files: PageFiles, hostPath: string): boolean {
  const deepest = (folders: readonly string[]) =>
    folders.reduce(
      (length, folder) =>
        folder.length > length && hostPathWithin(folder, hostPath) !== null
          ? folder.length
          : length,
      0,
    );
  return deepest(files.mayRead) > deepest(files.mayNotRead);
}
