import { type ViewerBarControl } from "@/shared/viewer-bar";
import { type ViewerInfo } from "@/shared/viewers";
import { renderInBrowser } from "@/tests/render-browser";
import { page } from "vitest/browser";
import { expect, it, vi } from "vitest";

import { ViewerBar } from "./viewer-bar";

const PIXQUARE: ViewerInfo = {
  edits: true,
  extensions: ["px"],
  folder: "Skills/pixquare/viewer",
  id: "pixquare",
  name: "Pixquare",
  version: 1,
};

const CONTROLS: ViewerBarControl[] = [
  { id: "prev", kind: "button", label: "Previous" },
  { id: "next", kind: "button", label: "Next" },
  { id: "zoomOut", kind: "button", label: "Zoom Out" },
  { id: "zoomIn", kind: "button", label: "Zoom In" },
  { id: "undo", kind: "button", label: "Undo" },
  { id: "redo", kind: "button", label: "Redo" },
];

function Bar({
  onPress,
  width,
}: {
  onPress: (press: { id: string }) => void;
  width: number;
}) {
  return (
    <div style={{ width }}>
      <ViewerBar
        controls={CONTROLS}
        hasOwnView={false}
        onChoose={() => {}}
        onDetails={undefined}
        onImprove={undefined}
        onPress={onPress}
        viewer={PIXQUARE}
        viewers={[PIXQUARE]}
      />
    </div>
  );
}

// What fits and what folds, from the bar itself: a folded control is out of
// sight, so the role queries can't name it.
const isFolded = (screen: { container: HTMLElement }, at: number) =>
  screen.container
    .querySelector(`[data-bar-control="${String(at)}"]`)
    ?.hasAttribute("data-dropped");
const more = (screen: { container: HTMLElement }) =>
  screen.container.querySelector('[aria-label="More controls"]');

it("folds the controls that don't fit into ⋯ from the last, keeping the name", async () => {
  const onPress = vi.fn();
  const screen = await renderInBrowser(<Bar onPress={onPress} width={300} />);
  await expect.element(screen.getByText("Pixquare")).toBeVisible();
  await expect.poll(() => isFolded(screen, 5)).toBe(true);
  expect(isFolded(screen, 0)).toBe(false);
  await expect
    .element(screen.getByRole("button", { name: /^More/ }))
    .toBeVisible();
  await screen.getByRole("button", { name: /^More/ }).click();
  await page.getByRole("menuitem", { name: "Redo" }).click();
  expect(onPress).toHaveBeenCalledWith({ id: "redo" });
});

it("shows every control and no ⋯ where they fit", async () => {
  const screen = await renderInBrowser(<Bar onPress={() => {}} width={900} />);
  await expect
    .element(screen.getByRole("button", { name: "Redo" }))
    .toBeVisible();
  expect(isFolded(screen, 5)).toBe(false);
  expect(more(screen)?.checkVisibility({ visibilityProperty: true })).toBe(
    false,
  );
});
