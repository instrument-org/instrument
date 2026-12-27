import { GRANTED_PORT_ARGUMENT } from "@instrument-org/workspace/workspace-host-main";
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fork } = vi.hoisted(() => ({ fork: vi.fn() }));

vi.mock("electron", () => ({
  app: { getAppPath: () => "/app" },
  utilityProcess: { fork },
}));
vi.mock("./electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

beforeEach(() => {
  vi.resetModules();
  fork.mockImplementation(() => new EventEmitter());
});

/** A port as Electron's `MessageChannelMain` gives one, as far as a shell's start reaches it. */
function fakePort() {
  return { close: vi.fn() };
}

/** The process the last fork started, able to take messages. */
function lastChild() {
  const child: unknown = fork.mock.results.at(-1)?.value;
  if (!(child instanceof EventEmitter)) {
    throw new Error("no process was started");
  }
  return Object.assign(child, { pid: 4321, postMessage: vi.fn() });
}

describe("a shell started for the workspace's host process", () => {
  it("tells it to wait for its port, grants the port once started, and passes on its trees and exit", async () => {
    const { startShellForHost } = await import("./bash-worker");
    const port = fakePort();
    const trees: unknown[] = [];
    const exits: number[] = [];
    const starting = startShellForHost({
      exited: (code) => exits.push(code),
      // `as`: only what the start reaches of Electron's port.
      port: port as never,
      tree: (tree) => trees.push(tree),
    });
    const child = lastChild();
    expect(fork.mock.calls[0]?.[1]).toEqual([
      process.execPath,
      GRANTED_PORT_ARGUMENT,
    ]);

    child.emit("spawn");
    expect(await starting).toBe(child);
    expect(child.postMessage).toHaveBeenCalledWith({ type: "shell-port" }, [
      port,
    ]);
    child.emit("message", { id: 0, pid: 7, state: "started", type: "tree" });
    child.emit("exit", 3);

    expect(trees).toEqual([{ pid: 7, state: "started" }]);
    expect(exits).toEqual([3]);
  });

  it("fails where the system refuses the process", async () => {
    const { startShellForHost } = await import("./bash-worker");
    const port = fakePort();
    const exits: number[] = [];
    const starting = startShellForHost({
      exited: (code) => exits.push(code),
      port: port as never,
      tree: () => undefined,
    });

    lastChild().emit("exit", 1);

    await expect(starting).rejects.toThrow(
      "The shell's process could not be started (code 1)",
    );
    expect(port.close).toHaveBeenCalled();
    expect(exits).toEqual([]);
  });

  it("is told to stop, and killed where it has not exited in time", async () => {
    vi.useFakeTimers();
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    try {
      const { startShellForHost, stopShell } = await import("./bash-worker");
      const starting = startShellForHost({
        exited: () => undefined,
        port: fakePort() as never,
        tree: () => undefined,
      });
      const child = lastChild();
      child.emit("spawn");
      await starting;

      const stopping = stopShell(child as never);
      expect(child.postMessage).toHaveBeenLastCalledWith({ type: "shutdown" });
      vi.advanceTimersByTime(2000);
      expect(kill).toHaveBeenCalledWith(4321, "SIGKILL");
      child.emit("exit", 0);
      await stopping;
    } finally {
      kill.mockRestore();
      vi.useRealTimers();
    }
  });
});
