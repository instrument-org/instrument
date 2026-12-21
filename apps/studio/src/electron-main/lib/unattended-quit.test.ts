import { EventEmitter } from "node:events";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  app: undefined as unknown as EventEmitter & { quit: () => void },
  windows: [] as { destroy: () => void }[],
}));
const requestUnattendedQuit = vi.hoisted(() => vi.fn());

vi.mock("electron", () => ({
  get app() {
    return electron.app;
  },
  BrowserWindow: { getAllWindows: () => electron.windows },
  powerMonitor: { on: vi.fn() },
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({}),
  logger: { info: vi.fn() },
}));
vi.mock("./quit", () => ({ requestUnattendedQuit }));
vi.mock("./register-crash-diagnostics", () => ({
  noteSystemEndingSession: vi.fn(),
}));
vi.mock("./take-signal", () => ({ takeSignal: vi.fn() }));

const { registerUnattendedQuit } = await import("./unattended-quit");

const PLATFORM = process.platform;

beforeEach(() => {
  electron.app = Object.assign(new EventEmitter(), { quit: vi.fn() });
  requestUnattendedQuit.mockClear();
  Object.defineProperty(process, "platform", { value: "linux" });
});

afterEach(() => {
  Object.defineProperty(process, "platform", { value: PLATFORM });
});

const endGpu = (reason: string) => {
  electron.app.emit("child-process-gone", {}, { reason, type: "GPU" });
};

it("quits once, before its windows go, when a Linux logout leaves it unable to start a process", () => {
  const quitsAsWindowsWent: number[] = [];
  electron.windows = [
    {
      destroy: () => {
        quitsAsWindowsWent.push(requestUnattendedQuit.mock.calls.length);
      },
    },
  ];
  registerUnattendedQuit();

  endGpu("crashed");
  expect(requestUnattendedQuit).not.toHaveBeenCalled();

  endGpu("launch-failed");
  endGpu("launch-failed");
  expect(quitsAsWindowsWent).toEqual([1]);
  expect(requestUnattendedQuit).toHaveBeenCalledOnce();
});
