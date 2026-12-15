import {
  pageOfSide,
  SCREEN_UP,
  sideShowingPage,
} from "@/client/lib/keyboard-place";
import { BrowserTargetIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

function side(html: string, attributes = "") {
  const element = document.createElement("div");
  element.innerHTML = `<div data-group-side="0" ${attributes}>${html}</div>`;
  return element.firstElementChild!;
}

/** A file tab's screen drawing its file as a page, up or kept behind the tab up. */
function hostedScreen(tab: string, { isUp }: { isUp: boolean }) {
  return `<div ${isUp ? SCREEN_UP : "inert"}><div data-hosted-page-tab="${tab}"></div></div>`;
}

describe("pageOfSide", () => {
  it.each([
    [
      "a page tab",
      side("", 'data-page-tab="tab_01M7EKJA7JST69N0RVMKWTP7Q8"'),
      "tab_01M7EKJA7JST69N0RVMKWTP7Q8",
    ],
    [
      "a file tab drawing its file as a page",
      side(hostedScreen("tab_01M7EKJA7JST69N0RVMKWTP7Q9", { isUp: true })),
      "tab_01M7EKJA7JST69N0RVMKWTP7Q9",
    ],
    [
      "the file tab up, behind which other files' pages are kept",
      side(
        hostedScreen("tab_01M7EKJA7JST69N0RVMKWTP7Q1", { isUp: false }) +
          hostedScreen("tab_01M7EKJA7JST69N0RVMKWTP7Q2", { isUp: false }) +
          hostedScreen("tab_01M7EKJA7JST69N0RVMKWTP7Q3", { isUp: true }),
      ),
      "tab_01M7EKJA7JST69N0RVMKWTP7Q3",
    ],
  ])("means the page of %s", (_, element, tab) => {
    expect(pageOfSide(element)).toBe(BrowserTargetIdSchema.parse(tab));
  });

  it("means none for a side showing no page", () => {
    expect(pageOfSide(side("<div></div>"))).toBeNull();
  });

  it("means none for a side whose tab up shows no page, though a kept one does", () => {
    expect(
      pageOfSide(
        side(
          hostedScreen("tab_01M7EKJA7JST69N0RVMKWTP7Q1", { isUp: false }) +
            `<div ${SCREEN_UP}></div>`,
        ),
      ),
    ).toBeNull();
  });
});

describe("sideShowingPage", () => {
  /** A split with `left` drawn on the left side and a tab with no page on the right, which has the keyboard. */
  function split(left: string) {
    const sides = document.createElement("div");
    sides.setAttribute("data-group-sides", "");
    sides.innerHTML = `<div data-group-side="0">${left}</div><div data-group-side="1" data-keyboard=""><div ${SCREEN_UP}></div></div>`;
    const [leftSide, rightSide] = sides.querySelectorAll("[data-group-side]");
    return { leftSide: leftSide!, rightSide: rightSide! };
  }
  const page = BrowserTargetIdSchema.parse("tab_01M7EKJA7JST69N0RVMKWTP7Q8");

  it("finds the side whose file tab up draws the page, from either side", () => {
    const { leftSide, rightSide } = split(
      hostedScreen("tab_01M7EKJA7JST69N0RVMKWTP7Q8", { isUp: true }),
    );
    expect(sideShowingPage(leftSide, page)).toBe(leftSide);
    expect(sideShowingPage(rightSide, page)).toBe(leftSide);
  });

  it("finds the side a page tab is up on", () => {
    const { rightSide } = split("");
    rightSide.setAttribute("data-page-tab", "tab_01M7EKJA7JST69N0RVMKWTP7Q8");
    expect(sideShowingPage(rightSide, page)).toBe(rightSide);
  });

  it("finds none for a page kept behind the file tab up", () => {
    const { rightSide } = split(
      hostedScreen("tab_01M7EKJA7JST69N0RVMKWTP7Q8", { isUp: false }) +
        `<div ${SCREEN_UP}></div>`,
    );
    expect(sideShowingPage(rightSide, page)).toBeNull();
  });
});
