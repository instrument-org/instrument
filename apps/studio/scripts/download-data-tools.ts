// Vendors `gawk`, `jq`, `sed`, and on Windows `sqlite3`, into `resources/data-tools/`
// so they ship in the signed `app.asar.unpacked` tree beside 7-Zip and uutils:
// the agent's shell runs them by those names, and gawk as `awk` too. gawk
// and sed are our own builds (instrument-org/gawk-build, instrument-org/sed-build),
// since GNU publishes source only.
// The others are the projects' own, from jq's GitHub release and sqlite.org's
// download page. All are checked
// against the hashes pinned here (sqlite.org publishes SHA3-256). Elsewhere
// the shell uses the computer's `sqlite3`: macOS always has one, and
// sqlite.org's own builds need macOS 26 and glibc 2.38, newer than many
// computers the app runs on. Run from dev setup and before every package build (see
// apps/studio/package.json `data-tools:download`).

import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

import {
  GAWK_RELEASE,
  GAWK_VERSION,
} from "../electron-builder/gawk-release.ts";
import { SED_RELEASE, SED_VERSION } from "../electron-builder/sed-release.ts";

const DATA_TOOLS_DIR = path.resolve(
  import.meta.dirname,
  "../resources/data-tools",
);

type NodeArch = "arm64" | "x64";
type NodePlatform = "darwin" | "linux" | "win32";
type Target = `${NodePlatform}-${NodeArch}`;

const GAWK_URL = `https://github.com/instrument-org/gawk-build/releases/download/${GAWK_RELEASE}`;
const GAWK_LICENSE_HASH =
  "8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903";

const JQ_VERSION = "1.8.2";
const JQ_URL = `https://github.com/jqlang/jq/releases/download/jq-${JQ_VERSION}`;
/** jq's license and those of the code it contains, at the release's tag. */
const JQ_LICENSE = {
  hash: "ad2b4a266b2268939c1446979759706077421cf906a203aa188c6f396e8cfd74",
  url: `https://raw.githubusercontent.com/jqlang/jq/jq-${JQ_VERSION}/COPYING`,
};

const SED_URL = `https://github.com/instrument-org/sed-build/releases/download/${SED_RELEASE}`;
const SED_LICENSE_HASH =
  "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986";

const SQLITE_VERSION = "3.55.0";
/** The year sqlite.org files the release under, and its version as spelled in file names. */
const SQLITE_URL = "https://sqlite.org/2026/sqlite-tools";
const SQLITE_NUMBER = "3550000";

/** Each target's gawk, jq and sed assets with their sha256, and the sqlite-tools zip with its SHA3-256 where one is taken. */
const DOWNLOADS: Record<
  Target,
  {
    gawk: { asset: string; hash: string };
    jq: { asset: string; hash: string };
    sed: { asset: string; hash: string };
    sqlite?: { hash: string; target: string };
  }
