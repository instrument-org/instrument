// First: React reads the counter's hook as it loads.
import "@/tests/render-count";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { WorkspaceStoppedError } from "@/client/rpc/host-link";
import { renderAppWindow } from "@/tests/app-window";
import { LAUNCH_SHAPE_HTML, launchShapeCss } from "@/shared/launch-shape";
import { afterEach, expect, it } from "vitest";

/**
 * A window drawn before main has answered what it opens on (as on a laptop,
 * where the window is up before the workspace is) keeps the shape the
 * preload draws under the page (`launch-shape.ts`) until its frame is up,
 * rather than covering it with a frame whose card stands where no card of
 * the window does and then moving the card back.
 */

/** Where the shape's card stands: clear of a sidebar at the left, as a window left with one keeps it. */
const INSETS = { left: 300, right: 8 };

let drawn: Element[] = [];
afterEach(() => {
  for (const element of drawn) {
    element.remove();
  }
  drawn = [];
});

/** The shape as the preload draws it, appended to the document's root. */
function drawLaunchShape() {
  const root = document.documentElement;
  const style = document.createElement("style");
  style.textContent = launchShapeCss({
    insets: INSETS,
    isMac: true,
    zoom: 1,
  });
  root.append(style);
  root.insertAdjacentHTML("beforeend", LAUNCH_SHAPE_HTML);
  drawn = [style, root.lastElementChild].filter((each) => each !== null);
}

/**
 * The topmost element drawing a color at a point: the first under it with a
 * background that is not transparent. The body's is left out: with none on
 * the root, it is drawn as the canvas's, under everything.
 */
function paintedAt(x: number, y: number): Element | undefined {
  return document.elementsFromPoint(x, y).find((element) => {
    const { backgroundColor } = getComputedStyle(element);
    return (
      element !== document.body &&
      backgroundColor !== "transparent" &&
      backgroundColor !== "rgba(0, 0, 0, 0)"
    );
  });
}

it("shows the window's shape, not a card of its own, until the window opens", async () => {
  drawLaunchShape();
  await renderAppWindow({ opened: false });
  const height = window.innerHeight;
  // Where the sidebar will stand, left of the shape's card, and the card's
  // middle: the shape's own parts, with nothing of the page over them.
  const sidebar = paintedAt(INSETS.left / 2, height / 2);
  const card = paintedAt(
    (INSETS.left + window.innerWidth - INSETS.right) / 2,
    height / 2,
  );
  expect(sidebar?.className).toBe("launch-shape");
  expect(card?.className).toBe("launch-shape-card");
});

it("says the app needs to restart when no run of the workspace is left to open it", async () => {
  const screen = await renderAppWindow({ opened: false });
  sharedQueryClient
    .getQueryCache()
    .find({ queryKey: rpcClient.workspace.window.ensure.queryKey() })
    ?.setState({
      error: new WorkspaceStoppedError(new Promise(() => undefined)),
      status: "error",
    });
  await expect
    .element(screen.getByText("Instrument needs to restart"))
    .toBeVisible();
});
