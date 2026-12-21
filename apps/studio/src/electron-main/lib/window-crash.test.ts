import { type ProcessMetric } from "electron";
import { expect, it } from "vitest";

import { type MinidumpFacts } from "./minidump";
import {
  createWindowCrashDiagnosis,
  DUMP_WAIT_MS,
  type DumpFile,
  windowCrashSignature,
} from "./window-crash";

const GONE_AT = 1_000_000;
const MAIN_PID = 100;

function metric(pid: number, type: string, workingSetKb = 0): ProcessMetric {
  return {
    cpu: { idleWakeupsPerSecond: 0, percentCPUUsage: 0 },
    creationTime: 0,
    memory: {
      peakWorkingSetSize: workingSetKb * 2,
      workingSetSize: workingSetKb,
    },
    pid,
    sandboxed: true,
    type,
  } as ProcessMetric;
}

/**
 * A diagnosis over made-up dumps: `looks[n]` is what the dumps folder holds
 * at the nth look, the last repeated after, and `facts` what each dump says.
 */
function setup({
  facts,
  lastRead = { at: GONE_AT - 20_000, metrics: [] },
  looks,
}: {
  facts: Record<string, MinidumpFacts>;
  lastRead?: { at: number; metrics: ProcessMetric[] };
  looks: DumpFile[][];
}) {
  let look = 0;
  let waitedMs = 0;
  const diagnose = createWindowCrashDiagnosis({
    lastRead: () => lastRead,
    listDumps: async () => looks[Math.min(look++, looks.length - 1)] ?? [],
    mainPid: MAIN_PID,
    now: () => GONE_AT + waitedMs,
    readDump: async (path) => facts[path] ?? {},
    wait: async (ms) => {
      waitedMs += ms;
    },
  });
  return { diagnose, waitedMs: () => waitedMs };
}

it("waits for the renderer's dump and takes its memory from the last read", async () => {
  const dump = { mtimeMs: GONE_AT + 300, path: "pending/a.dmp" };
  const { diagnose, waitedMs } = setup({
    facts: {
      "pending/a.dmp": {
        exceptionCode: "0x80000003",
        module: "Electron Framework",
        pid: 4242,
      },
    },
    lastRead: {
      at: GONE_AT - 20_000,
      metrics: [metric(MAIN_PID, "Browser"), metric(4242, "Tab", 900 * 1024)],
    },
    looks: [[], [dump]],
  });

  expect(await diagnose(GONE_AT)).toEqual({
    dump: {
      at: GONE_AT + 300,
      exceptionCode: "0x80000003",
      module: "Electron Framework",
      path: "pending/a.dmp",
      pid: 4242,
    },
    memory: {
      peakWorkingSetMB: 1800,
      readMsBefore: 20_500,
      workingSetMB: 900,
    },
  });
  expect(waitedMs()).toBe(500);
});

it("passes over main's dump, another process's and an old one, and stops waiting", async () => {
  const { diagnose, waitedMs } = setup({
    facts: {
      "gpu.dmp": { pid: 7 },
      "main.dmp": { pid: MAIN_PID },
      "old.dmp": { pid: 4242 },
      "utility.dmp": { pid: 8, processType: "utility" },
    },
    lastRead: { at: GONE_AT, metrics: [metric(7, "GPU")] },
    looks: [
      [
        { mtimeMs: GONE_AT, path: "gpu.dmp" },
        { mtimeMs: GONE_AT, path: "main.dmp" },
        { mtimeMs: GONE_AT - 60_000, path: "old.dmp" },
      ],
      [{ mtimeMs: GONE_AT, path: "utility.dmp" }],
    ],
  });

  expect(await diagnose(GONE_AT)).toEqual({});
  expect(waitedMs()).toBe(DUMP_WAIT_MS);
});

it("leaves a dump an earlier window crash took for the next one", async () => {
  const first = { mtimeMs: GONE_AT, path: "a.dmp" };
  // Written a moment after the second crash, when the first is still newest.
  const second = { mtimeMs: GONE_AT + 5000, path: "b.dmp" };
  const { diagnose } = setup({
    facts: { "a.dmp": { pid: 1 }, "b.dmp": { pid: 2 } },
    looks: [[first], [first], [first, second]],
  });

  expect((await diagnose(GONE_AT)).dump?.path).toBe("a.dmp");
  expect((await diagnose(GONE_AT + 5000)).dump?.path).toBe("b.dmp");
});

it("groups a window crash by its reason and what its dump names", () => {
  const dump = {
    at: 0,
    exceptionCode: "0x80000003",
    module: "Electron Framework",
    path: "a.dmp",
    pid: 4242,
  };
  expect(windowCrashSignature("crashed", { dump })).toBe(
    "window-renderer:crashed:native:renderer:0x80000003:Electron Framework",
  );
  expect(windowCrashSignature("oom", {})).toBe("window-renderer:oom:native");
});
