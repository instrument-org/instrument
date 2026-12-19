import {
  getComputerFileUrl,
  hostPathOfComputerFileUrl,
} from "@/client/lib/computer-file-url";
import { rpcClient } from "@/client/rpc/client";

// A picture on this computer that the editor shows, Markdown's or an <img>
// in raw HTML: watched while shown and loaded at each version of its file, so
// one written after the file linked it, or written over since, shows as it is
// now. Without the version the window would reuse the bytes it first loaded
// at that address.

/**
 * The file on this computer a picture's address names, or nothing for any
 * other address. A query is a web image fetched on its file's own address,
 * not a file of its own.
 */
export function pictureFileOf(src: string): string | undefined {
  return src.includes("?") ? undefined : hostPathOfComputerFileUrl(src);
}

/** Loads `img` at each version of the file at `hostPath` until the returned function is called. */
export function followPictureFile(
  img: HTMLImageElement,
  hostPath: string,
): () => void {
  const controller = new AbortController();
  void (async () => {
    try {
      const events = await rpcClient.files.live.info.call(
        { path: hostPath },
        { signal: controller.signal },
      );
      for await (const info of events) {
        const url =
          info === null
            ? undefined
            : getComputerFileUrl({ hostPath, version: info.modifiedAt });
        if (url !== undefined && img.getAttribute("src") !== url) {
          img.src = url;
        }
      }
    } catch {
      // Stopped, or not watchable: the picture stays as it loaded.
    }
  })();
  return () => {
    controller.abort();
  };
}
