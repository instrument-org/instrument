// land: every landing. It compiles globals.css with the classes written in the
// renderer's source, which `vitest related` cannot trace to the change that
// breaks it.
// turn end: apps/studio/src/**/*.css, apps/studio/src/client/**/*.tsx with has-\[|:has\(
import { expect, it } from "vitest";

import {
  FIX_HINT,
  hasSelectorCount,
  wideHasSelectors,
} from "./check-has-selectors.ts";
import { compileAppCss } from "./check-shadowed-css.ts";

it("finds no :has() that is tried on every ancestor of the element its rule styles", async () => {
  const lines = wideHasSelectors(await compileAppCss());
  expect(lines, `${lines.join("\n")}\n\n${FIX_HINT}\n`).toEqual([]);
});

// The check above passes on a sheet it can no longer read, so this one fails
// when a Tailwind upgrade stops emitting `:has()` the way the check parses it.
it("reads the app's :has() selectors, Tailwind's group-has among them", async () => {
  const css = await compileAppCss();
  expect(hasSelectorCount(css)).toBeGreaterThan(50);
  expect(css).toMatch(/:is\(:where\(\.group\\\/\w+\):has\(/);
});

it.each([
  // The rule that restyled the window per streamed word, and the one that
  // replaced it.
  [".prose > div:first-child:has(pre) pre", ["div:first-child:has(pre)"]],
  [".prose > div:first-child pre", []],
  [":root:has(dialog[open]) *", [":root:has(dialog[open])"]],
  // A descendant combinator anywhere to the right is a walk over ancestors.
  ["div:has(pre) > div p", ["div:has(pre)"]],
  ["*:has(~ * pre) [data-edge]", ["*:has(~ * pre)"]],
  // Child combinators alone try it on one element, as does a rule's subject.
  ["div:has(pre) > pre", []],
  ["div:has(pre)", []],
  // A class, id or attribute stops the walk before `:has()` is tried.
  [".prose > [data-code]:has(pre) pre", []],
  [".field:not(:has([data-state=open])) .editor", []],
  ["div:not(:has(pre)) .editor", [":has(pre)"]],
  // An `:is()` anchors only when every branch does.
  [":is(.a, .b):has(pre) pre", []],
  [":is(.a, div):has(pre) pre", [":is(.a, div):has(pre)"]],
  // Tailwind's `group-has-*`, and the same shape with a bare group.
  [".a:is(:where(.group\\/x):has(pre) *)", []],
  [".a:is(div:has(pre) *)", ["div:has(pre)"]],
  // An argument that reaches siblings only.
  [".rows > *:has(+ * + *:hover) [data-edge]", []],
])("%s", (selector, compounds) => {
  expect(
    wideHasSelectors(`${selector} { margin: 0 }`).map(
      (line) => line.split("  in  ")[0],
    ),
  ).toEqual(compounds);
});

it("names the compound and the selector it is in", () => {
  expect(
    wideHasSelectors(
      "@layer components { .prose > div:last-child:has(pre) pre, .prose > p { margin: 0 } }",
    ),
  ).toMatchInlineSnapshot(`
    [
      "div:last-child:has(pre)  in  .prose > div:last-child:has(pre) pre",
    ]
  `);
});
