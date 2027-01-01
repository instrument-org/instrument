// The speech engine, a process of its own: a crash in native code ends this
// process and nothing else. The app forks it (`electron-main/dictation/`).
import path from "node:path";
import {
  artifactDir,
  initialize,
  type Session,
  TranscribeModel,
} from "transcribe-cpp";

import type { EngineEvent, EngineRequest, EngineStart } from "./protocol.ts";

import { joinSamples, SAMPLE_RATE } from "./speech-level.ts";
import { type SpeechModel, Take } from "./take.ts";

/**
 * How much the live words hear at a time, and how far ahead they look: the
 * quicker of the model's own settings, with the first words about 1.8 s in.
 */
const STREAM_GEOMETRY = { chunkMs: 560, leftMs: 5600, rightMs: 560 };

/**
 * What counts as talking. Hex's numbers (src/transcription/
 * speech_detector.rs): the detector's own miss a whisper and a short "Ok".
 */
const DETECTION = { minSpeechMs: 160, threshold: 0.4 };

/**
 * Live words this far behind the voice, and no closer a step later, are
 * turned off for the take. Being behind alone is no sign: a model still
 * loading, or a piece being read, leaves a backlog that a computer able to
 * keep up works off.
 */
const FELL_BEHIND_SAMPLES = SAMPLE_RATE;

// `as`: absent when plain Node forks this process, as the measuring script does.
const port = process.parentPort as typeof process.parentPort | undefined;

function send(event: EngineEvent): void {
  if (port) {
    port.postMessage(event);
  } else {
    process.send?.(event);
  }
}

type TakeRequest = Exclude<EngineRequest, { type: "quit" }>;

const inbox: TakeRequest[] = [];
let wake: (() => void) | undefined;
let quitting = false;
/** Ends a long read early on the way out, between two steps of the chip. */
const quit = new AbortController();

/** What gives up each take in hand or waiting, so a cancel cuts in on a long read. */
const givingUp = new Map<string, AbortController>();

function receive(request: EngineRequest): void {
  if (request.type === "quit") {
    quitting = true;
    quit.abort();
  } else {
    if (request.type === "start") {
      givingUp.set(request.take, new AbortController());
    } else if (request.type === "cancel") {
      givingUp.get(request.take)?.abort();
    }
    inbox.push(request);
  }
  wake?.();
}

if (port) {
  port.on("message", ({ data }: { data: EngineRequest }) => {
    receive(data);
  });
} else {
  process.on("message", receive);
  process.on("disconnect", () => {
    receive({ type: "quit" });
  });
}
// Control-C in a terminal reaches this process too. The app handles it, and
// tells the engine to quit once the graphics chip is done: a process ended in
// the middle of a run has been left stuck in macOS's kernel.
for (const signal of ["SIGINT", "SIGHUP", "SIGTERM"] as const) {
  process.on(signal, () => {
    receive({ type: "quit" });
  });
}

/** A take, and how its live words are doing. */
type Heard = {
  /** How much audio was waiting at the last step. */
  behind: number;
  shown?: string;
  take: Take;
};

async function load(
  modelPath: string,
  { detectorPath, processorOnly }: EngineStart,
): Promise<{ device: string; isLive: boolean; model: SpeechModel }> {
  const detector = await TranscribeModel.load(detectorPath, { backend: "cpu" });
  const detection = detector.createVadSession();
  const model = await TranscribeModel.load(modelPath, {
    backend: processorOnly ? "cpu" : "auto",
  });
  // With a graphics chip only the last step runs on the processor. Spread over
  // several threads, that step waits for whichever one a busy computer holds
  // up, now and then for seconds.
  const session = model.backend.toLowerCase().includes("cpu")
    ? {}
    : { nThreads: 1 };
  const reads = model.createSession(session);
  const { maxTimestampKind, supportsStreaming } = model.capabilities;
  const timesWords =
    maxTimestampKind === "word" || maxTimestampKind === "token";
  // Parakeet hears the language for itself, and refuses to be told.
  const takesHint = !timesWords;
  let streams: Session | undefined;
  return {
    device: model.backend,
    // Only a graphics chip keeps up with a voice.
    isLive: supportsStreaming && !model.backend.toLowerCase().includes("cpu"),
    model: {
      openStream: async () => {
        streams ??= model.createSession(session);
        const stream = await streams.stream({
          commitPolicy: "stable_prefix",
          family: { kind: "parakeet_buffered", ...STREAM_GEOMETRY },
        });
        return {
          close: () => {
            stream.reset();
          },
          feed: async (samples) => {
            await stream.feed(samples);
          },
          words: () => {
            const { committed, tentative } = stream.text;
            return { interim: tentative, settled: committed.trimStart() };
          },
        };
      },
      read: async (samples, language) => {
        const reading = await reads.run(samples, {
          ...(takesHint && language !== undefined && { language }),
          signal: quit.signal,
          // Whisper drops whole sentences less often when it times them.
          timestamps: timesWords ? "word" : maxTimestampKind,
        });
        if (!timesWords) {
          const all = reading.text.trim();
          return all ? [{ start: 0, text: all }] : [];
        }
        return reading.words.map(({ t0Ms, text }) => ({
          start: (t0Ms * SAMPLE_RATE) / 1000,
          text,
        }));
      },
      speechIn: async (samples) => {
        const { segments } = await detection.run(samples, DETECTION);
        return segments.map(({ endSample, startSample }) => ({
          end: endSample,
          start: startSample,
        }));
      },
      timesWords,
    },
  };
}

