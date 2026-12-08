import { type Rectangle } from "electron";
import { clamp } from "radashi";

/**
 * Where a steps card stands: beside the window of the app its steps are
 * taken in, while that app is in front, and nowhere while it is not. The
 * rules only; `steps-window.ts` reads the screen and moves the window.
 */

/** The clear space between the card and the window it stands beside, which its tail crosses. */
export const BESIDE_GAP = 14;
/** How far below the window's top the card's own top is. */
const BELOW_TOP = 8;
/** The card's distance from the edges of the screen's usable area. */
const SCREEN_MARGIN = 8;
/** Its distance from the window's edges when it has to stand inside the window. */
const INSIDE_MARGIN = 16;
/** Its distance from the screen's edges when it stands by itself. */
const ALONE_MARGIN = 16;

/** How long an app in front may have no window before the card stands by itself. */
export const NO_WINDOW_WAIT_MS = 1500;
/** How long the app may be out of front before the card closes. */
export const AWAY_FOR_MS = 2 * 60_000;

interface Size {
  height: number;
  width: number;
}

export interface CardPlace {
  /** The side of the card its tail is on, pointing at the window; null when it points at none. */
  tail: "left" | "right" | null;
  x: number;
  y: number;
}

/**
 * Beside `target`: to its right when the screen has the room, else to its
 * left, else inside its bottom right corner, where a settings window keeps
 * the least.
 */
export function placeBeside(
  target: Rectangle,
  card: Size,
  workArea: Rectangle,
): CardPlace {
  const y = clamp(
    target.y + BELOW_TOP,
    workArea.y + SCREEN_MARGIN,
    Math.max(
      workArea.y + SCREEN_MARGIN,
      workArea.y + workArea.height - SCREEN_MARGIN - card.height,
    ),
  );
  const right = target.x + target.width + BESIDE_GAP;
  if (right + card.width <= workArea.x + workArea.width - SCREEN_MARGIN) {
    return { tail: "left", x: right, y };
  }
  const left = target.x - BESIDE_GAP - card.width;
  if (left >= workArea.x + SCREEN_MARGIN) {
    return { tail: "right", x: left, y };
  }
  return {
    tail: null,
    x: clamp(
      target.x + target.width - INSIDE_MARGIN - card.width,
      workArea.x + SCREEN_MARGIN,
      Math.max(
        workArea.x + SCREEN_MARGIN,
        workArea.x + workArea.width - SCREEN_MARGIN - card.width,
      ),
    ),
    y: clamp(
      target.y + target.height - INSIDE_MARGIN - card.height,
      workArea.y + SCREEN_MARGIN,
      Math.max(
        workArea.y + SCREEN_MARGIN,
        workArea.y + workArea.height - SCREEN_MARGIN - card.height,
      ),
    ),
  };
}

/**
 * By itself on a screen, with no window to stand beside: under the middle of
 * the menu bar on a Mac, and at the bottom right elsewhere, clear of the
 * system's notifications.
 */
export function placeAlone(
  card: Size,
  workArea: Rectangle,
  corner: "bottom-right" | "top-center",
): CardPlace {
  return corner === "top-center"
    ? {
        tail: null,
        x: workArea.x + Math.round((workArea.width - card.width) / 2),
        y: workArea.y + ALONE_MARGIN,
      }
    : {
        tail: null,
        x: workArea.x + workArea.width - card.width - ALONE_MARGIN,
        y: workArea.y + workArea.height - card.height - ALONE_MARGIN,
      };
}

/** What the card remembers between looks at the app. */
export interface Following {
  /** When the app was first seen out of front, since it was last in front. */
  awaySince?: number;
  /** When the app was first seen in front with no window, since it last had one. */
  noWindowSince?: number;
  /** Whether the app has been seen running. */
  seenRunning: boolean;
}

/**
 * What a look at the app means for the card: `beside` its front window,
 * `alone` when it has been in front with no window for a while, `wait` when
 * it has had none only for a moment (an app still opening), `away` while
 * another app is in front, and `gone` once it quit or has been away too
 * long.
 */
export function standOf(
  app: { inFront: boolean; running: boolean; windows: Rectangle[] },
  was: Following,
  now: number,
): {
  following: Following;
  stand: "alone" | "away" | "gone" | "wait" | { beside: Rectangle };
} {
  const seenRunning = was.seenRunning || app.running;
  if (!app.running && was.seenRunning) {
    return { following: { seenRunning }, stand: "gone" };
  }
  if (!app.inFront) {
    const awaySince = was.awaySince ?? now;
    return {
      following: { awaySince, seenRunning },
      stand: now - awaySince > AWAY_FOR_MS ? "gone" : "away",
    };
  }
  const [front] = app.windows;
  if (front) {
    return { following: { seenRunning }, stand: { beside: front } };
  }
  const noWindowSince = was.noWindowSince ?? now;
  return {
    following: { noWindowSince, seenRunning },
    stand: now - noWindowSince < NO_WINDOW_WAIT_MS ? "wait" : "alone",
  };
}
