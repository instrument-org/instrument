import { describe, expect, it, vi } from "vitest";

import { SAMPLE_RATE } from "./speech-level";
import { type SpeechModel, Take } from "./take";

const WORD_SAMPLES = SAMPLE_RATE / 5;

/** A recording with word `n` said at `starts[n]` seconds, as a sound whose loudness is its number. */
function recording(seconds: number, starts: number[]): Float32Array {
  const audio = new Float32Array(seconds * SAMPLE_RATE);
  for (const [word, start] of starts.entries()) {
    for (let at = 0; at < WORD_SAMPLES; at += 1) {
      const level = 0.1 + word / 1000;
      audio[Math.round(start * SAMPLE_RATE) + at] = at % 2 ? level : -level;
    }
  }
  return audio;
}

/** Reads such a recording back, as the words "w0 w1 …". */
function wordsIn(samples: Float32Array) {
  const words = [];
  for (let at = 0; at < samples.length; at += 1) {
    const level = Math.abs(samples[at] ?? 0);
    if (level > 0.05) {
      words.push({ start: at, text: `w${Math.round((level - 0.1) * 1000)}` });
      while (Math.abs(samples[at + 1] ?? 0) === level) {
        at += 1;
      }
    }
  }
  return words;
}

function fakeModel(read: SpeechModel["read"] = async (s) => wordsIn(s)) {
  const fed: Float32Array[] = [];
  let isStreaming = false;
  return {
    fed,
    model: {
      openStream: async () => {
        const heard: string[] = [];
        isStreaming = true;
        return {
          close: () => {
            isStreaming = false;
          },
          feed: async (samples: Float32Array) => {
            fed.push(samples);
            // A word is longer than one feed.
            for (const { text } of wordsIn(samples)) {
              if (heard.at(-1) !== `~${text}`) {
                heard.push(`~${text}`);
              }
            }
          },
          words: () => ({ interim: "", settled: heard.join(" ") }),
        };
      },
      read: vi.fn(async (samples: Float32Array, language?: string) => {
        // The library refuses to.
        if (isStreaming) {
          throw new Error("a stream is active on this model");
        }
        return read(samples, language);
      }),
      speechIn: async (samples: Float32Array) => {
        // So does the detector.
        if (samples.length === 0) {
          throw new Error("PCM is empty");
        }
        return wordsIn(samples).map(({ start }) => ({
          end: start + WORD_SAMPLES,
          start,
        }));
      },
      timesWords: true,
    },
  };
}

async function say(take: Take, audio: Float32Array): Promise<void> {
  for (let at = 0; at < audio.length; at += 1600) {
    await take.hear(audio.subarray(at, at + 1600));
    while (take.hasPieceToRead) {
      await take.readPiece();
    }
  }
}

/** One word every 0.7 s, which no cut falls neatly between. */
const steady = (seconds: number) =>
  Array.from({ length: Math.floor(seconds / 0.7) - 1 }, (_, n) => n * 0.7);

const numbered = (starts: number[]) =>
  starts.map((_, word) => `w${word}`).join(" ");

