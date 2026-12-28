import { expect, it } from "vitest";

import { renderInBrowser } from "@/tests/render-browser";

import { Spinner } from "./spinner";

/** How far through its turn each spinner is, all read at one moment. */
const turns = () =>
  [...document.querySelectorAll(".animate-spinner")].map(
    (ring) =>
      ring.getAnimations()[0]?.effect?.getComputedTiming().progress ?? null,
  );

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

it("turns every spinner in step, whenever each one appeared or came back", async () => {
  // The browser setup cuts every animation to no length.
  const length = document.createElement("style");
  length.textContent = ".animate-spinner { animation-duration: 1s !important }";
  document.head.append(length);

  const first = <Spinner delay={0} key="first" />;
  const screen = await renderInBrowser(<div>{first}</div>);
  await frame();
  await frame();
  await screen.rerender(
    <div>
      {first}
      <Spinner delay={0} key="second" />
    </div>,
  );

  // In step before the second one's `animationstart`, which comes a frame in.
  const [a, b] = turns();
  expect(a).not.toBeNull();
  expect(b).toBe(a);

  const second = document.querySelectorAll<HTMLElement>("[role=status]")[1];
  second?.style.setProperty("display", "none");
  await frame();
  await frame();
  second?.style.removeProperty("display");

  await expect
    .poll(() => {
      const [kept, shownAgain] = turns();
      return typeof kept === "number" && kept === shownAgain;
    })
    .toBe(true);
  length.remove();
});
