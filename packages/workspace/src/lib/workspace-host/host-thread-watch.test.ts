import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createHostWatch, type HostWatchdogData } from "./host-thread-watch";
import { type HostWatchdogNote } from "./protocol";

const TIMES = { checkEveryMs: 1_000, noteAfterMs: 5_000, stackAfterMs: 20_000 };

/** Checks on time every second from `from` to `to`, the counter at `beats`, as the worker makes them. */
function checkEverySecond(
  watch: ReturnType<typeof createHostWatch>,
  {
    beats,
    from,
    inspecting = false,
    to,
  }: { beats: number; from: number; inspecting?: boolean; to: number },
) {
  const found = [];
  for (let at = from; at <= to; at += 1_000) {
    found.push({ at, ...watch.check({ at, beats, inspecting }) });
  }
  return found.filter(({ note, stack }) => note ?? stack);
}

describe("createHostWatch", () => {
  it("notes a held thread after 5 s, again when its inspector opens, and asks for its stack after 20 s", () => {
    const watch = createHostWatch(TIMES);
    watch.check({ at: 0, beats: 1, inspecting: false });

    expect(
      checkEverySecond(watch, { beats: 1, from: 1_000, to: 25_000 }),
    ).toEqual([
      { at: 5_000, note: { heldMs: 5_000, inspecting: false } },
      { at: 20_000, stack: { heldMs: 20_000, inspecting: false } },
    ]);
    expect(
      checkEverySecond(watch, {
        beats: 1,
        from: 26_000,
        inspecting: true,
        to: 27_000,
      }),
    ).toEqual([{ at: 26_000, note: { heldMs: 26_000, inspecting: true } }]);
  });

  it("asks for no stack while the inspector is open, and starts over once the thread beats", () => {
    const watch = createHostWatch(TIMES);
    watch.check({ at: 0, beats: 1, inspecting: true });

    expect(
      checkEverySecond(watch, {
        beats: 1,
        from: 1_000,
        inspecting: true,
        to: 25_000,
      }),
    ).toEqual([{ at: 5_000, note: { heldMs: 5_000, inspecting: true } }]);
    expect(
      checkEverySecond(watch, { beats: 2, from: 26_000, to: 30_000 }),
    ).toEqual([]);
    expect(
      checkEverySecond(watch, { beats: 2, from: 31_000, to: 32_000 }),
    ).toEqual([{ at: 31_000, note: { heldMs: 5_000, inspecting: false } }]);
  });

  it("counts a check that came late as the whole process held, not the thread", () => {
    const watch = createHostWatch(TIMES);
    watch.check({ at: 0, beats: 1, inspecting: false });
    watch.check({ at: 1_000, beats: 2, inspecting: false });
    // The computer slept for an hour; the thread beat on waking.
    watch.check({ at: 3_601_000, beats: 2, inspecting: false });

    expect(watch.heldMs()).toBe(3_600_000);
    expect(
      checkEverySecond(watch, { beats: 2, from: 3_602_000, to: 3_605_000 }),
    ).toEqual([]);
  });

  it("counts a late check toward the thread's hold when it had already missed the check before", () => {
    const watch = createHostWatch(TIMES);
    watch.check({ at: 0, beats: 1, inspecting: false });
    watch.check({ at: 1_000, beats: 1, inspecting: false });

    // The whole app starved with the thread already stuck.
    expect(watch.check({ at: 21_000, beats: 1, inspecting: false })).toEqual({
      note: { heldMs: 21_000, inspecting: false },
      stack: { heldMs: 21_000, inspecting: false },
    });
    expect(watch.heldMs()).toBe(0);
  });
});

