import {
  type EngineEvent,
  type EngineStart,
} from "@/dictation-engine/protocol";
import { logger } from "@/electron-main/lib/electron-logger";
import { getResourcePath } from "@/electron-main/lib/resource-path";
import { getRuntimeDir } from "@/electron-main/lib/runtime-dir";
import { publisher } from "@/electron-main/rpc/publisher";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { getMachineState } from "@/electron-main/stores/machine/state";
import {
  type DictationHereEvent,
  type DictationModelStatus,
} from "@/shared/dictation";
import { runtimeLayout } from "@instrument-org/workspace/electron";
import { app, utilityProcess } from "electron";
import os from "node:os";
import path from "node:path";

import { ModelDownload } from "./model-download";
import {
  type EngineMemory,
  type EngineProcess,
  SpeechEngine,
} from "./speech-engine";

/**
 * Dictation on this computer: the model's file and the engine that reads with
 * it. Nothing here reaches the network but the download the person asks for,
 * and no recording leaves through it.
 */

let model: ModelDownload | undefined;
let engine: SpeechEngine | undefined;

function getModel(): ModelDownload {
  model ??= new ModelDownload({
    dir: runtimeLayout(getRuntimeDir()).dictation,
    log: (line) => {
      logger.info(line);
    },
    onChange: () => {
      publisher.publish("dictation.model-changed", null);
    },
  });
  return model;
}

function getEngine(): SpeechEngine {
  engine ??= new SpeechEngine({
    connect: forkEngine,
    log: {
      info: (line) => {
        logger.info(line);
      },
      warn: (line) => {
        logger.warn(line);
      },
    },
    memory: { get: readMemory, set: writeMemory },
    modelPath: () => getModel().path,
    usesGraphics: process.platform === "darwin" && process.arch === "arm64",
  });
  return engine;
}

/** What was learned with this build on this processor; another may do better. */
function readMemory(): EngineMemory {
  const kept = getMachineState().get("dictationEngine");
  return kept?.learnedOn === learnedOn() ? kept : {};
}

function writeMemory(memory: EngineMemory): void {
  getMachineState().set("dictationEngine", {
    ...memory,
    learnedOn: learnedOn(),
  });
}

function learnedOn(): string {
  return `${app.getVersion()} ${os.cpus()[0]?.model ?? ""}`;
}

function forkEngine(start: Omit<EngineStart, "detectorPath">): EngineProcess {
  const child = utilityProcess.fork(
    // Built beside the main process's own entry (`electron.vite.config.ts`).
    path.join(app.getAppPath(), "out", "main", "dictation-engine.js"),
    [
      JSON.stringify({
        ...start,
        detectorPath: getResourcePath("silero-vad-v6.2.gguf"),
      } satisfies EngineStart),
    ],
    {
      serviceName: "Instrument Dictation",
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  let isEnded = false;
  child.once("exit", () => {
    isEnded = true;
  });
  return {
    kill: () => {
      child.kill();
    },
    onEnd: (listener) => {
      child.once("exit", (code) => {
        listener(`exit code ${code}`);
      });
    },
    onEvent: (listener) => {
      child.on("message", (event: EngineEvent) => {
        listener(event);
      });
    },
    send: (request) => {
      if (!isEnded) {
        child.postMessage(request);
      }
    },
  };
}

export function dictationModelStatus(): Promise<DictationModelStatus> {
  return getModel().status();
}

let engineRuns: Promise<boolean> | undefined;

/**
 * Whether the engine loads on this computer at all, tried once per run
 * without a model, so nobody is offered a download that can't work: an older
 * Windows can lack the system libraries it needs.
 */
export function engineRunsHere(): Promise<boolean> {
  engineRuns ??= new Promise((resolve) => {
    const probe = forkEngine({ processorOnly: true });
    let loaded = false;
    probe.onEvent((event) => {
      loaded ||= event.type === "ready";
      if (event.type === "unusable") {
        logger.warn(`Dictation can't run here: ${event.message}`);
      }
    });
    probe.onEnd(() => {
      resolve(loaded);
    });
  });
  return engineRuns;
}

/**
 * Starts downloading the model, and settles with whether this computer can
 * run what reads with it: a download nothing here could use is taken back.
 * The engine is tried alongside, so what makes its first load on a computer
 * slow is over before the first recording. Once the model is here, English,
 * the one language it knows, is picked, unless the person changed the
 * language meanwhile.
 */
export async function downloadDictationModel(): Promise<boolean> {
  const preferences = getMachinePreferences();
  const language = preferences.get("dictationLanguage");
  let isTakenBack = false;
  const download = getModel()
    .download()
    .then((isReady) => {
      if (
        isReady &&
        !isTakenBack &&
        preferences.get("dictationLanguage") === language
      ) {
        preferences.set("dictationLanguage", "en");
      }
      return isReady;
    });
  if (await engineRunsHere()) {
    return true;
  }
  isTakenBack = true;
  await getModel().cancel();
  if (await download) {
    await removeDictationModel();
    if (language === undefined) {
      preferences.delete("dictationLanguage");
    }
  }
  return false;
}

export function cancelDictationDownload(): Promise<void> {
  return getModel().cancel();
}

/** Removes the model once the takes under way have their words. */
export async function removeDictationModel(): Promise<void> {
  await getModel().remove(() => getEngine().release());
}

/**
 * Turns one recording into words here, yielding them as they come. Its audio
 * is given to {@link hearHere} and its Stop to {@link finishHere}, by the id
 * `open` gives. `signal` throws the take away.
 */
export async function* dictateHere(
  signal: AbortSignal | undefined,
): AsyncGenerator<DictationHereEvent> {
  const id = crypto.randomUUID();
  const queue: DictationHereEvent[] = [{ id, type: "open" }];
  let wake: (() => void) | undefined;
  getEngine().start(id, (event) => {
    queue.push(event);
    wake?.();
  });
  const abort = () => {
    wake?.();
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    while (!signal?.aborted) {
      const event = queue.shift();
      if (event) {
        yield event;
        if (event.type === "text" || event.type === "failed") {
          return;
        }
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
    }
  } finally {
    signal?.removeEventListener("abort", abort);
    getEngine().cancel(id);
  }
}

/** The next stretch of a take's audio, as 16 kHz mono floats. */
export async function hearHere(id: string, samples: Blob): Promise<void> {
  getEngine().hear(id, new Float32Array(await samples.arrayBuffer()));
}

export function finishHere(id: string): void {
  getEngine().finish(id);
}

/** Lets the engine finish its step and end, before the app does. */
export async function stopDictationEngine(): Promise<void> {
  await engine?.stop();
}
