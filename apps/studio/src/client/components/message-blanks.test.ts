import { expect, it } from "vitest";

import { blanksIn } from "./message-blanks";

it.each([
  ["Hi [Name], see you on [day].", 2],
  ["[what he did when the pipe burst]", 1],
  ["see [the plan](https://example.com)", 0],
  ["rows[key] = [[Wiki link]] and [ref][plan]", 0],
  ["- [x] done, - [ ] not, as noted [1]", 0],
])("counts the blanks in %j", (text, count) => {
  expect(blanksIn(text)).toBe(count);
});
