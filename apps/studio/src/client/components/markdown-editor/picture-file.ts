import { SPINNER_DELAY_MS } from "@/client/components/file-loading";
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
 * function is called. While it hasn't loaded, `onAbsence` hears why the file
 * isn't here (`fileAbsenceAt`) and the service it is on its way from, and
 * again as that changes while it is on its way, which is asked after every
 * few seconds; it hears nothing once the file is here and once the picture
 * loads. A file only in the cloud has its load held until it is here, so a
 * load that takes longer than a moment is asked about as a failed one is;
 * the held one draws it, and one that failed is loaded again. Stopping gives
 * up a load still under way.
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
  let hasFailed = false;
  const lookAgain = () => {
    clearTimeout(recheck);
    if (!hasFailed && img.complete) {
      return;
    }
    void fileAbsenceAt(getComputerFileAddress(hostPath), controller.signal)
      .then((found) => {
        // Loaded while it was asked after, so the answer is out of date.
        if (controller.signal.aborted || (!hasFailed && img.complete)) {
          return;
        }
        if (!hasFailed && found === undefined) {
          onAbsence(undefined);
          return;
        }
        if (found === undefined && waitingSince !== undefined) {
          // Landed: loaded afresh, since the window keeps the failed load.
          waitingSince = undefined;
          load(getComputerFileUrl({ hostPath, version: Date.now() }));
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
  const lookIfSlow = () => {
    hasFailed = false;
    clearTimeout(recheck);
    recheck = setTimeout(lookAgain, SPINNER_DELAY_MS);
  };
  const load = (url: string) => {
    img.src = url;
    lookIfSlow();
  };
  lookIfSlow();
  img.addEventListener(
    "error",
    () => {
      hasFailed = true;
      lookAgain();
    },
    { signal: controller.signal },
  );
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
          load(url);
        }
      }
    } catch {
      // Stopped, or not watchable: the picture stays as it loaded.
    }
  })();
  return () => {
    clearTimeout(recheck);
    controller.abort();
    // An image taken out of the page still loads its address.
    if (!img.complete) {
      img.removeAttribute("src");
    }
  };
}
