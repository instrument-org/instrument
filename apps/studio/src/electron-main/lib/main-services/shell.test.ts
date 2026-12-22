import { describe, expect, it, vi } from "vitest";

/** The shells the service started, as the stand-in for Studio's shell module has them. */
const standIn = vi.hoisted(() => ({
  started: [] as {
    child: { pid: number };
    exited: (code: number) => void;
    port: unknown;
    resolve: () => void;
    tree: (tree: { pid: number; state: "settled" | "started" }) => void;
  }[],
  stopped: [] as unknown[],
  trees: [] as string[],
}));

vi.mock("electron", () => ({
  MessageChannelMain: class {
    port1 = { close: vi.fn(), name: "shell's end" };
    port2 = { close: vi.fn(), name: "host's end" };
  },
}));
vi.mock("../capture-server-exception", () => ({
  captureServerException: (error: unknown) => {
    throw error;
  },
}));
vi.mock("../bash-worker", () => ({
  startShellForHost: (options: {
    exited: (code: number) => void;
    port: unknown;
    tree: (tree: { pid: number; state: "settled" | "started" }) => void;
  }) =>
    new Promise((resolve) => {
      const child = { pid: 4000 + standIn.started.length };
      standIn.started.push({
        ...options,
        child,
        resolve: () => {
          resolve(child);
        },
      });
    }),
  stopShell: (child: unknown) => {
    standIn.stopped.push(child);
    return Promise.resolve();
  },
}));
vi.mock("../host-process-trees", () => ({
  hostShellExited: () => Promise.resolve(),
  noteHostShell: () => true,
  noteHostTreeSettled: ({ pid, run }: { pid: number; run: number }) => {
    standIn.trees.push(`settled ${pid} run ${run}`);
  },
  noteHostTreeStarted: (
    { pid, run }: { pid: number; run: number },
    shell: number,
  ) => {
    standIn.trees.push(`started ${pid} run ${run} shell ${shell}`);
  },
}));

const { shellService } = await import("./shell");
const { emitHostEnd, emitHostRun } = await import("../workspace-host-runs");
const start = () => Promise.resolve();

/** The last shell started, once its start has begun. */
async function lastStarted() {
  await vi.waitFor(() => {
    expect(standIn.started.length).toBeGreaterThan(0);
  });
  const last = standIn.started.at(-1);
  if (!last) {
    throw new Error("no shell was started");
  }
  return last;
}

describe("main's shell service", () => {
  it("starts a shell for a run under way, grants the run the other end of its port, and answers its exit", async () => {
    const grant = vi.fn();
    emitHostRun({ grant, pid: 900, run: 1, start });
    const service = shellService();

    const starting = service.start({ run: 1 });
    const shell = await lastStarted();
    shell.resolve();

    expect(await starting).toEqual({ pid: 4000 });
    expect(grant).toHaveBeenCalledWith(
      { name: "shell", t: "port" },
      expect.objectContaining({ name: "host's end" }),
    );
    expect(shell.port).toEqual(
      expect.objectContaining({ name: "shell's end" }),
    );
    shell.tree({ pid: 7, state: "started" });
    shell.tree({ pid: 7, state: "settled" });
    expect(standIn.trees).toEqual([
      "started 7 run 1 shell 4000",
      "settled 7 run 1",
    ]);

    const exit = service.exited({ pid: 4000 });
    shell.exited(2);
    expect(await exit).toEqual({ code: 2 });
    emitHostEnd({ pid: 900, reason: "crashed", run: 1 });
  });

  it("refuses a run that has ended, before and while its shell starts", async () => {
    const service = shellService();
    await expect(service.start({ run: 1 })).rejects.toThrow(
      "Run 1 of the workspace host has ended",
    );

    const grant = vi.fn();
    emitHostRun({ grant, pid: 901, run: 2, start });
    const starting = service.start({ run: 2 });
    const shell = await lastStarted();
    emitHostEnd({ pid: 901, reason: "crashed", run: 2 });
    shell.resolve();

    await expect(starting).rejects.toThrow(
      "Run 2 of the workspace host has ended",
    );
    expect(standIn.stopped).toEqual([shell.child]);
    expect(grant).not.toHaveBeenCalled();
  });
});
