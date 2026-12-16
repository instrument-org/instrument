import { commands, type Locator } from "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    pointerMoveBy: (dx: number, dy: number) => Promise<void>;
    pointerPress: (selector: string) => Promise<void>;
    pointerRelease: () => Promise<void>;
  }
}

/** Presses the mouse on the middle of `target` and holds it down. */
export function pressOn(target: Locator): Promise<void> {
  return commands.pointerPress(target.selector);
}

/** Moves the mouse, held or not, by on-screen px, in a few steps. */
export function moveBy(dx: number, dy: number): Promise<void> {
  return commands.pointerMoveBy(dx, dy);
}

/** Lets go of the mouse where it is. */
export function letGo(): Promise<void> {
  return commands.pointerRelease();
}
