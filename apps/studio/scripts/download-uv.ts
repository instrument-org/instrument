// Vendors the official `uv` binary into `resources/uv/` so it ships in the
// signed `app.asar.unpacked` tree (mirrors how ripgrep/agent-browser are
// bundled). We download the checksum-verified artifact from Astral's GitHub
// releases for the build's target, rather than depending on a third-party npm
// mirror that lags upstream. Run from dev setup and before every package build
// (see apps/studio/package.json `uv:download`).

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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Bump deliberately, together with every checksum in TARGETS: they are kept here
// because the ones beside the archives can be replaced along with them. For a new
// release, download each archive, hash it, and compare with its `.sha256`.
const UV_VERSION = "0.12.4";

const RESOURCES_UV_DIR = path.resolve(import.meta.dirname, "../resources/uv");

// uv's license texts, taken from its repository at the pinned tag because the
// Windows archive carries none. Packaging copies them into the app's
// third-party licenses (electron-builder/third-party-licenses.ts).
const UV_LICENSE_FILES = ["LICENSE-APACHE", "LICENSE-MIT"];

type NodeArch = "arm64" | "x64";
type NodePlatform = "darwin" | "linux" | "win32";

// uv publishes binaries keyed by rust target triple. We only ship the targets
// Studio builds for, each with its archive's sha256.
const TARGETS: Record<
  NodePlatform,
  Record<NodeArch, { checksum: string; target: string }>
> = {
  darwin: {
    arm64: {
      checksum:
        "99a913b606194867b43086404412c1afe079547fee72ecfb6af7e7b0dd54b0c6",
      target: "aarch64-apple-darwin",
    },
    x64: {
      checksum:
        "e603f1eb634ca97a2a125539b983891f53235e901511ed10c32c08c86e253ecd",
      target: "x86_64-apple-darwin",
    },
  },
  linux: {
    arm64: {
      checksum:
        "49d881b3403187e1f1789720881e77e4251ad4259d86c4844862657d2a35d13f",
      target: "aarch64-unknown-linux-gnu",
    },
    x64: {
      checksum:
        "c8c60f47e6f88d18dbf6f33d7279fb1fbf7ae76631768152cf5578c3d65729b4",
      target: "x86_64-unknown-linux-gnu",
    },
  },
  win32: {
    arm64: {
      checksum:
        "3290abffee78c30e3113f5113e26684fd057287e89124a588dcdcdd6ceec0fea",
      target: "aarch64-pc-windows-msvc",
    },
    x64: {
      checksum:
        "4f3b7d63cd81fca0da5a655d973d20affca89ce6e5f9a29fd0183cc4204a7639",
      target: "x86_64-pc-windows-msvc",
    },
  },
};

