import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { resolveWithin, scriptPlaces, shortened, stoppedLine, wordsModule } from "./script.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "drive script "));
after(() => rmSync(dir, { force: true, recursive: true }));

let count = 0;
const NAMES = ["row", "look"];
/** A script written out as `run` writes it, and what tells its errors. */
function written(text) {
  const file = path.join(dir, `words-${++count}.mjs`);
  writeFileSync(file, wordsModule(text, NAMES));
  return {
    places: scriptPlaces({ file, isWords: true, names: NAMES, text }),
    run: async (words, args) =>
      (await import(pathToFileURL(file).href)).default(words, args),
  };
}
const failureOf = (promise) => promise.then(() => assert.fail("it ran"), (error) => error);

void test("a script may name a variable after a word", async () => {
  const { run } = written("const row = args.at;\nreturn row + look();");
  assert.equal(await run({ look: () => 1 }, { at: 2 }), 3);
});

void test("a variable that hides the word it is made from says so", async () => {
  const { places, run } = written("\nconst look = await look();");
  const error = await failureOf(run({ look: () => 1 }));
  assert.match(places.message(error), /look is a word/);
  assert.deepEqual(places.of(error), { code: "const look = await look();", line: 2 });
});

void test("an error made in a callback is placed by the call that asked", async () => {
  const { places, run } = written("const a = 1;\nawait row(a);");
  const error = await failureOf(
    run({
      row: async () => {
        const calledFrom = new Error().stack;
        const rejected = await new Promise((resolve) => {
          setTimeout(() => resolve(Object.assign(new Error("gone"), { stack: "Error: gone" })), 0);
        });
        throw Object.assign(rejected, { calledFrom });
      },
    }),
  );
  assert.equal(
    stoppedLine(places.message(error), places.of(error)),
    "Stopped at line 2, `await row(a);`: gone",
  );
});

void test("a script that does not parse is told by its own line", async () => {
  const { places, run } = written("const a = 1;\nconst b = ;\nreturn a;");
  assert.ok((await failureOf(run({}))) instanceof SyntaxError);
  assert.equal(
    places.syntaxError(),
    "The script does not parse: SyntaxError: Unexpected token ';'\n  line 2: const b = ;",
  );
});

void test("the last line keeps the nearest names and leaves the screen out", () => {
  assert.equal(
    stoppedLine('No button "Sned" on screen.\nNearest: button "Send"\nPicture: a.png\nOn screen:\n…'),
    'Stopped: No button "Sned" on screen. Nearest: button "Send"',
  );
});

void test("promises left in what a script returns are answered", async () => {
  assert.deepEqual(
    await resolveWithin(Promise.resolve({ list: [Promise.resolve(1)], text: Promise.resolve("a") })),
    { list: [1], text: "a" },
  );
});

void test("a long purpose is cut between words", () => {
  assert.equal(shortened("sidebar drag and drop audit", 24), "sidebar drag and drop");
  assert.equal(shortened("a".repeat(30), 24), "a".repeat(24));
  assert.equal(shortened("hotkeys", 24), "hotkeys");
});
