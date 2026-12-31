import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useState,
} from "react";

import { ICloudFileWait } from "./not-found";

/**
 * A file's viewer, under what the file says while it is on its way from a
 * cloud service (`wait`). The wait stays up once the file is here until the
 * viewer has it to show, so it gives way to the file itself rather than to an
 * empty pane and then the file. Fills the positioned element around it.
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
  const [shown, setShown] = useState(wait);
  if (wait !== undefined && wait !== shown) {
    setShown(wait);
  }
  const isLanding = wait === undefined && shown !== undefined;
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
        <div
          className="absolute inset-0 animate-in bg-background duration-200 fade-in-0"
          inert={isLanding}
        >
          <ICloudFileWait {...shown} key={shown.hostPath} />
        </div>
      )}
    </>
  );
}
