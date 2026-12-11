import { PACKAGED_RESOURCES } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * The demos Getting started puts in its project's folder: what each copies
 * from `pages/` (the source folder in development, a copy under resources
 * once packaged) and where to, and the steps its agent follows, each path
 * relative to the project's folder.
 */
export const GETTING_STARTED_DEMOS = {
  "browser-gym": {
    copies: [{ from: "browser-gym", to: "Browser gym" }],
    steps: "Browser gym/INSTRUCTIONS.md",
  },
  "instrument-tour": {
    copies: [
      { from: "instrument-tour/index.html", to: "instrument-tour.html" },
      {
        from: "instrument-tour/INSTRUCTIONS.md",
        to: ".instrument-tour/INSTRUCTIONS.md",
      },
    ],
    steps: ".instrument-tour/INSTRUCTIONS.md",
  },
  "set-me-up": {
    copies: [{ from: "set-me-up", to: "set-me-up" }],
    steps: "set-me-up/INSTRUCTIONS.md",
  },
  "several-at-once": {
    copies: [{ from: "several-at-once", to: "several-at-once" }],
    steps: "several-at-once/INSTRUCTIONS.md",
  },
  shoebox: {
    copies: [
      { from: "shoebox/files", to: "Shoebox" },
      { from: "shoebox/kit", to: "Shoebox/.shoebox" },
    ],
    steps: "Shoebox/.shoebox/INSTRUCTIONS.md",
  },
} as const satisfies Record<
  string,
  { copies: readonly { from: string; to: string }[]; steps: string }
>;

export type GettingStartedDemo = keyof typeof GETTING_STARTED_DEMOS;

/** `pages/` as the app reads it: under resources once packaged, else the source folder (`unpackaged`). */
export function gettingStartedPagesDir({
  isPackaged,
  resourcesPath,
  unpackaged,
}: {
  isPackaged: boolean;
  resourcesPath: string;
  unpackaged: string;
}): string {
  return isPackaged
    ? path.join(resourcesPath, PACKAGED_RESOURCES.gettingStartedPages)
    : unpackaged;
}

/**
 * Copies the demos into the project's folder. The first time, a copy into a
 * file or folder at the top of the project's folder that is already there
 * is left alone: another computer placed it, or the person changed it. `refresh` (Make again) copies every shipped file
 * over its copy. Neither takes away a file the demos do not ship, such as a
 * page a chat made or a receipt the person sorted.
 */
export async function placeDemos({
  demos,
  pagesDir,
  projectDir,
  refresh,
}: {
  demos: readonly GettingStartedDemo[];
  pagesDir: string;
  projectDir: string;
  refresh: boolean;
}): Promise<void> {
  for (const demo of demos) {
    const { copies } = GETTING_STARTED_DEMOS[demo];
    const there = new Set<string>();
    for (const { to } of copies) {
      if (!refresh && (await isThere(path.join(projectDir, topOf(to))))) {
        there.add(topOf(to));
      }
    }
    for (const { from, to } of copies) {
      if (there.has(topOf(to))) {
        continue;
      }
      await fs.cp(path.join(pagesDir, from), path.join(projectDir, to), {
        force: true,
        recursive: true,
      });
    }
  }
}

/** The file or folder at the top of the project's folder a copy lands in. */
function topOf(to: string): string {
  return to.split("/")[0] ?? to;
}

async function isThere(at: string): Promise<boolean> {
  try {
    await fs.lstat(at);
    return true;
  } catch {
    return false;
  }
}
