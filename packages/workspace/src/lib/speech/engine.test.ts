import { SPEECH_SAMPLE_RATE } from "@instrument-org/shared/speech";
import { afterEach, describe, expect, it } from "vitest";

import { createSpeechEngine, type SpeechRequest } from "./engine";
import { speechModelDir } from "./files";

const request: SpeechRequest = {
  pace: 0,
  seed: 1,
  temperature: 0.3,
  text: "The museum opens at ten.",
  voice: "harper",
};

const engine = createSpeechEngine({
  // The checkout's own copy, so nothing is read from the folder named here.
  modelDir: speechModelDir("/"),
  workerPath: undefined,
});
afterEach(() => {
  engine.close();
});

async function secondsOf(asked: SpeechRequest) {
  let samples = 0;
  let loudest = 0;
  for await (const part of engine.speak(asked)) {
    samples += part.length;
    loudest = Math.max(loudest, ...part);
  }
  return { loudest, seconds: samples / SPEECH_SAMPLE_RATE };
}

// Loads the model itself, since what it guards is that this engine version,
// these weights and these voices still work together.
describe("createSpeechEngine", { timeout: 60_000 }, () => {
  it("makes a sentence at the pace asked for", async () => {
    const usual = await secondsOf(request);
    expect(usual.seconds).toBeGreaterThan(0.8);
    expect(usual.seconds).toBeLessThan(4);
    expect(usual.loudest).toBeGreaterThan(1000);

    const slow = await secondsOf({ ...request, pace: 0.5 });
    expect(slow.seconds).toBeGreaterThan(usual.seconds);
  });

  it("makes the next request after one left early, and after a voice it lacks", async () => {
    for await (const part of engine.speak({
      ...request,
      text: "One. ".repeat(200),
    })) {
      expect(part.length).toBeGreaterThan(0);
      break;
    }
    await expect(
      secondsOf({ ...request, voice: "nobody" as SpeechRequest["voice"] }),
    ).rejects.toThrow(/nobody/);
    expect((await secondsOf(request)).seconds).toBeGreaterThan(0.8);
  });
});