describe("Take", () => {
  it("gives every word of a long recording once, with only its end left to read at Stop", async () => {
    const { model } = fakeModel();
    const take = await Take.start(model, { live: false });
    const starts = steady(120);
    await say(take, recording(120, starts));
    model.read.mockClear();
    expect(await take.finish()).toBe(numbered(starts));
    expect(model.read).toHaveBeenCalledOnce();
    expect(model.read.mock.calls[0]?.[0].length).toBeLessThan(25 * SAMPLE_RATE);
  });

  // The real model gave nothing at all for 29 s of clear speech, and gave
  // every word once the same stretch was cut in two.
  it("reads a stretch again in halves when no words came from it", async () => {
    const { model } = fakeModel(async (samples) =>
      samples.length > 8 * SAMPLE_RATE ? [] : wordsIn(samples),
    );
    const take = await Take.start(model, { live: false });
    const starts = steady(12);
    await say(take, recording(12, starts));
    expect(await take.finish()).toBe(numbered(starts));
  });

  // The real European model gives nothing for most readings that open in the
  // middle of a word, and for some that open right on one.
  it("begins every reading in a quiet moment before a whole word", async () => {
    const { model } = fakeModel();
    const take = await Take.start(model, { live: false });
    const starts = Array.from({ length: 149 }, (_, n) => n * 0.4);
    await say(take, recording(60, starts));
    expect(await take.finish()).toBe(numbered(starts));
    for (const [samples] of model.read.mock.calls) {
      const first = wordsIn(samples)[0]?.start ?? 0;
      expect(first).toBeGreaterThan(SAMPLE_RATE / 5);
      const level = samples[first];
      expect(samples[first + WORD_SAMPLES - 2]).toBe(level);
    }
  });

  it("reads a skipped stretch again when its only pause is its end", async () => {
    let readings = 0;
    const { model } = fakeModel(async (samples) =>
      (readings += 1) === 1 ? [] : wordsIn(samples),
    );
    const take = await Take.start(model, { live: false });
    const starts = Array.from({ length: 13 }, (_, n) => n * 0.2);
    await take.hear(recording(3.2, starts));
    expect(await take.finish()).toBe(numbered(starts));
  });

  it("gives up on speech the model has no words for", async () => {
    const { model } = fakeModel(async () => []);
    model.speechIn = async (samples) => [{ end: samples.length, start: 0 }];
    const take = await Take.start(model, { live: false });
    await take.hear(recording(9, steady(9)));
    expect(await take.finish()).toBe("");
    expect(model.read.mock.calls.length).toBeLessThan(10);
  });

  it("tells of every reading, and reads no further once given up", async () => {
    const { model } = fakeModel();
    const giveUp = new AbortController();
    let readings = 0;
    const take = await Take.start(model, {
      live: false,
      onRead: () => {
        readings += 1;
        if (readings === 3) {
          giveUp.abort();
        }
      },
      signal: giveUp.signal,
    });
    await take.hear(recording(120, steady(120)));
    await expect(take.finish()).rejects.toThrow();
    expect(readings).toBe(3);
    expect(model.read).toHaveBeenCalledTimes(3);
  });

  it("does not read a silent pause again", async () => {
    const { model } = fakeModel();
    const take = await Take.start(model, { live: false });
    await say(take, recording(12, [0.5, 11]));
    expect(await take.finish()).toBe("w0 w1");
    expect(model.read).toHaveBeenCalledOnce();
  });

  it("puts each piece it reads in place of the live words", async () => {
    const { model } = fakeModel();
    const take = await Take.start(model, { live: true });
    const starts = steady(16);
    await say(take, recording(16, starts));
    const shown = take.words()?.settled ?? "";
    expect(shown).toMatch(/^w0 w1 /);
    expect(shown).toMatch(/ ~w\d+$/);
    expect(shown.replaceAll("~", "")).toBe(numbered(starts));
    expect(await take.finish()).toBe(numbered(starts));
  });

  it("cuts the middle of a long pause from what the live words hear", async () => {
    const { fed, model } = fakeModel();
    const take = await Take.start(model, { live: true });
    await say(take, recording(22, [0.5, 21]));
    const heard = fed.reduce((sum, samples) => sum + samples.length, 0);
    expect(heard).toBeLessThan(8 * SAMPLE_RATE);
    expect(fed.flatMap((samples) => wordsIn(samples)).length).toBeGreaterThan(
      1,
    );
  });

  describe("with a model that doesn't time its words", () => {
    const untimed = () => {
      const { model } = fakeModel(async (samples) => [
        {
          start: 0,
          text: wordsIn(samples)
            .map(({ text }) => text)
            .join(" "),
        },
      ]);
      return { ...model, timesWords: false };
    };

    it("gives every word of a long recording once, from pieces that only meet", async () => {
      const model = untimed();
      const take = await Take.start(model, { language: "ja", live: false });
      const starts = steady(120);
      await say(take, recording(120, starts));
      expect(await take.finish()).toBe(numbered(starts));
      expect(model.read.mock.calls.every(([, code]) => code === "ja")).toBe(
        true,
      );
      // The most Whisper hears at once.
      for (const [samples] of model.read.mock.calls) {
        expect(samples.length).toBeLessThan(30 * SAMPLE_RATE);
      }
    });

    // Whisper drops a whole sentence on one side of a long pause.
    it("reads what is said after a long pause on its own", async () => {
      const model = untimed();
      const take = await Take.start(model, { live: false });
      const starts = [...steady(7), ...steady(7).map((at) => at + 9)];
      await say(take, recording(17, starts));
      expect(await take.finish()).toBe(numbered(starts));
      expect(model.read).toHaveBeenCalledTimes(2);
    });

    it("reads the speech without the noise around it", async () => {
      const model = untimed();
      const take = await Take.start(model, { live: false });
      const audio = recording(12, [5, 6]);
      // A sound at the start that isn't speech.
      for (let at = 0; at < SAMPLE_RATE; at += 1) {
        audio[at] = at % 2 ? 0.04 : -0.04;
      }
      await say(take, audio);
      expect(await take.finish()).toBe("w0 w1");
      expect(model.read.mock.calls[0]?.[0].length).toBeLessThan(
        4 * SAMPLE_RATE,
      );
    });
  });
});
