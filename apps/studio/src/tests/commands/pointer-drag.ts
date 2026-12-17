import type { BrowserCommand } from "vitest/node";

/**
 * The node half of `pressOn`, `moveBy` and `letGo` (see
 * [../pointer-drag.ts](../pointer-drag.ts) for the half a test calls).
 * Registered in `vitest.config.ts`.
 *
 * Playwright's page mouse keeps its button and place between commands, so a
 * test can press, move a few times, look between moves, and let go when it
 * chooses, which `userEvent.dragAndDrop` cannot. Moves are in the page's
 * on-screen px, as a person's are, whatever CSS zoom lies under the pointer.
 */
let at = { x: 0, y: 0 };

export const pointerPress: BrowserCommand<[selector: string]> = async (
  context,
  selector,
) => {
  if (context.provider.name !== "playwright") {
    throw new Error(
      `pointerPress needs the playwright provider, got ${context.provider.name}.`,
    );
  }
  const box = await context.iframe.locator(selector).boundingBox();
  if (!box) {
    throw new Error("pointerPress: the element is not on the page.");
  }
  at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await context.page.mouse.move(at.x, at.y);
  await context.page.mouse.down();
};

export const pointerMoveBy: BrowserCommand<[dx: number, dy: number]> = async (
  context,
  dx,
  dy,
) => {
  at = { x: at.x + dx, y: at.y + dy };
  await context.page.mouse.move(at.x, at.y, { steps: 10 });
};

export const pointerRelease: BrowserCommand<[]> = async (context) => {
  await context.page.mouse.up();
};
