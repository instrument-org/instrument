import { expect, it } from "vitest";

import { awkReads, awkUnwritten, awkWrites } from "./awk-args";

it.each<[string, string[]]>([
  ["/tmp/ a.txt b.txt", ["a.txt", "b.txt"]],
  ["-F , {print} a.csv", ["a.csv"]],
  ["-F, -v n=1 {print} a.csv", ["a.csv"]],
  ["-F, {print} OFS=; a.csv", ["a.csv"]],
  ["-f prog.awk a.csv", ["prog.awk", "a.csv"]],
  ["-fprog.awk a.csv", ["prog.awk", "a.csv"]],
  ["--file=prog.awk a.csv", ["prog.awk", "a.csv"]],
  ["-E prog.awk -odd.csv", ["prog.awk", "-odd.csv"]],
  ["-e {print} a.csv", ["a.csv"]],
  ["--csv {print} a.csv", ["a.csv"]],
  ["-i inplace -v x=1 {print} a.csv", ["a.csv"]],
  ["-i lib/x.awk {print} a.csv", ["lib/x.awk", "a.csv"]],
  ["-- {print} a.csv", ["a.csv"]],
  ["-", []],
])("awk %s", (line, expected) => {
  expect(awkReads(line.split(" "))).toEqual(expected);
});

it.each<[string, string[]]>([
  ["-o./tidy.awk {print} a.csv", ["./tidy.awk"]],
  ["--profile=out.awk {print} a.csv", ["out.awk"]],
  ["-F, {print} a.csv", []],
])("awk %s writes", (line, expected) => {
  expect(awkWrites(line.split(" "))).toEqual(expected);
});

it("names the file a redirect could not write", () => {
  expect(
    awkUnwritten(
      [],
      "awk: cmd. line:1: (FILENAME=a FNR=1) fatal: cannot redirect to `/Users/sam/it's.txt': Operation not permitted\n",
    ),
  ).toBe("/Users/sam/it's.txt");
});
