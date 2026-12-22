import { expect, it } from "vitest";

import { codeLinesOf } from "./code-lines";

/** `f` for a line of backticks, `c` for one between them, `.` for words. */
const drawn = (text: string) =>
  codeLinesOf(text.split("\n"))
    .map((line) => (line ? (line.isFence ? "f" : "c") : "."))
    .join("");

it.each([
  ["words around code", "a\n```bash\nls\n```\nb", ".fcf."],
  ["code still being typed", "a\n```\nls\n", ".fcc"],
  ["shorter backticks inside", "````\n```\n````\nb", "fcf."],
  ["backticks with a language, which close nothing", "```\n```js\n```", "fcf"],
  ["inline code on one line", "```ls``` works\nb", ".."],
  ["two blocks", "```\n```\n\n```\na\n```", "ff.fcf"],
])("reads %s", (_case, text, expected) => {
  expect(drawn(text)).toBe(expected);
});
