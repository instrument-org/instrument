import { type PageMedia } from "@/shared/browser";
import { publisher } from "@/electron-main/rpc/publisher";
import { type GuestRecord, guests } from "./guest-registry";

/**
 * How long a tab's speaker stays after its page goes quiet, as Chromium's
 * does (`kRecentlyAudibleTimeout`), so a gap between tracks does not blink it.
 */
export const SOUND_MARK_LINGER_MS = 2000;

/** The contents shown as making sound, by id, each with the timer that ends its linger once it went quiet. */
const sounding = new Map<number, null | ReturnType<typeof setTimeout>>();

let told = "";

/** Tells the windows the list changed, when it did. Cheap to call on any event that might change it. */
export function pageMediaChanged() {
  const now = JSON.stringify(listPageMedia());
  if (now !== told) {
    told = now;
    publisher.publish("browser.media-changed", null);
  }
}

/** Every tab's page that plays sound or floats a video. */
export function listPageMedia(): PageMedia[] {
  return [...guests.records()].flatMap((record) => {
    const targetId = record.entry?.targetId;
    if (!targetId || record.entry?.spare || record.contents.isDestroyed()) {
      return [];
    }
    const sound = soundOf(record);
    if (!sound && !record.pictureInPicture) {
      return [];
    }
    return [{ pictureInPicture: record.pictureInPicture, sound, targetId }];
  });
}

/** Whether a contents is shown as making sound: it does, or stopped less than `SOUND_MARK_LINGER_MS` ago. */
export function isSoundMarked(id: number) {
  return sounding.has(id);
}

function soundOf(record: GuestRecord): PageMedia["sound"] {
  if (!sounding.has(record.id)) {
    return null;
  }
  return record.contents.isAudioMuted() ? "muted" : "playing";
}

/**
 * Follows one contents' sound and documents: shown from the moment it makes
 * sound until `SOUND_MARK_LINGER_MS` after it stops, and gone with it.
 */
export function watchPageMedia(record: GuestRecord) {
  const { contents, id } = record;
  contents.on("audio-state-changed", ({ audible }) => {
    const linger = sounding.get(id);
    if (linger) {
      clearTimeout(linger);
    }
    if (audible) {
      sounding.set(id, null);
    } else if (sounding.has(id)) {
      sounding.set(
        id,
        setTimeout(() => {
          sounding.delete(id);
          pageMediaChanged();
        }, SOUND_MARK_LINGER_MS),
      );
    }
    pageMediaChanged();
  });
  // A new document has no floating video, which the registry forgets as it commits.
  contents.on("did-navigate", () => {
    pageMediaChanged();
  });
  contents.once("destroyed", () => {
    const linger = sounding.get(id);
    if (linger) {
      clearTimeout(linger);
    }
    sounding.delete(id);
    pageMediaChanged();
  });
}
