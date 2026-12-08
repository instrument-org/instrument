import { APP_NAME } from "@instrument-org/shared";
import {
  BrowserWindow,
  nativeImage,
  type Rectangle,
  screen,
  systemPreferences,
} from "electron";

import { macAppWindows, macPreventActivation } from "../lib/mac-native";
import { isHeldOffScreen } from "./on-screen";
import {
  ACTION_SCHEME,
  CARD_ROOM,
  CARD_WIDTH,
  type DoneView,
  page,
  type StepsView,
} from "./steps-window-page";
import {
  type CardPlace,
  type Following,
  placeAlone,
  placeBeside,
  standOf,
} from "./steps-window-place";

/**
 * A small card of steps for something the person does outside Instrument:
 * approving it in another app, turning on a setting there, allowing it in
 * the system's settings. On a Mac it stands beside that app's window with a
 * tail pointing at it, follows the window, and is up only while that app is
 * in front, so it reads as a note about the window and never as the thing
 * to press. Elsewhere, and where the app's window can't be read, it floats
 * by itself over every app. It never takes the focus from the app in front,
 * and one card is up at a time.
 *
 * Its words come from this build and from the app directory alone. A card
 * that floats over another app saying what to turn on there is not a place
 * for text a page, an extension or a model wrote.
 *
 * A page of its own with no script, as the workspace refusal window is: each
 * button a link read here rather than followed, each view drawn anew.
 */

/** How often the card looks at where the app's window is. */
const FOLLOW_MS = 100;
/** How long the card takes to come up, and how far it slides from the window as it does. */
const ARRIVE_MS = 160;
const ARRIVE_STEP_MS = 16;
const ARRIVE_SLIDE = 8;
/** How often a card asks whether its steps are done, and for how long. */
const WATCH_EVERY_MS = 2000;
const WATCH_FOR_MS = 10 * 60_000;
/** How long the card stays up saying they are. */
const DONE_FOR_MS = 8000;

export interface StepsWindow {
  close: () => void;
}

let up: StepsWindow | undefined;
const windows = new Set<BrowserWindow>();

/** The app's icon as a data URL for the card's head, read once; empty when it can't be read. */
let appIcon: Promise<string> | undefined;
function readAppIcon(): Promise<string> {
  appIcon ??= import("../../../resources/icon.png?asset")
    .then((icon) => {
      const image = nativeImage.createFromPath(icon.default);
      return image.isEmpty()
        ? ""
        : image.resize({ height: 36, width: 36 }).toDataURL();
    })
    .catch(() => "");
  return appIcon;
}

/** Whether a window is a steps card, which is never the window a person is left with. */
export function isStepsWindow(window: BrowserWindow): boolean {
  return windows.has(window);
}

/**
 * Puts up the card showing `view`, from the app window `opener`, in place of
 * any card already up. `beside` names the app whose window it stands beside,
 * by bundle id. `watch` is asked every so often whether the steps are done,
 * and the view it answers with once they are is shown until the card closes
 * soon after. `onAction` hears
 * every button but the card's own close; `onClosed` hears it go, however it
 * went. Null where no card is put up: an app window held off screen, which
 * an agent drives and the person at the computer did not ask for.
 */
