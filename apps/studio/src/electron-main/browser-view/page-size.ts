import {
  PAGE_SIZE_ASK_CHANNEL,
  PAGE_SIZE_CHANNEL,
} from "@/shared/browser-guest-channels";
import { ipcMain, type WebContents } from "electron";

/** The last size each guest's page told, as width and height. */
const pageSizes = new WeakMap<WebContents, [number, number]>();

/**
 * Passes a page's size from its main frame to the other frames in it, which
 * report it as their window's (`browser-guest/outer-size.ts`), and answers a
 * frame that asks before it has heard.
 */
export function listenForPageSize() {
  ipcMain.on(PAGE_SIZE_CHANNEL, (event, width: unknown, height: unknown) => {
    const main = event.sender.mainFrame;
    if (
      event.senderFrame?.frameTreeNodeId !== main.frameTreeNodeId ||
      typeof width !== "number" ||
      typeof height !== "number"
    ) {
      return;
    }
    pageSizes.set(event.sender, [width, height]);
    for (const frame of main.framesInSubtree) {
      if (frame.frameTreeNodeId !== main.frameTreeNodeId && !frame.detached) {
        frame.send(PAGE_SIZE_CHANNEL, width, height);
      }
    }
  });
  ipcMain.on(PAGE_SIZE_ASK_CHANNEL, (event) => {
    event.returnValue = pageSizes.get(event.sender) ?? null;
  });
}
