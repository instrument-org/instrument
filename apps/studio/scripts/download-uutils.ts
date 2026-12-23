// Vendors uutils (MIT-licensed Rust reimplementations of the GNU text tools)
// into `resources/uutils/` so they ship in the signed `app.asar.unpacked` tree
// beside uv, and the agent's shell runs GNU-compatible `sort`, `find`, `grep`
// and the rest natively on every platform. The archives come from
// instrument-org/uutils-build, which builds the upstream releases named below
// with the patches Studio needs (on Windows, `/` between the path components
// `find` and `grep` print) for every target Studio ships. Downloads the
// archive for the build's target, checks it against the hash pinned here,
// and keeps only the binaries the shell runs. Run from dev setup and before
// every package build (see apps/studio/package.json `uutils:download`).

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

const RESOURCES_UUTILS_DIR = path.resolve(
  import.meta.dirname,
  "../resources/uutils",
);

type NodeArch = "arm64" | "x64";
type NodePlatform = "darwin" | "linux" | "win32";
type Target = `${NodePlatform}-${NodeArch}`;

/** The instrument-org/uutils-build release, and what it was built from. */
const RELEASE = "2026.12.23";
const UPSTREAM = {
  coreutils: "0.13.0",
  diffutils: "0.6.0",
  findutils: "0.11.0",
  grep: "0.2.0",
};

/** The binaries every archive carries, base names without `.exe`. */
const BINARIES = ["coreutils", "diffutils", "find", "grep", "xargs"];

/**
 * Each target's archive and its sha256 as published. Linux takes musl builds,
 * which run on any distribution. `binaries` are the sha256s of the binaries
 * the agent's shell may run outside the OS sandbox: the workspace's
 * unsandboxed-uutils rules were reviewed against them, and check each binary
 * by them before it runs that way. A test there holds the two equal.
 */
const ARCHIVES: Record<
  Target,
  { asset: string; binaries: Record<string, string>; sha256: string }
> = {
  "darwin-arm64": {
    asset: "uutils-aarch64-apple-darwin.tar.gz",
    sha256: "f5af2fc040bb3a33375a765278fc00372b03218e89b3d7936412575708022f43",
    binaries: {
      coreutils:
        "3cf585d5916a2d36683233ccab734686979f586b6a8ed463becd8bcd1f1ff4ab",
      grep: "532b793079ff927fcb6263835acb771c5c4eb49fcb97b894cf3afa2058ae0463",
    },
  },
  "darwin-x64": {
    asset: "uutils-x86_64-apple-darwin.tar.gz",
    sha256: "2acfaf4bdae2fbef0293800366d568a01c269914950da619f9cfe5aa9ab4da9c",
    binaries: {
      coreutils:
        "4cc25ef5ce9409c419a415ed6bff80fd6df355a5e4029201735e37a110e29843",
      grep: "9a4dd88726fb3aab64797f37042397ad08e34b573ffe48065322ea3e5325487a",
    },
  },
  "linux-arm64": {
    asset: "uutils-aarch64-unknown-linux-musl.tar.gz",
    sha256: "798dd9ce4bb2c0bcbc276c68bd662ea5cffd95fff4cb87d984d9ca905864ff77",
    binaries: {
      coreutils:
        "16bb0054e1b0dd88b5f320652853295ccbb75bf11a058763e15d50d4aeac310a",
      grep: "fb5db598b6393e6e79c7c6bc449b0e3979a09033f3647c7376d9842b4caf09f1",
    },
  },
  "linux-x64": {
    asset: "uutils-x86_64-unknown-linux-musl.tar.gz",
    sha256: "7e02b763821f791714b1b1f2ffc5a92ab5223eb1f1bf4b6bfa1ad055ca819735",
    binaries: {
      coreutils:
        "f8c57eaaddaf2074f7f1760b55a215583334255ae794aecc02e4f24072402b10",
      grep: "7e1df6b10aa0dac693cbaae8a1c8d5e2fd7fb413a5d00a666a421523399e9600",
    },
  },
  "win32-arm64": {
    asset: "uutils-aarch64-pc-windows-msvc.zip",
    sha256: "566b0c381f5b8a05f5e4762e72d62e05c0c4f119e85762b442dc553e077e2264",
    binaries: {
      coreutils:
        "c8503485c4757b86936903a1ca0652b55484101368ac2942b2c0881d69ce78b4",
      grep: "9061410fa172d0bd6fc80f8ba7cf46ca552f2ef46f6e12c2bfff2e97888d244d",
    },
  },
  "win32-x64": {
    asset: "uutils-x86_64-pc-windows-msvc.zip",
    sha256: "44b8e0c6c1c35aae6e105bf551f5e1599c1b411e46df03998c4d54e288ea0055",
    binaries: {
      coreutils:
        "738c7438342499ee409d6e7b7a6a6e19727695e8a9858dc102bf32e36707fe08",
      grep: "26878f784bfb53175fd182c006a2df644d0dafee852d7c07edd015a7a1dc17e0",
    },
  },
};

async function fetchBuffer(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to download ${url}: ${response.status} ${response.statusText}`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Extract an archive into `extractDir`. On Windows the `tar` on PATH is often
 * Git's GNU tar, which cannot read a zip and parses `D:\...` as a remote host,
 * so a zip goes through PowerShell there; elsewhere `tar` is bsdtar or GNU tar
 * with xz, run from `extractDir` with a relative name.
 */
function extractArchive(asset: string, extractDir: string) {
  if (asset.endsWith(".zip") && process.platform === "win32") {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${path.join(extractDir, asset)}' -DestinationPath '${extractDir}' -Force`,
      ],
      { stdio: "inherit" },
    );
    return;
  }
  execFileSync("tar", ["-xf", asset], { cwd: extractDir, stdio: "inherit" });
}

