// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

/** The room the sidebar takes and the width its handle reports, at each of the next frames. */
function widthsOverFrames(frames: number) {
  const handle = document.querySelector(
    '[role="separator"][aria-label="Resize the sidebar"]',
  );
  const list = document.querySelector<HTMLElement>("[data-group-list]");
  return new Promise<{ drawn: number; reported: number }[]>((resolve) => {
    const widths: { drawn: number; reported: number }[] = [];
    const read = () => {
      widths.push({
        drawn: Math.round(list?.getBoundingClientRect().right ?? 0),
        reported: Number(handle?.getAttribute("aria-valuenow")),
      });
      if (widths.length < frames) {
        requestAnimationFrame(read);
      } else {
        resolve(widths);
      }
    };
    requestAnimationFrame(read);
  });
}

it("holds the sidebar at one width in a window too narrow for its stored width", async () => {
  await page.viewport(1280, 800);
  await renderAppWindow();
  await settled();
  const [wide] = await widthsOverFrames(1);
  try {
    // Too narrow for the group to keep its least beside the sidebar as stored.
    await page.viewport(800, 800);
    await settled();
    // Past the frames the narrowed sidebar takes to redraw.
    await widthsOverFrames(4);
    const widths = await widthsOverFrames(8);
    const [first] = widths;
    expect(first?.reported).toBeLessThan(wide?.reported ?? 0);
    expect(widths).toEqual(
      widths.map(() => ({ drawn: first?.reported, reported: first?.reported })),
    );
  } finally {
    await page.viewport(1280, 800);
  }
});
