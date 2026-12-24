import {
  type EngineEvent,
  type EngineRequest,
  type EngineStart,
} from "@/dictation-engine/protocol";
import { type DictationHereEvent } from "@/shared/dictation";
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
    expect(memory).toEqual({});
  });

  it("leaves the graphics chip alone once it has failed a take twice, and says so when the processor fails too", () => {
    const engine = setup();
    const events = dictate(engine);
    for (const index of [0, 1]) {
      processes[index]?.ready();
      processes[index]?.end("exit code 11");
    }
    expect(memory).toEqual({ processorOnly: true });
    expect(processes[2]?.start.processorOnly).toBe(true);
    expect(events).toEqual([]);
    processes[2]?.end("exit code 11");
    processes[3]?.end("exit code 11");
    expect(processes).toHaveLength(4);
    expect(events).toEqual([{ type: "failed" }]);
    expect(memory.processorOnly).toBeUndefined();
  });

  it("replaces a process that owes an answer and has gone quiet", async () => {
    const engine = setup();
    const events = dictate(engine);
    processes[0]?.ready();
    await vi.advanceTimersByTimeAsync(100_000);
    // Asked rather than killed, which can hang a Mac's kernel.
    expect(processes[0]?.requests.at(-1)?.type).toBe("quit");
    expect(processes[0]?.kill).not.toHaveBeenCalled();
    processes[1]?.text("a", "Hello.");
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
