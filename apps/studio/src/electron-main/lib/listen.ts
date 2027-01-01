import { publisher } from "@/electron-main/rpc/publisher";
import {
  LEAD_SECONDS,
  type ReadingEvent,
  type ReadingKind,
  type VoiceDownload,
} from "@/shared/listen";
import {
  SPEECH_SAMPLE_RATE,
  type SpeechPiece,
  type SpeechVoiceId,
} from "@instrument-org/shared/speech";
import {
  createSpeechEngine,
  DEFAULT_SPEECH_SEED,
  DEFAULT_SPEECH_TEMPERATURE,
  speakPiece,
  type SpeechEngine,
} from "@instrument-org/workspace/speech";
import {
  speechDownload,
  SpeechDownloadError,
} from "@instrument-org/workspace/speech-download";
import { speechModelDir } from "@instrument-org/workspace/speech-files";
import { randomUUID } from "node:crypto";

import { createDownloadRate } from "./download-rate";
import { createScopedLogger } from "./electron-logger";
import { speechWorkerPath } from "./main-services/start-values";
import { getRuntimeDir } from "./runtime-dir";

const log = createScopedLogger("listen");

const BYTES_PER_SAMPLE = Float32Array.BYTES_PER_ELEMENT;
const HEADER_BYTES = 44;
/** The most sent to the player at once. */
const PART_SAMPLES = 16_384;
/** Longer than any voice takes over one character, for a length to name before the real one is known. */
const MOST_SECONDS_PER_CHARACTER = 0.25;
const MOST_SECONDS_PER_PIECE = 5;

interface Piece extends SpeechPiece {
  isMade: boolean;
  parts: Int16Array[];
  samples: number;
}

/**
 * One reply being read aloud: its pieces' speech, made in order from where
 * the person is listening and kept until the reading ends, so going back
 * costs nothing.
 */
class Reading {
  readonly id = randomUUID();
  readonly #ending = new AbortController();
  readonly #engine: SpeechEngine;
  readonly #pieces: Piece[];
  readonly #tell: (event: ReadingEvent) => void;
  readonly #voice: SpeechVoiceId;
  /** What waits for more speech, each called once when there is some. */
  #waiting = new Set<() => void>();
  #making: { controller: AbortController; index: number } | undefined;
  #next: number;
  /** The player's newest request, the one whose wait says what to make next. */
  #latest: AbortSignal | undefined;

