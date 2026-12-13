import { PAGE_PICTURE_IN_PICTURE_CHANNEL } from "@/shared/browser-guest-channels";
import { ipcMain } from "electron";

import { type GuestRecord, guests } from "./guest-registry";
import { log } from "./log";
import { pageMediaChanged } from "./page-media";

/** The frame of each page whose video floats, while `pictureInPicture` says one does. */
const floatingFrames = new WeakMap<GuestRecord, number>();

/**
 * Takes what a guest's preload says of a floating video in its page or a
 * frame of it: main keeps such a page from sleeping, being discarded, or
 * being closed for its sound after its tab steps away, as Chromium keeps a
 * tab showing one. One video floats at a time, so a frame's leaving counts
 * only when it is the frame that floated one.
 */
export function listenForPictureInPicture() {
  ipcMain.on(PAGE_PICTURE_IN_PICTURE_CHANNEL, (event, floating: unknown) => {
    const record = guests.get(event.sender.id);
    const frame = event.senderFrame?.frameTreeNodeId;
    if (!record || frame === undefined) {
      return;
    }
    const before = record.pictureInPicture
      ? floatingFrames.get(record)
      : undefined;
    const after =
      floating === true ? frame : before === frame ? undefined : before;
    if (after === undefined) {
      floatingFrames.delete(record);
    } else {
      floatingFrames.set(record, after);
    }
    const isFloating = after !== undefined;
    if (record.pictureInPicture === isFloating) {
      return;
    }
    record.pictureInPicture = isFloating;
    log.info(
      `page picture-in-picture guest=${record.id} ${isFloating ? "on" : "off"}`,
    );
    pageMediaChanged();
  });
}
