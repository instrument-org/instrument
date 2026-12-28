import { stripBand, TOOLBAR_HEIGHT } from "@/shared/constants";
import { BrowserWindow, systemPreferences } from "electron";

import { getAppZoom } from "@/electron-main/stores/workspace/window-state";

import { type Bounds, type Point } from "./tab-carry-rules";

/**
 * The box the picture is drawn in on the pointer, keeping the aspect of what
 * it shows: a whole window comes out the box's width, and a side's tall,
 * narrow page the box's height.
 */
const PICTURE_WIDTH = 320;
const PICTURE_HEIGHT = 240;
/** How wide it is kept, to stay sharp as it grows into the window. */
const IMAGE_WIDTH = 1280;
/** How long it takes to grow into the window it stands for, from the release, and how often it moves. */
const GROW_MS = 160;
const GROW_STEP_MS = 8;
/** The room around the picture for its shadow. */
const SHADOW_ROOM = 24;
/**
 * The picture stands centered on the pointer, or held where it was pressed. On Linux it hangs just clear of the
 * point of the pointer: a window of ours under the pointer takes the press's
 * release from the window that took the press, even one that takes no mouse events.
 */
const BELOW_POINTER_PX = 1;

const PAGE = `<!doctype html><html><head><style>
html,body{background:transparent;height:100%;margin:0;overflow:hidden}
#picture{border-radius:10px;box-shadow:0 0 0 .5px rgb(0 0 0/.25),0 8px 20px rgb(0 0 0/.3);height:calc(100% - ${SHADOW_ROOM * 2}px);margin:${SHADOW_ROOM}px;opacity:0;overflow:hidden;position:relative;transform:scale(.7);transition:opacity 120ms ease-out,transform 120ms ease-out;width:calc(100% - ${SHADOW_ROOM * 2}px)}
#window{display:block;height:100%;object-fit:cover;object-position:top;width:100%}
#bar{display:block;left:0;position:absolute;top:0;width:100%}
#picture.up{opacity:1;transform:none}
@media (prefers-reduced-motion:reduce){#picture{transition:none}}
</style></head><body><div id="picture"><img alt="" id="window"><img alt="" id="bar"></div></body></html>`;

export interface TabPicture {
  close: () => void;
  /** Grows from the pointer to fill where a window is coming up, starting at once. */
  growTo: (bounds: Bounds) => Promise<void>;
  hide: () => void;
  moveTo: (point: Point) => void;
  show: (point: Point) => void;
  /**
   * Settles once the window it pictures has been read, with a picture or
   * without one: from then the window may show something else.
   */
  taken: Promise<void>;
  /**
   * A picture of a whole window puts on the tab bar of the window it is
   * growing into, once that window has drawn it, since the tabs it pictured
   * are not the tabs that window will have. A picture of a tab's page has no
   * bar to change.
   */
  wearBarOf: (into: BrowserWindow) => void;
}

/**
 * A small picture of the tab as it stands, which goes with the pointer once the
 * tab is off its row: its page (`page`, in the window's CSS px), or the whole
 * window for a tab that takes its window along or a whole group. A window of its
 * own, for the length of one drag, that takes neither focus nor the pointer.
 * One `taken` already is shown as it is, held at the spot in it that was
 * pressed.
 */