> = {
  "darwin-arm64": {
    gawk: {
      asset: "gawk-aarch64-apple-darwin",
      hash: "103c8725164cdc91f9f80e70e5d41c0c4c233cb9b448dd3e945b8c9b561caf2c",
    },
    jq: {
      asset: "jq-macos-arm64",
      hash: "2d75340ba57a4b4b4c8708a21c2dc8e958a48aaa8bba13b27f77f6e4c0eca07e",
    },
    sed: {
      asset: "sed-aarch64-apple-darwin",
      hash: "7b30ac185f5a5a2f5bdc2818fd65ebdc6dbc67c3c383ac11f31e30bfbc435a78",
    },
  },
  "darwin-x64": {
    gawk: {
      asset: "gawk-x86_64-apple-darwin",
      hash: "9a3f8a2fd1de2e620cd13abafa0d7139309f8b4debded3a84987bd0390df5a31",
    },
    jq: {
      asset: "jq-macos-amd64",
      hash: "e94b266e3c26690550006abe63152b782280f4e14374accdf04cbde844f00bc0",
    },
    sed: {
      asset: "sed-x86_64-apple-darwin",
      hash: "dd0c81f0a0c4e0339e41a44c2c66bb89641aa8c5b0527955380a53f531ad8866",
    },
  },
  "linux-arm64": {
    gawk: {
      asset: "gawk-aarch64-unknown-linux-musl",
      hash: "9a0c39e010b04cf3759fe80d30453d254a544e95962ede8e1be5f517b2240a82",
    },
    jq: {
      asset: "jq-linux-arm64",
      hash: "8b85c817833814ddca00a144c33705546355afccf0cf39b188f3cdb48b852309",
    },
    sed: {
      asset: "sed-aarch64-unknown-linux-musl",
      hash: "8cccb66cd27c3cdf6f0680ccb4a20b3168fff62a5d8ad00f174433d1283a1db7",
    },
  },
  "linux-x64": {
    gawk: {
      asset: "gawk-x86_64-unknown-linux-musl",
      hash: "8ce41ec92f5c44c1e545e3147eb1f3dda292a3227bdea4db628b2fe1d0b0135a",
    },
    jq: {
      asset: "jq-linux-amd64",
      hash: "b1c22172dd303f3be49e935aa56aa48a8b7a46e0bc838b4997d3bb451495870f",
    },
    sed: {
      asset: "sed-x86_64-unknown-linux-musl",
      hash: "3fcd9135ada00cd767c4ff4a61439024ca662915fde92ba19bfdbb16f5158911",
    },
  },
  "win32-arm64": {
    gawk: {
      asset: "gawk-aarch64-pc-windows-gnu.exe",
      hash: "45d4d577d89ba6e8b34d62aa0bcf48f221cf1b04abbb6c111beecfe289f6d0d3",
    },
    jq: {
      asset: "jq-windows-arm64.exe",
      hash: "083b5377392bc57cf27052b6d20a2d927770683bca844632901ff38b4b7b0ac7",
    },
    sed: {
      asset: "sed-aarch64-pc-windows-gnu.exe",
      hash: "0619ae4e1537a8703ec9f623d912ca2a3bdc43fe271251e5625dbd1da85f5fa4",
    },
    sqlite: {
      hash: "2975f8510c4ec9c4e121a38b3c830dd858031a571ee2aa33aa34f2de82eb0436",
      target: "win-arm64",
    },
  },
  "win32-x64": {
    gawk: {
      asset: "gawk-x86_64-pc-windows-gnu.exe",
      hash: "be691cd46156ddb3968598a1a8cacf40cfd150bc8d89a0b188759fa6178b6910",
    },
    jq: {
      asset: "jq-windows-amd64.exe",
      hash: "a6fc67fedaf9128a3309a1e2ebb8b986aeccf70122ee46d2cb4849e423f0c627",
    },
    sed: {
      asset: "sed-x86_64-pc-windows-gnu.exe",
      hash: "6ef75c0dff10fc012f22557d10b3eb26607ca0fbc23a72ab84d869d88d7a53b4",
    },
    sqlite: {
      hash: "44f171f4e6a60b71f07863c30047862cf0a0d0dc980e9db2c11bb14ed447d890",
      target: "win-x64",
    },
  },
};

