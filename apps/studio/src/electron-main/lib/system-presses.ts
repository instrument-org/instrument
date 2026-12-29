import { BrowserWindow } from "electron";

import { isAppWindow } from "@/electron-main/windows/app-window";
import { publisher } from "@/electron-main/rpc/publisher";

import { watchPresses } from "./mac-native";

/**
 * Tells each app window about the presses macOS gave it, so the window can
 * say which of them it never heard (`client/lib/missed-presses.ts`). A press
 * that only brought the window forward (`macSetWakeOnlyAreas`) is left out.
 * macOS only.
 */
export function startSystemPresses() {
  watchPresses(({ isWakeOnly, windowNumber, ...press }) => {
    if (isWakeOnly) {
      return;
    }
    const window = BrowserWindow.getAllWindows().find(
      (each) =>
        !each.isDestroyed() &&
        Number(each.getMediaSourceId().split(":")[1]) === windowNumber,
    );
    if (window && isAppWindow(window)) {
      publisher.publish("window.system-press", {
        press,
        webContentsId: window.webContents.id,
      });
    }
  });
}
