// Packs LibreOffice as `office` downloads it: TDF's own build for a platform,
// checked against its pinned SHA-256, unpacked as the app unpacks it, with the
// parts the app never uses left out (scripts/lib/office-repack.ts) and nothing
// changed in the rest. It then unpacks what it packed and compares every file
// with the original's.
//
//   pnpm --filter @instrument-org/workspace script:repack-office [--pin] [--missing] [--originals <dir>] [<target>...]
//
// A target is a key of the manifest, `darwin-arm64`; with none named, every
// one this computer can unpack: the Mac's on a Mac, Windows' on Windows, and
// Linux's on a Mac or Linux. `--pin` writes each archive's name, size and
// SHA-256 into the manifest. Without it an archive that is not the pinned one
// fails. `--missing` skips the ones the mirror has. `--originals` is where
// TDF's builds are kept, to download each once. The archives go to
// `.tmp/office-repacks/`. After a new pin, the "Sync download mirror" workflow
// makes them again and uploads the ones that match.

import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import {
  type OfficeArtifact,
  OFFICE_VERSION,
  originalUrl,
  repackUrl,
} from "../src/lib/office/manifest";
import { OFFICE_MANIFEST } from "../src/lib/office/manifest.generated";
import {
  macProgramsProblem,
  macSignatureProblem,
  unpackDebTarball,
  unpackDmg,
  unpackMsi,
  unpackRepack,
} from "../src/lib/office/unpack";
import { downloadPinned } from "../src/lib/pinned-download";
import {
  buildEntries,
  differences,
  hyphenationFiles,
  isLeftOut,
  pack,
  REPACKS_DIR,
  sha256Of,
  SOURCE_NOTE_FILE,
  sourceNote,
} from "./lib/office-repack";
import { writeOfficeManifest } from "./lib/office-manifest-file";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    missing: { type: "boolean" },
    originals: { type: "string" },
    pin: { type: "boolean" },
  },
});
const originals = path.resolve(
  values.originals ?? path.join(REPACKS_DIR, "originals"),
);
await fs.mkdir(REPACKS_DIR, { recursive: true });
await fs.mkdir(originals, { recursive: true });

const nodeVersion = readFileSync(
  path.resolve(import.meta.dirname, "../../../.node-version"),
  "utf8",
).trim();
if (process.version !== nodeVersion) {
  throw new Error(
    `This is Node ${process.version}, and the pins are made with .node-version's ${nodeVersion}: another zstd may write other bytes for the same files`,
  );
}

const CAN_UNPACK: Partial<Record<NodeJS.Platform, RegExp>> = {
  darwin: /^(?:darwin|linux)-/,
  linux: /^linux-/,
  win32: /^win32-/,
};

const artifacts: Record<string, OfficeArtifact> = structuredClone(
  OFFICE_MANIFEST.artifacts,
);
const targets =
  positionals.length > 0
    ? positionals
    : Object.keys(artifacts).filter((target) =>
        CAN_UNPACK[process.platform]?.test(target),
      );

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

async function unpackOriginal(file: string, dest: string) {
  if (file.endsWith(".dmg")) {
    await unpackDmg(file, dest);
  } else if (file.endsWith(".msi")) {
    await unpackMsi(file, dest);
  } else {
    await unpackDebTarball(file, dest);
  }
}

/** TDF's build, already in `originals` or downloaded into it. */
async function originalFile(original: OfficeArtifact["original"]) {
  const file = path.join(originals, original.file);
  if (existsSync(file) && (await sha256Of(file)) === original.sha256) {
    return file;
  }
  console.log(`  downloading ${original.file}`);
  await downloadPinned({
    file,
    sha256: original.sha256,
    urls: [originalUrl(original)],
  });
  return file;
}

async function sizeOf(root: string, files: readonly string[]) {
  let total = 0;
  for (const file of files) {
    total += (await fs.lstat(path.join(root, file))).size;
  }
  return total;
}

async function repack(target: string, artifact: OfficeArtifact) {
  console.log(target);
  const work = await fs.mkdtemp(path.join(REPACKS_DIR, `.${target}-`));
  try {
    const original = path.join(work, "original");
    await unpackOriginal(await originalFile(artifact.original), original);
    const isMac = target.startsWith("darwin-");
    if (isMac) {
      const problem = await macSignatureProblem(
        path.join(original, "LibreOffice"),
      );
      if (problem) {
        throw new Error(`the original is not as TDF signed it: ${problem}`);
      }
    }

    const shipped = await buildEntries(original);
    await fs.writeFile(
      path.join(original, SOURCE_NOTE_FILE),
      sourceNote(artifact.original.file, OFFICE_VERSION),
    );
    const all = await buildEntries(original);
    const entries = all.filter(({ file }) => !isLeftOut(file));
    const kept = new Set(entries.map(({ file }) => file));
    for (const file of await hyphenationFiles(original, entries)) {
      if (!kept.has(file)) {
        throw new Error(`hyphenation needs ${file}, which is left out`);
      }
    }

    const packed = path.join(work, "packed.tar.zst");
    const { bytes, sha256 } = await pack(original, entries, packed);

    const unpacked = path.join(work, "unpacked");
    await unpackRepack(packed, unpacked);
    const problems = await differences(original, entries, unpacked);
    if (isMac) {
      const problem = await macProgramsProblem(
        path.join(unpacked, "LibreOffice"),
      );
      if (problem) {
        problems.push(problem);
      }
    }
    if (problems.length > 0) {
      throw new Error(
        `the archive is not the original's files:\n${problems.slice(0, 20).join("\n")}`,
      );
    }

    // Named for what is in it, since a name on the mirror is used once.
    const stem = artifact.original.file.replace(
      /(?:_deb)?\.(?:dmg|msi|tar\.gz)$/,
      "",
    );
    const file = `${stem}-${sha256.slice(0, 8)}.tar.zst`;
    await fs.rename(packed, path.join(REPACKS_DIR, file));
    const before = await sizeOf(
      original,
      shipped.map((entry) => entry.file),
    );
    const after = await sizeOf(original, [...kept]);
    console.log(
      `  ${file}\n  ${megabytes(artifact.original.bytes)} → ${megabytes(bytes)} to download, ${megabytes(before)} → ${megabytes(after)} on disk\n  ${entries.length - 1} of ${shipped.length} files, each the same as the original's, and ${SOURCE_NOTE_FILE}\n  ${sha256}`,
    );
    return { bytes, file, sha256 };
  } finally {
    await fs.rm(work, { force: true, recursive: true });
  }
}

const unpinned: string[] = [];
for (const target of targets) {
  const artifact = artifacts[target];
  if (!artifact) {
    throw new Error(
      `The manifest has no ${target}; it has ${Object.keys(artifacts).join(", ")}`,
    );
  }
  if (
    values.missing &&
    (await fetch(repackUrl(artifact.repack), { method: "HEAD" })).ok
  ) {
    console.log(`${target} is on the mirror`);
    continue;
  }
  const made = await repack(target, artifact);
  if (made.sha256 !== artifact.repack.sha256) {
    unpinned.push(target);
  }
  artifact.repack = made;
}

if (values.pin) {
  writeOfficeManifest(OFFICE_VERSION, artifacts);
} else if (unpinned.length > 0) {
  console.error(
    `Not the pinned archive: ${unpinned.join(", ")}. --pin pins what was made.`,
  );
  process.exitCode = 1;
}
