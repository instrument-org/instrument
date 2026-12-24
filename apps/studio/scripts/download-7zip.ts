// Vendors 7-Zip into `resources/7zip/` so it ships in the signed
// `app.asar.unpacked` tree beside ffmpeg and uutils: Files extracts archives
// with it, and the agent's shell runs it as `7z`. The files are Igor Pavlov's
// own builds, from the official release at github.com/ip7z/7zip (where
// 7-zip.org's download links point), checked against the hashes pinned here.
//
// macOS and Linux take the console `7zz` from the release's tarball; Linux
// takes the static `7zzs` (shipped as `7zz`), since the dynamic one needs
// libstdc++, which a bare distribution may not have. Windows takes `7z.exe`
// with `7z.dll` from the installer, which reads every format the other
// platforms' `7zz` reads, RAR included (the standalone `7za.exe` reads no
// RAR). The installer is a 7z self-extracting archive: the release's `7zr.exe`
// unpacks it on a Windows build host, and the host's own `7zz` from the same
// release anywhere else, since bsdtar can't read it and GNU tar reads no 7z.
// Run from dev setup and before every package build (see
// apps/studio/package.json `7zip:download`).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const RESOURCES_7ZIP_DIR = path.resolve(
  import.meta.dirname,
  "../resources/7zip",
);

type NodeArch = "arm64" | "x64";
type NodePlatform = "darwin" | "linux" | "win32";
type Target = `${NodePlatform}-${NodeArch}`;

/** The ip7z/7zip release tag. */
const RELEASE = "26.06";
const RELEASE_URL = `https://github.com/ip7z/7zip/releases/download/${RELEASE}`;

/**
 * Each target's release asset, its sha256 as published, and the files taken
 * from it: the program under the name it ships as, then License.txt and
 * readme.txt.
 */
const ARCHIVES: Record<
  Target,
  { asset: string; binaries: Record<string, string>; sha256: string }
> = {
  "darwin-arm64": {
    asset: "7z2606-mac.tar.xz",
    binaries: { "7zz": "7zz" },
    sha256: "b6f17920b4240940461dac8ef4009891881ac44d2a5ead625ede2ec8472185dd",
  },
  "darwin-x64": {
    asset: "7z2606-mac-x64.tar.xz",
    binaries: { "7zz": "7zz" },
    sha256: "3af68b124052da7fc2a246c96b0bea6a68bfee389baa788f4cead1a133445586",
  },
  "linux-arm64": {
    asset: "7z2606-linux-arm64.tar.xz",
    binaries: { "7zzs": "7zz" },
    sha256: "edcc408aacce77da5223728f2eceb5e9f6dc713b8a9df934ad21e2a7f7560627",
  },
  "linux-x64": {
    asset: "7z2606-linux-x64.tar.xz",
    binaries: { "7zzs": "7zz" },
    sha256: "2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e",
  },
  "win32-arm64": {
    asset: "7z2606-arm64.exe",
    binaries: { "7z.dll": "7z.dll", "7z.exe": "7z.exe" },
    sha256: "036a00d478ef81f4b4b85fb37b0f934d558341f3f51aa7d36d2a26454740e625",
  },
  "win32-x64": {
    asset: "7z2606-x64.exe",
    binaries: { "7z.dll": "7z.dll", "7z.exe": "7z.exe" },
    sha256: "9b697f65ecc2d9b0152f5ee96d72dde522a7827690349d9307935dacf40f42ec",
  },
};

/** The release's standalone 7z-only extractor, which unpacks the Windows installer on Windows. */
const SEVEN_ZR = {
  asset: "7zr.exe",
  sha256: "e80db2dad715a6c5adabe292d31ed54e11f4e9b99ca349827b50573b175891bc",
};

const DOCS = ["License.txt", "readme.txt"];

