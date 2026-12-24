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

/** What the app remembers about running the model on this computer. */
export type EngineMemory = {
  /** The graphics chip failed here with this build, so it is left alone. */
  processorOnly?: boolean;
};

/** How long the model stays in memory after the last take, on a computer that may have little. */
const IDLE_MS = ms("5 minutes");
/** How long the engine may owe an answer and say nothing before it is taken for stuck. */
const STUCK_MS = ms("90 seconds");
/** How long a quit waits for the graphics chip to finish what it was given. */
export const ENGINE_QUIT_WAIT_MS = ms("5 seconds");
/** Times a process may end under one take before the take is given up on. */
const TRIES = 2;

type Take = {
  audio: Float32Array[];
  finished: boolean;
  language: string | undefined;
  onEvent: (event: DictationHereEvent) => void;
  tries: number;
};

type Running = {
  /** The chip or processor it reads on, once the model is loaded. */
  device?: string;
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

  /** Begins a take. Its audio can be given at once, while the model loads. */
  start(
    id: string,
    language: string | undefined,
    onEvent: (event: DictationHereEvent) => void,
  ): void {
    clearTimeout(this.#idleTimer);
    this.#takes.set(id, {
      audio: [],
      finished: false,
      language,
      onEvent,
      tries: 0,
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
    this.#expectAnswer();
  }

  /** Every request is answered in the end, if only with `idle`. */
  #expectAnswer(): void {
    this.#stuckTimer ??= setTimeout(() => {
      this.#options.log.warn("Dictation engine is stuck");
      this.#replace("stuck");
    }, STUCK_MS);
  }

  #begin(): Running {
    const { connect, log, memory, modelPath, usesGraphics } = this.#options;
    const processorOnly = !usesGraphics || memory.get().processorOnly === true;
    const process = connect({ modelPath: modelPath(), processorOnly });
    const running: Running = {
      ended: new Promise((resolve) => {
        process.onEnd((how) => {
          resolve();
          if (this.#running === running) {
            log.warn(`Dictation engine ended: ${how}`);
            this.#replace(how);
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
    if (event.type !== "idle") {
      this.#expectAnswer();
    }
    const { log } = this.#options;
    switch (event.type) {
      case "failed": {
        log.warn(`Dictation engine failed a take: ${event.message}`);
        const take = this.#takes.get(event.take);
        if (take) {
          this.#tryAgain(event.take, take);
        }
        break;
      }
      case "idle": {
        this.#endWhenIdle();
        break;
      }
      case "ready": {
        running.device = event.device;
        log.info(
          `Dictation engine ready on ${event.device} in ${event.loadMs} ms`,
        );
        break;
      }
      case "text": {
        log.info(
          `Dictation of ${event.seconds.toFixed(1)} s ready ${event.ms} ms after Stop`,
        );
        this.#land(event.take, event.text);
        break;
      }
      case "unusable": {
        // Its end follows, and with it `#replace`.
        log.warn(`Dictation engine could not load: ${event.message}`);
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

  /** Puts a new process in place of one that ended or stuck, and gives it the takes. */
  #replace(how: string): void {
    const running = this.#running;
    this.#running = undefined;
    clearTimeout(this.#stuckTimer);
    this.#stuckTimer = undefined;
    if (!running) {
      return;
    }
    if (how === "stuck") {
      // Asked, not killed: see `stop`. It ends if it ever comes back.
      running.process.send({ type: "quit" });
      if (running.processorOnly) {
        running.process.kill();
      }
    }
    // One end can be anything. A second under the same take is the chip.
    const again = [...this.#takes.values()].some((take) => take.tries > 0);
    if (
      !running.processorOnly &&
      (again || how === "stuck" || running.device === undefined)
    ) {
      this.#options.memory.set({ processorOnly: true });
      for (const take of this.#takes.values()) {
        take.tries = 0;
      }
    }
    for (const [id, take] of this.#takes) {
      this.#tryAgain(id, take);
    }
  }

  /** Reads a take again from its start, without the live words that may have been what failed. */
  #tryAgain(id: string, take: Take): void {
    take.tries += 1;
    if (take.tries > TRIES) {
      this.#forget(id);
      // The processor failed as well, so the chip was not what was wrong.
      this.#options.memory.set({});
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

  #endWhenIdle(): void {
    clearTimeout(this.#idleTimer);
    if (this.#takes.size === 0) {
      this.#idleTimer = setTimeout(() => {
        void this.#end();
      }, this.#options.idleMs);
      this.#idleTimer.unref();
    }
  }

  async #end(): Promise<void> {
    const running = this.#running;
    this.#running = undefined;
    clearTimeout(this.#idleTimer);
    clearTimeout(this.#stuckTimer);
    this.#stuckTimer = undefined;
    if (running) {
      running.process.send({ type: "quit" });
      await running.ended;
    }
  }
}
