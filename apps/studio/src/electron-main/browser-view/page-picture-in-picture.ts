import { PAGE_PICTURE_IN_PICTURE_CHANNEL } from "@/shared/page-editor-channels";
import { ipcMain } from "electron";

import { guests } from "./guest-registry";
import { log } from "./log";
import { pageMediaChanged } from "./page-media";

/**
 * Takes what a guest's preload says of its page's floating video: main keeps
 * such a page from sleeping, being discarded, or being closed for its sound
 * after its tab steps away, as Chromium keeps a tab showing one.
 */
export function listenForPictureInPicture() {
  ipcMain.on(PAGE_PICTURE_IN_PICTURE_CHANNEL, (event, floating: unknown) => {
    const contents = event.sender;
    const record = guests.get(contents.id);
    const isFloating = floating === true;
    if (
      !record ||
      record.pictureInPicture === isFloating ||
      event.senderFrame?.frameTreeNodeId !== contents.mainFrame.frameTreeNodeId
    ) {
      return;
    }
    record.pictureInPicture = isFloating;
    log.info(
      `page picture-in-picture guest=${record.id} ${isFloating ? "on" : "off"}`,
    );
    pageMediaChanged();
  });
}
