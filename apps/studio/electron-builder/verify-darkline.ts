// Guards against shipping without the program the agent's shell runs as
// `darkline`: the one scripts/download-darkline.ts vendors for the target
// exists, is a plausible size, outside Windows is executable, and, where the
// build host can run it, is the release darkline-release.ts pins.

import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";

import { DARKLINE_VERSION } from "./darkline-release";

const MIN_BINARY_BYTES = 10_000_000;

export function verifyDarklineBinary(
  binaryPath: string,
  { execute = true }: { execute?: boolean } = {},
) {
  if (!existsSync(binaryPath)) {
    throw new Error(
      `Darkline not found at ${binaryPath}. Run \`pnpm --filter @instrument-org/studio darkline:download\` before packaging.`,
    );
  }
  const { mode, size } = statSync(binaryPath);
  if (size < MIN_BINARY_BYTES) {
    throw new Error(
      `Darkline at ${binaryPath} is only ${size} bytes; expected a complete binary.`,
    );
  }
  // A Linux package (AppImage, deb) carries the mode the file had here.
  if (!binaryPath.endsWith(".exe") && (mode & 0o111) === 0) {
    throw new Error(`Darkline at ${binaryPath} is not executable.`);
  }
  if (!execute) {
    return { size, version: undefined };
  }
  let version: string;
  try {
    version = execFileSync(binaryPath, ["--version"], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Darkline at ${binaryPath} failed to run (${detail}).`);
  }
  if (version !== `darkline ${DARKLINE_VERSION}`) {
    throw new Error(
      `Darkline at ${binaryPath} says it is ${version}, not the pinned ${DARKLINE_VERSION}. Run \`pnpm --filter @instrument-org/studio darkline:download\` before packaging.`,
    );
  }
  return { size, version };
}
