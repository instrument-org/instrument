import path from "node:path";

/**
 * What a Crashpad minidump says about the crash in it: which process ended,
 * how, and where. Each part is missing when the dump doesn't carry it or
 * can't be read that far.
 */
export type MinidumpFacts = {
  /** The OS's code for the exception, as hex (`0xc0000005`). */
  exceptionCode?: string;
  /** The file name of the module the crash address is in (`Instrument.exe`). */
  module?: string;
  pid?: number;
  /** Chromium's process type (`browser` is the main process, `gpu-process`, `renderer`, `utility`). */
  processType?: string;
  /** The startup stage the main process had noted (`startup-stages.ts`), while it was still starting. */
  startupStage?: string;
};

const STREAM = {
  crashpadInfo: 0x43_50_00_01,
  exception: 6,
  miscInfo: 15,
  moduleList: 4,
} as const;

const MODULE_ENTRY_BYTES = 108;

/**
 * Reads the facts out of a minidump's bytes. Never throws: a dump that is
 * truncated or damaged gives what its other streams still say.
 */
export function readMinidump(bytes: Buffer): MinidumpFacts {
  const facts: MinidumpFacts = {};
  const u32 = (offset: number) => bytes.readUInt32LE(offset);
  const streams = new Map<number, number>();
  try {
    if (bytes.toString("latin1", 0, 4) !== "MDMP") {
      return facts;
    }
    const count = u32(8);
    const directory = u32(12);
    for (let i = 0; i < count; i++) {
      const entry = directory + 12 * i;
      streams.set(u32(entry), u32(entry + 8));
    }
  } catch {
    return facts;
  }
  const annotations = attempt(
    () => readAnnotations(bytes, streams.get(STREAM.crashpadInfo)),
    new Map<string, string>(),
  );
  facts.processType = annotations.get("ptype");
  facts.startupStage = annotations.get("startup_stage");
  facts.pid =
    attempt(() => {
      const misc = streams.get(STREAM.miscInfo);
      // MINIDUMP_MISC_INFO: size, flags (bit 0 says the process id is set), process id.
      return misc !== undefined && (u32(misc + 4) & 1) === 1
        ? u32(misc + 8)
        : undefined;
    }, undefined) ??
    (Number(annotations.get("pid")) || undefined);
  const exception = streams.get(STREAM.exception);
  if (exception !== undefined) {
    // MINIDUMP_EXCEPTION_STREAM: thread id, padding, then the record's code,
    // flags, nested record and address.
    facts.exceptionCode = attempt(
      () => `0x${u32(exception + 8).toString(16)}`,
      undefined,
    );
    facts.module = attempt(
      () =>
        moduleAt(
          bytes,
          streams.get(STREAM.moduleList),
          bytes.readBigUInt64LE(exception + 24),
        ),
      undefined,
    );
  }
  return Object.fromEntries(
    Object.entries(facts).filter(([, value]) => value !== undefined),
  );
}

/** A read past the end of a cut-short dump gives `fallback`. */
function attempt<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

function moduleAt(
  bytes: Buffer,
  list: number | undefined,
  address: bigint,
): string | undefined {
  if (list === undefined) {
    return undefined;
  }
  const count = bytes.readUInt32LE(list);
  for (let i = 0; i < count; i++) {
    const entry = list + 4 + MODULE_ENTRY_BYTES * i;
    const base = bytes.readBigUInt64LE(entry);
    const size = BigInt(bytes.readUInt32LE(entry + 8));
    if (address >= base && address < base + size) {
      const name = utf16String(bytes, bytes.readUInt32LE(entry + 20));
      // A Windows path in a dump read on any system.
      return path.win32.basename(name);
    }
  }
  return undefined;
}

/**
 * The process's simple annotations and every module's annotation objects,
 * where Chromium keeps its crash keys (`ptype`, `pid`) and the app its own
 * (`startup_stage`).
 */
