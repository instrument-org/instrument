import { printPage } from "@/electron-main/lib/print-file";
import { publisher } from "@/electron-main/rpc/publisher";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { ShareMenu, webContents, type WebContents } from "electron";

import { guests, isTabGuest } from "./guest-registry";
import { savePageWithDialog } from "./save-page";
import { isHttpUrl } from "./window-open-policy";

/**
 * A browser guest by its contents id. Only a tab's guest is saved or printed;
 * any other contents is refused, so a window cannot be through this.
 */
function guestOf(webContentsId: number): null | WebContents {
  const guest = webContents.fromId(webContentsId);
  return guest && !guest.isDestroyed() && isTabGuest(guests.get(guest.id))
    ? guest
    : null;
}

/**
 * The page's address in the system's share menu, where the pointer is.
 * macOS only: the menu is AppKit's, and elsewhere the answer is false.
 */
export function sharePage({
  callerId,
  url,
}: {
  callerId: number;
  url: string;
}): boolean {
  if (process.platform !== "darwin") {
    return false;
  }
  const window = getCallingWindow(callerId);
  new ShareMenu({ urls: [url] }).popup(window ? { window } : {});
  return true;
}

/**
 * A web page's source in a tab after the page's, as the page's own menu
 * opens it; nothing for any other page, as a typed `view-source:` address
 * is only a web page's (`typedAddress`).
 */
export function viewPageSource(webContentsId: number) {
  const guest = guestOf(webContentsId);
  const entry = guest ? guests.entryOf(guest.id) : undefined;
  const url = guest?.getURL() ?? "";
  if (entry && isHttpUrl(url)) {
    publisher.publish("browser.open-in-new-tab", {
      background: false,
      targetId: entry.targetId,
      url: `view-source:${url}`,
    });
  }
}

/** Asks where to save the page, and in which format, and saves it there. */
export async function savePageAs({
  callerId,
  webContentsId,
}: {
  callerId: number;
  webContentsId: number;
}) {
  const guest = guestOf(webContentsId);
  if (!guest) {
    return;
  }
  await savePageWithDialog(guest, getCallingWindow(callerId));
}

/** The system's print dialog for a page; "canceled" when the person closes it. */
export async function printPageById(webContentsId: number) {
  const guest = guestOf(webContentsId);
  return guest ? printPage(guest) : "canceled";
}
