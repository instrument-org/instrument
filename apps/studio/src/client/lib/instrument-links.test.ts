// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so `land-checks.sh tests` always runs it.
// turn end: packages/workspace/src/**/*.ts with instrument://, packages/workspace/system-skills/instrument-guide/SKILL.md, packages/workspace/system-skills/instrument-guide/window.md, packages/workspace/system-skills/instrument-guide/chats.md, packages/workspace/system-skills/instrument-guide/data.md
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { settingsTargetOf } from "@/client/components/settings/settings-index";
import { instrumentLinkOf } from "@instrument-org/shared";
import { isScreenName } from "@/shared/instrument-screens";

const WORKSPACE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../packages/workspace",
);

const GUIDE_DIR = path.join(WORKSPACE_DIR, "system-skills/instrument-guide");

/** The guide's files written by hand, beside SKILL.md, which names their sections. */
const WRITTEN_FILES = ["window.md", "chats.md", "data.md"];

/**
 * The most words SKILL.md and one section may have, since a question about the
 * app loads all of SKILL.md and each section it opens. Over it, move text out
 * of SKILL.md into a section, or cut the section or split it in two, before
 * raising the number.
 */
const MOST_WORDS = { section: 800, skill: 1300 };

describe("the product guide skill", () => {
  it.each(["SKILL.md", ...WRITTEN_FILES])(
    "links only settings and screens the app has in %s",
    (file) => {
      const text = fs.readFileSync(path.join(GUIDE_DIR, file), "utf8");
      const links = [...text.matchAll(/\]\((instrument:\/\/[^)\s]+)\)/g)].map(
        (match) => match[1] ?? "",
      );
      expect(links.length).toBeGreaterThan(0);
      expect(brokenLinks(links)).toEqual([]);
    },
  );

  // The agent reads one section by its name, so a section SKILL.md or the
  // file's own opening leaves out or misnames is one it never finds.
  it.each(WRITTEN_FILES)("names every section of %s", (file) => {
    const text = fs.readFileSync(path.join(GUIDE_DIR, file), "utf8");
    const sections = [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    const index = fs
      .readFileSync(path.join(GUIDE_DIR, "SKILL.md"), "utf8")
      .split("\n")
      .find((line) => line.startsWith(`- \`${file}\`: `));
    expect(
      [...(index ?? "").matchAll(/\*\*(.+?)\*\*/g)].map((match) => match[1]),
    ).toEqual(sections);
    expect(
      /the sections are (.+?)\.(?: |$)/m.exec(text)?.[1]?.split(", "),
    ).toEqual(sections);
  });

  it("is short enough to load for one question", () => {
    const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
    const read = (file: string) =>
      fs.readFileSync(path.join(GUIDE_DIR, file), "utf8");
    const tooLong = WRITTEN_FILES.flatMap((file) =>
      read(file)
        .split(/^(?=## )/m)
        .filter((section) => words(section) > MOST_WORDS.section)
        .map((section) => `${file}, ${section.split("\n")[0]}`),
    );
    if (words(read("SKILL.md")) > MOST_WORDS.skill) {
      tooLong.push("SKILL.md");
    }
    expect(tooLong, "over MOST_WORDS, whose comment says what to do").toEqual(
      [],
    );
  });
});

describe("the workspace's own text", () => {
  // Errors and notes the agent relays link the setting that fixes them, so a
  // renamed row would otherwise leave a chip that opens a search.
  it("links only settings and screens the app has", () => {
    const links = fs
      .globSync("src/**/*.ts", { cwd: WORKSPACE_DIR })
      .filter((file) => !file.endsWith(".test.ts"))
      .flatMap((file) => {
        const text = fs.readFileSync(path.join(WORKSPACE_DIR, file), "utf8");
        return [
          ...text.matchAll(/instrument:\/\/(?:settings|screen)\/[\w:-]+/g),
        ].map((match) => match[0]);
      });
    expect(links.length).toBeGreaterThan(0);
    expect(brokenLinks(links)).toEqual([]);
  });
});

function brokenLinks(links: string[]): string[] {
  return links.filter((url) => {
    const link = instrumentLinkOf(url);
    if (link?.kind === "settings") {
      return settingsTargetOf(link.name).kind === "search";
    }
    if (link?.kind === "screen") {
      return !isScreenName(link.name);
    }
    return true;
  });
}
