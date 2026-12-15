// Guards against shipping without the 7-Zip that Files extracts archives with
// and the agent's shell runs as `7z`: each file scripts/download-7zip.ts
// vendors for the target exists, is a plausible size, outside Windows is
// executable, and, where the build host can run it, the program answers `i`
// (its list of formats).

import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const MIN_BINARY_BYTES = 200_000;

/** The files a target carries, the program first, as download-7zip.ts vendors them. */
export function expectedSevenZip(platform: string): string[] {
  return platform === "win32" ? ["7z.exe", "7z.dll"] : ["7zz"];
}

export function verifySevenZipDir(
  dir: string,
  names: string[],
  { execute = true }: { execute?: boolean } = {},
) {
  const verified: string[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    if (!existsSync(file)) {
      throw new Error(
        `7-Zip file not found at ${file}. Run \`pnpm --filter @instrument-org/studio 7zip:download\` before packaging.`,
      );
    }
    const { size } = statSync(file);
    if (size < MIN_BINARY_BYTES) {
      throw new Error(
        `7-Zip file at ${file} is only ${size} bytes; expected a complete binary.`,
      );
    }
    verified.push(`${name} ${size}`);
  }
  const [program] = names;
  // A Linux package (AppImage, deb) carries the mode the file had here, and
  // a program without its executable bit fails every extraction.
  if (program && !program.endsWith(".exe")) {
    const file = path.join(dir, program);
    if ((statSync(file).mode & 0o111) === 0) {
      throw new Error(`7-Zip at ${file} is not executable.`);
    }
  }
  if (execute && program) {
    const file = path.join(dir, program);
    try {
      execFileSync(file, ["i"], { encoding: "utf8", stdio: "pipe" });
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`7-Zip at ${file} failed to run (${detail}).`);
    }
  }
  return verified;
}
