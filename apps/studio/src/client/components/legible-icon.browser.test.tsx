import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";

import { LegibleIcon } from "./legible-icon";

const svg = (body: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`)}`;
const square = (fill: string) =>
  svg(`<path fill="${fill}" d="M2 2h12v12H2z"/>`);

beforeEach(() => {
  document.documentElement.classList.add("dark");
});
afterEach(() => {
  document.documentElement.classList.remove("dark");
});

/** What an icon shows, once per change to it, until it settles on `src`. */
async function shownUntil(image: HTMLImageElement, src: string) {
  const seen: string[] = [];
  const look = () => {
    const hidden = image.classList.contains("opacity-0");
    const now = hidden
      ? "hidden"
      : `${image.src === src ? "new" : "old"}${image.classList.contains("invert") ? " lightened" : ""}`;
    if (seen.at(-1) !== now) {
      seen.push(now);
    }
    return now.startsWith("new");
  };
  await new Promise<void>((resolve) => {
    if (look()) {
      resolve();
      return;
    }
    const observer = new MutationObserver(() => {
      if (look()) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(image, { attributes: true });
  });
  return seen;
}

function iconOf(container: HTMLElement) {
  const image = container.querySelector("img");
  if (!image) {
    throw new Error("No icon");
  }
  return image;
}

it.each([
  ["dark ink", square("#2b2b2d"), "new lightened"],
  ["a deep red, dark by luma alone", square("#b1060f"), "new"],
  [
    "a dark tile with a small light mark",
    svg('<path d="M0 0h16v16H0z"/><path fill="#fff" d="M6 6h4v4H6z"/>'),
    "new",
  ],
  [
    "dark ink with a half for the dark scheme",
    svg(
      '<style>path{fill:#111}@media(prefers-color-scheme:dark){path{fill:#fff}}</style><path d="M2 2h12v12H2z"/>',
    ),
    "new",
  ],
])("shows %s only once it is read", async (_name, src, settled) => {
  const { container } = render(<LegibleIcon alt="" src={src} />);
  expect(await shownUntil(iconOf(container), src)).toEqual(["hidden", settled]);

  const again = render(<LegibleIcon alt="" src={src} />);
  expect(await shownUntil(iconOf(again.container), src)).toEqual([settled]);
});

it("keeps the icon before a new one up until the new one is read", async () => {
  const first = square("#222");
  const second = square("#0f0");
  const { container, rerender } = render(<LegibleIcon alt="" src={first} />);
  const image = iconOf(container);
  await shownUntil(image, first);

  rerender(<LegibleIcon alt="" src={second} />);
  expect(await shownUntil(image, second)).toEqual(["old lightened", "new"]);
});

it("reports an icon that does not load, and shows it as it is in light", async () => {
  const broken = "data:image/png;base64,AAAA";
  await new Promise<void>((resolve) => {
    render(<LegibleIcon alt="" onError={() => resolve()} src={broken} />);
  });

  const dark = square("#232323");
  const { container } = render(<LegibleIcon alt="" src={dark} />);
  const image = iconOf(container);
  await shownUntil(image, dark);
  act(() => {
    document.documentElement.classList.remove("dark");
  });
  await expect.poll(() => image.className).not.toContain("invert");
});
