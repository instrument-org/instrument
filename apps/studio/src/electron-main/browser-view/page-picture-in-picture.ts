import {
  PAGE_PICTURE_IN_PICTURE_ASK_CHANNEL,
  PAGE_PICTURE_IN_PICTURE_CHANNEL,
} from "@/shared/page-editor-channels";
import { ipcMain } from "electron";

import { personJustUsedTab } from "./external-app-links";
import { type GuestRecord, guests } from "./guest-registry";
import { log } from "./log";
import { pageMediaChanged } from "./page-media";

/**
 * Whether a page may float a video in its own window, over the person's
 * other apps: only one a person clicked, tapped or typed in within the last
 * few seconds, as full screen asks (`mayEnterFullScreen`). Chromium's own
 * user-gesture check counts an agent's CDP click as a gesture; the guest's
 * record of input leaves it out. A page already floating one may move the
 * window to another of its videos.
 */
export function mayFloatVideo(
  record:
    | Pick<GuestRecord, "pictureInPicture" | "role" | "userInputAt">
    | undefined,
  now = Date.now(),
): boolean {
  return (record?.pictureInPicture ?? false) || personJustUsedTab(record, now);
}

/**
 * Takes what a guest's preload says of its page's floating video: main keeps
 * such a page from sleeping, being discarded, or being closed for its sound
 * after its tab steps away, as Chromium keeps a tab showing one. And answers
 * the preload's ask before a video floats (`mayFloatVideo`).
 */
export function listenForPictureInPicture() {
  ipcMain.on(PAGE_PICTURE_IN_PICTURE_ASK_CHANNEL, (event) => {
    const record = guests.get(event.sender.id);
    const allowed = mayFloatVideo(record);
    if (!allowed) {
      log.info(
        `page picture-in-picture guest=${record?.id ?? "unknown"} refused: no person input`,
      );
    }
    event.returnValue = allowed;
  });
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
