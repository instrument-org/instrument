import {
  type EngineEvent,
  type EngineStart,
} from "@/dictation-engine/protocol";
import { logger } from "@/electron-main/lib/electron-logger";
import { getNetworkStatus } from "@/electron-main/lib/network-status";
import { getResourcePath } from "@/electron-main/lib/resource-path";
import { getRuntimeDir } from "@/electron-main/lib/runtime-dir";
import { hasToken } from "@/electron-main/platform-api/utils";
import { publisher } from "@/electron-main/rpc/publisher";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { getMachineState } from "@/electron-main/stores/machine/state";
import {
  type DictationHereEvent,
  type DictationHereState,
  type DictationLanguage,
  dictationLanguageOf,
  dictationModelFor,
  dictationPlace,
  type DictationPress,
  offeredLanguage,
} from "@/shared/dictation";
import { runtimeLayout } from "@instrument-org/workspace/launch";
import {
  SPEECH_MODEL_IDS,
  type SpeechModelId,
} from "@instrument-org/workspace/speech-model";
import { app, utilityProcess } from "electron";
import os from "node:os";
import path from "node:path";

import { noteDictation } from "./account-offer";
import { killProcess } from "./kill-process";
import {
  ModelDownload,
  pinnedModel,
  removeStrayModels,
} from "./model-download";
import {
  type EngineMemory,
  type EngineProcess,
  SpeechEngine,
} from "./speech-engine";

/**
 * Dictation on this computer: the models' files and the engines that read with
 * them. Nothing here reaches the network but the download the person asks for,
 * and no recording leaves through it.
 */

/** Whether this computer has a graphics chip the engine can use. */
const HAS_CHIP = process.platform === "darwin" && process.arch === "arm64";

const downloads = new Map<SpeechModelId, ModelDownload>();
const engines = new Map<SpeechModelId, SpeechEngine>();

function getDownload(model: SpeechModelId): ModelDownload {
  if (downloads.size === 0) {
    const dir = runtimeLayout(getRuntimeDir()).dictation;
    void removeStrayModels(dir);
    for (const id of SPEECH_MODEL_IDS) {
      downloads.set(
        id,
        new ModelDownload({
          dir,
          log: (line) => {
            logger.info(line);
          },
          model: pinnedModel(id),
          onChange: () => {
            publisher.publish("dictation.model-changed", null);
          },
        }),
      );
    }
  }
  const download = downloads.get(model);
  if (!download) {
    throw new Error(`No speech model ${model}`);
  }
  return download;
}

function getEngine(model: SpeechModelId): SpeechEngine {
  let engine = engines.get(model);
  if (!engine) {
    engine = new SpeechEngine({
      connect: forkEngine,
      log: {
        info: (line) => {
          logger.info(line);
        },
        warn: (line) => {
          logger.warn(line);
        },
      },
      memory: {
        get: () => readMemory(model),
        set: (memory) => {
          writeMemory(model, memory);
        },
      },
      modelPath: () => getDownload(model).path,
      onUnusable: () => {
        void getDownload(model).recheck();
      },
      usesGraphics: HAS_CHIP,
    });
    engines.set(model, engine);
  }
  return engine;
}

/** What was learned with this build on this processor; another may do better. */
function readMemory(model: SpeechModelId): EngineMemory {
  return { chipFailures: chipFailures()[model] };
}

function writeMemory(model: SpeechModelId, memory: EngineMemory): void {
  getMachineState().set("dictationEngine", {
    chipFailures: Object.fromEntries(
      SPEECH_MODEL_IDS.map((id) => [
        id,
        (id === model ? memory : readMemory(id)).chipFailures ?? 0,
      ]),
    ),
    learnedOn: learnedOn(),
  });
}