async function fetchVerified(
  url: string,
  expected: string,
  algorithm: "sha256" | "sha3-256" = "sha256",
): Promise<Buffer> {
  console.log(`Downloading ${url}...`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to download ${url}: ${response.status} ${response.statusText}`,
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = createHash(algorithm).update(bytes).digest("hex");
  if (actual !== expected) {
    throw new Error(
      `Checksum mismatch for ${url}: expected ${expected}, got ${actual}`,
    );
  }
  return bytes;
}

/** Offsets in a zip's central directory entry, and the signatures that mark each part. */
const CENTRAL_ENTRY = 0x02_01_4b_50;
const DIRECTORY_END = 0x06_05_4b_50;

/** One file out of a zip, by its name there. The archive is one whose hash was checked. */
function unzipped(zip: Buffer, name: string): Buffer {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end === -1 || zip.readUInt32LE(end) !== DIRECTORY_END) {
    throw new Error(`No zip directory to find ${name} in`);
  }
  let at = zip.readUInt32LE(end + 16);
  while (zip.readUInt32LE(at) === CENTRAL_ENTRY) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const rest = zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const start =
        local +
        30 +
        zip.readUInt16LE(local + 26) +
        zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return method === 0 ? data : inflateRawSync(data);
    }
    at += 46 + nameLength + rest;
  }
  throw new Error(`Could not find ${name} in the zip`);
}

// Honor electron-builder's ARCH convention so a cross-arch package build
// vendors the right binaries; fall back to the host arch otherwise.
function resolveArch(): NodeArch {
  const arch = process.env.ARCH ?? process.arch;
  if (arch === "arm64" || arch === "x64") {
    return arch;
  }
  throw new Error(
    `Unsupported architecture for gawk, jq, sed and sqlite3: ${arch}`,
  );
}

// Honor a TARGET_PLATFORM override, as download-uv.ts does.
function resolvePlatform(): NodePlatform {
  const platform = process.env.TARGET_PLATFORM ?? process.platform;
  if (platform === "darwin" || platform === "linux" || platform === "win32") {
    return platform;
  }
  throw new Error(
    `Unsupported platform for gawk, jq, sed and sqlite3: ${platform}`,
  );
}

async function main() {
  const target: Target = `${resolvePlatform()}-${resolveArch()}`;
  const { gawk, jq, sed, sqlite } = DOWNLOADS[target];
  const exe = target.startsWith("win32") ? ".exe" : "";
  const names = [
    `gawk${exe}`,
    `jq${exe}`,
    `sed${exe}`,
    ...(sqlite ? [`sqlite3${exe}`] : []),
  ];
  const marker = path.join(DATA_TOOLS_DIR, ".version");
  // The versions first, which the licenses folder names.
  const version = `${JQ_VERSION} ${SQLITE_VERSION} ${target} ${gawk.hash.slice(0, 12)} ${jq.hash.slice(0, 12)} ${sed.hash.slice(0, 12)} ${sqlite?.hash.slice(0, 12) ?? "none"}`;
  const vendored =
    existsSync(marker) &&
    readFileSync(marker, "utf8").trim() === version &&
    [...names, "COPYING.gawk", "COPYING.jq", "COPYING.sed"].every((name) =>
      existsSync(path.join(DATA_TOOLS_DIR, name)),
    );
  if (vendored) {
    console.log(
      `gawk, jq, sed and sqlite3 (${target}) already vendored, skipping.`,
    );
    return;
  }
  rmSync(DATA_TOOLS_DIR, { force: true, recursive: true });
  mkdirSync(DATA_TOOLS_DIR, { recursive: true });
  writeFileSync(
    path.join(DATA_TOOLS_DIR, `gawk${exe}`),
    await fetchVerified(`${GAWK_URL}/${gawk.asset}`, gawk.hash),
  );
  writeFileSync(
    path.join(DATA_TOOLS_DIR, "COPYING.gawk"),
    await fetchVerified(`${GAWK_URL}/COPYING`, GAWK_LICENSE_HASH),
  );
  writeFileSync(
    path.join(DATA_TOOLS_DIR, `jq${exe}`),
    await fetchVerified(`${JQ_URL}/${jq.asset}`, jq.hash),
  );
  writeFileSync(
    path.join(DATA_TOOLS_DIR, "COPYING.jq"),
    await fetchVerified(JQ_LICENSE.url, JQ_LICENSE.hash),
  );
  writeFileSync(
    path.join(DATA_TOOLS_DIR, `sed${exe}`),
    await fetchVerified(`${SED_URL}/${sed.asset}`, sed.hash),
  );
  writeFileSync(
    path.join(DATA_TOOLS_DIR, "COPYING.sed"),
    await fetchVerified(`${SED_URL}/COPYING`, SED_LICENSE_HASH),
  );
  if (sqlite) {
    // The zip also holds sqldiff, sqlite3_analyzer and sqlite3_rsync.
    const zip = await fetchVerified(
      `${SQLITE_URL}-${sqlite.target}-${SQLITE_NUMBER}.zip`,
      sqlite.hash,
      "sha3-256",
    );
    writeFileSync(
      path.join(DATA_TOOLS_DIR, `sqlite3${exe}`),
      unzipped(zip, `sqlite3${exe}`),
    );
    writeFileSync(
      path.join(DATA_TOOLS_DIR, "COPYING.sqlite3"),
      "SQLite is in the public domain: https://sqlite.org/copyright.html\n",
    );
  }
  if (exe === "") {
    for (const name of names) {
      chmodSync(path.join(DATA_TOOLS_DIR, name), 0o755);
    }
  }
  writeFileSync(marker, `${version}\n`);
  const total = readdirSync(DATA_TOOLS_DIR)
    .map((name) => statSync(path.join(DATA_TOOLS_DIR, name)).size)
    .reduce((sum, size) => sum + size, 0);
  console.log(
    `Vendored gawk ${GAWK_VERSION}, jq ${JQ_VERSION}, sed ${SED_VERSION}${sqlite ? ` and sqlite3 ${SQLITE_VERSION}` : ""} (${target}) to ${DATA_TOOLS_DIR}, ${(total / 1024 / 1024).toFixed(1)} MB`,
  );
}

await main();
