import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import { keepAwakeUntil, stayAwakeBy } from "./stay-awake";

const root = withTempDir("stay-awake");
let file: string;

beforeEach(() => {
  file = path.join(root.path, "state.json");
});

afterEach(() => {
  vi.useRealTimers();
});

const MINUTE = 60_000;

/** One process keeping the computer awake for an hour, and whether it still is. */
function holding(id: string, isAppRunning: () => boolean) {
  const holder = { isHeld: false };
  void keepAwakeUntil({
    appPid: 1,
    file,
    hold: () => {
      holder.isHeld = true;
      return () => {
        holder.isHeld = false;
      };
    },
    id,
    isAppRunning,
    until: new Date(Date.now() + 60 * MINUTE),
  });
  return holder;
}

describe("the process keeping the computer awake", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("ends when the time comes, leaving nothing behind", async () => {
    const holder = holding("a", () => true);
    await vi.advanceTimersByTimeAsync(59 * MINUTE);
    expect(holder.isHeld).toBe(true);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(holder.isHeld).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it("ends once the app has quit", async () => {
    let isAppRunning = true;
    const holder = holding("a", () => isAppRunning);
    await vi.advanceTimersByTimeAsync(MINUTE);
    isAppRunning = false;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(holder.isHeld).toBe(false);
  });

  it("ends for a newer one, whose time it leaves, and for a stop", async () => {
    const first = holding("a", () => true);
    const second = holding("b", () => true);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect([first.isHeld, second.isHeld]).toEqual([false, true]);
    expect(readFileSync(file, "utf8")).toContain('"b"');

    await stayAwakeBy({ args: [], command: "" }, { file }).stop();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(second.isHeld).toBe(false);
  });
});

describe("stayAwakeBy", () => {
  // Stands for the server's program: it says it has started and ends, as one
  // that died does.
  const program = () => {
    const script = path.join(root.path, "holder.mjs");
    writeFileSync(
      script,
      `import { writeFileSync } from "node:fs";
const [, file, id, until] = process.argv.slice(2);
writeFileSync(file, JSON.stringify({ id, pid: Number(process.env.HOLDER_PID ?? process.pid), until }));
setTimeout(() => {}, 200);`,
    );
    return { args: [script], command: process.execPath };
  };
  const inAnHour = () => new Date(Date.now() + 60 * MINUTE);

  it("starts the program and reads back its time", async () => {
    vi.stubEnv("HOLDER_PID", String(process.pid));
    const stayAwake = stayAwakeBy(program(), { file });
    expect(await stayAwake.until()).toBeUndefined();
    const until = inAnHour();
    await stayAwake.start(until);
    expect(await stayAwake.until()).toEqual(until);
    await stayAwake.stop();
    expect(await stayAwake.until()).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("doesn't count a process that is gone, or a time that has passed", async () => {
    const stayAwake = stayAwakeBy(program(), { file });
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const write = (pid: number, until: Date) => {
      writeFileSync(
        file,
        JSON.stringify({ id: "a", pid, until: until.toISOString() }),
      );
    };
    write(process.pid, inAnHour());
    expect(await stayAwake.until()).toBeDefined();
    write(gone, inAnHour());
    expect(await stayAwake.until()).toBeUndefined();
    write(process.pid, new Date(Date.now() - 1));
    expect(await stayAwake.until()).toBeUndefined();
  });

  it("fails when the program ends without starting", async () => {
    const stayAwake = stayAwakeBy(
      { args: ["-e", ""], command: process.execPath },
      { file },
    );
    await expect(stayAwake.start(inAnHour())).rejects.toThrow(
      "could not be kept awake",
    );
  });
});
