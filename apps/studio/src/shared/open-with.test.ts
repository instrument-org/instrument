// land: every landing. It reads the registry's skill as text, which `vitest
// related` cannot trace to a move of the submodule's pin.
// turn end: apps/studio/src/shared/get-file-type.ts
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { VIEWED_EXTENSIONS } from "./open-with";

// The open-in-instrument skill in the registry submodule tells other agents
// which files to link into the app. It names them by kind, by hand, so this
// holds it to the viewers the app actually has: a kind of viewer added here
// fails until it has its words below and the skill has them too.
const SKILL_MD = path.join(
  import.meta.dirname,
  "../../../../registry/skills/open-in-instrument/SKILL.md",
);

/** The extensions written as `.ext` in a piece of Markdown, without the dot. */
function extensionsIn(markdown: string): Set<string> {
  return new Set(
    [...markdown.matchAll(/`\.([a-z0-9]+)`/g)].map((match) => match[1]!),
  );
}

/**
 * The words the skill has for each kind of file a viewer opens. A kind it
 * leaves out on purpose is null: Apple's and Photoshop's own documents show
 * only a preview image.
 */
const KIND_WORDS: Record<string, null | string> = {
  archive: "`.zip`",
  audio: "audio",
  csv: "`.csv`",
  docx: "Office",
  excalidraw: "`.excalidraw`",
  html: "Pages",
  image: "images",
  iwork: null,
  jsonl: "data",
  markdown: "Markdown",
  notebook: "`.ipynb`",
  parquet: "`.parquet`",
  pdf: "PDFs",
  photoshop: null,
  pptx: "Office",
  sqlite: "`.sqlite`",
  video: "video",
  xlsx: "Office",
};

async function whatToLink() {
  const skill = await readFile(SKILL_MD, "utf8");
  const section = /^## What to link\n([\s\S]*?)\n## /m.exec(skill)?.[1];
  const linked = section?.split("\n").find((line) => line.startsWith("- "));
  const unsupported = section
    ?.split("\n")
    .find((line) => line.startsWith("- For anything else"));
  if (!linked || !unsupported) {
    throw new Error(`${SKILL_MD} does not say what to link and what not to`);
  }
  return { linked, unsupported };
}

describe("the files the open-in-instrument skill links", () => {
  it("names only extensions a viewer opens", async () => {
    const extensions = extensionsIn((await whatToLink()).linked);
    expect(extensions.size).toBeGreaterThan(0);
    expect(
      [...extensions].filter((ext) => !(ext in VIEWED_EXTENSIONS)),
    ).toEqual([]);
  });

  it("names every kind of file a viewer opens", async () => {
    const { linked } = await whatToLink();
    const missing = [...new Set(Object.values(VIEWED_EXTENSIONS))].filter(
      (kind) => {
        const words = KIND_WORDS[kind];
        return (
          words === undefined || (words !== null && !linked.includes(words))
        );
      },
    );
    expect(missing).toEqual([]);
  });

  it("names as not opening only what no viewer opens", async () => {
    const extensions = extensionsIn((await whatToLink()).unsupported);
    expect(extensions.size).toBeGreaterThan(0);
    expect([...extensions].filter((ext) => ext in VIEWED_EXTENSIONS)).toEqual(
      [],
    );
  });
});
