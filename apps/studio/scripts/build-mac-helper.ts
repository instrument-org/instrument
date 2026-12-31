// Builds both halves of the Mac bridge and the Seatbelt launcher, universal
// binaries that electron-builder copies into the app's resources
// (`mac.extraResources`):
//
// - instrument-seatbelt, which starts every native command the agent runs
//   under its Seatbelt profile, compiled once per set of rules
//   (native/mac-helper/seatbelt);
// - instrument-records-copier, which starts the process that copies a
//   workspace's records with downloading on read turned off, and asks for a
//   file's download without reading it (native/mac-helper/records-copier);
// - instrument-mac, the helper process behind the Calendar, Reminders and
//   Contacts apps' MCP server (Swift, native/mac-helper/Sources);
// - instrument-mac.node, the module main loads for what macOS keys to the
//   app itself, like notification permission, and for what the file browser
//   asks of every folder it lists (Objective-C over Node-API,
//   native/mac-helper/addon). Node-API is ABI-stable, so it is built once
//   against Node's headers and loads in any Electron;
// - instrument-keychain-check, which the app runs at launch to put the
//   keychain's Safe Storage item back from a 2.x handoff's stash and to see
//   whether reading it asks (native/mac-helper/keychain-check), copied into
//   `Contents/MacOS` by `mac.extraFiles` and signed by
//   electron-builder/mac-sign.ts.
//
// macOS only: both reach frameworks that exist nowhere else, and the
// toolchain is a Mac's. Runs before every package build (see
// apps/studio/package.json `build:vite`), and from a checkout so `pnpm dev`
// finds them too.
//
// `--host-arch` builds for this Mac's architecture alone, which is what the
// dev supervisor asks for: a universal Swift build needs Xcode's build
// system, which a Mac with only the Command Line Tools does not have.
//
// The products are left alone when nothing they are built from has changed:
// the sources, this script, the architectures, the Node-API headers and the
// compilers. A universal build takes minutes on a CI Mac, and release legs
// restore the products from a cache. A checkout's `--host-arch` build is shared
// with the Mac's other checkouts (shared-copies.ts).

import { execFileSync, type StdioOptions } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

import { keepSharedCopy, sharedCopy } from "./shared-copies.ts";

const helperDir = path.resolve(import.meta.dirname, "../native/mac-helper");
// Where both land, whatever folder this Swift puts its products in (it has
// varied by Xcode: .build/out, .build/apple), so packaging and the app look
// in one place.
const outDir = path.join(helperDir, ".build/bridge");
const fingerprintFile = path.join(outDir, "fingerprint");

/** What build() writes to outDir. */
const PRODUCTS = [
  "instrument-mac",
  "instrument-mac.node",
  "instrument-seatbelt",
  "instrument-records-copier",
  "instrument-keychain-check",
];

/** Holds a hash of the products beside them, in a shared copy. */
const HASH_FILE = "products.sha256";

/**
 * Everything the compilers print goes to stdout, warnings included, which
 * mac-bridge.ts shows only when the build fails.
 */
const COMPILER_STDIO = [
  "ignore",
  process.stdout.fd,
  process.stdout.fd,
] satisfies StdioOptions;

const target = process.env.TARGET_PLATFORM ?? process.platform;
if (target !== "darwin" || process.platform !== "darwin") {
  console.log(
    `build-mac-helper: skipped, the bridge is macOS only (${target}).`,
  );
} else {
  const hostArch = process.argv.includes("--host-arch");
  const universal = ["arm64", "x86_64"];
  const archs = hostArch
    ? [process.arch === "x64" ? "x86_64" : process.arch]
    : universal;
  const headersPackage = createRequire(import.meta.url).resolve(
    "node-api-headers/package.json",
  );
  const fingerprint = fingerprintOf(archs, headersPackage);
  // A package build's universal products run on this Mac too.
  if (
    isBuilt(fingerprint) ||
    (hostArch && isBuilt(fingerprintOf(universal, headersPackage)))
  ) {
    console.log("build-mac-helper: up to date, skipped.");
  } else {
    rmSync(fingerprintFile, { force: true });
    const name = `mac-bridge/${fingerprint}`;
    const copy = hostArch ? sharedCopy(name) : undefined;
    if (!copy || !takeProducts(copy)) {
      console.error("build-mac-helper: building the Mac bridge");
      build(archs, headersPackage);
      // Sources edited during the build may be in the products.
      if (hostArch && fingerprintOf(archs, headersPackage) === fingerprint) {
        keepSharedCopy(name, (to) => {
          copyProducts(outDir, to);
          writeFileSync(path.join(to, HASH_FILE), hashOfProducts(outDir));
          // One that could not be taken, which the new one cannot replace.
          if (copy) {
            rmSync(copy, { force: true, recursive: true });
          }
        });
      }
    }
    writeFileSync(fingerprintFile, fingerprint);
  }
}

function hasProducts(dir: string) {
  return PRODUCTS.every((name) => existsSync(path.join(dir, name)));
}

/** Whether outDir holds every product, built from what this fingerprint is of. */
function isBuilt(fingerprint: string) {
  return (
    hasProducts(outDir) &&
    existsSync(fingerprintFile) &&
    readFileSync(fingerprintFile, "utf8") === fingerprint
  );
}

