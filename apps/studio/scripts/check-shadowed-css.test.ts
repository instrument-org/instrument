// land: every landing. It compiles globals.css and reads the renderer's source
// as text, which `vitest related` cannot trace to the change that breaks it.
// turn end: apps/studio/src/**/*.css
import { expect, it, vi } from "vitest";

import {
  checkApp,
  compileAppCss,
  FIX_HINT,
  oneClassDeclarations,
  shadowedDeclarations,
} from "./check-shadowed-css.ts";

// Compiling the stylesheet on a busy computer outlasts the default 5 s.
vi.setConfig({ testTimeout: 30_000 });

it("finds no declaration of ours that a later rule always overrides", async () => {
  const lines = await checkApp();
  expect(lines, `${lines.join("\n")}\n\n${FIX_HINT}\n`).toEqual([]);
});

// The check above passes on a sheet it can no longer read, so this one fails
// when a Tailwind or Typography upgrade stops emitting the rules it reads.
it("reads the utilities and Typography's prose as one-class rules", async () => {
  const byClass = oneClassDeclarations(await compileAppCss());
  expect(byClass.size).toBeGreaterThan(1000);
  expect(byClass.get("prose")?.length).toBeGreaterThan(10);
});

it("names the declaration that loses, what it loses to, and where the classes meet", () => {
  const css = `@layer utilities {
    .ours { --fill: var(--muted); color: red !important; }
    .later { --fill: gray; color: blue; }
  }
  .later { --fill: black; }`;
  expect(
    shadowedDeclarations({
      css,
      isOwn: (name) => name === "ours",
      sourceFiles: [
        {
          file: "a.tsx",
          text: 'cn("ours", "later");\n<p className="later ours" />',
        },
      ],
    }),
  ).toMatchInlineSnapshot(`
    [
      ".ours { --fill: var(--muted) } loses to .later { --fill: gray } [@layer utilities], together at a.tsx:2",
    ]
  `);
});
