import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useState,
} from "react";

import { FileLoading } from "@/client/components/file-loading";

import { ICloudFileWait } from "./not-found";

/**
 * How long a download shows only a spinner before it says what it is and how
 * far it has got, so one over in a second or so doesn't bring in words and a
 * bar to take them straight out again.
 */
export const DOWNLOAD_WORDS_AFTER_MS = 1000;

/**
 * A file's viewer, under what the file says while it is on its way from a
 * cloud service (`wait`). The wait stays up once the file is here until the
 * viewer has it to show, so it gives way to the file itself rather than to an
 * empty pane and then the file. A download is a plain spinner at first
 * (`DOWNLOAD_WORDS_AFTER_MS`), and stays one if it ends as one. Fills the positioned element around it.
 */
export function ArrivingFile({
  children,
  wait,
}: {
  children: ReactNode;
  /** What the file's wait shows, while it has one: `children` then draws nothing. */
  wait: ComponentProps<typeof ICloudFileWait> | undefined;
}) {
  const [viewer, setViewer] = useState<HTMLDivElement | null>(null);
  // The wait on screen, kept past its end until the viewer is done loading.
  const [shown, setShown] = useState<typeof wait>();
  const isLanding = wait === undefined && shown !== undefined;
  // Only a wait that opens as a download: one already in words stays so.
  const [isBrief, setIsBrief] = useState(false);
  if (shown === undefined && wait?.stage === "downloading" && !isBrief) {
    setIsBrief(true);
  }
  if (wait !== undefined && wait !== shown) {
    setShown(wait);
  }
  const isDownloading = wait?.stage === "downloading";
  useEffect(() => {
    if (!isBrief || !isDownloading) {
      return;
    }
    const timer = setTimeout(() => {
      setIsBrief(false);
    }, DOWNLOAD_WORDS_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isBrief, isDownloading]);
  useEffect(() => {
    if (!isLanding || !viewer) {
      return;
    }
    const look = () => {
      if (!viewer.querySelector("[data-file-loading]")) {
        setShown(undefined);
      }
    };
    const observer = new MutationObserver(look);
    observer.observe(viewer, { childList: true, subtree: true });
    look();
    return () => {
      observer.disconnect();
    };
  }, [isLanding, viewer]);
  return (
    <>
      <div className="contents" ref={setViewer}>
        {children}
      </div>
      {shown && (
        <div className="absolute inset-0 bg-card" inert={isLanding}>
          {isBrief && shown.stage === "downloading" ? (
            // The viewer's own spinner, which goes on turning.
            <FileLoading />
          ) : (
            <div className="size-full animate-in duration-200 fade-in-0">
              <ICloudFileWait {...shown} key={shown.hostPath} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
