import {
  getComputerFileAddress,
  getComputerFileUrl,
  hostPathOfComputerFileUrl,
} from "@/client/lib/computer-file-url";
import {
  fileAbsenceAt,
  type FileAbsence,
  ICLOUD_RECHECK_MS,
} from "@/client/hooks/use-file-presence";
import { rpcClient } from "@/client/rpc/client";
import { type NamedCloudService, SYNC_WAIT_MS } from "@/shared/icloud-file";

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

/**
 * Loads `img` at each version of the file at `hostPath` until the returned
 * function is called. When it doesn't load, `onAbsence` hears why the file
 * isn't here (`fileAbsenceAt`) and the service it is on its way from, and
 * again as that changes while it is on its way, which is asked after every
 * few seconds and loaded once it lands; it hears nothing once the picture
 * loads.
 */
export function followPictureFile(
  img: HTMLImageElement,
  hostPath: string,
  onAbsence: (
    absent: { absence: FileAbsence; service?: NamedCloudService } | undefined,
  ) => void,
): () => void {
  const controller = new AbortController();
  let recheck: ReturnType<typeof setTimeout> | undefined;
  // When the file was first found on its way, for saying it hasn't synced.
  let waitingSince: number | undefined;
  const lookAgain = () => {
    clearTimeout(recheck);
    void fileAbsenceAt(getComputerFileAddress(hostPath), controller.signal)
      .then((found) => {
        if (controller.signal.aborted) {
          return;
        }
        if (found === undefined && waitingSince !== undefined) {
          // Landed: loaded afresh, since the window keeps the failed load.
          waitingSince = undefined;
          img.src = getComputerFileUrl({ hostPath, version: Date.now() });
          return;
        }
        if (found === undefined || found.absence === "missing") {
          onAbsence({ absence: "missing" });
          return;
        }
        const { absence, service } = found;
        waitingSince ??= Date.now();
        onAbsence({
          absence:
            absence === "waiting" && Date.now() - waitingSince >= SYNC_WAIT_MS
              ? "not-synced"
              : absence,
          service,
        });
        recheck = setTimeout(lookAgain, ICLOUD_RECHECK_MS);
      })
      .catch(() => {
        // Stopped.
      });
  };
  img.addEventListener("error", lookAgain, { signal: controller.signal });
  img.addEventListener(
    "load",
    () => {
      clearTimeout(recheck);
      waitingSince = undefined;
      onAbsence(undefined);
    },
    { signal: controller.signal },
  );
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
    clearTimeout(recheck);
    controller.abort();
  };
}
