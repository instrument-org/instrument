import {
  type EngineEvent,
  type EngineRequest,
  type EngineStart,
} from "@/dictation-engine/protocol";
import { type DictationHereEvent } from "@/shared/dictation";
import ms from "ms";

/** The engine's process, as the app holds it. */
export type EngineProcess = {
  /** Ends it at once, whatever it is doing. */
  kill: () => void;
  onEnd: (listener: (how: string) => void) => void;
  onEvent: (listener: (event: EngineEvent) => void) => void;
  send: (request: EngineRequest) => void;
};

/** What the app remembers about running one model on this computer. */
export type EngineMemory = {
  /** Times in a row that the graphics chip failed and the processor then read the same take. */
  chipFailures?: number;
};

/** How long the model stays in memory after the last take, on a computer that may have little. */
const IDLE_MS = ms("5 minutes");
/**
 * How long the engine may owe an answer and say nothing before it is taken for
 * stuck. It speaks up after every reading, so this is one reading's limit. The
 * longest is 24 s of Hindi, which took a fast Mac's processor 16 s when it was
 * busy.
 */
const STUCK_ON_CHIP_MS = ms("90 seconds");
const STUCK_ON_PROCESSOR_MS = ms("5 minutes");
/** How long a quit waits for the graphics chip to finish what it was given. */
export const ENGINE_QUIT_WAIT_MS = ms("5 seconds");
/** A take is read again after its first failure, by the processor, and given up on at this one. */
const TAKE_FAILURES = 2;
/** The graphics chip is left alone for the model from this many failures. */
const CHIP_FAILURES = 2;

type Take = {
  audio: Float32Array[];
  failures: number;
  finished: boolean;
  language: string | undefined;
  onEvent: (event: DictationHereEvent) => void;
};

type Running = {
  /** It stands in for the chip, which failed a take, and hasn't read that take yet. */
  afterChip: boolean;
  ended: Promise<void>;
  process: EngineProcess;
  processorOnly: boolean;
};

type Options = {
  connect: (start: Omit<EngineStart, "detectorPath">) => EngineProcess;
  idleMs?: number;
  log: { info: (line: string) => void; warn: (line: string) => void };
  memory: { get: () => EngineMemory; set: (memory: EngineMemory) => void };
  modelPath: () => string;
  /** The engine could not load the model. */
  onUnusable: () => void;
  /** Whether this computer has a graphics chip the engine can use. */
  usesGraphics: boolean;
};

/**
 * The speech engine's process and the takes it is turning into words. It is
 * started by the first take and ended after a spell with none. A take's audio
 * is kept until its words are out, so one whose process dies is read again
 * from its first sample by the next process.
 */
export class SpeechEngine {
  #idleTimer: NodeJS.Timeout | undefined;
  readonly #options: Options & { idleMs: number };
  #running: Running | undefined;
  #stuckTimer: NodeJS.Timeout | undefined;
  readonly #takes = new Map<string, Take>();
  #whenNoTakes: (() => void)[] = [];

  constructor(options: Options) {
    this.#options = { idleMs: IDLE_MS, ...options };
  }

  /** Whether the model is read with on the graphics chip here. */
  get usesChip(): boolean {
    const { memory, usesGraphics } = this.#options;
    return usesGraphics && (memory.get().chipFailures ?? 0) < CHIP_FAILURES;
  }

  /** Loads the model before there is a take, and lets it go like after one. */
  warm(): void {
    if (!this.#running) {
      this.#running = this.#begin();
      this.#expectAnswer(this.#running);
    }
  }

