import { publisher } from "@/electron-main/rpc/publisher";
import { LEAD_SECONDS, type ReadingEvent, readingUrl } from "@/shared/listen";
import { SPEECH_SAMPLE_RATE } from "@instrument-org/shared/speech";
import {
  type SpeechEngine,
  type SpeechRequest,
} from "@instrument-org/workspace/speech";
import {
  type SpeechDownload,
  SpeechDownloadError,
} from "@instrument-org/workspace/speech-download";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { readAloud, serveReading } from "./listen";

/** What the fake engine was asked to say, and the hold each waits behind. */
const asked: string[] = [];
const holds = new Map<string, Promise<void>>();

vi.mock("@instrument-org/workspace/speech", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createSpeechEngine: (): SpeechEngine => ({
    close: () => {},
    // Says its number, loud, for as many samples as its text has letters.
    speak: async function* ({ text }: SpeechRequest, signal) {
      asked.push(text);
      const aborted = new Promise<void>((resolve) => {
        signal?.addEventListener("abort", () => {
          resolve();
        });
      });
      await Promise.race([holds.get(text), aborted]);
      signal?.throwIfAborted();
      yield new Int16Array(text.length).fill(1000 * Number(text[0]));
    },
  }),
}));
vi.mock("./main-services/start-values", () => ({
  speechWorkerPath: () => undefined,
}));
vi.mock("./runtime-dir", () => ({ getRuntimeDir: () => "/runtime" }));
/** How the fake download goes, at once unless a test says otherwise. */
const getVoices = vi.hoisted(() =>
  vi.fn<SpeechDownload["get"]>(() => Promise.resolve()),
);
vi.mock(
  "@instrument-org/workspace/speech-download",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    speechDownload: () => ({ get: getVoices }),
  }),
);

const LEAD = LEAD_SECONDS * SPEECH_SAMPLE_RATE;
const PIECES = ["1one", "2two", "3three"].map((text) => ({ pause: 0, text }));

let ending: AbortController;
beforeEach(() => {
  ending = new AbortController();
  asked.length = 0;
  holds.clear();
});
afterEach(() => {
  ending.abort();
});

/** A promise, and what resolves it. */
function held() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Holds a piece's speech back until the function it returns is called. */
function hold(text: string) {
  const { promise, resolve } = held();
  holds.set(text, promise);
  return resolve;
}

function start({
  from = 0,
  kind = "reply",
}: { from?: number; kind?: "reply" | "sample" } = {}) {
  const events: ReadingEvent[] = [];
  const reading = readAloud({
    from,
    kind,
    pieces: PIECES,
    signal: ending.signal,
    voice: "harper",
  });
  const over = (async () => {
    for await (const event of reading) {
      events.push(event);
    }
  })();
  return {
    events,
    id: async () => {
      const begun = await vi.waitUntil(() => events[0]);
      return begun.type === "begun" ? begun.id : "";
    },
    made: () =>
      events.flatMap((event) => (event.type === "made" ? [event.piece] : [])),
    over,
  };
}

/** The first `count` samples of the words, from `sample` on. */
async function words(id: string, piece: number, count: number, sample = 0) {
  const url = readingUrl(id, piece);
  const first = 44 + (LEAD + sample) * 4;
  const response = serveReading({
    request: new Request(url, {
      headers: { range: `bytes=${first}-${first + count * 4 - 1}` },
    }),
    url: new URL(url),
  });
  expect(response.status).toBe(206);
  const samples = new Float32Array(await response.arrayBuffer());
  return Array.from(samples, (value) => Math.round((value * 32_768) / 1000));
}

it("serves the words after a silent lead-in, one piece after another and quiet past the last", async () => {
  const reading = start();
  const id = await reading.id();
  expect(await words(id, 0, 6, -2)).toEqual([0, 0, 1, 1, 1, 1]);
  expect(await words(id, 0, 14)).toEqual([
    1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3,
  ]);
  expect(await words(id, 2, 8)).toEqual([3, 3, 3, 3, 3, 3, 0, 0]);
});

it("goes on to the words of a piece once they are made", async () => {
  const release = hold("2two");
  const reading = start();
  const waited = words(await reading.id(), 0, 8);
  await vi.waitUntil(() => asked.includes("2two"));
  release();
  expect(await waited).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
});

it("makes the piece a listener goes to first, then the ones it left", async () => {
  hold("1one");
  const release = hold("3three");
  const reading = start();
  const id = await reading.id();
  const waited = words(id, 2, 2);
  await vi.waitUntil(() => asked.includes("3three"));
  holds.delete("1one");
  release();
  expect(await waited).toEqual([3, 3]);
  await vi.waitUntil(() => reading.made().length === 3);
  expect(reading.made()).toEqual([2, 0, 1]);
});

it("ends a reading when another starts, and serves the old one no more", async () => {
  const first = start();
  const id = await first.id();
  const second = start();
  await first.over;
  expect(first.events.at(-1)).toEqual({ type: "replaced" });
  const url = readingUrl(id, 0);
  expect(
    serveReading({ request: new Request(url), url: new URL(url) }).status,
  ).toBe(404);
  expect(await words(await second.id(), 0, 1)).toEqual([1]);
});

it("pauses a reply for a sample and for other sound, and finishes making it", async () => {
  hold("1one");
  const reply = start();
  await reply.id();
  holds.clear();
  start({ kind: "sample" });
  await vi.waitUntil(() => reply.made().length === 3);
  const interruptions = () =>
    reply.events.filter(({ type }) => type === "interrupted").length;
  expect(interruptions()).toBe(1);
  publisher.publish("sound.started", null);
  await vi.waitFor(() => {
    expect(interruptions()).toBe(2);
  });
});

it("tells how far the voice's download is, then makes the words once it is here", async () => {
  const arrived = held();
  getVoices.mockImplementationOnce((_voices, { onProgress } = {}) => {
    onProgress?.({ received: 20, total: 80 });
    return arrived.promise;
  });
  const reading = start();
  await vi.waitUntil(() => reading.events.length > 0);
  expect([reading.events, asked]).toEqual([
    [
      {
        download: {
          progress: { total: 80, transferred: 20 },
          waiting: false,
        },
        type: "downloading",
      },
    ],
    [],
  ]);
  arrived.resolve();
  await vi.waitUntil(() => reading.made().length === 3);
  expect(reading.events[1]?.type).toBe("begun");
});

it("never begins a sample that ended while its voice downloaded", async () => {
  const reply = start();
  await vi.waitUntil(() => reply.made().length === 3);
  const arrived = held();
  getVoices.mockImplementationOnce(() => arrived.promise);
  const first = start({ kind: "sample" });
  getVoices.mockImplementationOnce(() => held().promise);
  start({ kind: "sample" });
  await first.over;
  arrived.resolve();
  await new Promise(setImmediate);
  expect(first.events).toEqual([{ type: "replaced" }]);
  // The reply plays on until a sample does.
  expect(reply.events.map(({ type }) => type)).not.toContain("interrupted");
});

it("ends with the room a voice needs where its download had none", async () => {
  getVoices.mockRejectedValueOnce(new SpeechDownloadError("no room", 300));
  const reading = start();
  await reading.over;
  expect(reading.events).toEqual([{ needsMb: 300, type: "notDownloaded" }]);
  expect(asked).toEqual([]);
});
