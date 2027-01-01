// Vendors the official `uv` binary into `resources/uv/` so it ships in the
// signed `app.asar.unpacked` tree (mirrors how ripgrep/agent-browser are
// bundled). We download the checksum-verified artifact from Astral's GitHub
// releases for the build's target, rather than depending on a third-party npm
// mirror that lags upstream. Run from dev setup and before every package build
// (see apps/studio/package.json `uv:download`).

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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { fetchPinned } from "./shared-copies.ts";

// Bump deliberately, together with every checksum in TARGETS: they are kept here
// because the ones beside the archives can be replaced along with them. For a new
// release, download each archive, hash it, and compare with its `.sha256`. The
// license texts in `licenses/uv/` are the release tag's, and packaging fails
// until they are refreshed with it (electron-builder/third-party-licenses.ts).
const UV_VERSION = "0.13.17";

const RESOURCES_UV_DIR = path.resolve(import.meta.dirname, "../resources/uv");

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
        "12d7e5283a4107716389940d8b7b9eff3e5e8152edf3cf51b26d3a7b6736b4ab",
      target: "aarch64-apple-darwin",
    },
    x64: {
      checksum:
        "eb37547e938896bcaa35fb0d7e52b41cb5f62cf4e41f5ea5cc676216e8ef25ff",
      target: "x86_64-apple-darwin",
    },
  },
  linux: {
    arm64: {
      checksum:
        "2eefc2d3869caf3d37b709ac7c06b5edf41fedae286a0c0d98f62ee20f8980b4",
      target: "aarch64-unknown-linux-gnu",
    },
    x64: {
      checksum:
        "aed32e5d7f83da8d91dc5cd266791282eb2c4d0393ae825d26786d1cf72ac55c",
      target: "x86_64-unknown-linux-gnu",
    },
  },
  win32: {
    arm64: {
      checksum:
        "7f95115162af9e345304e9b4e3c7a24e0d0e1601220103b4fbffb7c1dd6adfe9",
      target: "aarch64-pc-windows-msvc",
    },
    x64: {
      checksum:
        "36f0b1614657755db8782842a627bc56f293a6275cfc5d14fa2d62b215646a55",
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
  if (existsSync(destPath) && cachedVersion === `${UV_VERSION}-${target}`) {
    console.log(`uv ${UV_VERSION} (${target}) already vendored, skipping.`);
    return;
  }

  const ext = platform === "win32" ? "zip" : "tar.gz";
  const asset = `uv-${target}.${ext}`;
  const baseUrl = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}`;

  const archive = await fetchPinned(`${baseUrl}/${asset}`, checksum);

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

await main();