export function openStepsWindow(
  view: StepsView,
  {
    beside,
    onAction,
    onClosed,
    opener,
    watch,
  }: {
    beside?: { bundleId: string };
    onAction?: (action: string) => void;
    onClosed?: () => void;
    opener: BrowserWindow | null;
    watch?: () => Promise<DoneView | undefined>;
  },
): null | StepsWindow {
  if (!opener || isHeldOffScreen(opener)) {
    return null;
  }
  up?.close();
  const isMac = process.platform === "darwin";
  const window = new BrowserWindow({
    acceptFirstMouse: true,
    alwaysOnTop: true,
    // A window that can't be focused still takes clicks, and the app in
    // front keeps the keyboard.
    focusable: false,
    frame: false,
    fullscreenable: false,
    hasShadow: false,
    height: 200,
    maximizable: false,
    minimizable: false,
    resizable: false,
    show: false,
    skipTaskbar: true,
    title: APP_NAME,
    transparent: true,
    // On the Mac a panel shows without making Instrument the app in front.
    ...(isMac ? { type: "panel" } : {}),
    webPreferences: { partition: "steps-window", sandbox: true },
    width: CARD_WIDTH + CARD_ROOM * 2,
  });
  windows.add(window);
  if (isMac) {
    // A click on a panel still brings its app forward, over the app the
    // steps are for, until the window server is told otherwise.
    void macPreventActivation(
      Number(window.getMediaSourceId().split(":")[1]),
    ).catch(() => false);
  }
  // Over a full-screen app's window too, and above the sheets and pickers
  // another app puts up.
  window.setAlwaysOnTop(true, "floating");
  if (isMac) {
    window.setVisibleOnAllWorkspaces(true, {
      skipTransformProcessType: true,
      visibleOnFullScreen: true,
    });
  }
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    if (!url.startsWith(ACTION_SCHEME)) {
      return;
    }
    const action = decodeURIComponent(url.slice(ACTION_SCHEME.length));
    if (action === "close") {
      close();
    } else {
      onAction?.(action);
    }
  });

  const timers = new Set<NodeJS.Timeout>();
  const later = (run: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
  };
  const close = () => {
    if (!window.isDestroyed()) {
      window.destroy();
    }
  };
  // The card belongs to the window it was put up from, and goes with it, so
  // it never keeps the app running with no window of its own.
  opener.once("closed", close);
  window.once("closed", () => {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    windows.delete(window);
    if (up === handle) {
      up = undefined;
    }
    if (!opener.isDestroyed()) {
      opener.off("closed", close);
    }
    onClosed?.();
  });

  /** The card's own height, without the room around it, once a view has drawn. */
  let cardHeight: number | undefined;
  let tail: CardPlace["tail"] = null;
  let isArriving = false;
  const workAreaOf = (rect: Rectangle) =>
    screen.getDisplayMatching(rect).workArea;
  const aloneCorner = isMac ? "top-center" : "bottom-right";

  /** Stands the card at `place`, bringing it up if it is down. */
  const stand = (place: CardPlace) => {
    if (window.isDestroyed() || cardHeight === undefined || isArriving) {
      return;
    }
    if (place.tail !== tail) {
      tail = place.tail;
      void window.webContents
        .executeJavaScript(
          `document.body.dataset.tail = ${JSON.stringify(tail ?? "")}`,
        )
        .catch(() => undefined);
    }
    const bounds = {
      height: cardHeight + CARD_ROOM * 2,
      width: CARD_WIDTH + CARD_ROOM * 2,
      x: Math.round(place.x) - CARD_ROOM,
      y: Math.round(place.y) - CARD_ROOM,
    };
    if (window.isVisible()) {
      const now = window.getBounds();
      if (
        now.x !== bounds.x ||
        now.y !== bounds.y ||
        now.width !== bounds.width ||
        now.height !== bounds.height
      ) {
        window.setBounds(bounds);
      }
      return;
    }
    if (systemPreferences.getAnimationSettings().prefersReducedMotion) {
      window.setBounds(bounds);
      window.showInactive();
      return;
    }
    // It comes out from the window it is about, so the eye that is on that
    // window catches it.
    const from = place.tail === "left" ? -1 : place.tail === "right" ? 1 : 0;
    isArriving = true;
    const started = Date.now();
    const step = () => {
      if (window.isDestroyed()) {
        return;
      }
      const t = Math.min(1, (Date.now() - started) / ARRIVE_MS);
      const eased = 1 - (1 - t) ** 3;
      window.setBounds({
        ...bounds,
        x: bounds.x + Math.round((1 - eased) * ARRIVE_SLIDE * from),
      });
      window.setOpacity(eased);
      if (t < 1) {
        later(step, ARRIVE_STEP_MS);
      } else {
        isArriving = false;
      }
    };
    window.setOpacity(0);
    window.setBounds({ ...bounds, x: bounds.x + ARRIVE_SLIDE * from });
    window.showInactive();
    step();
  };

  /** By itself on the screen its opener is on, where it stays once it is up: a person may have moved it. */
  const standAlone = () => {
    if (window.isDestroyed() || cardHeight === undefined) {
      return;
    }
    if (!window.isVisible()) {
      const workArea = opener.isDestroyed()
        ? screen.getPrimaryDisplay().workArea
        : workAreaOf(opener.getBounds());
      stand(
        placeAlone(
          { height: cardHeight, width: CARD_WIDTH },
          workArea,
          aloneCorner,
        ),
      );
      return;
    }
    const now = window.getBounds();
    const grown = cardHeight + CARD_ROOM * 2 - now.height;
    // Grown or shrunk from its foot at the bottom of the screen, and from
    // its head under the menu bar.
    stand({
      tail: null,
      x: now.x + CARD_ROOM,
      y: now.y + CARD_ROOM - (aloneCorner === "bottom-right" ? grown : 0),
    });
  };

  let follows = isMac && beside !== undefined;
  let following: Following = { seenRunning: false };
  const follow = async () => {
    if (!beside) {
      return;
    }
    const app = await macAppWindows(beside.bundleId).catch(() => undefined);
    if (window.isDestroyed()) {
      return;
    }
    if (!app) {
      follows = false;
      standAlone();
      return;
    }
    const next = standOf(app, following, Date.now());
    following = next.following;
    if (next.stand === "gone") {
      close();
      return;
    }
    if (next.stand === "away") {
      if (window.isVisible() && !isArriving) {
        window.hide();
      }
    } else if (next.stand === "alone") {
      standAlone();
    } else if (next.stand !== "wait" && cardHeight !== undefined) {
      stand(
        placeBeside(
          next.stand.beside,
          { height: cardHeight, width: CARD_WIDTH },
          workAreaOf(next.stand.beside),
        ),
      );
    }
    later(() => void follow(), FOLLOW_MS);
  };

  // Each view loads after the one before it, so a quick second one never
  // lands under the first.
  let shown = Promise.resolve();
  let isFollowing = false;
  const show = (next: StepsView) => {
    shown = shown.then(async () => {
      if (window.isDestroyed()) {
        return;
      }
      const icon = await readAppIcon();
      await window
        .loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(page(next, { icon, isDraggable: !follows }))}`,
        )
        .catch(() => undefined);
      if (window.isDestroyed()) {
        return;
      }
      // The page's own height: the document's is never less than the window.
      const height: unknown = await window.webContents
        .executeJavaScript(
          'document.querySelector("main").getBoundingClientRect().height',
        )
        .catch(() => null);
      if (window.isDestroyed()) {
        return;
      }
      cardHeight = typeof height === "number" ? Math.ceil(height) : 200;
      // The page just loaded has no tail until the next stand gives it one.
      tail = null;
      if (!follows) {
        standAlone();
      } else if (!isFollowing) {
        isFollowing = true;
        void follow();
      }
    });
  };

  if (watch) {
    const until = Date.now() + WATCH_FOR_MS;
    const ask = async () => {
      const done = await watch().catch(() => undefined);
      if (window.isDestroyed()) {
        return;
      }
      if (done) {
        show(done);
        later(close, DONE_FOR_MS);
      } else if (Date.now() < until) {
        later(() => void ask(), WATCH_EVERY_MS);
      } else {
        close();
      }
    };
    later(() => void ask(), WATCH_EVERY_MS);
  }

  const handle: StepsWindow = { close };
  up = handle;
  show(view);
  return handle;
}
