import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";

import {
  importDistances,
  pickBrowserTests,
  pickNearest,
  readImports,
} from "./nearest-tests.ts";

/** Test files `count` imports from the change, in a folder of their own. */
const testsAt = (distance: number | undefined, ...names: string[]) =>
  names.map((name) => ({ distance, file: `/repo/far/${name}.test.ts` }));

it("runs every test when they are within the limit", () => {
  expect(
    pickNearest(testsAt(4, "a", "b"), ["/repo/src/chat.ts"], 2),
  ).toBeUndefined();
});

it("runs every test when none has a distance to choose by", () => {
  expect(
    pickNearest(testsAt(undefined, "a", "b", "c"), ["/repo/src/chat.ts"], 2),
  ).toBeUndefined();
});

it("picks the nearest tests, with those only setup reaches last", () => {
  expect(
    pickNearest(
      [...testsAt(undefined, "a"), ...testsAt(3, "b"), ...testsAt(1, "c")],
      ["/repo/src/chat.ts"],
      2,
    ),
  ).toEqual(["/repo/far/c.test.ts", "/repo/far/b.test.ts"]);
});

it("runs changed tests and those named after a changed file past the limit", () => {
  expect(
    pickNearest(
      [
        ...testsAt(1, "near"),
        ...testsAt(0, "changed"),
        { distance: 5, file: "/repo/src/chat-order.test.ts" },
        { distance: 5, file: "/repo/src/chatter.test.ts" },
      ],
      ["/repo/far/changed.test.ts", "/repo/src/chat.ts"],
      1,
    ),
  ).toEqual(["/repo/far/changed.test.ts", "/repo/src/chat-order.test.ts"]);
});

it("breaks a tie toward tests in folders nearer the change", () => {
  expect(
    pickNearest(
      [
        ...testsAt(2, "a", "b"),
        { distance: 2, file: "/repo/src/chat/z.test.ts" },
      ],
      ["/repo/src/chat/store.ts"],
      1,
    ),
  ).toEqual(["/repo/src/chat/z.test.ts"]);
});

it("picks each changed file's nearest browser tests in turn, then those that name one", () => {
  const text: Record<string, string> = {
    "/repo/far/d.test.ts": "copies a Message Card's words",
    "/repo/far/e.test.ts": "opens the menu",
  };
  expect(
    pickBrowserTests(
      [
        {
          changed: "/repo/src/message-card.tsx",
          reached: [
            ...testsAt(1, "a", "b", "c"),
            ...testsAt(5, "d"),
            ...testsAt(4, "e"),
          ],
        },
        { changed: "/repo/src/other.ts", reached: testsAt(3, "f") },
      ],
      2,
      (file) => text[file] ?? "",
    ),
  ).toEqual([
    "/repo/far/a.test.ts",
    "/repo/far/f.test.ts",
    "/repo/far/d.test.ts",
  ]);
});

it("counts imports of ours, type-only ones aside, however a file is reached", async () => {
  const dir = mkdtempSync(path.join(import.meta.dirname, "../.tmp-nearest-"));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const file = (name: string) => path.join(dir, name);
  const files = {
    "changed.ts": `export type Kind = "a"; export const kind = 1;`,
    "index.ts": `export * from "./changed";`,
    "lazy.test.ts": `import "vitest"; await import("./index");`,
    "page.test.tsx": `import icon from "./icon.svg"; import { kind } from "./changed"; export const page = <p title={icon}>{kind}</p>;`,
    "types.test.ts": `import type { Kind } from "./changed"; export const kind: Kind = "a";`,
  };
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(file(name), source);
  }
  const distances = importDistances(
    await readImports([
      file("lazy.test.ts"),
      file("page.test.tsx"),
      file("types.test.ts"),
    ]),
    [file("changed.ts")],
  );
  expect(Object.fromEntries(distances)).toEqual({
    [file("changed.ts")]: 0,
    [file("index.ts")]: 1,
    [file("lazy.test.ts")]: 2,
    [file("page.test.tsx")]: 1,
  });
});