export function openTabPicture(
  from: BrowserWindow,
  page?: Bounds,
  taken?: {
    /** Where in it the pointer holds it, as parts of its width and height. */
    hold: Point;
    /** An address an image can load. */
    image: string;
  },
): TabPicture {
  const { height: fromHeight, width: fromWidth } =
    page ?? from.getContentBounds();
  const scale = Math.min(
    PICTURE_WIDTH / fromWidth,
    PICTURE_HEIGHT / fromHeight,
  );
  const width = Math.round(fromWidth * scale) + SHADOW_ROOM * 2;
  const height = Math.round(fromHeight * scale) + SHADOW_ROOM * 2;
  const window = new BrowserWindow({
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    focusable: false,
    frame: false,
    hasShadow: false,
    height,
    resizable: false,
    show: false,
    skipTaskbar: true,
    transparent: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    width,
  });
  window.setIgnoreMouseEvents(true);
  if (process.platform === "darwin") {
    window.setVisibleOnAllWorkspaces(true, {
      skipTransformProcessType: true,
      visibleOnFullScreen: true,
    });
  }
  const say = (script: string) =>
    window.isDestroyed()
      ? Promise.resolve()
      : window.webContents.executeJavaScript(script).catch(() => undefined);
  const loaded = window
    .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
    .catch(() => undefined);
  const read = taken
    ? Promise.resolve(taken.image)
    : pictureOf(from, page).catch(() => null);
  const hold = taken?.hold ?? { x: 0.5, y: 0.5 };
  const pointerAt = {
    x: SHADOW_ROOM + (width - SHADOW_ROOM * 2) * hold.x,
    y: SHADOW_ROOM + (height - SHADOW_ROOM * 2) * hold.y,
  };
  void read.then((image) =>
    image
      ? loaded.then(() =>
          say(
            `document.getElementById("window").src = ${JSON.stringify(image)};`,
          ),
        )
      : undefined,
  );

  let isShown = false;
  const moveTo = ({ x, y }: Point) => {
    if (!window.isDestroyed()) {
      // Its size named: at a fractional scale on Windows, a move that names only
      // where grows a window by a pixel each time.
      window.setBounds({
        height,
        width,
        x: Math.round(x - pointerAt.x),
        y: Math.round(
          process.platform === "linux" ? y + BELOW_POINTER_PX : y - pointerAt.y,
        ),
      });
    }
  };
  return {
    taken: read.then(() => undefined),
    close: () => {
      if (!window.isDestroyed()) {
        window.destroy();
      }
    },
    growTo: async (bounds) => {
      if (
        !isShown ||
        systemPreferences.getAnimationSettings().prefersReducedMotion
      ) {
        return;
      }
      await new Promise<void>((resolve) => {
        const start = window.getBounds();
        const end = {
          height: bounds.height + SHADOW_ROOM * 2,
          width: bounds.width + SHADOW_ROOM * 2,
          x: bounds.x - SHADOW_ROOM,
          y: bounds.y - SHADOW_ROOM,
        };
        const startedAt = Date.now();
        const step = () => {
          if (window.isDestroyed()) {
            resolve();
            return;
          }
          const done = Math.min(1, (Date.now() - startedAt) / GROW_MS);
          const eased = 1 - (1 - done) ** 3;
          const at = (first: number, last: number) =>
            Math.round(first + (last - first) * eased);
          window.setBounds({
            height: at(start.height, end.height),
            width: at(start.width, end.width),
            x: at(start.x, end.x),
            y: at(start.y, end.y),
          });
          if (done < 1) {
            setTimeout(step, GROW_STEP_MS);
          } else {
            resolve();
          }
        };
        step();
      });
    },
    hide: () => {
      isShown = false;
      if (!window.isDestroyed()) {
        window.hide();
        void say(`document.getElementById("picture").classList.remove("up");`);
      }
    },
    moveTo,
    wearBarOf: (into) => {
      if (page) {
        return;
      }
      void barOf(into).then((bar) =>
        bar
          ? say(`document.getElementById("bar").src = ${JSON.stringify(bar)};`)
          : undefined,
      );
    },
    show: (point) => {
      isShown = true;
      moveTo(point);
      void loaded.then(() => {
        if (isShown && !window.isDestroyed()) {
          window.showInactive();
          void say(
            `requestAnimationFrame(() => document.getElementById("picture").classList.add("up"));`,
          );
        }
      });
    },
  };
}

/** A window's tab bar as it has drawn it, as an address an image can load. */
async function barOf(window: BrowserWindow) {
  if (window.isDestroyed()) {
    return null;
  }
  const { width } = window.getContentBounds();
  const below = stripBand(process.platform === "darwin") - TOOLBAR_HEIGHT;
  const image = await window.webContents
    .capturePage({
      height: Math.round(TOOLBAR_HEIGHT * getAppZoom()),
      width,
      x: 0,
      y: Math.round(below * getAppZoom()),
    })
    .catch(() => null);
  return image && !image.isEmpty() ? image.toDataURL() : null;
}

/** The window as it stands, or a part of it in its CSS px, as an address an image can load. */
export async function pictureOf(from: BrowserWindow, part?: Bounds) {
  if (from.isDestroyed()) {
    return null;
  }
  const zoom = getAppZoom();
  const image = await from.webContents
    .capturePage(
      part && {
        height: Math.round(part.height * zoom),
        width: Math.round(part.width * zoom),
        x: Math.round(part.x * zoom),
        y: Math.round(part.y * zoom),
      },
    )
    .catch(() => null);
  if (!image || image.isEmpty()) {
    return null;
  }
  const jpeg = image.resize({ quality: "good", width: IMAGE_WIDTH }).toJPEG(82);
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}
