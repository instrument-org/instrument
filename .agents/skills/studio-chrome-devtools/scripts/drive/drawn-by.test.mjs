import assert from "node:assert/strict";
import { test } from "node:test";

import { drawnByLines } from "./drawn-by.mjs";

void test("a build that keeps no record of its JSX says so, and is not taken for something React did not draw", async () => {
  const rows = [{ stack: "", type: "<button>" }];
  assert.match((await drawnByLines({ rows }, () => undefined))[0], /^This build keeps no record/);
  assert.deepEqual(await drawnByLines({ rows: [] }, () => undefined), ["Nothing React drew is there."]);
});
