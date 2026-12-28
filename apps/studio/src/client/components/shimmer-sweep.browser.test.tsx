import { expect, it } from "vitest";

import { renderInBrowser } from "@/tests/render-browser";

import { BorderSweep, IconGlint, ShimmerSweep } from "./shimmer-sweep";

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** How far through its pass each glint is, all read at one moment. */
const passes = () =>
  document
    .getAnimations()
    .map((animation) => animation.effect?.getComputedTiming().progress);

it("keeps every glint in step, whenever each one appeared", async () => {
  // The browser setup cuts every animation to no length.
  const length = document.createElement("style");
  length.textContent = `.shimmer-sweep.shimmer-sweep::after,
    .border-sweep.border-sweep::after,
    .icon-glint.icon-glint { animation-duration: 3s !important }`;
  document.head.append(length);

  const names = (count: number) =>
    ["One", "Two"].slice(0, count).map((name) => (
      <span className="shiny-text" key={name}>
        {name}
        <ShimmerSweep text={name} />
      </span>
    ));
  const screen = await renderInBrowser(<div>{names(1)}</div>);
  await frame();
  await frame();
  await screen.rerender(
    <div>
      {names(2)}
      <BorderSweep />
      <IconGlint>i</IconGlint>
    </div>,
  );

  const [first, ...rest] = passes();
  expect(first).toBeGreaterThan(0);
  expect(rest).toEqual([first, first, first]);
  length.remove();
});
