import { keepsSwipe } from "@/shared/trackpad-swipe";
import { afterEach, expect, it } from "vitest";

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("style");
});

const WIDE = `<div style="width:2000px;height:100px"></div>`;

it.each([
  { html: `<div style="overflow-x:auto">${WIDE}</div>`, keeps: false },
  {
    html: `<div style="overflow-x:auto;overscroll-behavior-x:contain">${WIDE}</div>`,
    keeps: true,
  },
  {
    // A chat's own scroller, which goes only up and down.
    html: `<div style="overflow:hidden auto;overscroll-behavior:contain">${WIDE}</div>`,
    keeps: false,
  },
  {
    html: `<div style="overflow-x:auto;overscroll-behavior-x:contain"><p style="height:100px;margin:0">fits</p></div>`,
    keeps: false,
  },
])("a page that is $html keeps the swipe: $keeps", ({ html, keeps }) => {
  document.body.innerHTML = `<div style="position:fixed;inset:0">${html}</div>`;
  expect(keepsSwipe(50, 50)).toBe(keeps);
});

it("keeps the swipe of a page that opts out as a whole", () => {
  document.body.innerHTML = `<div style="position:fixed;inset:0">words</div>`;
  document.documentElement.style.overscrollBehaviorX = "none";
  expect(keepsSwipe(50, 50)).toBe(true);
});
