// land: every landing. It reads Studio's source as text, which `vitest related`
// cannot trace to the change that breaks it.
// turn end: apps/studio/src/client/**/*.{ts,tsx} with allow-same-origin, apps/studio/src/electron-main/**/*.ts with nodeIntegrationInSubFrames
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const studioSrc = path.resolve(import.meta.dirname, "../..");

/** Source files under a folder of Studio's, tests aside, that say `word` and match `pattern`. */
function filesMatching(folder: string, word: string, pattern: RegExp) {
  let found = "";
  try {
    found = execFileSync(
      "git",
      ["grep", "--untracked", "-lF", word, "--", folder],
      { cwd: studioSrc, encoding: "utf8" },
    );
  } catch (error) {
    // git grep ends with 1 where nothing matches.
    if (!(error instanceof Error && "status" in error && error.status === 1)) {
      throw error;
    }
  }
  return found
    .split("\n")
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .filter((file) =>
      pattern.test(readFileSync(path.join(studioSrc, file), "utf8")),
    );
}

/**
 * The token is what keeps the computer files channel the person's, and it
 * rests on two facts that are true only by absence: no frame in the app's own
 * session grants content it did not write an origin, and the preload bridge
 * that hands the renderer the token loads in the top frame alone. Either one
 * flipped for an unrelated reason hands the token to agent HTML with nothing
 * else failing.
 */
describe("what the computer files token rests on", () => {
  it("no frame in the renderer grants embedded content an origin", () => {
    expect(
      filesMatching("client", "allow-same-origin", /allow-same-origin/),
    ).toEqual([]);
  });

  it("no window loads the preload bridge into sub-frames", () => {
    expect(
      filesMatching(
        "electron-main",
        "nodeIntegrationInSubFrames",
        // A page's popup loads the guest preload in every frame, as a tab's
        // page does, which has no bridge in it.
        /nodeIntegrationInSubFrames\s*:\s*true(?!,\s*preload: GUEST_PRELOAD)/,
      ),
    ).toEqual([]);
  });

  it("finds the popups' own use of the setting, so the search reads what it should", () => {
    expect(
      filesMatching(
        "electron-main",
        "nodeIntegrationInSubFrames",
        /nodeIntegrationInSubFrames\s*:\s*true/,
      ),
    ).not.toEqual([]);
  });
});