  constructor({
    engine,
    from,
    pieces,
    tell,
    voice,
  }: {
    engine: SpeechEngine;
    from: number;
    pieces: SpeechPiece[];
    tell: (event: ReadingEvent) => void;
    voice: SpeechVoiceId;
  }) {
    this.#engine = engine;
    this.#next = from;
    this.#pieces = pieces.map((piece) => ({
      ...piece,
      isMade: false,
      parts: [],
      samples: 0,
    }));
    this.#tell = tell;
    this.#voice = voice;
  }

  end() {
    this.#ending.abort();
    this.#making?.controller.abort();
    this.#moreIsMade();
  }

  /** Lets what else waits for the engine go first; the piece being made is made over after it. */
  makeWay() {
    this.#making?.controller.abort();
  }

  /** Makes every piece, from the one asked for on and then those before it. */
  async make() {
    for (;;) {
      const unmade = this.#pieces.flatMap((piece, index) =>
        piece.isMade ? [] : [index],
      );
      const index = unmade.find((at) => at >= this.#next) ?? unmade[0];
      const piece = index === undefined ? undefined : this.#pieces[index];
      if (index === undefined || !piece || this.#ending.signal.aborted) {
        return;
      }
      this.#next = index;
      const controller = new AbortController();
      this.#making = { controller, index };
      try {
        await this.#makePiece(piece, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) {
          throw error;
        }
        // Left for another piece, or for another reading's. Made over later.
        piece.parts = [];
        piece.samples = 0;
        continue;
      }
      piece.isMade = true;
      // Unless a listener went elsewhere as this one finished.
      if (this.#next === index) {
        this.#next = index + 1;
      }
      this.#tell({
        piece: index,
        seconds: piece.samples / SPEECH_SAMPLE_RATE,
        type: "made",
      });
      this.#moreIsMade();
    }
  }

  async #makePiece(piece: Piece, signal: AbortSignal) {
    const how = {
      pace: 0,
      seed: DEFAULT_SPEECH_SEED,
      temperature: DEFAULT_SPEECH_TEMPERATURE,
      voice: this.#voice,
    };
    for await (const part of speakPiece(this.#engine, piece, how, signal)) {
      piece.parts.push(part);
      piece.samples += part.length;
      this.#moreIsMade();
    }
  }

  /** The sound from one piece to the end, waiting on what is not made yet. */
  serve(request: Request, from: number): Response {
    if (!this.#pieces[from]) {
      return new Response(null, { status: 404 });
    }
    const samples = Math.ceil(
      SPEECH_SAMPLE_RATE *
        this.#pieces
          .slice(from)
          .reduce(
            (sum, { text }) =>
              sum +
              MOST_SECONDS_PER_PIECE +
              text.length * MOST_SECONDS_PER_CHARACTER,
            LEAD_SECONDS,
          ),
    );
    const total = HEADER_BYTES + samples * BYTES_PER_SAMPLE;
    const range = /^bytes=(\d+)-(\d*)$/.exec(
      request.headers.get("range") ?? "",
    );
    const start = Number(range?.[1] ?? 0);
    const end = range?.[2] ? Math.min(Number(range[2]) + 1, total) : total;
    if (start >= end) {
      return new Response(null, {
        headers: { "Content-Range": `bytes */${total}` },
        status: 416,
      });
    }
    let at = start;
    const canceled = new AbortController();
    this.#latest = canceled.signal;
    const body = new ReadableStream<Uint8Array<ArrayBuffer>>(
      {
        cancel: () => {
          canceled.abort();
          this.#moreIsMade();
        },
        pull: async (controller) => {
          const part = await this.#bytesAt(from, at, samples, canceled.signal);
          if (!part) {
            controller.error(new Error("The reading ended"));
            return;
          }
          const sent = part.subarray(0, end - at);
          controller.enqueue(sent);
          at += sent.length;
          if (at >= end) {
            controller.close();
          }
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(body, {
      headers: {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "Content-Length": String(end - start),
        "Content-Type": "audio/wav",
        ...(range && { "Content-Range": `bytes ${start}-${end - 1}/${total}` }),
      },
      status: range ? 206 : 200,
    });
  }

  /** Makes `index` next, unless it is being made. */
  #goTo(index: number) {
    if (this.#making?.index === index) {
      return;
    }
    this.#next = index;
    this.#making?.controller.abort();
  }

  /** The bytes of the sound from `at`, at least one, or undefined once nobody is to have them. */
  async #bytesAt(
    from: number,
    at: number,
    samples: number,
    canceled: AbortSignal,
  ) {
    if (at < HEADER_BYTES) {
      return wavHeader(samples).subarray(at);
    }
    // A request can begin inside a sample; the rest of that one is sent first.
    const inside = (at - HEADER_BYTES) % BYTES_PER_SAMPLE;
    const sample = (at - HEADER_BYTES - inside) / BYTES_PER_SAMPLE;
    const lead = LEAD_SECONDS * SPEECH_SAMPLE_RATE;
    if (sample < lead) {
      return silence(Math.min(lead - sample, PART_SAMPLES)).subarray(inside);
    }
    for (;;) {
      if (canceled.aborted || this.#ending.signal.aborted) {
        return undefined;
      }
      const found = this.#speechAt(from, sample - lead);
      if (found === "past the end") {
        return silence(PART_SAMPLES).subarray(inside);
      }
      if (typeof found !== "number") {
        return floatBytes(found).subarray(inside);
      }
      if (canceled === this.#latest) {
        this.#goTo(found);
      }
      await new Promise<void>((resolve) => {
        this.#waiting.add(resolve);
      });
    }
  }

  /** The speech made from `sample` on, counted from the start of piece `from`, or the piece it waits on. */
  #speechAt(from: number, sample: number) {
    let left = sample;
    for (const [index, piece] of this.#pieces.entries()) {
      const { isMade, parts, samples } = piece;
      if (index < from) {
        continue;
      }
      if (left < samples) {
        for (const part of parts) {
          if (left < part.length) {
            return part.subarray(left, left + PART_SAMPLES);
          }
          left -= part.length;
        }
      }
      if (!isMade) {
        return index;
      }
      left -= samples;
    }
    return "past the end" as const;
  }

  #moreIsMade() {
    const waiting = this.#waiting;
    this.#waiting = new Set();
    for (const wake of waiting) {
      wake();
    }
  }
}

function silence(samples: number) {
  return new Uint8Array(samples * BYTES_PER_SAMPLE);
}

function floatBytes(samples: Int16Array) {
  return new Uint8Array(
    Float32Array.from(samples, (sample) => sample / 32_768).buffer,
  );
}

/**
 * The start of a WAV of 32-bit floats: the player needs the same number of
 * bytes of any sound before it plays, and these come at the most a second.
 */
