import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

import { processesOf } from "./driver";

vi.mock("node:child_process", async (actual) => ({
  ...(await actual<typeof import("node:child_process")>()),
  execFileSync: vi.fn(),
}));

const platform = process.platform;

afterEach(() => {
  Object.defineProperty(process, "platform", { value: platform });
  vi.mocked(execFileSync).mockReset();
});

describe("processesOf", () => {
  it("lists Windows processes through Win32_Process, which has no ps", () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    vi.mocked(execFileSync).mockImplementation((file) => {
      if (file !== "powershell.exe") {
        throw new Error(`${String(file)} is not on Windows`);
      }
      return JSON.stringify([
        { CommandLine: "app.exe", ParentProcessId: 1, ProcessId: 100 },
        { CommandLine: "node job.js", ParentProcessId: 100, ProcessId: 200 },
        { CommandLine: null, ParentProcessId: 0, ProcessId: 4 },
        {
          CommandLine: "node C:\\run\\work\\left.js",
          ParentProcessId: 7,
          ProcessId: 300,
        },
      ]);
    });
    expect(processesOf(100, ["C:\\run\\work"])).toEqual([
      { command: "node job.js", pid: 200 },
      { command: "node C:\\run\\work\\left.js", pid: 300 },
    ]);
  });
});
