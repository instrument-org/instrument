import {
  type EngineEvent,
  type EngineRequest,
  type EngineStart,
} from "@/dictation-engine/protocol";
import { type DictationHereEvent } from "@/shared/dictation";
import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type EngineMemory, SpeechEngine } from "./speech-engine";

/** The engine's processes, each played by the test. */
class FakeProcess {
  readonly requests: EngineRequest[] = [];
  readonly kill = vi.fn();
  end: (how: string) => void = () => undefined;
  say: (event: EngineEvent) => void = () => undefined;
  readonly start: Omit<EngineStart, "detectorPath">;

  constructor(start: Omit<EngineStart, "detectorPath">) {
    this.start = start;
  }

  onEnd = (listener: (how: string) => void) => {
    this.end = listener;
  };

  onEvent = (listener: (event: EngineEvent) => void) => {
    this.say = listener;
  };

  send = (request: EngineRequest) => {
    this.requests.push(request);
    if (request.type === "quit") {
      queueMicrotask(() => {
        this.end("exit code 0");
      });
    }
  };

  ready() {
    this.say({ device: "MTL0", loadMs: 1, type: "ready" });
  }

  text(take: string, text: string) {
    this.say({ ms: 1, seconds: 1, take, text, type: "text" });
    this.say({ type: "idle" });
  }
}

let processes: FakeProcess[];
let memory: EngineMemory;

function setup() {
  processes = [];
  memory = {};
  return new SpeechEngine({
    connect: (start) => {
      const process = new FakeProcess(start);
      processes.push(process);
      return process;
    },
    log: { info: () => undefined, warn: () => undefined },
    memory: {
      get: () => memory,
      set: (next) => {
        memory = next;
      },
    },
    modelPath: () => "model.gguf",
    onUnusable: () => undefined,
    usesGraphics: true,
  });
}

/** A take of two stretches, stopped, and what it reported. */
function dictate(engine: SpeechEngine, id = "a") {
  const events: DictationHereEvent[] = [];
  engine.start(id, undefined, (event) => events.push(event));
  engine.hear(id, new Float32Array([1]));
  engine.hear(id, new Float32Array([2]));
  engine.finish(id);
  return events;
}

const types = (process: FakeProcess | undefined) =>
  process?.requests.map((request) =>
    request.type === "start" ? `start live=${request.live}` : request.type,
  );

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("SpeechEngine", () => {
  it("gives a take whole to a new process when the one reading it dies", () => {
    const engine = setup();
    const events = dictate(engine);
    processes[0]?.ready();
    processes[0]?.end("exit code 11");
    expect(types(processes[1])).toEqual([
      "start live=false",
      "audio",
      "audio",
      "finish",
    ]);
    processes[1]?.text("a", "Hello.");
    expect(events).toEqual([{ text: "Hello.", type: "text" }]);
    expect(memory).toEqual({ chipFailures: 1 });
  });

  it("lets a model loaded ahead of any take go once idle, and reads the next take with it", async () => {
    const engine = setup();
    engine.warm();
    processes[0]?.ready();
    processes[0]?.say({ type: "idle" });
    dictate(engine);
    expect(processes).toHaveLength(1);
    processes[0]?.text("a", "Hello.");
    await vi.advanceTimersByTimeAsync(ms("1 hour"));
    expect(types(processes[0])?.at(-1)).toBe("quit");
  });

  /** A take the chip fails and the processor then reads, as the `n`th of the processes. */
  function failOnChip(engine: SpeechEngine, n: number) {
    const events = dictate(engine);
    processes[n]?.end("exit code 11");
    processes[n + 1]?.text("a", "Hello.");
    return events;
  }

  it("gives what the chip failed to the processor, and the next take to the chip again", async () => {
    const engine = setup();
    // Before the model had even loaded.
    expect(failOnChip(engine, 0)).toEqual([{ text: "Hello.", type: "text" }]);
    expect(processes.map(({ start }) => start.processorOnly)).toEqual([
      false,
      true,
    ]);
    await vi.advanceTimersByTimeAsync(0);
    dictate(engine);
    expect(processes[2]?.start.processorOnly).toBe(false);
    processes[2]?.text("a", "Hello.");
    expect(memory.chipFailures ?? 0).toBe(0);
  });

  it("leaves the chip alone after the second failure in a row", async () => {
    const engine = setup();
    failOnChip(engine, 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.usesChip).toBe(true);
    failOnChip(engine, 2);
    expect(engine.usesChip).toBe(false);
  });

  it("moves a take the chip reports as failed to the processor, asking the old process to end", () => {
    const engine = setup();
    const events = dictate(engine);
    processes[0]?.say({ message: "no", take: "a", type: "failed" });
    expect(types(processes[0])?.at(-1)).toBe("quit");
    expect(processes[0]?.kill).not.toHaveBeenCalled();
    expect(processes[1]?.start.processorOnly).toBe(true);
    processes[1]?.text("a", "Hello.");
    expect(events).toEqual([{ text: "Hello.", type: "text" }]);
    expect(memory.chipFailures).toBe(1);
  });

  it("gives up on a take the processor fails too, and doesn't blame the chip", () => {
    const engine = setup();
    const events = dictate(engine);
    processes[0]?.end("exit code 11");
    processes[1]?.end("exit code 11");
    expect(processes).toHaveLength(2);
    expect(events).toEqual([{ type: "failed" }]);
    expect(memory).toEqual({});
  });

  it("replaces a process that owes an answer and has gone quiet", async () => {
    const engine = setup();
    const events = dictate(engine);
    processes[0]?.ready();
    await vi.advanceTimersByTimeAsync(100_000);
    // Asked rather than killed, which can hang a Mac's kernel.
    expect(processes[0]?.requests.at(-1)?.type).toBe("quit");
    expect(processes[0]?.kill).not.toHaveBeenCalled();
    // The processor gets longer, and can be killed.
    await vi.advanceTimersByTimeAsync(200_000);
    expect(processes[1]?.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150_000);
    expect(processes[1]?.kill).toHaveBeenCalled();
    expect(events).toEqual([{ type: "failed" }]);
  });

  it("replaces one whose last word before it went quiet was an idle that crossed Stop", async () => {
    const engine = setup();
    dictate(engine);
    processes[0]?.say({ type: "idle" });
    await vi.advanceTimersByTimeAsync(100_000);
    expect(processes).toHaveLength(2);
  });

  it("waits as long as a long recording takes while each reading ends in time", async () => {
    const engine = setup();
    const events = dictate(engine);
    processes[0]?.ready();
    for (let reading = 0; reading < 10; reading += 1) {
      await vi.advanceTimersByTimeAsync(60_000);
      processes[0]?.say({ type: "progress" });
    }
    processes[0]?.text("a", "Hello.");
    expect(processes).toHaveLength(1);
    expect(events).toEqual([{ text: "Hello.", type: "text" }]);
  });

  it("lets the model go after a spell with no take, and not during one", async () => {
    const engine = setup();
    engine.start("a", undefined, () => undefined);
    processes[0]?.say({ type: "idle" });
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(types(processes[0])).not.toContain("quit");
    engine.finish("a");
    processes[0]?.text("a", "Hello.");
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(types(processes[0])).toContain("quit");
  });

  it("releases the model's file only once the take under way has its words", async () => {
    const engine = setup();
    const events = dictate(engine);
    let released = false;
    const release = engine.release().then(() => {
      released = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(released).toBe(false);
    processes[0]?.text("a", "Hello.");
    await release;
    expect(events).toEqual([{ text: "Hello.", type: "text" }]);
    expect(types(processes[0])).toContain("quit");
  });
});
