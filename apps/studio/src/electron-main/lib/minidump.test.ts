import { describe, expect, it } from "vitest";

import {
  type CrashDump,
  crashSignature,
  endingDump,
  isOtherLaunch,
  readMinidump,
} from "./minidump";

/**
 * Writes the parts of a minidump the reader looks at, laid out as Crashpad
 * writes them on Windows: the crash keys as annotation objects of the first
 * module.
 */
function minidump({
  address,
  annotations,
  code,
  modules,
  pid,
}: {
  address: bigint;
  annotations: Record<string, string>;
  code: number;
  modules: { base: bigint; name: string; size: number }[];
  pid: number;
}): Buffer {
  const parts: Buffer[] = [];
  let length = 0;
  const put = (part: Buffer) => {
    const at = length;
    parts.push(part);
    length += part.length;
    return at;
  };
  const u32s = (...values: number[]) => {
    const part = Buffer.alloc(4 * values.length);
    values.forEach((value, i) => part.writeUInt32LE(value, 4 * i));
    return part;
  };
  const sized = (text: string, encoding: "utf8" | "utf16le") => {
    const bytes = Buffer.from(text, encoding);
    return put(Buffer.concat([u32s(bytes.length), bytes]));
  };

  const header = put(Buffer.alloc(32));
  const directory = put(Buffer.alloc(12 * 4));

  const exception = put(Buffer.alloc(168));
  parts.at(-1)?.writeUInt32LE(code, 8);
  parts.at(-1)?.writeBigUInt64LE(address, 24);

  const misc = put(u32s(24, 1, pid, 0, 0, 0));

  const names = modules.map((module) => sized(module.name, "utf16le"));
  const moduleList = put(Buffer.alloc(4 + 108 * modules.length));
  const list = parts.at(-1);
  list?.writeUInt32LE(modules.length, 0);
  modules.forEach((module, i) => {
    list?.writeBigUInt64LE(module.base, 4 + 108 * i);
    list?.writeUInt32LE(module.size, 4 + 108 * i + 8);
    list?.writeUInt32LE(names[i] ?? 0, 4 + 108 * i + 20);
  });

  const entries = Object.entries(annotations).map(([key, value]) => [
    sized(key, "utf8"),
    sized(value, "utf8"),
  ]);
  const objects = put(
    u32s(
      entries.length,
      ...entries.flatMap(([key, value]) => [key ?? 0, 0, value ?? 0]),
    ),
  );
  const moduleInfo = put(u32s(1, 0, 0, 0, 0, 4 + 12 * entries.length, objects));
  const moduleLinks = put(u32s(1, 0, 28, moduleInfo));
  const crashpadInfo = put(Buffer.alloc(52));
  parts.at(-1)?.writeUInt32LE(12, 44);
  parts.at(-1)?.writeUInt32LE(moduleLinks, 48);

  const bytes = Buffer.concat(parts);
  bytes.write("MDMP", header, "latin1");
  bytes.writeUInt32LE(4, header + 8);
  bytes.writeUInt32LE(directory, header + 12);
  [
    [6, exception],
    [15, misc],
    [4, moduleList],
    [0x43_50_00_01, crashpadInfo],
  ].forEach(([type, at], i) => {
    bytes.writeUInt32LE(type ?? 0, directory + 12 * i);
    bytes.writeUInt32LE(at ?? 0, directory + 12 * i + 8);
  });
  return bytes;
}

const MAIN_DUMP = minidump({
  address: 0x7f_f7_65_08_4c_b0n,
  annotations: { ptype: "browser", startup_stage: "take-lock" },
  code: 0xc0_00_00_05,
  modules: [
    {
      base: 0x7f_f7_61_00_00_00n,
      name: "C:\\Users\\windows-user\\AppData\\Local\\Instrument\\Instrument.exe",
      size: 0x0a_00_00_00,
    },
    {
      base: 0x7f_fa_00_00_00_00n,
      name: "C:\\Windows\\System32\\ntdll.dll",
      size: 0x20_00_00,
    },
  ],
  pid: 7284,
});

describe("readMinidump", () => {
  it("reads the process, exception, module and startup stage", () => {
    expect(readMinidump(MAIN_DUMP)).toEqual({
      exceptionCode: "0xc0000005",
      module: "Instrument.exe",
      pid: 7284,
      processType: "browser",
      startupStage: "take-lock",
    });
  });

  it("keeps what the other streams say when a dump is cut short", () => {
    // The crash keys are written last, so they are what a cut takes.
    expect(readMinidump(MAIN_DUMP.subarray(0, MAIN_DUMP.length - 20))).toEqual({
      exceptionCode: "0xc0000005",
      module: "Instrument.exe",
      pid: 7284,
    });
    expect(readMinidump(Buffer.from("not a dump"))).toEqual({});
  });
});

describe("crash grouping", () => {
  const dump = (facts: Partial<CrashDump>): CrashDump => ({ at: 0, ...facts });

  it("sets aside another launch's main process, by its type or its startup stage", () => {
    expect(isOtherLaunch(dump({ pid: 2, processType: "browser" }), 1)).toBe(
      true,
    );
    expect(isOtherLaunch(dump({ pid: 2, startupStage: "take-lock" }), 1)).toBe(
      true,
    );
    // A child of the session: macOS dumps name no process type.
    expect(isOtherLaunch(dump({ pid: 2 }), 1)).toBe(false);
    expect(isOtherLaunch(dump({ pid: 1, processType: "browser" }), 1)).toBe(
      false,
    );
    expect(
      isOtherLaunch(dump({ pid: 2, processType: "browser" }), undefined),
    ).toBe(false);
  });

  it("goes by the main process's dump over a later child's", () => {
    const main = dump({ at: 1, exceptionCode: "0x1", pid: 1 });
    const gpu = dump({
      at: 2,
      exceptionCode: "0x5",
      pid: 3,
      processType: "gpu-process",
    });
    expect(endingDump([main, gpu], 1)).toBe(main);
    expect(endingDump([gpu], 1)).toBe(gpu);
  });

  it("groups by process, exception and module, and a dump that told nothing as before", () => {
    expect(
      crashSignature(
        dump({ exceptionCode: "0xc0000005", module: "Instrument.exe", pid: 1 }),
        1,
      ),
    ).toBe("native:browser:0xc0000005:Instrument.exe");
    expect(
      crashSignature(
        dump({
          exceptionCode: "0x80000003",
          pid: 3,
          processType: "gpu-process",
        }),
        1,
      ),
    ).toBe("native:gpu-process:0x80000003:?");
    expect(crashSignature(dump({ pid: 1 }), 1)).toBe("native");
    expect(crashSignature(undefined, 1)).toBe("native");
  });
});
