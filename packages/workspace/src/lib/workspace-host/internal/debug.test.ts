import { afterEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { getWorkspaceConfig } from "../../workspace-config";
import { type HostStart } from "../protocol";

/**
 * The debug group over a fresh copy of the modules, so each test starts in
 * main's own process (no host start) unless it sets one.
 */
async function debugClient(start?: Partial<HostStart>) {
  vi.resetModules();
  const { setHostStart } = await import("../host-start");
  const { hostClientInProcess } = await import("../host-router");
  if (start) {
    setHostStart({
      build: "0.0.0-test",
      canAnswerTabAsks: true,
      execPath: process.execPath,
      hasCamera: true,
      hasPersonHistory: true,
      hasWindow: true,
      parentPid: process.pid,
      run: 1,
      seams: true,
      workspaceMachineDir: "machine",
      ...start,
    });
  }
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.debug;
}

afterEach(() => {
  Reflect.deleteProperty(process, "crash");
});

describe("hold", () => {
  it.each([
    ["in main's own process", undefined],
    ["in a host with the seams", { seams: true }],
  ])("holds the thread for the time asked %s", async (_where, start) => {
    const debug = await debugClient(start);
    let ticked = false;
    const tick = setTimeout(() => {
      ticked = true;
    }, 0);
    const from = performance.now();
    await debug.hold({ seconds: 0.2 });
    const held = performance.now() - from;
    clearTimeout(tick);
    expect(held).toBeGreaterThanOrEqual(200);
    expect(held).toBeLessThan(2_000);
    // The timer due at once never ran while the hold spun.
    expect(ticked).toBe(false);
  });

  it("refuses in a host started without the seams", async () => {
    const debug = await debugClient({ seams: false });
    await expect(debug.hold({ seconds: 0.2 })).rejects.toThrow(
      "The host's hold seam is off in this build",
    );
  });
});

describe("crash", () => {
  it("refuses in main's own process", async () => {
    const crash = vi.fn();
    Object.defineProperty(process, "crash", {
      configurable: true,
      value: crash,
    });
    const debug = await debugClient();
    await expect(debug.crash()).rejects.toThrow(
      "The crash seam ends only a host process",
    );
    expect(crash).not.toHaveBeenCalled();
  });

  it("refuses in a host started without the seams", async () => {
    const crash = vi.fn();
    Object.defineProperty(process, "crash", {
      configurable: true,
      value: crash,
    });
    const debug = await debugClient({ seams: false });
    await expect(debug.crash()).rejects.toThrow(
      "The host's crash seam is off in this build",
    );
    expect(crash).not.toHaveBeenCalled();
  });

  it("crashes a host started with the seams", async () => {
    const crash = vi.fn();
    Object.defineProperty(process, "crash", {
      configurable: true,
      value: crash,
    });
    const debug = await debugClient({ seams: true });
    await debug.crash();
    expect(crash).toHaveBeenCalledOnce();
  });
});
