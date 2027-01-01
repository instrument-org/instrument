import assert from "node:assert/strict";
import { test } from "node:test";

import { happenedLines, pressText } from "./happened.mjs";

const press = {
  box: { height: 40, width: 200, x: 100, y: 300 },
  boxAtUp: { height: 40, width: 200, x: 100, y: 240 },
  clicked: "form",
  down: 'button "Green"',
  kind: "press",
  up: "form",
  upAfterMs: 80.4,
  x: 180,
  y: 330,
};

void test("a press whose control moved away before it let go says how far and where the click went", () => {
  assert.equal(
    pressText(press),
    'The last press, at 180,330, went down on button "Green" (200×40 at 100,300); that had moved to 100,240 (60 px up) when the press let go 80 ms later; it let go on form; the click went to form.',
  );
  assert.match(pressText({ ...press, boxAtUp: undefined }), /was gone from the window 80 ms later/);
  assert.match(pressText(press, "div.title-bar"), /a window drag region covers that point \(div\.title-bar\)/);
});

void test("steps in which nothing happened are left out of what led up to a failure", async () => {
  const step = (at, text) => ({ at, kind: "step", text });
  const lines = await happenedLines([step(0, "▸ look"), step(5, "▸ click"), { at: 6, kind: "key", text: "key Enter" }, step(9, "▸ see")]);
  assert.deepEqual(lines, ["    5 ms  ▸ click", "    6 ms  key Enter"]);
});
