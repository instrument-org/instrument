// Takes the local symbols out of a packaged native program: names for its own
// debugger, which nothing in the app reads and which are a sixth of Darkline.

import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";

import type { ElectronPlatform } from "./paths";

/**
 * Strips a program in place and returns how many bytes that took off. A
 * Windows program keeps its symbols in a file of its own, so there is nothing
 * in it to take. Runs before signing: on macOS an edit breaks the ad-hoc
 * signature Apple Silicon asks of every program, so it gets a new one, which
 * is what an unsigned build ships and a signed one replaces.
 */
export function stripSymbols(file: string, platformName: ElectronPlatform) {
  const before = statSync(file).size;
  switch (platformName) {
    case "darwin": {
      // Quiet: strip warns that the edit breaks the signature.
      execFileSync("strip", ["-x", file], { stdio: "pipe" });
      execFileSync("codesign", ["--force", "--sign", "-", file], {
        stdio: "pipe",
      });
      break;
    }
    case "linux": {
      execFileSync("strip", ["--strip-unneeded", file], { stdio: "pipe" });
      break;
    }
    case "win32": {
      break;
    }
  }
  return before - statSync(file).size;
}
