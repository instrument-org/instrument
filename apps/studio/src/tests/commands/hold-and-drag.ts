import type { BrowserCommand } from "vitest/node";

/**
 * The node half of `holdAndDrag` (see [../hold-and-drag.ts](../hold-and-drag.ts)
 * for the half a test calls). Registered in `vitest.config.ts`.
 *
 * Playwright's `dragTo`, behind `userEvent.dragAndDrop`, moves the moment it
 * presses, so it cannot hold a press still first; the page's mouse can. Both
 * elements are found in `context.iframe`, the test's own frame, and their
 * boxes are in the page's coordinates, which the mouse takes.
 */
export const holdAndDrag: BrowserCommand<
  [source: string, target: string, holdMs: number]
> = async (context, source, target, holdMs) => {
  if (context.provider.name !== "playwright") {
    throw new Error(
      `holdAndDrag needs the playwright provider, got ${context.provider.name}.`,
    );
  }
  const from = await context.iframe.locator(source).boundingBox();
  const to = await context.iframe.locator(target).boundingBox();
  if (!from || !to) {
    throw new Error("holdAndDrag: an element is not on the page.");
  }
  const { mouse } = context.page;
  await mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await mouse.down();
  await context.page.waitForTimeout(holdMs);
  await mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await mouse.up();
};
