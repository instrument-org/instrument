import { appZoomAfter, zoomAtom } from "@/client/atoms/zoom";
import { ZoomToast } from "@/client/components/zoom-controls";
import { rpcClient } from "@/client/rpc/client";
import { useSetAtom } from "jotai";
import { sleep } from "radashi";
import { type ReactNode, useEffect } from "react";

const RECONNECT_DELAY_MS = 500;

/** Applies the View menu's zoom commands until `signal` aborts, reconnecting when the stream drops. */
async function followZoomCommands(
  signal: AbortSignal,
  onCommand: (type: Parameters<typeof appZoomAfter>[0]) => void,
) {
  while (!signal.aborted) {
    try {
      const commands = await rpcClient.appCommands.events.command.call(
        undefined,
        { signal },
      );
      for await (const command of commands) {
        onCommand(command.type);
      }
    } catch {
      // Stream dropped (transport reset, hot reload); reconnect below unless
      // we're tearing down.
    }
    await sleep(RECONNECT_DELAY_MS);
  }
}

/**
 * The app window's root, and the router's outside it (a debug page in a
 * browser, a test). It takes the zoom commands the View menu publishes to
 * `zoomAtom`, which is kept state every window shares: main zooms every
 * window's page to it (`electron-main/windows/app-zoom.ts`), so nothing here
 * scales anything.
 */
export function WindowZoomRoot({ children }: { children: ReactNode }) {
  const setZoom = useSetAtom(zoomAtom);

  useEffect(() => {
    const controller = new AbortController();

    void followZoomCommands(controller.signal, (type) => {
      setZoom((z) => appZoomAfter(type, z));
    });

    return () => {
      controller.abort();
    };
  }, [setZoom]);

  return (
    <>
      <div className="relative h-screen w-screen overflow-hidden">
        {children}
      </div>
      <ZoomToast />
    </>
  );
}