function chipFailures(): Record<string, number | undefined> {
  const kept = getMachineState().get("dictationEngine");
  return kept?.learnedOn === learnedOn() ? (kept.chipFailures ?? {}) : {};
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
      if (!isEnded) {
        killProcess(child);
      }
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

export async function dictationHereState(): Promise<DictationHereState> {
  const [english, european, hindi, multilingual] = await Promise.all([
    getDownload("english").status(),
    getDownload("european").status(),
    getDownload("hindi").status(),
    getDownload("multilingual").status(),
  ]);
  const kept = new Set(getMachineState().get("dictationModelsKept"));
  const statuses = { english, european, hindi, multilingual };
  return {
    kept: SPEECH_MODEL_IDS.filter(
      (id) => kept.has(id) || statuses[id].kind === "ready",
    ),
    models: {
      ...statuses,
      // Whisper reads 30 seconds however short the recording: 24 seconds of
      // processor time on a fast Mac. A chip that fails later doesn't count:
      // slow is better than sending what stayed here to the account.
      ...(!HAS_CHIP && { multilingual: { kind: "unavailable" } }),
    },
    systemLanguage: dictationLanguageOf(
      app.getPreferredSystemLanguages()[0] ?? app.getLocale(),
    ),
  };
}

function setKept(model: SpeechModelId, isKept: boolean): void {
  const state = getMachineState();
  const others = (state.get("dictationModelsKept") ?? []).filter(
    (id) => id !== model,
  );
  state.set("dictationModelsKept", isKept ? [...others, model] : others);
}

/** What a press of the microphone meets. */
export async function dictationPress(): Promise<DictationPress> {
  const language = getMachinePreferences().get("dictationLanguage");
  const state = await dictationHereState();
  const model = dictationModelFor(offeredLanguage({ language, ...state }));
  const { kind } = state.models[model];
  const prefersAccount = getMachinePreferences().get("dictationUsesAccount");
  const readsHere =
    dictationPlace({ language, models: state.models }) === "here";
  const place = dictationPlace({
    language,
    models: state.models,
    usesAccount:
      prefersAccount && hasToken() && getNetworkStatus() === "online",
  });
  return {
    ...(readsHere && place === "account" && { canReadHere: true }),
    ...(language && { language }),
    ...(kind !== "ready" &&
      kind !== "unavailable" && {
        offer: {
          // One that was here is missed, so its recordings aren't uploaded
          // until the person says so.
          isDue:
            (state.kept.includes(model) && !prefersAccount) ||
            (kind === "absent" &&
              getMachineState().get("dictationOfferAnswered") !== true),
        },
      }),
    place,
  };
}

/** Not now, on the microphone's offer. */
export async function declineDictationOffer(): Promise<void> {
  const language = getMachinePreferences().get("dictationLanguage");
  const state = await dictationHereState();
  getMachineState().set("dictationOfferAnswered", true);
  setKept(dictationModelFor(offeredLanguage({ language, ...state })), false);
  publisher.publish("dictation.model-changed", null);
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
 * Starts downloading a model, and settles with whether this computer can run
 * what reads with it: a download nothing here could use is taken back. Once
 * the model is here it is loaded, since its first load on a Mac compiles for
 * the graphics chip for seconds, which the first recording would wait out. The
 * language it was offered for is picked, unless the person changed the
 * language meanwhile. Asking for it is asking to dictate here, so an earlier
 * pick of the account ends.
 */
export async function downloadDictationModel(
  model: SpeechModelId,
): Promise<boolean> {
  getMachineState().set("dictationOfferAnswered", true);
  const preferences = getMachinePreferences();
  preferences.delete("dictationUsesAccount");
  const language = preferences.get("dictationLanguage");
  const offered = offeredLanguage({
    language,
    ...(await dictationHereState()),
  });
  let isTakenBack = false;
  const download = getDownload(model)
    .download()
    .then((isReady) => {
      if (isReady && !isTakenBack) {
        setKept(model, true);
      }
      if (
        isReady &&
        !isTakenBack &&
        offered !== undefined &&
        dictationModelFor(offered) === model &&
        preferences.get("dictationLanguage") === language
      ) {
        preferences.set("dictationLanguage", offered);
      }
      return isReady;
    });
  if (await engineRunsHere()) {
    void download.then((isReady) => {
      if (isReady) {
        getEngine(model).warm();
      }
    });
    return true;
  }
  isTakenBack = true;
  await getDownload(model).cancel();
  if (await download) {
    await removeDictationModel(model);
    if (language === undefined) {
      preferences.delete("dictationLanguage");
    }
  }
  return false;
}

export function cancelDictationDownload(model: SpeechModelId): Promise<void> {
  return getDownload(model).cancel();
}

/** Removes a model once the takes under way have their words. */
export async function removeDictationModel(
  model: SpeechModelId,
): Promise<void> {
  setKept(model, false);
  await getDownload(model).remove(() => getEngine(model).release());
}

/** The engine with the take of each id. */
const enginesOfTakes = new Map<string, SpeechEngine>();
/** When each take was finished, by its id, while its words are waited for. */
const finishedAt = new Map<string, number>();

/**
 * Turns one recording in `language`, or in whichever it turns out to be, into
 * words here, yielding them as they come. Its audio is given to
 * {@link hearHere} and its Stop to {@link finishHere}, by the id `open`
 * gives. `signal` throws the take away.
 */
export async function* dictateHere(
  language: DictationLanguage | undefined,
  signal: AbortSignal | undefined,
): AsyncGenerator<DictationHereEvent> {
  const id = crypto.randomUUID();
  const queue: DictationHereEvent[] = [{ id, type: "open" }];
  let wake: (() => void) | undefined;
  const engine = getEngine(dictationModelFor(language));
  // One model in memory is enough. Another engine ends once its takes have
  // their words.
  for (const other of engines.values()) {
    if (other !== engine) {
      void other.release();
    }
  }
  enginesOfTakes.set(id, engine);
  engine.start(id, languageHint(language), (event) => {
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
        if (event.type === "text") {
          noteDictation({ waitMs: waitOf(id) });
        } else if (event.type === "failed") {
          noteDictation("failed");
        }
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
    if (finishedAt.has(id)) {
      noteDictation({ isCanceled: true, waitMs: waitOf(id) });
    }
  } finally {
    signal?.removeEventListener("abort", abort);
    engine.cancel(id);
    enginesOfTakes.delete(id);
    finishedAt.delete(id);
  }
}

/** How long a take's words have been waited for. */
function waitOf(id: string): number {
  return performance.now() - (finishedAt.get(id) ?? performance.now());
}

/** The language as a model is told it, without its region; none has the model listen for it. */
function languageHint(
  language: DictationLanguage | undefined,
): string | undefined {
  return language === "multi" ? undefined : language?.split("-")[0];
}

/** The next stretch of a take's audio, as 16 kHz mono floats. */
export async function hearHere(id: string, samples: Blob): Promise<void> {
  enginesOfTakes
    .get(id)
    ?.hear(id, new Float32Array(await samples.arrayBuffer()));
}

export function finishHere(id: string): void {
  finishedAt.set(id, performance.now());
  enginesOfTakes.get(id)?.finish(id);
}

/** Lets each engine finish its step and end, before the app does. */
export async function stopDictationEngine(): Promise<void> {
  await Promise.all([...engines.values()].map((engine) => engine.stop()));
}
