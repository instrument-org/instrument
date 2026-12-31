// What Windows says of a drive and of a program's settings, asked in this
// thread through koffi, which starts no process.
import { createRequire } from "node:module";
import type * as Koffi from "koffi";

interface DriveCalls {
  getDriveType: (root: string) => number;
  getVolumeInformation: (
    root: string,
    label: Buffer,
    labelSize: number,
    serial: null,
    longestName: null,
    flags: null,
    fileSystem: null,
    fileSystemSize: number,
  ) => number;
  regGetValue: (
    hive: number,
    key: string,
    value: string,
    flags: number,
    type: null,
    data: Buffer,
    size: Buffer,
  ) => number;
}

let calls: DriveCalls | undefined;

// A CommonJS package with a native addon, loaded only on Windows.
function driveCalls(): DriveCalls {
  if (!calls) {
    const koffi = createRequire(import.meta.url)("koffi") as typeof Koffi;
    const kernel32 = koffi.load("kernel32.dll");
    const advapi32 = koffi.load("advapi32.dll");
    // koffi types every function it declares as taking and answering `any`.
    calls = {
      getDriveType: kernel32.func(
        "uint32_t __stdcall GetDriveTypeW(const char16_t *root)",
      ) as DriveCalls["getDriveType"],
      getVolumeInformation: kernel32.func(
        "int __stdcall GetVolumeInformationW(const char16_t *root, void *label, uint32_t labelSize, void *serial, void *longestName, void *flags, void *fileSystem, uint32_t fileSystemSize)",
      ) as DriveCalls["getVolumeInformation"],
      regGetValue: advapi32.func(
        "int32_t __stdcall RegGetValueW(intptr_t hive, const char16_t *key, const char16_t *value, uint32_t flags, void *type, void *data, void *size)",
      ) as DriveCalls["regGetValue"],
    };
  }
  return calls;
}

/** Loads what the calls below need, for a caller that later asks where nothing can be loaded (a shell command running). */
export function prepareDriveFacts(): void {
  if (process.platform === "win32") {
    try {
      driveCalls();
    } catch {
      // Each question then has no answer.
    }
  }
}

const DRIVE_FIXED = 3;
/** The longest label a volume has, with its end mark, in characters. */
const LONGEST_LABEL = 261;
/** A label rarely changes, and a file check asks for one per file. */
const FRESH_FOR_MS = 30_000;

const labels = new Map<string, { askedAt: number; label: string }>();

/**
 * The label of the disk at `root` (`G:\`), or undefined with none there or
 * for a drive that isn't a fixed disk: a network drive's server may be gone,
 * and one that is holds the answer up.
 */
export function fixedDriveLabel(root: string): string | undefined {
  const known = labels.get(root);
  if (known && Date.now() - known.askedAt < FRESH_FOR_MS) {
    return known.label;
  }
  try {
    const { getDriveType, getVolumeInformation } = driveCalls();
    const text = Buffer.alloc(LONGEST_LABEL * 2);
    if (
      getDriveType(root) !== DRIVE_FIXED ||
      getVolumeInformation(
        root,
        text,
        LONGEST_LABEL,
        null,
        null,
        null,
        null,
        0,
      ) === 0
    ) {
      return undefined;
    }
    const label = untilEnd(text);
    labels.set(root, { askedAt: Date.now(), label });
    return label;
  } catch {
    return undefined;
  }
}

const HKEY_CURRENT_USER = -0x7f_ff_ff_ff;
const RRF_RT_REG_SZ = 2;
/** Room for a few accounts' settings; a longer value is not read. */
const LONGEST_VALUE = 64 * 1024;

/** The text of a value in the person's own part of the registry, or undefined where there is none. */
export function currentUserText(
  key: string,
  value: string,
): string | undefined {
  try {
    const data = Buffer.alloc(LONGEST_VALUE);
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    return driveCalls().regGetValue(
      HKEY_CURRENT_USER,
      key,
      value,
      RRF_RT_REG_SZ,
      null,
      data,
      size,
    ) === 0
      ? untilEnd(data)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The text in a buffer one of the calls filled. */
function untilEnd(buffer: Buffer): string {
  const text = buffer.toString("utf16le");
  const end = text.indexOf("\0");
  return end === -1 ? text : text.slice(0, end);
}
