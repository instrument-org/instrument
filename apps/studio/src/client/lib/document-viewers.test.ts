// land: every landing. It reads the registry's skills and this package's
// package.json as text, which `vitest related` cannot trace to the change that
// breaks it.
// turn end: apps/studio/package.json
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const STUDIO = path.join(import.meta.dirname, "../../..");

// The docx and powerpoint skills in the registry submodule lay a file out with
// the renderer this app shows it in, so the agent checks what the person will
// see. They load it from a CDN by a version written there by hand, so this
// holds it to the app's: a renderer updated here fails until the skill is too.
describe("the skills' document previews", () => {
  it.each([
    { renderer: "@extend-ai/react-docx", skill: "docx" },
    { renderer: "@extend-ai/react-pptx", skill: "powerpoint" },
  ])("$skill draws with the app's $renderer", async ({ renderer, skill }) => {
    const { devDependencies } = z
      .object({ devDependencies: z.record(z.string(), z.string()) })
      .parse(
        JSON.parse(await readFile(path.join(STUDIO, "package.json"), "utf8")),
      );
    const preview = await readFile(
      path.join(STUDIO, `../../registry/skills/${skill}/scripts/preview.py`),
      "utf8",
    );
    const pinned = preview.match(new RegExp(`${renderer}@[\\w.-]+`, "g"));
    expect(pinned).toEqual([`${renderer}@${devDependencies[renderer]}`]);
  });
});
