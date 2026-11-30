import { pageOfSide, SCREEN_UP } from "@/client/lib/keyboard-place";
import { browserTargetOf } from "@instrument-org/workspace/client";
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
    expect(pageOfSide(element)).toBe(browserTargetOf(tab));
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
