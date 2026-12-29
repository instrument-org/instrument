// Where a file with an id is now, asked of kernel32 in this thread through
// koffi: under a millisecond, with no search and no administrator rights.
import { createRequire } from "node:module";
import type * as Koffi from "koffi";

/** Handles are read as numbers, where one that could not be opened is -1. */
type FileIdCalls = {
  closeHandle: (handle: bigint | number) => boolean;
  createFile: (
    name: string,
    access: number,
    share: number,
    security: null,
    disposition: number,
    flags: number,
    template: null,
  ) => bigint | number;
  finalPath: (
    handle: bigint | number,
    path: Buffer,
    size: number,
    flags: number,
  ) => number;
  openFileById: (
    disk: bigint | number,
    id: Buffer,
    access: number,
    share: number,
    security: null,
    flags: number,
  ) => bigint | number;
};

let calls: FileIdCalls | undefined;

// A CommonJS package with a native addon, loaded only on Windows.
function fileIdCalls(): FileIdCalls {
  if (!calls) {
    const koffi = createRequire(import.meta.url)("koffi") as typeof Koffi;
    const kernel32 = koffi.load("kernel32.dll");
    // koffi types every function it declares as taking and answering `any`.
    calls = {
      closeHandle: kernel32.func(
        "int __stdcall CloseHandle(intptr_t handle)",
      ) as FileIdCalls["closeHandle"],
      createFile: kernel32.func(
        "intptr_t __stdcall CreateFileW(const char16_t *name, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)",
      ) as FileIdCalls["createFile"],
      finalPath: kernel32.func(
        "uint32_t __stdcall GetFinalPathNameByHandleW(intptr_t handle, void *path, uint32_t size, uint32_t flags)",
      ) as FileIdCalls["finalPath"],
      openFileById: kernel32.func(
        "intptr_t __stdcall OpenFileById(intptr_t disk, void *id, uint32_t access, uint32_t share, void *security, uint32_t flags)",
      ) as FileIdCalls["openFileById"],
    };
  }
  return calls;
}

const SHARE_ALL = 7;
const OPEN_EXISTING = 3;
/** Opens a folder as well as a file. */
const BACKUP_SEMANTICS = 0x02000000;
const INVALID = -1;
/** The longest path Windows has, in characters. */
const LONGEST_PATH = 32_768;

/**
 * Where the file with an id is now, on the disk `folder` is on. Undefined
 * when it has been deleted and on a disk that finds no file by its id. Opens
 * both for no access to what is in them, so nothing is read or downloaded.
 */
export function pathOfWindowsFileId(
  folder: string,
  fileId: string,
): string | undefined {
  const { closeHandle, createFile, finalPath, openFileById } = fileIdCalls();
  const disk = createFile(
    folder,
    0,
    SHARE_ALL,
    null,
    OPEN_EXISTING,
    BACKUP_SEMANTICS,
    null,
  );
  if (Number(disk) === INVALID) {
    return undefined;
  }
  try {
    // A FILE_ID_DESCRIPTOR: its size, its kind (0, a file id), and the id.
    const descriptor = Buffer.alloc(24);
    descriptor.writeUInt32LE(descriptor.length, 0);
    descriptor.writeBigUInt64LE(BigInt(fileId), 8);
    const file = openFileById(
      disk,
      descriptor,
      0,
      SHARE_ALL,
      null,
      BACKUP_SEMANTICS,
    );
    if (Number(file) === INVALID) {
      return undefined;
    }
    try {
      const found = Buffer.alloc(LONGEST_PATH * 2);
      const length = finalPath(file, found, LONGEST_PATH, 0);
      return length === 0 || length > LONGEST_PATH
        ? undefined
        : plainPath(found.toString("utf16le", 0, length * 2));
    } finally {
      closeHandle(file);
    }
  } finally {
    closeHandle(disk);
  }
}

/** A path as Windows writes it for a person, without the `\\?\` it answers with. */
function plainPath(found: string): string {
  return found.startsWith("\\\\?\\UNC\\")
    ? `\\\\${found.slice(8)}`
    : found.replace(/^\\\\\?\\/, "");
}
