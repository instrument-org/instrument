import { useScreenTheme } from "@/client/lib/favicon-url";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Whether an icon is too dark to see on a dark ground, for the icons a page
 * names for itself, which are drawn as the site made them. Such an icon is
 * lightened rather than traded for the icon service's: a page's own icon can
 * be one no other place has (a Notion page's, an unread count).
 */

/** The side, in pixels, an icon is drawn at to read it. */
const SAMPLE_SIDE = 32;
/** The alpha, of 255, past which a pixel counts as the icon's. */
const INK_ALPHA = 64;
/** The brightest channel, of 255, past which a pixel is seen on a dark ground: by channel, so a deep red or purple counts. */
const SEEN_CHANNEL = 110;
/** The share of an icon's pixels that have to be seen. On 28 sites' icons, the unreadable ones had none and the least of the others had 0.066. */
const SEEN_SHARE = 0.02;
/** How many answers are remembered: a page can name a new icon with every count it shows. */
const MAX_ANSWERS = 500;

/** Each icon's answer by its key (`iconKey`), oldest first, so one drawn again is right from its first frame. */
const answers = new Map<string, boolean>();
const measuring = new Map<string, Promise<boolean | undefined>>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

interface ShownIcon {
  isLightened: boolean;
  src: string;
}

/**
 * What to draw for the icon at `src`: its address and whether to lighten it,
 * which change together. While a new icon is read, the one drawn before it
 * stays; with none before it, undefined, and the icon is kept hidden. An icon
 * that does not load is answered as it is, for the caller's `onError`.
 */
export function useIconOnGround(
  src: string,
  theme?: "dark" | "light",
): ShownIcon | undefined {
  const screenTheme = useScreenTheme();
  const isDark = (theme ?? screenTheme) === "dark";
  const answer = useSyncExternalStore(subscribe, () =>
    answers.get(iconKey(src)),
  );
  const [failed, setFailed] = useState<string>();
  const [last, setLast] = useState<ShownIcon>();
  const isLightened = !isDark || failed === src ? false : answer;

  useEffect(() => {
    if (!isDark || answers.has(iconKey(src))) {
      return;
    }
    let isCurrent = true;
    void measure(src).then((measured) => {
      if (isCurrent && measured === undefined) {
        setFailed(src);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [isDark, src]);

  if (isLightened === undefined) {
    return last;
  }
  if (last?.src !== src || last.isLightened !== isLightened) {
    setLast({ isLightened, src });
  }
  return { isLightened, src };
}

/** An icon's address less the page it is drawn for, which `pageIconUrl` adds: one icon across a site's pages is read once. */
function iconKey(src: string): string {
  if (!src.includes("://page-icon/")) {
    return src;
  }
  return new URL(src).searchParams.get("icon") ?? src;
}

/** One reading per icon at a time, however many places draw it. */
function measure(src: string): Promise<boolean | undefined> {
  let pending = measuring.get(src);
  if (!pending) {
    pending = isLostOnDark(src).then((isLost) => {
      measuring.delete(src);
      if (isLost !== undefined) {
        answers.set(iconKey(src), isLost);
        for (const oldest of answers.keys()) {
          if (answers.size <= MAX_ANSWERS) {
            break;
          }
          answers.delete(oldest);
        }
        for (const listener of listeners) {
          listener();
        }
      }
      return isLost;
    });
    measuring.set(src, pending);
  }
  return pending;
}

/** Whether nothing in the icon can be seen on a dark ground; undefined for one that does not load. */
async function isLostOnDark(src: string): Promise<boolean | undefined> {
  const image = new Image();
  // The icon routes answer with CORS, so a canvas may read the pixels.
  image.crossOrigin = "anonymous";
  const isLoaded = await new Promise<boolean>((resolve) => {
    image.addEventListener("load", () => {
      resolve(true);
    });
    image.addEventListener("error", () => {
      resolve(false);
    });
    image.src = src;
  });
  if (!isLoaded) {
    return undefined;
  }
  const context = new OffscreenCanvas(SAMPLE_SIDE, SAMPLE_SIDE).getContext(
    "2d",
    { willReadFrequently: true },
  );
  if (!context) {
    return false;
  }
  let pixels: Uint8ClampedArray;
  // An SVG carrying a half for each scheme draws the scheme of its element's
  // style, which only an element in the document has, once it is computed.
  image.style.cssText =
    "color-scheme: dark; position: fixed; visibility: hidden; pointer-events: none;";
  document.body.append(image);
  getComputedStyle(image).getPropertyValue("color-scheme");
  try {
    context.drawImage(image, 0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
    pixels = context.getImageData(0, 0, SAMPLE_SIDE, SAMPLE_SIDE).data;
  } catch {
    return false;
  } finally {
    image.remove();
  }
  let inked = 0;
  let seen = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    if ((pixels[at + 3] ?? 0) > INK_ALPHA) {
      inked++;
      if (
        Math.max(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0) >
        SEEN_CHANNEL
      ) {
        seen++;
      }
    }
  }
  return inked > 0 && seen / inked < SEEN_SHARE;
}
