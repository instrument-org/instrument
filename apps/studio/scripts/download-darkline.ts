// Vendors Darkline, the PDF command line the agent's shell runs as `darkline`,
// into `resources/darkline/` so it ships in the signed `app.asar.unpacked` tree
// beside uv and FFmpeg. The program is the project's own build, from its
// GitHub release, checked against the hash in
// electron-builder/darkline-release.ts.
// Run from dev setup and before every package build (see
// apps/studio/package.json `darkline:download`).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import {
  DARKLINE_ASSETS,
  DARKLINE_VERSION,
  darklineProgram,
  darklineTarget,
} from "../electron-builder/darkline-release.ts";

const RESOURCES_DARKLINE_DIR = path.resolve(
  import.meta.dirname,
  "../resources/darkline",
);

async function fetchVerified(asset: string, expected: string) {
  const url = `https://github.com/anomalyco/darkline/releases/download/v${DARKLINE_VERSION}/${asset}`;
  console.log(`Downloading ${asset}...`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to download ${url}: ${response.status} ${response.statusText}`,
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected) {
    throw new Error(
      `Checksum mismatch for ${asset}: expected ${expected}, got ${actual}`,
    );
  }
  return bytes;
}

async function main() {
  // Honor electron-builder's ARCH convention so a cross-arch package build
  // vendors the right program, and a TARGET_PLATFORM override as
  // download-uv.ts does; fall back to the host otherwise.
  const platform = process.env.TARGET_PLATFORM ?? process.platform;
  const target = darklineTarget(platform, process.env.ARCH ?? process.arch);
  const { asset, sha256 } = DARKLINE_ASSETS[target];
  const program = path.join(RESOURCES_DARKLINE_DIR, darklineProgram(platform));
  const marker = path.join(RESOURCES_DARKLINE_DIR, ".version");
  // The release first, which the licenses folder names as the version.
  const version = `${DARKLINE_VERSION} ${target} ${sha256.slice(0, 12)}`;
  if (
    existsSync(program) &&
    existsSync(marker) &&
    readFileSync(marker, "utf8").trim() === version
  ) {
    console.log(`Darkline (${target}) already vendored, skipping.`);
    return;
  }

  const bytes = await fetchVerified(asset, sha256);
  rmSync(RESOURCES_DARKLINE_DIR, { force: true, recursive: true });
  mkdirSync(RESOURCES_DARKLINE_DIR, { recursive: true });
  if (asset.endsWith(".tar.gz")) {
    // Unpacked from inside the folder by a relative name: Git's GNU tar on
    // Windows reads a drive letter as a remote host.
    writeFileSync(path.join(RESOURCES_DARKLINE_DIR, asset), bytes);
    execFileSync("tar", ["-xf", asset], {
      cwd: RESOURCES_DARKLINE_DIR,
      stdio: "inherit",
    });
    rmSync(path.join(RESOURCES_DARKLINE_DIR, asset));
  } else {
    writeFileSync(program, bytes);
  }
  if (!existsSync(program)) {
    throw new Error(`Could not find ${path.basename(program)} in ${asset}`);
  }
  chmodSync(program, 0o755);
  writeFileSync(marker, `${version}\n`);
  console.log(
    `Vendored Darkline ${DARKLINE_VERSION} (${target}) to ${RESOURCES_DARKLINE_DIR}, ${(statSync(program).size / 1024 / 1024).toFixed(1)} MB`,
  );
}

await main();
