import { PAGE_SCRIPT_OPEN_CHANNEL } from "@/shared/browser-guest-channels";
import { type WebContents } from "electron";

/**
 * Follows the page's calls to `window.open`, as its preload tells of them
 * (`browser-guest/script-opens.ts`). `wasAsked` is whether the open main is
 * asked about is a call's, true once per call. `onReused` hears the name of a
 * tab a call found already open, which main is not asked about.
 */
export function followScriptOpens(
  page: Pick<WebContents, "ipc">,
  onReused: (name: string) => void,
): { wasAsked: () => boolean } {
  let isOpening = false;
  page.ipc.on(
    PAGE_SCRIPT_OPEN_CHANNEL,
    (event, step: unknown, reused: unknown) => {
      event.returnValue = null;
      const wasOpening = isOpening;
      isOpening = step === "start";
      if (step === "end" && wasOpening && typeof reused === "string") {
        onReused(reused);
      }
    },
  );
  return {
    wasAsked: () => {
      const wasOpening = isOpening;
      isOpening = false;
      return wasOpening;
    },
  };
}
