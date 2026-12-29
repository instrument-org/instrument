import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { KEEP_MENU_CLOSED_SOURCE } from "./control-popup-scripts";

// The guest runs this on the element under a press, by the debugger; here it
// runs as source in the page's own world, and gets the same trusted events.
const keepMenuClosed = (element: Element, limit = 5000): unknown => {
  // oxlint-disable-next-line no-eval -- the script is source text by design
  const script = (0, eval)(`(${KEEP_MENU_CLOSED_SOURCE})`) as (
    this: Element,
    limit: number,
  ) => unknown;
  return script.call(element, limit);
};

const OPTIONS = `<option>One</option><option>Two</option>`;

function show(html: string) {
  document.body.innerHTML = html;
  const select = document.querySelector("select");
  if (!select) {
    throw new Error("fixture missing its select");
  }
  return select;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("a press on a dropdown", () => {
  it("focuses it with its menu closed, once", async () => {
    const select = show(`<select>${OPTIONS}</select>`);
    const heard: string[] = [];
    for (const type of ["mousedown", "mouseup", "click"]) {
      select.addEventListener(type, () => heard.push(type));
    }

    expect(keepMenuClosed(select)).toBe("menu");
    await userEvent.click(select);

    expect(select.matches(":open")).toBe(false);
    expect(document.activeElement).toBe(select);
    expect(heard).toEqual(["mousedown", "mouseup", "click"]);

    // The next press is the person's.
    await userEvent.click(select);
    expect(select.matches(":open")).toBe(true);
  });

  it("opens the menu when the press it was kept closed for never came", async () => {
    const select = show(`<select>${OPTIONS}</select>`);

    keepMenuClosed(select, 0);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    await userEvent.click(select);

    expect(select.matches(":open")).toBe(true);
  });

  it("opens options the page draws itself", async () => {
    const select = show(
      `<style>select, ::picker(select) { appearance: base-select; }</style><select>${OPTIONS}</select>`,
    );

    expect(keepMenuClosed(select)).toBe("");
    await userEvent.click(select);

    expect(select.matches(":open")).toBe(true);
  });

  it("leaves a list that shows its options in place alone", () => {
    expect(keepMenuClosed(show(`<select size="2">${OPTIONS}</select>`))).toBe(
      "",
    );
  });
});
