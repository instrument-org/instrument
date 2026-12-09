import { describe, expect, it } from "vitest";

import { guideStepsIn } from "./guide-steps";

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
});
