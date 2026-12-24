// Guards against shipping without the `gawk`, `jq` and `sed`, and on Windows the
// `sqlite3`, the agent's shell runs: each one scripts/download-data-tools.ts vendors for the target
// exists, outside Windows is executable, and, where the build host can run
// it, answers `--version`.

import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const MIN_BINARY_BYTES = 200_000;

/** The programs a target carries, as download-data-tools.ts vendors them. */
export function expectedDataTools(platform: string): string[] {
  return platform === "win32"
    ? ["gawk.exe", "jq.exe", "sed.exe", "sqlite3.exe"]
    : ["gawk", "jq", "sed"];
}

export function verifyDataToolsDir(
  dir: string,
  names: string[],
  { execute = true }: { execute?: boolean } = {},
) {
  return names.map((name) => {
    const file = path.join(dir, name);
    if (!existsSync(file)) {
      throw new Error(
        `${name} not found at ${file}. Run \`pnpm --filter @instrument-org/studio data-tools:download\` before packaging.`,
      );
    }
    const { mode, size } = statSync(file);
    if (size < MIN_BINARY_BYTES) {
      throw new Error(
        `${name} at ${file} is only ${size} bytes; expected a complete binary.`,
      );
    }
    // A Linux package (AppImage, deb) carries the mode the file had here.
    if (!name.endsWith(".exe") && (mode & 0o111) === 0) {
      throw new Error(`${name} at ${file} is not executable.`);
    }
    if (!execute) {
      return `${name} ${size}`;
    }
    try {
      const printed = execFileSync(file, ["--version"], {
        encoding: "utf8",
        stdio: "pipe",
      });
      return `${name} ${printed.trim().split(" ")[0] ?? ""}`;
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`${name} at ${file} failed to run (${detail}).`);
    }
  });
}
