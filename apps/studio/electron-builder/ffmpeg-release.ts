// The instrument-org/ffmpeg-build release Studio ships, and the hashes that pin
// it. scripts/download-ffmpeg.ts checks a download against them, and afterPack
// checks the packaged copy again before signing rewrites the bytes.

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";

/** The ffmpeg-build release tag. */
export const FFMPEG_RELEASE = "2026.12.31";

/** The FFmpeg version that release builds, which the packaged binary reports. */
export const FFMPEG_VERSION = "9.0.3";

export type FfmpegTarget =
  | "darwin-arm64"
  | "darwin-x64"
  | "linux-arm64"
  | "linux-x64"
  | "win32-arm64"
  | "win32-x64";

/**
 * Per target: the release archive's SHA-256 as published, and `tree`, the
 * `ffmpegTreeSha256` of what it unpacks to. A release asset can be replaced
 * under the same tag, so both are pinned here; a new release fails both
 * checks until this table is refreshed from its SHA256SUMS and a download.
 */
export const FFMPEG_SHA256: Record<
  FfmpegTarget,
  { archive: string; tree: string }
> = {
  "darwin-arm64": {
    archive: "1c1b17ea301893a870152009f6aa4c4b81e1e406e620c4bfa4487216521abfe1",
    tree: "d524c25aa6383afc3c28619cdf59a7b9335bee8392a6afaad5bf9e2f5c9ce4d0",
  },
  "darwin-x64": {
    archive: "a072eccb2a53918f2cc94d52dd4ca22b32277bec7d74a6c0ed83818f24a3b799",
    tree: "f10a0fc52bd6bdc7db3ce25065a980211e1dc9ea918fc21f22e8278736bf2270",
  },
  "linux-arm64": {
    archive: "c91f5a783e3192b299c0ee1dcff2321ae3c8e7a6eb106412f6621b799f209690",
    tree: "58ce8474613fd083e98a4dc6870c03f6de9c51bca6a9524887464acfa5436bf8",
  },
  "linux-x64": {
    archive: "67c130ae8a8e680cf0cea083608622ff0c352a612c041bb2c455d68ccf9613a2",
    tree: "c960e545d0f9fe572e0fead6c835c02acf28f8a76ad9391e1f30998f161408b5",
  },
  "win32-arm64": {
    archive: "284891b6909a0d44b81f5fe0bd64f68609e2f194981d6aec792c7ffd866ef409",
    tree: "9fb2a2bd039172372070b62d054c6b6b63a8599318c94ead5594773ba0c8494c",
  },
  "win32-x64": {
    archive: "56d1166432dcda652603c5a2463f1126fe1036ecf7634de24b1d3404b09d3376",
    tree: "9361976b306d2b6e022ee7f733cfc9d4d440aec0e434e8b76e031a35a82b1be5",
  },
};

export function ffmpegTarget(platform: string, arch: string): FfmpegTarget {
  const target = `${platform}-${arch}`;
  if (!Object.hasOwn(FFMPEG_SHA256, target)) {
    throw new Error(`No ffmpeg build for ${target}`);
  }
  // Checked against the table's keys just above.
  return target as FfmpegTarget;
}

/**
 * One SHA-256 over the programs and libraries the app runs: every file under
 * `bin/` and `lib/`, by its path and its own hash, in sorted order. A symlink
 * counts by where it points.
 */
export function ffmpegTreeSha256(dir: string): string {
  const entries: string[] = [];
  const walk = (relative: string) => {
    const full = path.join(dir, relative);
    for (const name of readdirSync(full).toSorted()) {
      const child = path.posix.join(relative, name);
      const stat = lstatSync(path.join(dir, child));
      if (stat.isDirectory()) {
        walk(child);
      } else if (stat.isSymbolicLink()) {
        entries.push(`${child} -> ${readlinkSync(path.join(dir, child))}`);
      } else {
        const hash = createHash("sha256")
          .update(readFileSync(path.join(dir, child)))
          .digest("hex");
        entries.push(`${child} ${hash}`);
      }
    }
  };
  for (const top of ["bin", "lib"]) {
    if (readdirSync(dir).includes(top)) {
      walk(top);
    }
  }
  return createHash("sha256").update(entries.join("\n")).digest("hex");
}