function readAnnotations(
  bytes: Buffer,
  info: number | undefined,
): Map<string, string> {
  const found = new Map<string, string>();
  if (info === undefined) {
    return found;
  }
  const u32 = (offset: number) => bytes.readUInt32LE(offset);
  // MinidumpCrashpadInfo: version, report id, client id (16 bytes each), then
  // the simple annotations' and the module list's locations (size, offset).
  readDictionary(bytes, u32(info + 36), u32(info + 40), found);
  const modules = u32(info + 48);
  if (u32(info + 44) === 0) {
    return found;
  }
  const count = u32(modules);
  for (let i = 0; i < count; i++) {
    const link = modules + 4 + 12 * i;
    const moduleInfo = u32(link + 8);
    // MinidumpModuleCrashpadInfo: version, list annotations, simple
    // annotations, annotation objects (each a size and an offset).
    readDictionary(bytes, u32(moduleInfo + 12), u32(moduleInfo + 16), found);
    if (u32(link + 4) >= 28 && u32(moduleInfo + 20) > 0) {
      const objects = u32(moduleInfo + 24);
      const objectCount = u32(objects);
      for (let j = 0; j < objectCount; j++) {
        const entry = objects + 4 + 12 * j;
        found.set(
          utf8String(bytes, u32(entry)),
          utf8String(bytes, u32(entry + 8)),
        );
      }
    }
  }
  return found;
}

function readDictionary(
  bytes: Buffer,
  size: number,
  offset: number,
  into: Map<string, string>,
) {
  if (size === 0) {
    return;
  }
  const count = bytes.readUInt32LE(offset);
  for (let i = 0; i < count; i++) {
    const entry = offset + 4 + 8 * i;
    into.set(
      utf8String(bytes, bytes.readUInt32LE(entry)),
      utf8String(bytes, bytes.readUInt32LE(entry + 4)),
    );
  }
}

function utf8String(bytes: Buffer, offset: number) {
  const length = bytes.readUInt32LE(offset);
  return bytes.toString("utf8", offset + 4, offset + 4 + length);
}

function utf16String(bytes: Buffer, offset: number) {
  const length = bytes.readUInt32LE(offset);
  return bytes.toString("utf16le", offset + 4, offset + 4 + length);
}

/** A minidump Crashpad wrote, with when it was written. */
export type CrashDump = MinidumpFacts & { at: number };

/**
 * Whether a dump is another launch's main process: one that crashed while
 * starting, after the session that ended and before this one, which never
 * got far enough to count as a session of its own. Without a process type
 * (Crashpad on macOS writes none), only the startup stage tells it apart
 * from the session's own child processes.
 */
export function isOtherLaunch(dump: CrashDump, sessionPid: number | undefined) {
  if (
    sessionPid === undefined ||
    dump.pid === undefined ||
    dump.pid === sessionPid
  ) {
    return false;
  }
  return dump.processType === "browser" || dump.startupStage !== undefined;
}

function isMainProcess(dump: CrashDump, sessionPid: number | undefined) {
  return (
    dump.processType === "browser" ||
    (sessionPid !== undefined && dump.pid === sessionPid)
  );
}

/**
 * The dump that says how the session ended: its main process's when it left
 * one, since a child's crash alone ends no session, otherwise the latest.
 */
export function endingDump(
  dumps: CrashDump[],
  sessionPid: number | undefined,
): CrashDump | undefined {
  return (
    dumps.findLast((dump) => isMainProcess(dump, sessionPid)) ?? dumps.at(-1)
  );
}

/**
 * What groups a native crash with others of its kind: the process, the
 * exception and the module it was in, none of which moves between builds.
 * A dump that told nothing groups as every native crash did before dumps
 * were read.
 */
export function crashSignature(
  dump: CrashDump | undefined,
  sessionPid: number | undefined,
): string {
  if (
    !dump ||
    (dump.exceptionCode === undefined && dump.processType === undefined)
  ) {
    return "native";
  }
  const process = isMainProcess(dump, sessionPid)
    ? "browser"
    : (dump.processType ?? "unknown");
  return `native:${process}:${dump.exceptionCode ?? "?"}:${dump.module ?? "?"}`;
}

/** The dump in a few words: `main process, 0xc0000005 in Instrument.exe`. */
export function describeDump(
  dump: CrashDump,
  sessionPid: number | undefined,
): string {
  const process = isMainProcess(dump, sessionPid)
    ? "main process"
    : dump.processType
      ? `${dump.processType} process`
      : "another process";
  const where = dump.module ? ` in ${dump.module}` : "";
  const code = dump.exceptionCode ? `, ${dump.exceptionCode}${where}` : "";
  const stage = dump.startupStage ? `, while at ${dump.startupStage}` : "";
  return `${process}${code}${stage}`;
}
