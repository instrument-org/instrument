import { afterEach, describe, expect, it, vi } from "vitest";

import { TRAY_HOST_POLL_MS, trayHostPresent, watchTrayHost } from "./tray-host";
import {
  checkTrayHost,
  isTrayUp,
  setTrayHostCheck,
  setTrayHostShowing,
  setTrayUp,
} from "./tray-up";

const missing = Object.assign(new Error("spawn gdbus ENOENT"), {
  code: "ENOENT",
});

/** A program runner that answers each program by name, and records what ran. */
function programs(answers: Record<string, string | Error>) {
  const ran: string[] = [];
  return {
    ran,
    runProgram: (file: string) => {
      ran.push(file);
      const answer = answers[file] ?? missing;
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  };
}

describe("trayHostPresent", () => {
  it("counts a host as there off Linux without asking", async () => {
    const { ran, runProgram } = programs({});
    expect(await trayHostPresent({ platform: "win32", runProgram })).toBe(true);
    expect(ran).toEqual([]);
  });

  it.each([
    ["(<true>,)\n", true],
    ["(<false>,)\n", false],
  ])("reads gdbus saying %s", async (said, present) => {
    const { runProgram } = programs({ gdbus: said });
    expect(await trayHostPresent({ platform: "linux", runProgram })).toBe(
      present,
    );
  });

  it("asks dbus-send where gdbus is missing", async () => {
    const reply = (value: string) =>
      `method return time=1 sender=:1.4 -> destination=:1.90 serial=12 reply_serial=2\n   variant       boolean ${value}\n`;
    for (const [value, present] of [
      ["true", true],
      ["false", false],
    ] as const) {
      const { ran, runProgram } = programs({ "dbus-send": reply(value) });
      expect(await trayHostPresent({ platform: "linux", runProgram })).toBe(
        present,
      );
      expect(ran).toEqual(["gdbus", "dbus-send"]);
    }
  });

  it("counts no watcher, or neither program, as no host", async () => {
    const noWatcher = programs({
      gdbus: new Error(
        "GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable",
      ),
    });
    expect(
      await trayHostPresent({
        platform: "linux",
        runProgram: noWatcher.runProgram,
      }),
    ).toBe(false);
    expect(noWatcher.ran).toEqual(["gdbus"]);
    const neither = programs({});
    expect(
      await trayHostPresent({
        platform: "linux",
        runProgram: neither.runProgram,
      }),
    ).toBe(false);
  });
});

describe("watchTrayHost", () => {
  afterEach(() => {
    vi.useRealTimers();
    setTrayUp(false);
    setTrayHostShowing(true);
    setTrayHostCheck(undefined);
  });

  it("makes the icon only once a host turns up, asking every 15 seconds until then", async () => {
    vi.useFakeTimers();
    const answers = [false, false, true];
    const onFound = vi.fn<() => void>();
    const watch = watchTrayHost({
      isPresent: () => Promise.resolve(answers.shift() ?? true),
      onFound,
      setShowing: setTrayHostShowing,
    });
    setTrayUp(true);
    await watch.check();
    expect(onFound).not.toHaveBeenCalled();
    expect(isTrayUp()).toBe(false);
    await vi.advanceTimersByTimeAsync(TRAY_HOST_POLL_MS);
    expect(onFound).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(TRAY_HOST_POLL_MS);
    expect(onFound).toHaveBeenCalledTimes(1);
    expect(isTrayUp()).toBe(true);
    // Found, it asks no more until asked.
    await vi.advanceTimersByTimeAsync(TRAY_HOST_POLL_MS * 4);
    expect(answers).toEqual([]);
    expect(onFound).toHaveBeenCalledTimes(1);
  });

  it("counts the icon as down once the host is gone at the last window's close", async () => {
    let present = true;
    const watch = watchTrayHost({
      isPresent: () => Promise.resolve(present),
      onFound: vi.fn(),
      setShowing: setTrayHostShowing,
    });
    setTrayHostCheck(watch.check);
    setTrayUp(true);
    await checkTrayHost();
    expect(isTrayUp()).toBe(true);
    present = false;
    await checkTrayHost();
    expect(isTrayUp()).toBe(false);
    watch.stop();
  });

  it("asks nothing at the close where there is no host to ask about", () => {
    setTrayUp(true);
    expect(checkTrayHost()).toBeUndefined();
  });
});
