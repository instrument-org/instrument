import { codeLinesOf } from "@/shared/code-lines";
import { syntaxLanguage } from "@/shared/syntax-highlight";
import { beforeAll, expect, it } from "vitest";

import { colorCode } from "./message-code-colors";

beforeAll(async () => {
  await syntaxLanguage("json")?.load();
});

/** Each line's colored words, or null for a line left plain. */
function colorsOf(text: string) {
  const lines = text.split("\n");
  return colorCode(lines, codeLinesOf(lines)).colored.map(
    (line, index) =>
      line && line.tokens.map(({ from, to }) => lines[index]?.slice(from, to)),
  );
}

it.each([
  ["closed code", 'a\n```json\n{\n  "b": 1\n```\nc', [3]],
  ["code still being typed", '```json\n{\n  "b": 1', [2]],
])("colors %s from the line after its backticks", (_case, text, [line = 0]) => {
  const colors = colorsOf(text);
  expect(colors[line]).toEqual(['"b"', "1"]);
  expect(colors[line - 2]).toBeUndefined();
});

it("leaves code naming no language plain", () => {
  expect(colorsOf('```\n{ "b": 1 }\n```')).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

it("asks for a grammar only once there is code to color", () => {
  const toLoad = (text: string) => {
    const lines = text.split("\n");
    return colorCode(lines, codeLinesOf(lines)).toLoad.map(({ name }) => name);
  };
  expect(toLoad("```ruby")).toEqual([]);
  expect(toLoad("```ruby\nputs 1")).toEqual(["Ruby"]);
});
