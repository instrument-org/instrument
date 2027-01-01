import assert from "node:assert/strict";
import { test } from "node:test";

import { ownPlaces, readMap } from "./source-places.mjs";

void test("a stack is told by our own functions, past a library's or a script of the run's, at the lines they were written on", async () => {
  // Two served lines: the first from line 1 of box.ts, the second from line 3, column 2.
  const map = { mappings: "AAAA;AAEE", sources: ["box.ts"], sourcesContent: ["one();\n\n  three();"], version: 3 };
  const served = `one();\nthree();\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}`;
  const stack = `Error
    at <anonymous>:1:20
    at focus (http://localhost:5173/node_modules/.vite/deps/view.js:10:3)
    at Object.send (http://localhost:5173/client/box.ts?t=4:2:1)
    at t5 (http://localhost:5173/client/box.ts?t=4:1:1)`;
  const places = await ownPlaces(stack, () => readMap(served));
  assert.deepEqual(places.map(({ code, line, name }) => [name, line, code[0].trim()]), [["send", 3, "three();"], ["", 1, "one();"]]);
});
