import { commands, type Locator } from "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    holdAndDrag: (
      source: string,
      target: string,
      holdMs: number,
    ) => Promise<void>;
  }
}

/**
 * Presses on `source`, holds the press still for `holdMs`, then drags it to
 * `target` and lets go: the gesture a handle that drags only after a hold
 * (`useContentDrag`'s `afterHold`) takes, which `userEvent.dragAndDrop`
 * cannot make since it moves the moment it presses.
 */
export function holdAndDrag(
  source: Locator,
  target: Locator,
  { holdMs = 300 }: { holdMs?: number } = {},
): Promise<void> {
  return commands.holdAndDrag(source.selector, target.selector, holdMs);
}
