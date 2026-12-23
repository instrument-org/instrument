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
      read: vi.fn(async (samples: Float32Array) => {
        // The library refuses to.
        if (isStreaming) {
          throw new Error("a stream is active on this model");
        }
        return read(samples);
      }),
      speechIn: async (samples: Float32Array) =>
        wordsIn(samples).length * WORD_SAMPLES,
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

  it("gives up on speech the model has no words for", async () => {
    const { model } = fakeModel(async () => []);
    model.speechIn = async (samples) => samples.length;
    const take = await Take.start(model, { live: false });
    await take.hear(recording(9, steady(9)));
    expect(await take.finish()).toBe("");
    expect(model.read.mock.calls.length).toBeLessThan(10);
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
});