/** The first file named `name` under `dir`, searched breadth first. */
function findFile(dir: string, name: string): string | undefined {
  const queue = [dir];
  for (let current = queue.shift(); current; current = queue.shift()) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isFile() && entry.name === name) {
        return full;
      }
      if (entry.isDirectory()) {
        queue.push(full);
      }
    }
  }
  return undefined;
}

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

async function vendor(
  {
    asset,
    binaries,
    sha256: expected,
  }: { asset: string; binaries: Record<string, string>; sha256: string },
  platform: NodePlatform,
) {
  const url = `https://github.com/instrument-org/uutils-build/releases/download/${RELEASE}/${asset}`;
  console.log(`Downloading ${asset}...`);
  const bytes = await fetchBuffer(url);
  const actual = sha256(bytes);
  if (actual !== expected) {
    throw new Error(
      `Checksum mismatch for ${asset}: expected ${expected}, got ${actual}`,
    );
  }
  const extractDir = mkdtempSync(path.join(tmpdir(), "uutils-download-"));
  try {
    writeFileSync(path.join(extractDir, asset), bytes);
    extractArchive(asset, extractDir);
    for (const binary of BINARIES) {
      const fileName = platform === "win32" ? `${binary}.exe` : binary;
      const found = findFile(extractDir, fileName);
      if (!found) {
        throw new Error(`Could not find ${fileName} in ${asset}`);
      }
      const pinned = binaries[binary];
      const actualBinary = sha256(readFileSync(found));
      if (pinned !== undefined && actualBinary !== pinned) {
        throw new Error(
          `Checksum mismatch for ${fileName} in ${asset}: expected ${pinned}, got ${actualBinary}`,
        );
      }
      const dest = path.join(RESOURCES_UUTILS_DIR, fileName);
      copyFileSync(found, dest);
      if (platform !== "win32") {
        chmodSync(dest, 0o755);
      }
    }
    // Every license text the archive carries, one folder per project under
    // licenses/ (diffutils is MIT or Apache), flattened into the licenses/
    // the packaged app's licenses folder copies whole.
    const licensesDir = path.join(extractDir, "licenses");
    mkdirSync(path.join(RESOURCES_UUTILS_DIR, "licenses"), { recursive: true });
    for (const project of readdirSync(licensesDir)) {
      for (const name of readdirSync(path.join(licensesDir, project))) {
        copyFileSync(
          path.join(licensesDir, project, name),
          path.join(RESOURCES_UUTILS_DIR, "licenses", `${project}-${name}`),
        );
      }
    }
  } finally {
    rmSync(extractDir, { force: true, recursive: true });
  }
}

// Honor electron-builder's ARCH convention so a cross-arch package build
// vendors the right binaries; fall back to the host arch otherwise.
function resolveArch(): NodeArch {
  const arch = process.env.ARCH ?? process.arch;
  if (arch === "arm64" || arch === "x64") {
    return arch;
  }
  throw new Error(`Unsupported architecture for uutils: ${arch}`);
}

// Honor a TARGET_PLATFORM override, as download-uv.ts does.
function resolvePlatform(): NodePlatform {
  const platform = process.env.TARGET_PLATFORM ?? process.platform;
  if (platform === "darwin" || platform === "linux" || platform === "win32") {
    return platform;
  }
  throw new Error(`Unsupported platform for uutils: ${platform}`);
}

async function main() {
  const platform = resolvePlatform();
  const target: Target = `${platform}-${resolveArch()}`;
  const archive = ARCHIVES[target];
  const marker = path.join(RESOURCES_UUTILS_DIR, ".version");
  // "3" is the layout: binaries, licenses/ and .versions.
  const version = `3 ${target} ${archive.sha256.slice(0, 12)}`;
  const vendored =
    existsSync(marker) &&
    readFileSync(marker, "utf8").trim() === version &&
    BINARIES.every((binary) =>
      existsSync(
        path.join(
          RESOURCES_UUTILS_DIR,
          platform === "win32" ? `${binary}.exe` : binary,
        ),
      ),
    );
  if (vendored) {
    console.log(`uutils (${target}) already vendored, skipping.`);
    return;
  }
  rmSync(RESOURCES_UUTILS_DIR, { force: true, recursive: true });
  mkdirSync(RESOURCES_UUTILS_DIR, { recursive: true });
  await vendor(archive, platform);
  writeFileSync(marker, `${version}\n`);
  // What the licenses folder names as this component's version.
  writeFileSync(
    path.join(RESOURCES_UUTILS_DIR, ".versions"),
    `${Object.entries(UPSTREAM)
      .map(([project, upstream]) => `${project} ${upstream}`)
      .join(", ")}\n`,
  );
  const total = readdirSync(RESOURCES_UUTILS_DIR)
    .map((name) => statSync(path.join(RESOURCES_UUTILS_DIR, name)).size)
    .reduce((sum, size) => sum + size, 0);
  console.log(
    `Vendored uutils (${target}) to ${RESOURCES_UUTILS_DIR}, ${(total / 1024 / 1024).toFixed(1)} MB`,
  );
}

await main();