describe("runHostWatchdog", () => {
  const folders: string[] = [];
  const workers: Worker[] = [];
  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.terminate()));
    for (const folder of folders.splice(0)) {
      fs.rmSync(folder, { force: true, recursive: true });
    }
  });

  /** The watchdog in a worker of this process, writing its notes to a file, and the beat it watches. */
  function startWatchdog() {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "host-watchdog-"));
    folders.push(folder);
    const notesPath = path.join(folder, "stderr");
    const beats = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT);
    const data: HostWatchdogData = {
      beatAt: new SharedArrayBuffer(BigInt64Array.BYTES_PER_ELEMENT),
      beats,
      checkEveryMs: 50,
      fd: fs.openSync(notesPath, "a"),
      held: new SharedArrayBuffer(BigInt64Array.BYTES_PER_ELEMENT),
      noteAfterMs: 100,
      notePrefix: "note ",
      // This process's own parent, which outlives the test.
      parentGoneGraceMs: 60_000,
      parentPid: process.ppid,
      stackAfterMs: 250,
    };
    // As plain Node, as it runs in the host: the module imports nothing
    // else that needs building.
    const moduleUrl = pathToFileURL(
      path.join(import.meta.dirname, "host-thread-watch.ts"),
    ).href;
    const worker = new Worker(
      `import(${JSON.stringify(moduleUrl)}).then(({ runHostWatchdog }) => runHostWatchdog(require("node:worker_threads").workerData));`,
      { eval: true, workerData: data },
    );
    workers.push(worker);
    const counts = new Int32Array(beats);
    const notes = () =>
      fs
        .readFileSync(notesPath, "utf8")
        .split("\n")
        .filter((line) => line.startsWith(data.notePrefix))
        .map(
          (line) =>
            JSON.parse(line.slice(data.notePrefix.length)) as HostWatchdogNote,
        );
    return {
      beat: (inspecting = false) => {
        Atomics.add(counts, 0, 1);
        Atomics.store(counts, 1, inspecting ? 1 : 0);
      },
      notes,
    };
  }

  /** Holds this thread `ms` without yielding, as a loop in the host that never ends would. */
  function spinForTheWatchdog(ms: number) {
    const until = performance.now() + ms;
    while (performance.now() < until) {
      // Spin without yielding.
    }
  }

  it("writes the held thread's stack, naming the code that holds it", async () => {
    const { beat, notes } = startWatchdog();
    // The worker is looking once it notes this thread, which has not beaten.
    await vi.waitFor(() => {
      expect(notes()).not.toEqual([]);
    });
    beat();
    // Notes from before the beat can hold a stack of this thread idle.
    const before = notes().length;
    spinForTheWatchdog(1_000);
    const stackNote = () =>
      notes()
        .slice(before)
        .find(({ stack }) => stack);
    await vi.waitFor(() => {
      expect(stackNote()).toBeDefined();
    });

    expect(stackNote()?.stack).toMatchObject({
      frames: expect.arrayContaining([
        expect.stringMatching(
          /^spinForTheWatchdog \(host-thread-watch\.test\.ts:/,
        ),
      ]),
    });
  });

  it("writes no stack of a thread held while its inspector is open, and notes that it is", async () => {
    const { beat, notes } = startWatchdog();
    beat(true);
    await vi.waitFor(() => {
      expect(notes()).not.toEqual([]);
    });
    beat(true);
    spinForTheWatchdog(1_000);
    await vi.waitFor(() => {
      expect(notes().length).toBeGreaterThan(1);
    });

    expect(notes().every(({ inspecting, stack }) => inspecting && !stack)).toBe(
      true,
    );
  });
});

describe("the host's watchdog where main is gone", () => {
  const ended: number[] = [];
  afterEach(() => {
    for (const pid of ended.splice(0)) {
      if (answers(pid)) {
        process.kill(pid, "SIGKILL");
      }
    }
  });

  function answers(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  it("ends a host whose thread is held in a loop", async () => {
    const moduleUrl = pathToFileURL(
      path.join(import.meta.dirname, "host-thread-watch.ts"),
    ).href;
    const data = {
      beatAt: "new SharedArrayBuffer(8)",
      beats: "new SharedArrayBuffer(8)",
      checkEveryMs: 50,
      fd: 2,
      held: "new SharedArrayBuffer(8)",
      noteAfterMs: 60_000,
      notePrefix: JSON.stringify("note "),
      parentGoneGraceMs: 200,
      parentPid: "process.ppid",
      stackAfterMs: 60_000,
    } satisfies Record<keyof HostWatchdogData, number | string>;
    // A host stand-in: the watchdog in a worker, then its own thread held
    // for good once the worker watches.
    const host = `
      const { Worker } = require("node:worker_threads");
      const worker = new Worker(
        ${JSON.stringify(`import(${JSON.stringify(moduleUrl)}).then(({ runHostWatchdog }) => { const { parentPort, workerData } = require("node:worker_threads"); runHostWatchdog(workerData); parentPort.postMessage("watching"); });`)},
        { eval: true, workerData: { ${Object.entries(data)
          .map(([key, value]) => `${key}: ${value}`)
          .join(", ")} } },
      );
      worker.on("message", () => {
        require("node:fs").writeSync(1, "held\\n");
        for (;;) {}
      });
    `;
    // Main's stand-in: starts the host, says its pid, and waits to be killed.
    const main = spawn(
      process.execPath,
      [
        "-e",
        `const host = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(host)}], { stdio: ["ignore", "inherit", "inherit"] });
         require("node:fs").writeSync(1, "host " + host.pid + "\\n");
         setInterval(() => {}, 1000);`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    ended.push(main.pid ?? 0);
    let out = "";
    main.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    await vi.waitFor(
      () => {
        expect(out).toContain("held\n");
      },
      { timeout: 10_000 },
    );
    const hostPid = Number(/host (\d+)/.exec(out)?.[1]);
    ended.push(hostPid);

    main.kill("SIGKILL");

    await vi.waitFor(
      () => {
        expect(answers(hostPid)).toBe(false);
      },
      { timeout: 10_000 },
    );
  }, 30_000);
});
