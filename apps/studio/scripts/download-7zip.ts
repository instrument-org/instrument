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

import { fetchPinned } from "./shared-copies.ts";

const RESOURCES_7ZIP_DIR = path.resolve(
  import.meta.dirname,
  "../resources/7zip",
);

type NodeArch = "arm64" | "x64";
type NodePlatform = "darwin" | "linux" | "win32";
type Target = `${NodePlatform}-${NodeArch}`;

/** The ip7z/7zip release tag. */
const RELEASE = "26.07";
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
    asset: "7z2607-mac.tar.xz",
    binaries: { "7zz": "7zz" },
    sha256: "c3278c141c50d4dbd3a6e884a88ef25802f1b64bdbdd49ee1525c180c58cf400",
  },
  "darwin-x64": {
    asset: "7z2607-mac-x64.tar.xz",
    binaries: { "7zz": "7zz" },
    sha256: "83490a0d33191e104116c885673b9f1174e78884e70d981dbdc513e027dac359",
  },
  "linux-arm64": {
    asset: "7z2607-linux-arm64.tar.xz",
    binaries: { "7zzs": "7zz" },
    sha256: "0258c6db458e72ea7bdcf7537f5ea7a0668b6427dd87858aebec715a31d6149b",
  },
  "linux-x64": {
    asset: "7z2607-linux-x64.tar.xz",
    binaries: { "7zzs": "7zz" },
    sha256: "727abe35ce156da6eb45c369467e2d10ca22939b647fe5c011745d9556a55615",
  },
  "win32-arm64": {
    asset: "7z2607-arm64.exe",
    binaries: { "7z.dll": "7z.dll", "7z.exe": "7z.exe" },
    sha256: "bec93af5b000d67803afe3190fff6d4194132fadd77aaf1719eeedbd86b54178",
  },
  "win32-x64": {
    asset: "7z2607-x64.exe",
    binaries: { "7z.dll": "7z.dll", "7z.exe": "7z.exe" },
    sha256: "8e060d5a418d7f546bfe731676c8eccf7955f529f17b15a33bf4059200c37e49",
  },
};

/** The release's standalone 7z-only extractor, which unpacks the Windows installer on Windows. */
const SEVEN_ZR = {
  asset: "7zr.exe",
  sha256: "62eaefc9b69b9e9946438f552ba465521988c10611ed5e703e6bbb15747f2beb",
};

const DOCS = ["License.txt", "readme.txt"];

function fetchAsset({ asset, sha256 }: { asset: string; sha256: string }) {
  return fetchPinned(`${RELEASE_URL}/${asset}`, sha256);
}

/** Writes `asset` into `dir` and unpacks it there with `tar`, which reads xz. */
async function untar(archive: { asset: string; sha256: string }, dir: string) {
  writeFileSync(path.join(dir, archive.asset), await fetchAsset(archive));
  execFileSync("tar", ["-xf", archive.asset], { cwd: dir, stdio: "inherit" });
}

/** A 7-Zip this build host can run, to unpack the Windows installer with. */
async function hostSevenZip(dir: string): Promise<string> {
  if (process.platform === "win32") {
    const file = path.join(dir, SEVEN_ZR.asset);
    writeFileSync(file, await fetchAsset(SEVEN_ZR));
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
      writeFileSync(installer, await fetchAsset(archive));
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
