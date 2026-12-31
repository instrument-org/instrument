import type { SpeechVoiceId } from "@instrument-org/shared/speech";
import initEngine, { Model } from "phonon-tts/raw";
import fs from "node:fs/promises";
import path from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { parentPort, workerData } from "node:worker_threads";

export interface SpeechWorkerData {
  modelDir: string;
  wasmPath: string;
}

export interface SpeechRequest {
  /**
   * How much longer or shorter each word is than the voice's own way of
   * speaking, about -0.5 (quick) to 0.5 (slow). The model speaks this way,
   * which sounds better than stretching what it said.
   */
  pace: number;
  /** The same text, voice, pace and seed give the same take. */
  seed: number;
  /** How much a take varies, 0 to 1. */
  temperature: number;
  text: string;
  voice: SpeechVoiceId;
}

export type SpeechWorkerJob =
  | { id: number; request: SpeechRequest }
  | { stop: number };

export type SpeechWorkerAnswer =
  /** The next part of the speech: 16-bit mono samples. */
  | { id: number; samples: Int16Array<ArrayBuffer> }
  | { done: true; id: number }
  | { failed: string; id: number };

interface Loaded {
  model: Model;
  pace: number;
  voices: Map<SpeechVoiceId, number>;
}

/** One frame of the model's, −1 to 1, as 16-bit samples. */
function toInt16(frame: Float32Array): Int16Array<ArrayBuffer> {
  const samples = new Int16Array(frame.length);
  for (const [i, value] of frame.entries()) {
    samples[i] = Math.round(Math.max(-1, Math.min(1, value)) * 32_767);
  }
  return samples;
}

// Makes one request's speech after another, sending each 80 ms as it is made.
// The engine that starts it (`engine.ts`) sends the next once this one is
// done. Outside a worker (a module importing it plainly) it does nothing.
if (parentPort) {
  const port = parentPort;
  const { modelDir, wasmPath } = workerData as SpeechWorkerData;
  const read = async (name: string) =>
    new Uint8Array(await fs.readFile(path.join(modelDir, name)));

  let engine: Promise<unknown> | undefined;
  let loaded: Loaded | undefined;
  const modelAt = async (pace: number): Promise<Loaded> => {
    if (loaded?.pace === pace) {
      return loaded;
    }
    engine ??= fs
      .readFile(wasmPath)
      .then((bytes) => initEngine({ module_or_path: bytes }));
    await engine;
    // The pace is set as the model loads, and one model is all it holds.
    loaded?.model.free();
    loaded = undefined;
    const model = await Model.load(
      await read("model.gguf"),
      await read("tokenizer.json"),
      await read("config.json"),
      "q8",
      "en",
      "default",
      pace === 0 ? undefined : [`duration_delta=${pace}`],
      "cpu",
    );
    loaded = { model, pace, voices: new Map() };
    return loaded;
  };

  let stopped: number | undefined;
  const speak = async (id: number, request: SpeechRequest) => {
    const { model, voices } = await modelAt(request.pace);
    let voice = voices.get(request.voice);
    if (voice === undefined) {
      voice = model.add_voice(
        await read(path.join("voices", `${request.voice}.safetensors`)),
      );
      await model.flush();
      voices.set(request.voice, voice);
    }
    model.start_generation(
      voice,
      request.text,
      request.temperature,
      BigInt(request.seed),
    );
    while (model.next_chunk() !== undefined) {
      for (;;) {
        // Its type is `any`: a frame of samples, or nothing once the chunk ends.
        const frame = (await model.generation_step()) as
          | Float32Array
          | undefined;
        if (!frame) {
          break;
        }
        const samples = toInt16(frame);
        port.postMessage({ id, samples } satisfies SpeechWorkerAnswer, [
          samples.buffer,
        ]);
        // A step resolves without leaving this turn, so a stop is only heard
        // where the loop makes room for it.
        await nextTurn();
        if (stopped === id) {
          model.stop_generation();
          return;
        }
      }
    }
  };

  let last = Promise.resolve();
  port.on("message", (job: SpeechWorkerJob) => {
    if ("stop" in job) {
      stopped = job.stop;
      return;
    }
    const { id, request } = job;
    last = last
      .then(() => speak(id, request))
      .then(
        () => {
          port.postMessage({ done: true, id } satisfies SpeechWorkerAnswer);
        },
        (error: unknown) => {
          port.postMessage({
            failed: error instanceof Error ? error.message : String(error),
            id,
          } satisfies SpeechWorkerAnswer);
        },
      );
  });
}
