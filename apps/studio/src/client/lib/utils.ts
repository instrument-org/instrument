import {
  type Os,
  OS_CONVENTIONS,
  type OsConventions,
  osOf,
} from "@/shared/os-conventions";
import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { createTV } from "tailwind-variants";

// The floating and dialog shadows (`globals.css`) join the shadow scale, so a
// caller's `shadow-lg` replaces a primitive's `shadow-float-sm` rather than
// stacking; `text-caption` joins the type scale, so it is read as a size
// rather than a color.
const TW_MERGE_CONFIG = {
  extend: {
    theme: {
      shadow: ["float-sm", "float-md", "float-lg", "dialog"],
      text: ["caption"],
    },
  },
};

const twMerge = extendTailwindMerge(TW_MERGE_CONFIG);

/** `tv` from tailwind-variants, merging with the same scales as `cn`. */
export const tv = createTV({ twMergeConfig: TW_MERGE_CONFIG });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** The operating system this window runs on. */
export function currentOs(): Os {
  return osOf(window.electron.process.platform);
}

/**
 * The words and keys of the system this window runs on: every name for the
 * system's own tools and places a screen shows comes from here.
 */
export function osConventions(): OsConventions {
  return OS_CONVENTIONS[currentOs()];
}

/** Whether a press holds the key the app's commands go on: ⌘ on a Mac, Ctrl elsewhere. */
export function commandKeyHeld(event: { ctrlKey: boolean; metaKey: boolean }) {
  return event[osConventions().commandKey];
}

export function isLinux(): boolean {
  return window.electron.process.platform === "linux";
}

export function isMacOS(): boolean {
  return window.electron.process.platform === "darwin";
}

export function isWindows(): boolean {
  return window.electron.process.platform === "win32";
}

const WHEEL_LINE_TO_PX = 16;

// A wheel's delta is pixels for trackpad pinch and most wheels, but lines when
// `deltaMode` is 1, so line deltas are normalized to px first.
export function normalizeWheelDeltaPx(event: WheelEvent, delta = event.deltaY) {
  return event.deltaMode === 1 ? delta * WHEEL_LINE_TO_PX : delta;
}
