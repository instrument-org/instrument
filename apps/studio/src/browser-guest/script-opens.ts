import { PAGE_SCRIPT_OPEN_CHANNEL } from "@/shared/browser-guest-channels";
import { contextBridge, ipcRenderer } from "electron";

/**
 * Tells main as the page's script calls `window.open` and as the call
 * returns: main reads an open it is asked about in between as the script's,
 * which keeps its opener, and any other as a link's or a form's, which looks
 * the same to it. Clicks are not reported instead, since a click on a link
 * outside the document or in a closed shadow root, and a form's `submit()`,
 * reach no listener here. A blank frame a script makes runs no preload.
 */
export function reportScriptOpens() {
  const tell = (step: "end" | "start", reused?: string) => {
    // oxlint-disable-next-line no-restricted-properties -- main has to have heard before it is asked about the open, which waits on it too
    ipcRenderer.sendSync(PAGE_SCRIPT_OPEN_CHANNEL, step, reused);
  };
  try {
    contextBridge.executeInMainWorld({
      args: [tell],
      func: reportScriptOpensInPage,
    });
  } catch {
    // A page with no main world to run in has no script to open anything.
  }
}

/**
 * Runs in the page's world, so everything it uses is its own. None of the
 * page's code runs between the two words to main: a link it clicked there
 * would pass for the script's open, and a tab for one has no opener, which
 * can exit the app. So what the call is given is made text first, and what
 * it calls is taken before the page can replace it.
 */
export function reportScriptOpensInPage(
  tell: (step: "end" | "start", reused?: string) => void,
) {
  const call = Reflect.apply;
  const textOf = (given: unknown) =>
    (typeof given === "object" && given !== null) || typeof given === "function"
      ? // oxlint-disable-next-line typescript/no-base-to-string, typescript/restrict-template-expressions -- as the browser reads it
        `${given}`
      : given;
  // The page can tell it from the browser's own only by its missing name.
  // oxlint-disable-next-line no-restricted-properties -- this is the page's, wrapped and not called
  window.open = new Proxy(window.open, {
    apply(open, self, args) {
      const name = textOf(args[1]);
      const given = [textOf(args[0]), name, textOf(args[2])];
      let opened: unknown = null;
      tell("start");
      try {
        opened = call(open, self, given);
        return opened;
      } finally {
        tell("end", opened && typeof name === "string" ? name : undefined);
      }
    },
  });
}