function wavHeader(samples: number) {
  const header = new Uint8Array(HEADER_BYTES);
  const view = new DataView(header.buffer);
  const word = (at: number, letters: string) => {
    header.set(new TextEncoder().encode(letters), at);
  };
  const size = samples * BYTES_PER_SAMPLE;
  word(0, "RIFF");
  view.setUint32(4, HEADER_BYTES - 8 + size, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_SAMPLE_RATE, true);
  view.setUint32(28, SPEECH_SAMPLE_RATE * BYTES_PER_SAMPLE, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, BYTES_PER_SAMPLE * 8, true);
  word(36, "data");
  view.setUint32(40, size, true);
  return header;
}

let engine: SpeechEngine | undefined;
/** The reading there is of each kind: starting another ends it. */
const current = new Map<
  ReadingKind,
  { reading: Reading; tell: (event: ReadingEvent) => void }
>();

/** Waits for the model and a voice, telling how far their download is where there is one. */
async function getVoice(
  voice: SpeechVoiceId,
  tell: (download: VoiceDownload) => void,
  signal: AbortSignal,
) {
  const rate = createDownloadRate();
  let latest = { at: 0, received: -1 };
  await speechDownload(getRuntimeDir()).get([voice], {
    onProgress: ({ received, total }) => {
      const now = Date.now();
      if (received !== latest.received) {
        latest = { at: now, received };
        rate.add(now, received);
      }
      const speed = rate.bytesPerSecond();
      tell({
        progress: { total, transferred: received },
        ...(speed !== undefined && { speed }),
        waiting: now - latest.at > rate.waitAfterMs(),
      });
    },
    signal,
  });
  signal.throwIfAborted();
}

/**
 * Reads `pieces` aloud from one of them on, for as long as the caller
 * listens to what it yields. The sound is had from `serveReading`.
 */
export async function* readAloud({
  from,
  kind,
  pieces,
  signal,
  voice,
}: {
  from: number;
  kind: ReadingKind;
  pieces: SpeechPiece[];
  signal: AbortSignal | undefined;
  voice: SpeechVoiceId;
}): AsyncGenerator<ReadingEvent, void> {
  engine ??= createSpeechEngine({
    modelDir: speechModelDir(getRuntimeDir()),
    workerPath: speechWorkerPath(),
  });
  const events: ReadingEvent[] = [];
  let wake = () => {};
  const tell = (event: ReadingEvent) => {
    events.push(event);
    wake();
  };
  const reading = new Reading({ engine, from, pieces, tell, voice });
  current.get(kind)?.tell({ type: "replaced" });
  const own = { reading, tell };
  current.set(kind, own);
  const leaving = new AbortController();
  const onAbort = () => {
    leaving.abort();
    wake();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  const stopHearing = publisher.subscribe("sound.started", () => {
    tell({ type: "interrupted" });
  });
  const begin = async () => {
    try {
      await getVoice(
        voice,
        (download) => {
          tell({ download, type: "downloading" });
        },
        leaving.signal,
      );
    } catch (error) {
      if (!leaving.signal.aborted) {
        log.warn("Couldn't download the voice", error);
        tell({
          needsMb:
            error instanceof SpeechDownloadError ? error.needsMb : undefined,
          type: "notDownloaded",
        });
      }
      return;
    }
    tell({ id: reading.id, type: "begun" });
    if (kind === "sample") {
      const reply = current.get("reply");
      reply?.tell({ type: "interrupted" });
      reply?.reading.makeWay();
    }
    await reading.make();
  };
  begin().catch((error: unknown) => {
    log.error("Couldn't make a reply's speech", error);
    tell({ type: "failed" });
  });
  try {
    while (!signal?.aborted) {
      const event = events.shift();
      if (event) {
        yield event;
        if (
          event.type === "replaced" ||
          event.type === "failed" ||
          event.type === "notDownloaded"
        ) {
          return;
        }
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    leaving.abort();
    stopHearing();
    reading.end();
    if (current.get(kind) === own) {
      current.delete(kind);
    }
  }
}

/** A reading's sound, at the address `readingUrl` gives. */
export function serveReading({
  request,
  url,
}: {
  request: Request;
  url: URL;
}): Response {
  const [, id, piece] = /^\/([\w-]+)\/(\d+)\.wav$/.exec(url.pathname) ?? [];
  const found = [...current.values()].find(({ reading }) => reading.id === id);
  return request.method === "GET" && found
    ? found.reading.serve(request, Number(piece))
    : new Response(null, { status: 404 });
}