function copyProducts(from: string, to: string) {
  // Unlinked rather than written over: macOS kills a program whose signed file
  // changed under it.
  rmSync(to, { force: true, recursive: true });
  mkdirSync(to, { recursive: true });
  for (const name of PRODUCTS) {
    copyFileSync(path.join(from, name), path.join(to, name));
  }
}

/**
 * Copies a shared copy's products to outDir, and says whether they are whole:
 * macOS may clear part of a cache directory, and a crash can cut a file short.
 */
function takeProducts(copy: string) {
  try {
    copyProducts(copy, outDir);
    if (
      hashOfProducts(outDir) ===
      readFileSync(path.join(copy, HASH_FILE), "utf8")
    ) {
      return true;
    }
  } catch {
    // Not all there, or not readable.
  }
  rmSync(outDir, { force: true, recursive: true });
  return false;
}

function hashOfProducts(dir: string) {
  const hash = createHash("sha256");
  for (const name of PRODUCTS) {
    hash.update(readFileSync(path.join(dir, name)));
  }
  return hash.digest("hex");
}

/** A hash of everything the products are built from. */
function fingerprintOf(archs: string[], headersPackage: string) {
  const hash = createHash("sha256");
  hash.update(archs.join(","));
  for (const tool of ["swift", "clang"]) {
    hash.update(
      execFileSync(tool, ["--version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  }
  hash.update(readFileSync(headersPackage));
  hash.update(readFileSync(import.meta.filename));
  const files = readdirSync(helperDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !path.relative(helperDir, file).startsWith(".build"))
    .toSorted();
  for (const file of files) {
    hash.update(path.relative(helperDir, file));
    hash.update(readFileSync(file));
  }
  return hash.digest("hex");
}

function build(archs: string[], headersPackage: string) {
  const swiftArgs = [
    "build",
    "--package-path",
    helperDir,
    "-c",
    "release",
    // One architecture is built without `--arch`, which is what keeps it
    // working with the Command Line Tools alone.
    ...(archs.length > 1 ? archs.flatMap((arch) => ["--arch", arch]) : []),
  ];
  execFileSync("swift", swiftArgs, { stdio: COMPILER_STDIO });
  const binPath = execFileSync("swift", [...swiftArgs, "--show-bin-path"], {
    encoding: "utf8",
  }).trim();
  mkdirSync(outDir, { recursive: true });
  copyFileSync(
    path.join(binPath, "instrument-mac"),
    path.join(outDir, "instrument-mac"),
  );
  const headers = path.join(path.dirname(headersPackage), "include");
  execFileSync(
    "clang",
    [
      "-bundle",
      "-undefined",
      "dynamic_lookup",
      "-fobjc-arc",
      "-O2",
      ...archs.flatMap((arch) => ["-arch", arch]),
      "-mmacosx-version-min=13.0",
      "-I",
      headers,
      "-framework",
      "AppKit",
      "-framework",
      "CoreLocation",
      "-framework",
      "Foundation",
      "-framework",
      "UserNotifications",
      "-framework",
      "Security",
      path.join(helperDir, "addon/addon.m"),
      path.join(helperDir, "addon/swipe.m"),
      path.join(helperDir, "cloudkit/notice.m"),
      "-o",
      path.join(outDir, "instrument-mac.node"),
    ],
    { stdio: COMPILER_STDIO },
  );
  // The Seatbelt launcher every native command starts through
  // (native-sandbox/seatbelt.ts in the workspace package).
  execFileSync(
    "clang",
    [
      "-O2",
      "-Wall",
      ...archs.flatMap((arch) => ["-arch", arch]),
      "-mmacosx-version-min=13.0",
      path.join(helperDir, "seatbelt/instrument-seatbelt.c"),
      "-lsandbox",
      "-o",
      path.join(outDir, "instrument-seatbelt"),
    ],
    { stdio: COMPILER_STDIO },
  );
  // The launcher of the records copier
  // (local-records/copier-main.ts in the workspace package).
  execFileSync(
    "clang",
    [
      "-O2",
      "-Wall",
      "-fobjc-arc",
      ...archs.flatMap((arch) => ["-arch", arch]),
      "-mmacosx-version-min=13.0",
      "-framework",
      "Foundation",
      path.join(helperDir, "records-copier/instrument-records-copier.m"),
      "-o",
      path.join(outDir, "instrument-records-copier"),
    ],
    { stdio: COMPILER_STDIO },
  );
  // swiftc builds one architecture at a time with the Command Line Tools
  // alone; lipo joins them. The legacy keychain calls it makes (SecAccess has
  // no replacement) are deprecated, and each would print a warning.
  const checkParts = mkdtempSync(path.join(tmpdir(), "keychain-check-"));
  const slices = archs.map((arch) => {
    const slice = path.join(checkParts, arch);
    execFileSync(
      "swiftc",
      [
        "-O",
        "-suppress-warnings",
        "-target",
        `${arch}-apple-macos13.0`,
        path.join(helperDir, "keychain-check/instrument-keychain-check.swift"),
        "-o",
        slice,
      ],
      { stdio: COMPILER_STDIO },
    );
    return slice;
  });
  execFileSync(
    "lipo",
    [
      "-create",
      ...slices,
      "-output",
      path.join(outDir, "instrument-keychain-check"),
    ],
    { stdio: COMPILER_STDIO },
  );
  rmSync(checkParts, { force: true, recursive: true });
}
