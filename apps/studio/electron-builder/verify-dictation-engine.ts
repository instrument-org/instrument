// Guards against shipping without the speech engine dictation runs on this
// computer: its library and one for the processor are beside each other on the
// real filesystem, no graphics library ships where dictation reads on the
// processor alone, and, where the build host can, the engine loads.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

/** The package that carries the engine's libraries for a target. */
export function enginePackage(platform: string, arch: string): string {
  const build =
    platform === "darwin" ? (arch === "arm64" ? "metal" : "cpu") : "cpu-vulkan";
  return `@transcribe-cpp/${platform}-${arch}-${build}`;
}

/** What Windows' signing takes in of the engine: electron-builder signs no DLL it is not told of. */
export const WINDOWS_ENGINE_LIBRARIES = [
  "transcribe.dll",
  "ggml.dll",
  "ggml-base.dll",
  "ggml-cpu-alderlake.dll",
  "ggml-cpu-cannonlake.dll",
  "ggml-cpu-cascadelake.dll",
  "ggml-cpu-haswell.dll",
  "ggml-cpu-icelake.dll",
  "ggml-cpu-sandybridge.dll",
  "ggml-cpu-skylakex.dll",
  "ggml-cpu-sse42.dll",
  "ggml-cpu-x64.dll",
];

const LIBRARY = /\.(?:dll|dylib|so)$/;

export function verifyDictationEngineDir(
  dir: string,
  platform: string,
  { execute = true }: { execute?: boolean } = {},
): string[] {
  const libraries = existsSync(dir)
    ? readdirSync(dir).filter((name) => LIBRARY.test(name))
    : [];
  const library = libraries.find((name) => /^(?:lib)?transcribe\./.test(name));
  if (!library || !libraries.some((name) => /^(?:lib)?ggml-cpu/.test(name))) {
    throw new Error(
      `The dictation engine is not in ${dir}. pnpm installs only the host's platform package, so build each target on a host of its platform and arch, and keep \`@transcribe-cpp\` in electron-builder's \`asarUnpack\`.`,
    );
  }
  if (libraries.some((name) => name.includes("vulkan"))) {
    throw new Error(
      `${dir} carries the Vulkan library, which dictation never uses. Exclude it in \`files\` in electron-builder.ts.`,
    );
  }
  if (platform === "win32") {
    const unsigned = libraries.filter(
      (name) => !WINDOWS_ENGINE_LIBRARIES.includes(name),
    );
    if (unsigned.length > 0) {
      throw new Error(
        `${unsigned.join(", ")} in ${dir} would ship unsigned. Add each to WINDOWS_ENGINE_LIBRARIES in electron-builder/verify-dictation-engine.ts.`,
      );
    }
  }
  if (execute) {
    try {
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'await (await import("transcribe-cpp")).initialize();',
        ],
        {
          cwd: path.resolve(import.meta.dirname, ".."),
          env: {
            ...process.env,
            TRANSCRIBE_LIBRARY: path.join(dir, library),
          },
          stdio: "pipe",
        },
      );
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `The dictation engine in ${dir} failed to load (${detail}).`,
      );
    }
  }
  return libraries;
}
