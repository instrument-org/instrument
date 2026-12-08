// Every Mach-O file in a packaged Mac app has to run on the Mac the build is
// for. The Intel build is packaged on an Apple silicon runner, where an arm64
// binary that slipped in (a postinstall that downloaded for the host) still
// runs in every check and the smoke test, and fails only on an Intel Mac.

import {
  closeSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from "node:fs";
import path from "node:path";

const CPU_TYPE_X86_64 = 0x01_00_00_07;
const CPU_TYPE_ARM64 = 0x01_00_00_0c;

const CPU_TYPES: Record<string, number> = {
  arm64: CPU_TYPE_ARM64,
  x64: CPU_TYPE_X86_64,
};

/**
 * The CPU types a file's Mach-O header names, or `undefined` when the file is
 * not Mach-O. A fat file names one per slice.
 */
export function machOCpuTypes(file: string): number[] | undefined {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(8);
    if (readSync(fd, head, 0, 8, 0) < 8) {
      return undefined;
    }
    const magicLE = head.readUInt32LE(0);
    if (magicLE === 0xfe_ed_fa_cf || magicLE === 0xfe_ed_fa_ce) {
      return [head.readInt32LE(4)];
    }
    const magicBE = head.readUInt32BE(0);
    if (magicBE !== 0xca_fe_ba_be && magicBE !== 0xca_fe_ba_bf) {
      return undefined;
    }
    // A Java class file starts with the same magic as a fat Mach-O, followed
    // by its version where a fat header has its slice count; no fat file has
    // anything like the 45 and up a class version is.
    const slices = head.readUInt32BE(4);
    if (slices === 0 || slices > 20) {
      return undefined;
    }
    const entrySize = magicBE === 0xca_fe_ba_bf ? 32 : 20;
    const entries = Buffer.alloc(slices * entrySize);
    readSync(fd, entries, 0, entries.length, 8);
    return Array.from({ length: slices }, (_, index) =>
      entries.readInt32BE(index * entrySize),
    );
  } finally {
    closeSync(fd);
  }
}

/**
 * The Mach-O files under `appPath` with no slice for `arch` (`x64` or
 * `arm64`), relative to it. Each file counts once, however many framework
 * links (`Versions/Current`) lead to it.
 */
export function machOFilesMissingArch(appPath: string, arch: string) {
  const wanted = CPU_TYPES[arch];
  if (wanted === undefined) {
    throw new Error(`No Mach-O CPU type known for ${arch}`);
  }
  const missing: string[] = [];
  const seen = new Set<string>();
  let checked = 0;
  for (const entry of readdirSync(appPath, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) {
      continue;
    }
    const file = path.join(entry.parentPath, entry.name);
    const real = realpathSync(file);
    if (seen.has(real)) {
      continue;
    }
    seen.add(real);
    const types = machOCpuTypes(file);
    if (types === undefined) {
      continue;
    }
    checked += 1;
    if (!types.includes(wanted)) {
      missing.push(path.relative(appPath, file));
    }
  }
  return { checked, missing: missing.toSorted() };
}
