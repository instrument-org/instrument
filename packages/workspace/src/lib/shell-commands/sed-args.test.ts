import { expect, it } from "vitest";

import {
  gnuSedArgs,
  sedEdits,
  sedReads,
  sedUnwritten,
  sedWrites,
} from "./sed-args";

it.each<[string, string[]]>([
  ["/tmp/d a.txt b.txt", ["a.txt", "b.txt"]],
  ["-n -e /a/p -e /b/p a.txt", ["a.txt"]],
  ["-ne /a/p a.txt", ["a.txt"]],
  ["-f prog.sed a.txt", ["prog.sed", "a.txt"]],
  ["--file=prog.sed a.txt", ["prog.sed", "a.txt"]],
  ["--expr /a/d a.txt", ["a.txt"]],
  ["-l 5 l a.txt", ["a.txt"]],
  // An option may follow the operands, and `-i` never takes the next one.
  ["s/a/b/ a.txt -i", ["a.txt"]],
  ["-i s/a/b/ a.txt", ["a.txt"]],
  ["-n -- /a/p -x", ["-x"]],
])("sed %s", (line, expected) => {
  expect(sedReads(line.split(" "))).toEqual(expected);
});

it("writes its files only in place", () => {
  expect(sedWrites(["s/a/b/", "a.txt"])).toEqual([]);
  expect(sedWrites(["-Ei.bak", "s/a/b/", "a.txt"])).toEqual(["a.txt"]);
  expect(sedEdits(["-Ei.bak", "s/a/b/", "a.txt"])).toEqual({
    files: [2],
    suffix: ".bak",
  });
});

it.each<[string[], string[]]>([
  [
    ["-i", "", "s/a/b/", "a.txt"],
    ["-i", "s/a/b/", "a.txt"],
  ],
  [
    ["-Ei", "", "-e", "s/a/b/", "a.txt"],
    ["-Ei", "-e", "s/a/b/", "a.txt"],
  ],
  [
    ["-i", ".bak", "s/a/b/", "a.txt"],
    ["-i.bak", "s/a/b/", "a.txt"],
  ],
  [
    ["-i", "s/a/b/", "a.txt"],
    ["-i", "s/a/b/", "a.txt"],
  ],
  [
    ["s/a//", "", "-i"],
    ["s/a//", "", "-i"],
  ],
  // The empty argument belongs to the option before it.
  [
    ["-e", "-i", "", "a.txt"],
    ["-e", "-i", "", "a.txt"],
  ],
])("spells %j as GNU sed does", (args, expected) => {
  expect(gnuSedArgs(args)).toEqual(expected);
});

it("names the file a script could not write", () => {
  const stderr =
    "sed: couldn't open file /Users/sam/a: b.txt: Operation not permitted\n";
  expect(sedUnwritten(["w /Users/sam/a: b.txt"], stderr)).toBe(
    "/Users/sam/a: b.txt",
  );
  expect(sedUnwritten(["-f", "/Users/sam/a: b.txt"], stderr)).toBeUndefined();
});
