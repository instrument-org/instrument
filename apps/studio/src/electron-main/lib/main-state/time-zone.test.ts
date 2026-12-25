import { afterEach, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return { app: new EventEmitter(), powerMonitor: new EventEmitter() };
});

const { app, powerMonitor } = await import("electron");
const { timeZoneState } = await import("./time-zone");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("pushes the zone main reads as the computer wakes, a window comes to the front and each minute", async () => {
  vi.useFakeTimers();
  const pushed: unknown[] = [];
  const stop = timeZoneState.changes((changed) => {
    pushed.push(changed);
  });

  // `TZ` moves this process's zone as a change of the system's moves main's.
  vi.stubEnv("TZ", "Asia/Tokyo");
  powerMonitor.emit("resume");
  await vi.advanceTimersByTimeAsync(0);
  vi.stubEnv("TZ", "Europe/Paris");
  app.emit("browser-window-focus");
  await vi.advanceTimersByTimeAsync(0);
  vi.stubEnv("TZ", "America/Denver");
  await vi.advanceTimersByTimeAsync(60_000);
  stop();

  expect(pushed).toEqual([
    { timeZone: "Asia/Tokyo" },
    { timeZone: "Europe/Paris" },
    { timeZone: "America/Denver" },
  ]);
});
