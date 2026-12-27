import { captureFrame } from "@/electron-main/browser-view/capture-frame";
import { captureScale } from "@/electron-main/lib/captured-pixels";
import {
  guests,
  isTabGuest,
} from "@/electron-main/browser-view/guest-registry";
import { registrableDomainOf } from "@/electron-main/browser-view/group-sites";
import { createScopedLogger } from "@/electron-main/lib/electron-logger";
import { type Rectangle, webContents, type WebContents } from "electron";

import {
  beginPictures,
  keepPictures,
  type PictureKept,
  type PictureOf,
} from "./tab-pictures";

const log = createScopedLogger("TabPictures");

/**
 * How wide a picture of a part of the window is kept: sharp at 2x beside the
 * command menu's list of every tab group, where a group of one side is drawn
 * some 600px wide.
 */
const WIDTH = 1280;
/**
 * How tall one is kept at most, at that width: a side of a split whole. A
 * hover card, which is far shorter, shows its top.
 */
const MAX_HEIGHT = 2560;
const QUALITY = 80;
/** How long one is waited for. */
const DEADLINE_MS = 2000;

/** How wide a page's own picture is kept: sharp on a 400px transcript card at 2x. */
const PAGE_WIDTH = 800;
const PAGE_QUALITY = 72;
/** How long one is waited for; a guest that draws nothing by then gets none. */
const PAGE_DEADLINE_MS = 3000;

/** Pictures taken and not yet kept, a frame's together, the newest few, by when they were asked for. */
const unkept = new Map<number, Parameters<typeof keepPictures>[0]>();
const UNKEPT_MAX = 4;

/**
 * Pictures of parts of a window as it is drawn now, web pages included, all
 * cut from the one frame. Nothing says which frame a capture comes back
 * with, and the window may have moved on before it did, so they are kept
 * only once the window says what it shows never changed meanwhile
 * (`keepWindowPictures`). Answers what to keep them by, or nothing when no
 * frame came.
 */
export async function takeWindowPictures(
  contents: WebContents,
  asked: (Omit<PictureOf, "sites"> & {
    /** The address of every web page seen in it. */
    pages: string[];
    rect: Rectangle;
  })[],
): Promise<null | number> {
  if (asked.length === 0 || contents.isDestroyed()) {
    return null;
  }
  const begun = beginPictures(
    asked.map(({ pages, ...each }) => ({ ...each, sites: sitesOf(pages) })),
  );
  const whole = around(asked.map(({ rect }) => rect));
  const image = await frameOf("window", contents, {
    deadlineMs: DEADLINE_MS,
    rect: whole,
  });
  const at = begun[0]?.named.at;
  if (!image || at === undefined) {
    return null;
  }
  // The frame is measured in the window's points, give or take a rounding.
  const scale = image.getSize().width / whole.width;
  const taken = begun.map(({ rect, ...each }) => {
    const cut = image.crop({
      height: Math.min(
        Math.floor(rect.height * scale),
        Math.round((rect.width * scale * MAX_HEIGHT) / WIDTH),
      ),
      width: Math.floor(rect.width * scale),
      x: Math.round((rect.x - whole.x) * scale),
      y: Math.round((rect.y - whole.y) * scale),
    });
    const width = Math.min(
      WIDTH,
      Math.round(cut.getSize().width * captureScale(cut)),
    );
    return {
      ...each,
      jpeg: cut.resize({ quality: "good", width }).toJPEG(QUALITY),
    };
  });
  unkept.set(at, taken);
  for (const oldest of unkept.keys()) {
    if (unkept.size <= UNKEPT_MAX) {
      break;
    }
    unkept.delete(oldest);
  }
  return at;
}

/** Keeps the pictures taken as `id` (`keepPictures`). */
export async function keepWindowPictures(id: number): Promise<PictureKept[]> {
  const taken = unkept.get(id);
  unkept.delete(id);
  return taken ? keepPictures(taken) : [];
}

/**
 * A picture of a browser guest's page as it is drawn now, on screen or not,
 * kept under `key`. Only a tab's guest is captured; any other contents is
 * refused. The window is kept drawing while the picture is taken, so a
 * page behind another app's window or a minimized one still gives a frame.
 * Nothing when the guest is gone, drew nothing, moved to another address
 * while it was taken, or a newer picture of the same key was kept meanwhile.
 */
export async function takePagePicture({
  key,
  webContentsId,
}: {
  key: string;
  webContentsId: number;
}): Promise<null | PictureKept> {
  const guest = webContents.fromId(webContentsId);
  if (!guest || guest.isDestroyed() || !isTabGuest(guests.get(guest.id))) {
    return null;
  }
  const page = guest.getURL();
  const [begun] = beginPictures([{ key, shows: page, sites: sitesOf([page]) }]);
  const image = await frameOf(key, guest, {
    deadlineMs: PAGE_DEADLINE_MS,
    forceDraw: true,
  });
  // A page that moved meanwhile may show either address in it.
  if (!begun || !image || guest.isDestroyed() || guest.getURL() !== page) {
    return null;
  }
  const jpeg = image
    .resize({ quality: "good", width: PAGE_WIDTH })
    .toJPEG(PAGE_QUALITY);
  const [kept] = await keepPictures([{ ...begun, jpeg }]);
  return kept ?? null;
}

/** A frame with something in it, or nothing: a contents closing as it is taken refuses, and one can have drawn nothing. */
async function frameOf(
  what: string,
  contents: WebContents,
  how: Omit<Parameters<typeof captureFrame>[1], "rejectEmpty">,
) {
  try {
    return await captureFrame(contents, { ...how, rejectEmpty: true });
  } catch (error) {
    log.info(
      `page picture not taken key=${what} reason=${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

/** The sites these pages are on; a page with no host is on none. */
function sitesOf(pages: string[]): string[] {
  return pages.flatMap((page) => {
    const host = URL.parse(page)?.hostname;
    return host ? [registrableDomainOf(host)] : [];
  });
}

/** The least rectangle with all of `rects` in it. */
function around(rects: Rectangle[]): Rectangle {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    x,
    y,
  };
}
