// land: every landing. It reads globals.css as text, which `vitest related`
// cannot trace to the change that breaks it, so `land-checks.sh tests` always runs it.
// turn end: apps/studio/src/client/styles/globals.css with --layer-
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { WINDOW_LAYERS } from "./window-layers";

const GLOBALS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../styles/globals.css",
);

const kebab = (name: string) =>
  name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

it("declares each window layer in globals.css with the number the code uses", () => {
  const css = fs.readFileSync(GLOBALS, "utf8");
  const declared = Object.fromEntries(
    [...css.matchAll(/^\s*--layer-([\w-]+):\s*(-?\d+);/gm)].map(
      ([, name, value]) => [name, Number(value)],
    ),
  );
  const used = Object.fromEntries(
    Object.entries(WINDOW_LAYERS).map(([name, value]) => [kebab(name), value]),
  );
  expect(declared).toEqual(used);
});