  /** Begins a take. Its audio can be given at once, while the model loads. */
  start(
    id: string,
    language: string | undefined,
    onEvent: (event: DictationHereEvent) => void,
  ): void {
    clearTimeout(this.#idleTimer);
    this.#takes.set(id, {
      audio: [],
      failures: 0,
      finished: false,
      language,
      onEvent,
    });
    this.#send({ language, live: true, take: id, type: "start" });
  }

  hear(id: string, samples: Float32Array): void {
    const take = this.#takes.get(id);
    if (take && !take.finished) {
      take.audio.push(samples);
      this.#send({ samples, take: id, type: "audio" });
    }
  }

  /** Stop: the words come as an event, or word that they can't be had. */
  finish(id: string): void {
    const take = this.#takes.get(id);
    if (take && !take.finished) {
      take.finished = true;
      this.#send({ take: id, type: "finish" });
    }
  }

  cancel(id: string): void {
    if (this.#takes.has(id)) {
      this.#send({ take: id, type: "cancel" });
      this.#forget(id);
    }
  }

  /** Settles once no take is left and the process, which holds the model's file, is gone. */
  async release(): Promise<void> {
    if (this.#takes.size > 0) {
      await new Promise<void>((resolve) => {
        this.#whenNoTakes.push(resolve);
      });
    }
    await this.#end();
  }

  /**
   * Ends the process for a quit. It finishes the step in hand first: a
   * process ended while the graphics chip works for it has been left stuck in
   * macOS's kernel, and the restart that followed ended in a panic.
   */
  async stop(): Promise<void> {
    this.#takes.clear();
    await Promise.race([
      this.#end(),
      new Promise((resolve) => {
        setTimeout(resolve, ENGINE_QUIT_WAIT_MS).unref();
      }),
    ]);
  }

  #send(request: EngineRequest): void {
    this.#running ??= this.#begin();
    this.#running.process.send(request);
    this.#expectAnswer(this.#running);
  }

  /** Every request is answered in the end, if only with `idle`. */
  #expectAnswer(running: Running): void {
    this.#stuckTimer ??= setTimeout(
      () => {
        this.#options.log.warn("Dictation engine is stuck");
        this.#quit(running);
        if (running.processorOnly) {
          running.process.kill();
        }
        this.#failAll();
      },
      running.processorOnly ? STUCK_ON_PROCESSOR_MS : STUCK_ON_CHIP_MS,
    );
  }

  #begin(): Running {
    const { connect, log, modelPath } = this.#options;
    const afterChip =
      this.usesChip &&
      [...this.#takes.values()].some(({ failures }) => failures > 0);
    const processorOnly = afterChip || !this.usesChip;
    const process = connect({ modelPath: modelPath(), processorOnly });
    const running: Running = {
      afterChip,
      ended: new Promise((resolve) => {
        process.onEnd((how) => {
          resolve();
          if (this.#running === running) {
            log.warn(`Dictation engine ended: ${how}`);
            this.#letGo();
            this.#failAll();
          }
        });
      }),
      process,
      processorOnly,
    };
    process.onEvent((event) => {
      if (this.#running === running) {
        this.#hearEvent(event, running);
      }
    });
    return running;
  }

  #hearEvent(event: EngineEvent, running: Running): void {
    clearTimeout(this.#stuckTimer);
    this.#stuckTimer = undefined;
    // An idle can cross a Stop on its way, whose words are still owed.
    const isOwed = [...this.#takes.values()].some(({ finished }) => finished);
    if (event.type !== "idle" || isOwed) {
      this.#expectAnswer(running);
    }
    const { log } = this.#options;
    switch (event.type) {
      case "failed": {
        log.warn(`Dictation engine failed a take: ${event.message}`);
        const take = this.#takes.get(event.take);
        if (!take) {
          break;
        }
        take.failures += 1;
        if (running.processorOnly) {
          this.#readAgain(event.take, take);
        } else {
          this.#quit(running);
          this.#readAllAgain();
        }
        break;
      }
      case "idle": {
        this.#endWhenIdle(running);
        break;
      }
      case "ready": {
        log.info(
          `Dictation engine ready on ${event.device} in ${event.loadMs} ms`,
        );
        break;
      }
      case "progress": {
        break;
      }
      case "text": {
        this.#learn(running, event.take);
        log.info(
          `Dictation of ${event.seconds.toFixed(1)} s ready ${event.ms} ms after Stop`,
        );
        this.#land(event.take, event.text);
        break;
      }
      case "unusable": {
        // Its end follows, and is the failure.
        log.warn(`Dictation engine could not load: ${event.message}`);
        this.#options.onUnusable();
        break;
      }
      case "words": {
        const { interim, settled } = event;
        this.#takes
          .get(event.take)
          ?.onEvent({ interim, settled, type: "words" });
        break;
      }
    }
  }

  /**
   * Hands a take its final words. Anything that is to be done to them before
   * they reach the box they were spoken into goes here.
   */
  #land(id: string, text: string): void {
    const take = this.#takes.get(id);
    this.#forget(id);
    take?.onEvent({ text, type: "text" });
  }

  #forget(id: string): void {
    this.#takes.delete(id);
    if (this.#takes.size === 0) {
      for (const resolve of this.#whenNoTakes.splice(0)) {
        resolve();
      }
    }
  }

  /** Counts the chip's failures from what the processor reads in its place: a take neither can read says nothing about the chip. */
  #learn(running: Running, take: string): void {
    const { log, memory } = this.#options;
    const chipFailures = memory.get().chipFailures ?? 0;
    if (running.afterChip && (this.#takes.get(take)?.failures ?? 0) > 0) {
      running.afterChip = false;
      memory.set({ chipFailures: chipFailures + 1 });
      if (!this.usesChip) {
        log.warn("Dictation leaves the graphics chip alone from here on");
      }
    } else if (!running.processorOnly && chipFailures > 0) {
      memory.set({});
    }
  }

  /** Forgets the process, so the next request starts another. */
  #letGo(): void {
    this.#running = undefined;
    clearTimeout(this.#stuckTimer);
    this.#stuckTimer = undefined;
  }

  /** Lets go of a process and asks it to end. On the chip it is only ever asked: see `stop`. */
  #quit(running: Running): void {
    this.#letGo();
    running.process.send({ type: "quit" });
  }

  /** The process went with every take in it. */
  #failAll(): void {
    for (const take of this.#takes.values()) {
      take.failures += 1;
    }
    this.#readAllAgain();
  }

  #readAllAgain(): void {
    for (const [id, take] of this.#takes) {
      this.#readAgain(id, take);
    }
  }

  /** Reads a take again from its start, without the live words that may have been what failed. */
  #readAgain(id: string, take: Take): void {
    if (take.failures >= TAKE_FAILURES) {
      this.#forget(id);
      take.onEvent({ type: "failed" });
      return;
    }
    this.#send({
      language: take.language,
      live: false,
      take: id,
      type: "start",
    });
    for (const samples of take.audio) {
      this.#send({ samples, take: id, type: "audio" });
    }
    if (take.finished) {
      this.#send({ take: id, type: "finish" });
    }
  }

  #endWhenIdle(running: Running): void {
    clearTimeout(this.#idleTimer);
    if (this.#takes.size > 0) {
      return;
    }
    // The next take goes to the chip again.
    if (running.processorOnly && this.usesChip) {
      void this.#end();
      return;
    }
    this.#idleTimer = setTimeout(() => {
      void this.#end();
    }, this.#options.idleMs);
    this.#idleTimer.unref();
  }

  async #end(): Promise<void> {
    const running = this.#running;
    clearTimeout(this.#idleTimer);
    if (running) {
      this.#quit(running);
      await running.ended;
    }
  }
}
