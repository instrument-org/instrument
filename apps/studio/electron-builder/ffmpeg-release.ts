// The instrument-org/ffmpeg-build release Studio ships, and the hashes that pin
// it. scripts/download-ffmpeg.ts checks a download against them, and afterPack
// checks the packaged copy again before signing rewrites the bytes.

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";

/** The ffmpeg-build release tag. */
export const FFMPEG_RELEASE = "2026.12.17";

/** The FFmpeg version that release builds, which the packaged binary reports. */
export const FFMPEG_VERSION = "9.0.2";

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
    archive: "9b30fdd6a974ddb81dea5be713100f75283120fe7587be31b1ba8e32250e27cd",
    tree: "dca99b2c7af5f4242c5394a7e7581e075a148efcc39e44ddfc3d7ed173dff6bd",
  },
  "darwin-x64": {
    archive: "b059be1e7346a32a26193803965b21584bdd8af748458ac1619557adc4b532a1",
    tree: "86f1fef6de799853f1ae786237c4c1c19e16937a396756139e5a8cc816521993",
  },
  "linux-arm64": {
    archive: "e052a144736c0c1cea036c2308562dde13656419afd4c7a32d0ec0cd068d47f9",
    tree: "cfca5c1d2d0d41f61e897a83fc4f91a4bb4de3f652f8161bae083511162a3abc",
  },
  "linux-x64": {
    archive: "bd12501147a979f8f694ac1cf7446bc44c4ca85927d458a1b843458b9f4b1a5d",
    tree: "4fb03843fd7c67a3b42561997a9da9d1d724aa6125f02684ff8d08cd567cd7e2",
  },
  "win32-arm64": {
    archive: "0def49e65d364dea2f7c938415d70077a8369652049c3f75694afdd85459bc18",
    tree: "c42a178b34f81ec5f3089274599ad6409cf70d8cc9ccf88e47bdb589f973073d",
  },
  "win32-x64": {
    archive: "93ae29282f12885b681557457243dcec44dc108c958a9d669221a244751ff63f",
    tree: "9fe8c95f24370142c5084cb2e6edb61e71fb6f96ad64f77a6f6c7c935f7a644e",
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
