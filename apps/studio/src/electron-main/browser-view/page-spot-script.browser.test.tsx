import { afterEach, describe, expect, it } from "vitest";

import { PAGE_SPOT_SOURCE } from "./page-spot-script";

// The guest runs the script as source in an isolated world; here it runs as
// source in the page's own world, which reads the same DOM.
const spotOf = (selector: string, selected = "") => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  if (!box) {
    throw new Error(`Nothing matches ${selector}`);
  }
  // oxlint-disable-next-line no-eval -- the script is source text by design
  const run = (0, eval)(`(${PAGE_SPOT_SOURCE})`) as (
    x: number,
    y: number,
    selected: string,
  ) => Record<string, unknown>;
  const { box: found, ...spot } = run(box.x + 4, box.y + 4, selected);
  return { found, spot };
};

afterEach(() => {
  getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

describe("the page spot script", () => {
  it("answers with the element under the point, and one word selected changes nothing", () => {
    document.body.innerHTML = `<main id="menu"><p>Soup</p><p class="price">Bread and butter</p></main>`;

    const { found, spot } = spotOf(".price", "Bread");

    expect(spot).toMatchInlineSnapshot(`
      {
        "isPicked": false,
        "isWhole": false,
        "name": "p",
        "path": "#menu > p:nth-of-type(2)",
        "role": "",
        "tag": "<p class="price">",
        "text": "Bread and butter",
      }
    `);
    expect(found).toMatchObject({
      height: document.querySelector(".price")?.getBoundingClientRect().height,
    });
  });

  it("answers with the words selected when there are several", () => {
    document.body.innerHTML = `<p style="width: 400px">Fresh bread and butter</p>`;
    const text = document.querySelector("p")?.firstChild;
    if (!text) {
      throw new Error("No words to select");
    }
    getSelection()?.setBaseAndExtent(text, 0, text, 11);

    const { found, spot } = spotOf("p", "Fresh bread");

    expect(spot).toMatchObject({ isPicked: true, text: "Fresh bread" });
    expect((found as DOMRect).width).toBeLessThan(200);
  });

  it("takes a drawing whole rather than one of its shapes", () => {
    document.body.innerHTML = `<svg width="80" height="80"><g><rect width="80" height="80" /></g></svg>`;

    expect(spotOf("svg").spot).toMatchObject({ name: "svg" });
  });

  it("says when the point is on nothing but the page", () => {
    document.body.innerHTML = `<div style="height: 80px"></div>`;
    document.querySelector("div")?.style.setProperty("pointer-events", "none");

    expect(spotOf("div").spot).toMatchObject({ isWhole: true });
  });
});
