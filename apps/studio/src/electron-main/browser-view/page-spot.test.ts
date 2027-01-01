import { type WebContents } from "electron";
import { expect, it, vi } from "vitest";

import { readPageSpot } from "./page-spot";

vi.mock("./log", () => ({ log: { warn: vi.fn() } }));

const HEADING = {
  box: { height: 20, width: 100, x: 5, y: 8 },
  isPicked: false,
  isWhole: false,
  name: "h1",
  path: "h1",
  role: "",
  tag: "<h1>",
  text: "Dinner menu",
};

/** A page at 200% that answers with `answer`, and the script it was asked to run. */
function pageAnswering(answer: () => Promise<unknown>) {
  const run = vi.fn((_world: number, _scripts: { code: string }[]) => answer());
  // Cast: the double carries only what reading a spot asks of a page.
  const guest = {
    executeJavaScriptInIsolatedWorld: run,
    getZoomFactor: () => 2,
  } as unknown as WebContents;
  return { guest, run };
}

const PRESS = { selectionText: "menu", x: 30, y: 40 };

it("asks at the page's own px and answers in the window's", async () => {
  const { guest, run } = pageAnswering(() => Promise.resolve(HEADING));

  const spot = await readPageSpot(guest, PRESS);

  expect(run.mock.lastCall?.[1][0]?.code).toMatch(/\(15, 20, "menu"\)$/);
  expect(spot).toMatchInlineSnapshot(`
    {
      "box": {
        "height": 40,
        "width": 200,
        "x": 10,
        "y": 16,
      },
      "context": "In the page it is \`<h1>\` at \`h1\`.
    They clicked on the word “menu” in it.",
      "excerpt": "Dinner menu",
      "target": "Heading",
    }
  `);
});

it("still gives the point when the page can't be read", async () => {
  const { guest } = pageAnswering(() => Promise.reject(new Error("gone")));

  expect(await readPageSpot(guest, PRESS)).toMatchObject({
    box: { x: 30, y: 40 },
    target: "Part of the page",
  });
});
