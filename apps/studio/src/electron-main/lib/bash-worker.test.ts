import { EventEmitter } from "node:events";
import { beforeEach, expect, it, vi } from "vitest";

const { fork, thread } = vi.hoisted(() => ({
  fork: vi.fn(),
  thread: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getAppPath: () => "/app" },
  utilityProcess: { fork },
}));
vi.mock("node:worker_threads", () => ({ Worker: thread }));
vi.mock("./electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

beforeEach(() => {
  vi.resetModules();
  fork.mockImplementation(() => new EventEmitter());
});

/** The shell's module as a launch has it, and the process it started. */
async function startShell() {
  const { startBashWorker } = await import("./bash-worker");
  const worker = startBashWorker({ name: "bash" });
  const child: unknown = fork.mock.results.at(-1)?.value;
  if (!(child instanceof EventEmitter)) {
    throw new Error("no process was started");
  }
  return { child, startBashWorker, worker };
}

it("starts another process after one that ran ends, a fatal error first", async () => {
  const { child, startBashWorker, worker } = await startShell();
  const exits: number[] = [];
  worker.on("exit", (code) => exits.push(code));
  child.emit("spawn");
  child.emit("error", "FatalError", "v8::ToLocalChecked", "");
  child.emit("exit", 5);
  expect(exits).toEqual([5]);

  startBashWorker({ name: "bash" });
  expect(fork).toHaveBeenCalledTimes(2);
  expect(thread).not.toHaveBeenCalled();
});

it("runs the shell in a thread once the system refuses the process", async () => {
  const { child, startBashWorker } = await startShell();
  child.emit("exit", 1);

  startBashWorker({ name: "bash" });
  expect(fork).toHaveBeenCalledTimes(1);
  expect(thread).toHaveBeenCalledTimes(1);
});
