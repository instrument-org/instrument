import { publisher } from "@/electron-main/rpc/publisher";
import { type GuestScreenShare } from "@/shared/browser";
import {
  type DesktopCapturerSource,
  desktopCapturer,
  type Session,
  type Video,
  type WebContents,
  webContents as allWebContents,
} from "electron";

import { guests } from "./guest-registry";
import { createGuestRequests } from "./guest-security";
import { log } from "./log";

/**
 * The screen and window picks tabs' pages are waiting on, answered with the
 * id of the source picked. Only where the system has no picker of its own.
 */
export const screenShares = createGuestRequests<
  Omit<GuestScreenShare, "id">,
  string
>(() => {
  publisher.publish("browser.screen-shares-changed", null);
});

/**
 * Lets a page share a screen or window once the session's permission handler
 * let it ask (`mayAskToShareScreen`). On macOS 15 and later the system's own
 * picker asks and Electron never calls the handler. Elsewhere the handler
 * lists the screens and windows and the tab asks which (`screenShares`); on
 * Linux under PipeWire the system's portal already asked, and hands back the
 * one source picked.
 */
export function shareScreensFrom(guestSession: Session) {
  guestSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      const contents = request.frame
        ? allWebContents.fromFrame(request.frame)
        : undefined;
      const targetId = contents
        ? guests.get(contents.id)?.entry?.targetId
        : undefined;
      if (!contents || !targetId) {
        callback(null);
        return;
      }
      const site = URL.parse(request.securityOrigin)?.host ?? "";
      pickSource(contents.id, { site, targetId }).then(
        (source) => {
          log.info(
            `screen share ${source ? kindOf(source.id) : "canceled"} guest=${contents.id}`,
          );
          callback(source ? { video: source } : null);
        },
        (error: unknown) => {
          log.warn(`screen share failed guest=${contents.id}`, error);
          callback(null);
        },
      );
    },
    { useSystemPicker: true },
  );
}

async function pickSource(
  guestId: number,
  asking: Pick<GuestScreenShare, "site" | "targetId">,
): Promise<Video | null> {
  const sources = await desktopCapturer.getSources({
    thumbnailSize: { height: 180, width: 320 },
    types: ["screen", "window"],
  });
  if (process.platform === "linux" && sources.length === 1) {
    return videoOf(sources[0]);
  }
  if (sources.length === 0) {
    return null;
  }
  return new Promise((resolve) => {
    screenShares.add(
      guestId,
      { ...asking, sources: sources.map(sourceChoiceOf) },
      (id) => {
        resolve(videoOf(sources.find((source) => source.id === id)));
      },
    );
  });
}

function videoOf(source: DesktopCapturerSource | undefined): Video | null {
  return source ? { id: source.id, name: source.name } : null;
}

/** A desktop source's kind, which Chromium writes at the start of its id (`screen:1:0`, `window:42:0`). */
function kindOf(id: string): GuestScreenShare["sources"][number]["kind"] {
  return id.startsWith("screen:") ? "screen" : "window";
}

/** What the picker shows of a screen or window. */
function sourceChoiceOf(
  source: Pick<DesktopCapturerSource, "id" | "name" | "thumbnail">,
): GuestScreenShare["sources"][number] {
  return {
    id: source.id,
    kind: kindOf(source.id),
    name: source.name,
    thumbnail: source.thumbnail.isEmpty() ? "" : source.thumbnail.toDataURL(),
  };
}

/**
 * Answers nothing to a page's waiting pick when its tab starts another page
 * or goes, as a browser puts its picker away.
 */
export function dropScreenSharesOnLeave(contents: WebContents): void {
  const drop = () => {
    screenShares.dropGuest(contents.id);
  };
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      drop();
    }
  });
  contents.once("destroyed", drop);
}