/**
 * In a packaged app the engine finds its libraries inside the asar, which the
 * system can't load from; the same folder is unpacked beside it.
 */
function loadUnpackedLibraries(): void {
  const dir = artifactDir();
  const unpacked = dir.replace(/app\.asar(?=[/\\])/, "app.asar.unpacked");
  if (unpacked !== dir) {
    process.env.TRANSCRIBE_LIBRARY = path.join(
      unpacked,
      process.platform === "win32"
        ? "transcribe.dll"
        : `libtranscribe.${process.platform === "darwin" ? "dylib" : "so"}`,
    );
  }
}

async function run(start: EngineStart): Promise<void> {
  const started = performance.now();
  loadUnpackedLibraries();
  if (start.modelPath === undefined) {
    await initialize();
    send({
      device: "",
      loadMs: Math.round(performance.now() - started),
      type: "ready",
    });
    return;
  }
  const { device, isLive, model } = await load(start.modelPath, start);
  send({
    device,
    loadMs: Math.round(performance.now() - started),
    type: "ready",
  });

  const takes = new Map<string, Heard>();
  const end = (id: string) => {
    takes.get(id)?.take.stopLiveWords();
    takes.delete(id);
    givingUp.delete(id);
  };

  /** One request, with every stretch of audio waiting behind it heard at once. */
  const handle = async (request: TakeRequest) => {
    if (request.type === "start") {
      // The model reads nothing else while it hears a take live, so two takes
      // at once go without.
      const live = request.live && isLive && takes.size === 0;
      for (const other of takes.values()) {
        other.take.stopLiveWords();
      }
      takes.set(request.take, {
        behind: 0,
        take: await Take.start(model, {
          language: request.language,
          live,
          onRead: () => {
            send({ type: "progress" });
          },
          signal: givingUp.get(request.take)?.signal,
        }),
      });
      return;
    }
    const heard = takes.get(request.take);
    if (!heard) {
      return;
    }
    const { take } = heard;
    switch (request.type) {
      case "audio": {
        const stretches = [request.samples];
        for (
          let next = inbox[0];
          next?.type === "audio" && next.take === request.take;
          next = inbox[0]
        ) {
          stretches.push(next.samples);
          inbox.shift();
        }
        const samples = joinSamples(stretches);
        if (
          take.isLive &&
          heard.behind > FELL_BEHIND_SAMPLES &&
          samples.length >= heard.behind
        ) {
          take.stopLiveWords();
        }
        heard.behind = samples.length;
        // Stop is already here, and it reads this audio whole.
        if (inbox[0]?.type === "finish") {
          take.stopLiveWords();
        }
        await take.hear(samples);
        const words = take.words();
        const shown = words && `${words.settled}|${words.interim}`;
        if (words && shown !== heard.shown) {
          heard.shown = shown;
          send({ ...words, take: request.take, type: "words" });
        }
        break;
      }
      case "cancel": {
        end(request.take);
        break;
      }
      case "finish": {
        const stopped = performance.now();
        const text = await take.finish();
        send({
          ms: Math.round(performance.now() - stopped),
          seconds: take.length / SAMPLE_RATE,
          take: request.take,
          text,
          type: "text",
        });
        end(request.take);
        break;
      }
    }
  };

  while (!quitting) {
    const request = inbox.shift();
    const [readId, readable] = request
      ? []
      : ([...takes].find(([, { take }]) => take.hasPieceToRead) ?? []);
    const id = request?.take ?? readId;
    if (id === undefined) {
      send({ type: "idle" });
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
      continue;
    }
    try {
      if (request) {
        await handle(request);
      } else {
        await readable?.take.readPiece();
      }
    } catch (error) {
      end(id);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by a message while the step ran
      if (!quitting) {
        send({ message: messageOf(error), take: id, type: "failed" });
      }
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

try {
  // The app writes this argument (`EngineStart`).
  await run(JSON.parse(process.argv[2] ?? "{}") as EngineStart);
  process.exit(0);
} catch (error) {
  send({ message: messageOf(error), type: "unusable" });
  // The message goes out before the process does. Its end is no crash to
  // report: an older Windows is without what the engine needs.
  setTimeout(() => {
    process.exit(0);
  }, 100);
}