async function fetchVerified({
  asset,
  sha256: expected,
}: {
  asset: string;
  sha256: string;
}): Promise<Buffer> {
  const url = `${RELEASE_URL}/${asset}`;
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

/** Writes `asset` into `dir` and unpacks it there with `tar`, which reads xz. */
async function untar(archive: { asset: string; sha256: string }, dir: string) {
  writeFileSync(path.join(dir, archive.asset), await fetchVerified(archive));
  execFileSync("tar", ["-xf", archive.asset], { cwd: dir, stdio: "inherit" });
}

/** A 7-Zip this build host can run, to unpack the Windows installer with. */
async function hostSevenZip(dir: string): Promise<string> {
  if (process.platform === "win32") {
    const file = path.join(dir, SEVEN_ZR.asset);
    writeFileSync(file, await fetchVerified(SEVEN_ZR));
    return file;
  }
  const host = `${process.platform}-${process.arch}`;
  if (!(host in ARCHIVES)) {
    throw new Error(`No 7-Zip to unpack the Windows installer on ${host}`);
  }
  const archive = ARCHIVES[host as Target]; // Checked by `in` just above.
  await untar(archive, dir);
  const [binary = ""] = Object.keys(archive.binaries);
  return path.join(dir, binary);
}

async function vendor(target: Target) {
  const archive = ARCHIVES[target];
  const extractDir = mkdtempSync(path.join(tmpdir(), "7zip-download-"));
  try {
    if (target.startsWith("win32")) {
      const unpacker = await hostSevenZip(
        mkdtempSync(path.join(extractDir, "host-")),
      );
      const installer = path.join(extractDir, archive.asset);
      writeFileSync(installer, await fetchVerified(archive));
      execFileSync(
        unpacker,
        [
          "x",
          "-y",
          `-o${extractDir}`,
          installer,
          ...Object.keys(archive.binaries),
          ...DOCS,
        ],
        { stdio: ["ignore", "ignore", "inherit"] },
      );
    } else {
      await untar(archive, extractDir);
    }
    for (const [from, to] of Object.entries(archive.binaries)) {
      const source = path.join(extractDir, from);
      if (!existsSync(source)) {
        throw new Error(`Could not find ${from} in ${archive.asset}`);
      }
      const dest = path.join(RESOURCES_7ZIP_DIR, to);
      copyFileSync(source, dest);
      if (!target.startsWith("win32")) {
        chmodSync(dest, 0o755);
      }
    }
    for (const name of DOCS) {
      copyFileSync(
        path.join(extractDir, name),
        path.join(RESOURCES_7ZIP_DIR, name),
      );
    }
  } finally {
    removeScratch(extractDir);
  }
}

/**
 * Removes a temp folder the download used, retrying while Windows still
 * holds a program it just ran there (Defender scans `7zr.exe` after it
 * exits), and leaving it to the system's temp cleanup when that outlasts
 * the retries: the binaries are already copied by then.
 */
function removeScratch(dir: string): void {
  try {
    rmSync(dir, {
      force: true,
      maxRetries: 10,
      recursive: true,
      retryDelay: 200,
    });
  } catch (error) {
    console.warn(`Could not remove ${dir}: ${String(error)}`);
  }
}

// Honor electron-builder's ARCH convention so a cross-arch package build
// vendors the right binaries; fall back to the host arch otherwise.
function resolveArch(): NodeArch {
  const arch = process.env.ARCH ?? process.arch;
  if (arch === "arm64" || arch === "x64") {
    return arch;
  }
  throw new Error(`Unsupported architecture for 7-Zip: ${arch}`);
}

// Honor a TARGET_PLATFORM override, as download-uv.ts does.
function resolvePlatform(): NodePlatform {
  const platform = process.env.TARGET_PLATFORM ?? process.platform;
  if (platform === "darwin" || platform === "linux" || platform === "win32") {
    return platform;
  }
  throw new Error(`Unsupported platform for 7-Zip: ${platform}`);
}

async function main() {
  const target: Target = `${resolvePlatform()}-${resolveArch()}`;
  const archive = ARCHIVES[target];
  const marker = path.join(RESOURCES_7ZIP_DIR, ".version");
  // The release first, which the licenses folder names as the version.
  const version = `${RELEASE} ${target} ${archive.sha256.slice(0, 12)}`;
  const vendored =
    existsSync(marker) &&
    readFileSync(marker, "utf8").trim() === version &&
    [...Object.values(archive.binaries), ...DOCS].every((name) =>
      existsSync(path.join(RESOURCES_7ZIP_DIR, name)),
    );
  if (vendored) {
    console.log(`7-Zip (${target}) already vendored, skipping.`);
    return;
  }
  rmSync(RESOURCES_7ZIP_DIR, { force: true, recursive: true });
  mkdirSync(RESOURCES_7ZIP_DIR, { recursive: true });
  await vendor(target);
  writeFileSync(marker, `${version}\n`);
  const total = readdirSync(RESOURCES_7ZIP_DIR)
    .map((name) => statSync(path.join(RESOURCES_7ZIP_DIR, name)).size)
    .reduce((sum, size) => sum + size, 0);
  console.log(
    `Vendored 7-Zip ${RELEASE} (${target}) to ${RESOURCES_7ZIP_DIR}, ${(total / 1024 / 1024).toFixed(1)} MB`,
  );
}

await main();
