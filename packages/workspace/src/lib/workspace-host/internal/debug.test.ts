import { afterEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { getWorkspaceConfig } from "../../workspace-config";
import { setHostStart } from "../host-start";
import { type HostStart } from "../protocol";
import { createMockServices } from "../../../test/helpers/mock-services";

/** The debug group in a host started with `start`. */
function debugClient(start: Partial<HostStart>) {
  setHostStart({
    build: "0.0.0-test",
    canAnswerTabAsks: true,
    execPath: process.execPath,
    hasCamera: true,
    hasPersonHistory: true,
    hasWindow: true,
    launchedAt: 0,
    parentPid: process.pid,
    run: 1,
    seams: true,
    workspaceMachineDir: "machine",
    ...start,
  });
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }),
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
  it("holds the thread for the time asked in a host with the seams", async () => {
    const debug = debugClient({ seams: true });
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
    const debug = debugClient({ seams: false });
    await expect(debug.hold({ seconds: 0.2 })).rejects.toThrow(
      "The host's hold seam is off in this build",
    );
  });
});

describe("crash", () => {
  it("refuses in a host started without the seams", async () => {
    const crash = vi.fn();
    Object.defineProperty(process, "crash", {
      configurable: true,
      value: crash,
    });
    const debug = debugClient({ seams: false });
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
    const debug = debugClient({ seams: true });
    await debug.crash();
    expect(crash).toHaveBeenCalledOnce();
  });
});