// Extract the downloaded archive into `extractDir`. On Windows runners the `tar`
// on PATH is often MSYS/Git GNU tar, which can't read zips and parses the
// `D:\...` drive-letter path as a remote host ("Cannot connect to D:"). Use
// PowerShell's built-in Expand-Archive there. Elsewhere `tar` is bsdtar
// (macOS/Linux), which autodetects .tar.gz and .zip; run it from `extractDir`
// with a relative archive name so a drive-letter path never reaches tar.
function extractArchive({
  archivePath,
  asset,
  ext,
  extractDir,
}: {
  archivePath: string;
  asset: string;
  ext: string;
  extractDir: string;
}) {
  if (ext === "zip" && process.platform === "win32") {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${extractDir}' -Force`,
      ],
      { stdio: "inherit" },
    );
    return;
  }
  execFileSync("tar", ["-xf", asset], { cwd: extractDir, stdio: "inherit" });
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to download ${url}: ${response.status} ${response.statusText}`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

// uv tarballs nest the binary under `uv-<target>/`; the Windows zip keeps it at
// the root. Search both layouts.
function findUvBinary(extractDir: string, binaryName: string): string {
  const direct = path.join(extractDir, binaryName);
  if (existsSync(direct)) {
    return direct;
  }
  for (const entry of readdirSync(extractDir)) {
    const nested = path.join(extractDir, entry, binaryName);
    if (existsSync(nested)) {
      return nested;
    }
  }
  throw new Error(
    `Could not find ${binaryName} in extracted uv archive at ${extractDir}`,
  );
}

async function main() {
  const platform = resolvePlatform();
  const arch = resolveArch();
  const { checksum, target } = TARGETS[platform][arch];
  const binaryName = platform === "win32" ? "uv.exe" : "uv";
  const destPath = path.join(RESOURCES_UV_DIR, binaryName);
  const versionMarker = path.join(RESOURCES_UV_DIR, ".version");

  const cachedVersion = existsSync(versionMarker)
    ? readFileSync(versionMarker, "utf8").trim()
    : undefined;
  const hasLicenses = UV_LICENSE_FILES.every((name) =>
    existsSync(path.join(RESOURCES_UV_DIR, name)),
  );
  if (
    existsSync(destPath) &&
    hasLicenses &&
    cachedVersion === `${UV_VERSION}-${target}`
  ) {
    console.log(`uv ${UV_VERSION} (${target}) already vendored, skipping.`);
    return;
  }

  const ext = platform === "win32" ? "zip" : "tar.gz";
  const asset = `uv-${target}.${ext}`;
  const baseUrl = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}`;

  console.log(`Downloading ${asset} (uv ${UV_VERSION})...`);
  const [archive, licenses] = await Promise.all([
    fetchBuffer(`${baseUrl}/${asset}`),
    Promise.all(
      UV_LICENSE_FILES.map((name) =>
        fetchBuffer(
          `https://raw.githubusercontent.com/astral-sh/uv/${UV_VERSION}/${name}`,
        ).then((body) => ({ body, name })),
      ),
    ),
  ]);

  const actual = sha256(archive);
  if (actual !== checksum) {
    throw new Error(
      `Checksum mismatch for ${asset}: expected ${checksum}, got ${actual}`,
    );
  }

  const extractDir = mkdtempSync(path.join(tmpdir(), "uv-download-"));
  try {
    const archivePath = path.join(extractDir, asset);
    writeFileSync(archivePath, archive);
    extractArchive({ archivePath, asset, ext, extractDir });

    const uvBinary = findUvBinary(extractDir, binaryName);
    mkdirSync(RESOURCES_UV_DIR, { recursive: true });
    copyFileSync(uvBinary, destPath);
    if (platform !== "win32") {
      chmodSync(destPath, 0o755);
    }
    for (const { body, name } of licenses) {
      writeFileSync(path.join(RESOURCES_UV_DIR, name), body);
    }
    writeFileSync(versionMarker, `${UV_VERSION}-${target}\n`);
    console.log(`Vendored uv ${UV_VERSION} (${target}) to ${destPath}`);
  } finally {
    rmSync(extractDir, { force: true, recursive: true });
  }
}

// Honor electron-builder's ARCH convention so a cross-arch package build (e.g. mac x64 on an arm runner) vendors the right
// binary; fall back to the host arch otherwise.
function resolveArch(): NodeArch {
  const arch = process.env.ARCH ?? process.arch;
  if (arch === "arm64" || arch === "x64") {
    return arch;
  }
  throw new Error(`Unsupported architecture for uv: ${arch}`);
}

// Honor a TARGET_PLATFORM override (mirrors the ARCH convention above) so a
// cross-platform package build (e.g. a Windows `--dir` build on macOS) vendors
// the right binary; fall back to the host platform otherwise.
function resolvePlatform(): NodePlatform {
  const platform = process.env.TARGET_PLATFORM ?? process.platform;
  if (platform === "darwin" || platform === "linux" || platform === "win32") {
    return platform;
  }
  throw new Error(`Unsupported platform for uv: ${platform}`);
}

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

await main();
