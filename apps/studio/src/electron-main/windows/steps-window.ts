import { APP_NAME } from "@instrument-org/shared";
import {
  BrowserWindow,
  type NativeImage,
  nativeImage,
  type Rectangle,
  screen,
  systemPreferences,
} from "electron";

import { artworkSquare } from "../browser-view/extension-icon";
import { readFileOpenIcon } from "../lib/app-protocol";
import { getMacAppIconUrl } from "../lib/file-open-target";
import { macAppWindows, macPreventActivation } from "../lib/mac-native";
import { getAppZoom } from "../stores/workspace/window-state";
import { isHeldOffScreen } from "./on-screen";
import {
  ACTION_SCHEME,
  CARD_ROOM,
  CARD_WIDTH,
  type DoneView,
  page,
  type StepsView,
  TURN_MS,
  turnScript,
} from "./steps-window-page";
import {
  type CardPlace,
  type Following,
  glideAt,
  isAnotherWindow,
  placeAlone,
  placeBeside,
  placeWhereItIs,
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
 * button a link read here rather than followed. The window marks the page
 * as the card comes up and turns it into its next view from here.
 */

/** How often the card looks at where the app's window is. */
const FOLLOW_MS = 100;
/** How long the card takes to cross to another window of the app, and how often it moves on the way. */
const GLIDE_MS = 340;
const GLIDE_STEP_MS = 16;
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

/**
 * An icon as a data URL for the card's head, at twice the 40px it is drawn
 * at most, without the room around its artwork: a Mac app's icon is drawn
 * with more of it than this app's, and the two stand side by side.
 */
function headIcon(image: NativeImage): string {
  const { height, width } = image.getSize();
  const square = artworkSquare(image.toBitmap(), width, height);
  return (
    square
      ? image.crop({
          height: square.size,
          width: square.size,
          x: square.x,
          y: square.y,
        })
      : image
  )
    .resize({ height: 80, width: 80 })
    .toDataURL();
}

/** The app's icon for the card's head, read once; empty when it can't be read. */
let appIcon: Promise<string> | undefined;
function readAppIcon(): Promise<string> {
  appIcon ??= import("../../../resources/icon.png?asset")
    .then((icon) => {
      // oxlint-disable-next-line studio/no-sync-content-read -- the app's own icon, in its bundle on local disk
      const image = nativeImage.createFromPath(icon.default);
      return image.isEmpty() ? "" : headIcon(image);
    })
    .catch(() => "");
  return appIcon;
}

/** How long the card waits on the icon of the app it stands beside before coming up with this app's alone. */
const BESIDE_ICON_WAIT_MS = 1000;

/** The icon of the Mac app the card stands beside, for the card's head; undefined where there is none to read. */
async function readBesideIcon(bundleId: string): Promise<string | undefined> {
  const url = await getMacAppIconUrl(bundleId).catch(() => null);
  const png = url
    ? await readFileOpenIcon(new URL(url).pathname.slice(1))
    : undefined;
  const image = png && nativeImage.createFromBuffer(png);
  return image && !image.isEmpty() ? headIcon(image) : undefined;
}

/** Whether a window is a steps card, which is never the window a person is left with. */
export function isStepsWindow(window: BrowserWindow): boolean {
  return windows.has(window);
}

/**
 * Puts up the card showing `view`, from the app window `opener`, in place of
 * any card already up. `beside` names the app whose window it stands beside,
 * by bundle id, and the card shows that app's icon on top beside this
 * app's: `besideIcon` where the caller has one, else the Mac app's own. `watch` is asked every so often whether the steps are done,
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
    besideIcon,
    onAction,
    onClosed,
    opener,
    watch,
  }: {
    beside?: { bundleId: string };
    besideIcon?: string;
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
  // Read while the window is made. A read that takes too long, or finds
  // nothing, leaves the card this app's icon alone.
  const iconBeside: Promise<string | undefined> =
    besideIcon !== undefined
      ? Promise.resolve(besideIcon)
      : beside
        ? Promise.race([
            readBesideIcon(beside.bundleId).catch(() => undefined),
            new Promise<undefined>((resolve) => {
              setTimeout(resolve, BESIDE_ICON_WAIT_MS);
            }),
          ])
        : Promise.resolve(undefined);
  const isMac = process.platform === "darwin";
  // The app's zoom as the card comes up, which its window is sized for too.
  const zoom = getAppZoom();
  const cardWidth = Math.round(CARD_WIDTH * zoom);
  const cardRoom = Math.round(CARD_ROOM * zoom);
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
    width: cardWidth + cardRoom * 2,
  });
  windows.add(window);
  window.webContents.on("did-navigate", () => {
    window.webContents.setZoomFactor(zoom);
  });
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
  let hasArrived = false;
  /** The move under way to another window of the app. */
  let glide: undefined | { from: Rectangle; started: number; to: Rectangle };
  const workAreaOf = (rect: Rectangle) =>
    screen.getDisplayMatching(rect).workArea;
  const aloneCorner = isMac ? "top-center" : "bottom-right";

  const glideOn = () => {
    if (window.isDestroyed() || !glide) {
      return;
    }
    const t = Math.min(1, (Date.now() - glide.started) / GLIDE_MS);
    window.setBounds(glideAt(glide.from, glide.to, t));
    if (t < 1) {
      later(glideOn, GLIDE_STEP_MS);
    } else {
      glide = undefined;
    }
  };

  /**
   * Stands the card at `place`, bringing it up if it is down. One already up
   * goes there at once, or glides there when `isGliding` or when it has
   * changed height.
   */
  const stand = (place: CardPlace, isGliding = false) => {
    if (window.isDestroyed() || cardHeight === undefined) {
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
      height: cardHeight + cardRoom * 2,
      width: cardWidth + cardRoom * 2,
      x: Math.round(place.x) - cardRoom,
      y: Math.round(place.y) - cardRoom,
    };
    if (!window.isVisible()) {
      glide = undefined;
      window.setBounds(bounds);
      window.showInactive();
      // The page shows nothing of the card until it is marked, and is marked
      // two frames after the window starts drawing again, so the card
      // settles into place from its first frame on screen rather than
      // part of the way through.
      void window.webContents
        .executeJavaScript(
          `delete document.body.dataset.arrive; requestAnimationFrame(() => requestAnimationFrame(() => { document.body.dataset.arrive = "${hasArrived ? "again" : "first"}"; }))`,
        )
        .catch(() => undefined);
      hasArrived = true;
      return;
    }
    if (glide) {
      glide.to = bounds;
      return;
    }
    const now = window.getBounds();
    if (
      now.x === bounds.x &&
      now.y === bounds.y &&
      now.width === bounds.width &&
      now.height === bounds.height
    ) {
      return;
    }
    // A card that changed height has turned into another view, and where
    // that moves it (up from the screen's foot, down inside a window's
    // corner) it goes as smoothly as it turned.
    if (
      (isGliding || now.height !== bounds.height) &&
      !systemPreferences.getAnimationSettings().prefersReducedMotion
    ) {
      glide = { from: now, started: Date.now(), to: bounds };
      glideOn();
      return;
    }
    window.setBounds(bounds);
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
          { height: cardHeight, width: cardWidth },
          workArea,
          aloneCorner,
        ),
      );
      return;
    }
    const now = window.getBounds();
    stand(
      placeWhereItIs(
        { x: now.x + cardRoom, y: now.y + cardRoom },
        { height: cardHeight, width: cardWidth },
        workAreaOf(now),
      ),
    );
  };

  let follows = isMac && beside !== undefined;
  let following: Following = { seenRunning: false };
  /** The app's windows at the last look that found it in front. */
  let windowsWere: Rectangle[] = [];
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
      if (window.isVisible()) {
        glide = undefined;
        window.hide();
      }
    } else if (next.stand === "alone") {
      standAlone();
    } else if (next.stand !== "wait" && cardHeight !== undefined) {
      stand(
        placeBeside(
          next.stand.beside,
          { height: cardHeight, width: cardWidth },
          workAreaOf(next.stand.beside),
        ),
        isAnotherWindow(windowsWere, app.windows),
      );
    }
    windowsWere = app.inFront ? app.windows : [];
    later(() => void follow(), FOLLOW_MS);
  };

  // Each view is drawn after the one before it, so a quick second one never
  // lands under the first.
  let shown = Promise.resolve();
  let isFollowing = false;
  let isLoaded = false;
  const show = (next: StepsView) => {
    shown = shown.then(async () => {
      if (window.isDestroyed()) {
        return;
      }
      const icon = await readAppIcon();
      const otherIcon = await iconBeside;
      if (isLoaded) {
        const turned: unknown = await window.webContents
          .executeJavaScript(turnScript(next, { beside: otherIcon, icon }))
          .catch(() => null);
        if (window.isDestroyed() || typeof turned !== "number") {
          return;
        }
        const height = Math.ceil(turned * zoom);
        const resize = () => {
          cardHeight = height;
          if (!follows) {
            standAlone();
          }
        };
        // A taller card gets its room before it grows into it; a shorter
        // one gives its room up once it has shrunk, unseen.
        if (cardHeight === undefined || height >= cardHeight) {
          resize();
        } else {
          later(resize, TURN_MS);
        }
        return;
      }
      await window
        .loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(page(next, { beside: otherIcon, icon, isDraggable: !follows }))}`,
        )
        .catch(() => undefined);
      if (window.isDestroyed()) {
        return;
      }
      isLoaded = true;
      // The page's own height: the document's is never less than the window.
      const height: unknown = await window.webContents
        .executeJavaScript(
          'document.querySelector("main").getBoundingClientRect().height',
        )
        .catch(() => null);
      if (window.isDestroyed()) {
        return;
      }
      cardHeight = typeof height === "number" ? Math.ceil(height * zoom) : 200;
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
