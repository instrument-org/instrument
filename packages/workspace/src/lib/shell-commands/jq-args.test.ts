import { expect, it } from "vitest";

import { jqReads } from "./jq-args";

it.each<[string, string[]]>([
  [".. a.json b.json", ["a.json", "b.json"]],
  ["-r .x a.json", ["a.json"]],
  ["--arg k v .x a.json", ["a.json"]],
  ["--indent 2 .x a.json", ["a.json"]],
  ["-n --slurpfile all a.json $all", ["a.json"]],
  ["-L lib .x a.json", ["lib", "a.json"]],
  ["-f filter.jq a.json", ["filter.jq", "a.json"]],
  ["-rf filter.jq a.json", ["filter.jq", "a.json"]],
  ["-n $ARGS --args one two", []],
  ["-n --args $ARGS one two", []],
  [".x -- -odd.json", ["-odd.json"]],
])("jq %s", (line, expected) => {
  expect(jqReads(line.split(" "))).toEqual(expected);
});
