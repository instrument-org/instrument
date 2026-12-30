import { describe, expect, it } from "vitest";

import { firstRequestIn, guideStepsIn, guideTitleIn } from "./guide-steps";

describe("guideStepsIn", () => {
  it("reads each step's id and name as the page shows it, in file order", () => {
    const html = `
      <main>
        <section data-step="gather" class="g-step">
          <div class="g-step-in"><span class="g-num">1</span>
            <h2>Download the
              results <span class="g-optional">Optional</span></h2>
            <template data-prompt><section data-step="inside"><h2>Never shown</h2></section></template>
          </div>
        </section>
        <section class="g-step g-place"><p>On your phone</p></section>
        <section data-step="visit" data-title="Step 2 · Get ready"></section>
        <section data-step="end"></section>
      </main>`;

    expect(guideStepsIn(html)).toMatchInlineSnapshot(`
      [
        {
          "id": "gather",
          "title": "Download the results",
        },
        {
          "id": "visit",
          "title": "Step 2 · Get ready",
        },
        {
          "id": "end",
          "title": "end",
        },
      ]
    `);
  });

  // A page can hide a step, so what it is called reaches the agent in the
  // app's own note with nobody having seen it.
  it("holds each name to one line of a name's length, and the steps to fifty", () => {
    const steps = guideStepsIn(
      `<section data-step="a" data-title="Sort&#10;&#10;${"now ".repeat(100)}"></section>
      <section data-step="${"b".repeat(101)}" data-title="Its id is no name a step has"></section>
      ${`<section data-step="c"></section>`.repeat(60)}`,
    );

    expect(steps[0]).toEqual({
      id: "a",
      title: `Sort ${"now ".repeat(100)}`.slice(0, 120),
    });
    expect(steps[1]?.id).toBe("c");
    expect(steps).toHaveLength(50);
  });
});

describe("guideTitleIn", () => {
  it("reads the title as a browser's tab shows it", () => {
    expect(
      guideTitleIn("<title>Q&amp;A and planning &#8211;\n a guide</title>"),
    ).toBe("Q&A and planning \u2013 a guide");
    expect(guideTitleIn("<title> </title>")).toBeUndefined();
  });
});

describe("firstRequestIn", () => {
  const page = (button: string) => `<main>
    <section data-step="extra" data-optional><h2>Before you start</h2></section>
    <section data-step="find">
      <span class="g-num">1</span>
      <h2>Find the\n        better price <span class="g-optional">5 min</span></h2>
      <template data-prompt>
Open my bill &amp; read it.

Then list the plans.
</template>
      ${button}
    </section>
    <section data-step="call"><button data-start>Start</button></section>
  </main>`;

  it("reads the first step's request as its own button sends it", () => {
    expect(firstRequestIn(page("<button data-start>Start</button>"))).toEqual({
      step: "find",
      title: "Step 1 · Find the better price",
      words: "Open my bill & read it.\n\nThen list the plans.",
    });
  });

  it.each([
    ["offers a choice", `<button data-start data-choice="a">A</button>`],
    ["is the person's to do", "<button data-done>Done</button>"],
  ])("reads none where the first step %s", (_, button) => {
    expect(firstRequestIn(page(button))).toBeUndefined();
  });
});
