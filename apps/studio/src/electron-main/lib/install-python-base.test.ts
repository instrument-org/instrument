import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  install: vi.fn<() => Promise<string | undefined>>(),
  started: new Set<() => void>(),
  warn: vi.fn(),
}));

vi.mock("./electron-logger", () => ({ logger: { warn: state.warn } }));
vi.mock("./workspace-host-client", () => ({
  hostClient: () => ({
    internal: { control: { start: { ensurePythonBase: state.install } } },
  }),
  isWorkspaceNotStarted: (error: unknown) =>
    error instanceof Error && error.name === "LinkClosedError",
}));
vi.mock("./workspace-host-runs", () => ({
  onHostStarted: (listener: () => void) => {
    state.started.add(listener);
    return () => state.started.delete(listener);
  },
}));

const { installPythonBaseInEachRun } = await import("./install-python-base");

/** Lets every promise already settled run on. */
const settled = () => new Promise(setImmediate);

afterEach(() => {
  state.started.clear();
  state.warn.mockReset();
});

it("leaves an install the run's end cut short to the next run, which installs again", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  const closed = new Error("The link closed");
  closed.name = "LinkClosedError";
  state.install.mockRejectedValueOnce(closed);
  try {
    void installPythonBaseInEachRun();
    await settled();
    expect([unhandled.mock.calls, state.warn.mock.calls]).toEqual([[], []]);

    state.install.mockResolvedValueOnce(undefined);
    for (const started of state.started) {
      started();
    }
    await settled();
    expect(state.install).toHaveBeenCalledTimes(2);
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});
