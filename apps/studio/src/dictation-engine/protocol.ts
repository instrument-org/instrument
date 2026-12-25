/**
 * What the app sends the dictation engine's process. Everything is handled in
 * order, one step at a time; audio sent while the model is still loading
 * waits its turn, so the first words of a recording are never lost.
 */
export type EngineRequest =
  /** `live` turns on words while the person talks, which only a graphics chip shows. */
  | {
      /** What is spoken, for a model that takes a hint; absent, it listens for the language itself. */
      language?: string;
      live: boolean;
      take: string;
      type: "start";
    }
  /** The next stretch of a take: 16 kHz mono samples. */
  | { samples: Float32Array; take: string; type: "audio" }
  | { take: string; type: "finish" }
  | { take: string; type: "cancel" }
  /** Ends the process once the step in hand is done. */
  | { type: "quit" };

export type EngineEvent =
  | { device: string; loadMs: number; type: "ready" }
  /** The words of the take so far. */
  | { interim: string; settled: string; take: string; type: "words" }
  | {
      /** How long the words took after Stop. */
      ms: number;
      seconds: number;
      take: string;
      text: string;
      type: "text";
    }
  | { message: string; take: string; type: "failed" }
  /** Everything asked so far is done. */
  | { type: "idle" }
  /** One more stretch has been read. */
  | { type: "progress" }
  /** The model could not be loaded; the process ends. */
  | { message: string; type: "unusable" };

/** What the engine's process is started with, as its one argument in JSON. */
export type EngineStart = {
  /** The small model that tells speech from other sounds, which ships with the app. */
  detectorPath: string;
  /** Leaves the graphics chip alone. */
  processorOnly: boolean;
  /** Absent to check only that the engine runs on this computer. */
  modelPath?: string;
};
