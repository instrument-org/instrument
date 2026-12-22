import { describe, expect, it, vi } from "vitest";

const captured: unknown[] = [];
vi.mock("./capture-server-exception", () => ({
  captureServerException: (error: unknown) => {
    captured.push(error);
  },
}));

const { emitHostEnd, emitHostRun, onHostEnd, onHostRun } =
  await import("./workspace-host-runs");

describe("the host process's runs", () => {
  it("tells each listener of each run and each end, in order, until it unsubscribes", () => {
    const heard: string[] = [];
    const stopRuns = onHostRun(({ run }) => heard.push(`run ${run}`));
    const stopEnds = onHostEnd(({ reason, run }) =>
      heard.push(`end ${run} ${reason}`),
    );
    const grant = () => undefined;
    const start = () => Promise.resolve();

    emitHostRun({ grant, pid: 10, run: 1, start });
    emitHostEnd({ pid: 10, reason: "crashed", run: 1 });
    emitHostRun({ grant, pid: 11, run: 2, start });
    stopRuns();
    stopEnds();
    emitHostEnd({ pid: 11, reason: "clean-exit", run: 2 });
    emitHostRun({ grant, pid: 12, run: 3, start });

    expect(heard).toEqual(["run 1", "end 1 crashed", "run 2"]);
  });

  it("captures a listener that throws, and the rest still hear", () => {
    captured.length = 0;
    const heard: number[] = [];
    const stops = [
      onHostRun(() => {
        throw new Error("listener broke");
      }),
      onHostRun(({ run }) => heard.push(run)),
    ];

    emitHostRun({
      grant: () => undefined,
      pid: 12,
      run: 3,
      start: () => Promise.resolve(),
    });
    for (const stop of stops) {
      stop();
    }

    expect(heard).toEqual([3]);
    expect(captured).toEqual([new Error("listener broke")]);
  });
});
