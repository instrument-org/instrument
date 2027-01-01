import { describe, expect, it } from "vitest";

import { ReleaseTail } from "./dictation-release-tail";

const FRAME_MS = 20;

/** 20 ms of a tone at `level`. */
const frame = (level: number) =>
  Float32Array.from({ length: 320 }, (_, at) =>
    at % 2 === 0 ? level : -level,
  );

const VOICE = 0.1;
/** About 10 dB over `ROOM`: too loud to be a pause, too soft to be a voice. */
const MURMUR = 0.003;
const ROOM = 0.001;

/** How long a take goes on after Stop, given what is heard before and after. */
function tailMs(
  before: [ms: number, level: number][],
  after: [ms: number, level: number][],
): number {
  const tail = new ReleaseTail();
  for (const [ms, level] of before) {
    for (let at = 0; at < ms; at += FRAME_MS) {
      tail.hear(frame(level));
    }
  }
  tail.begin();
  let heard = 0;
  for (const [ms, level] of after) {
    for (let at = 0; at < ms && !tail.isOver; at += FRAME_MS) {
      tail.hear(frame(level));
      heard += FRAME_MS;
    }
  }
  return heard;
}

describe("ReleaseTail", () => {
  it.each([
    {
      after: [[1000, ROOM]],
      before: [
        [1000, ROOM],
        [1000, VOICE],
        [400, ROOM],
      ],
      ms: 40,
      name: "ends almost at once when the last word was long over",
    },
    {
      after: [[1000, MURMUR]],
      before: [
        [1000, ROOM],
        [1000, VOICE],
        [400, MURMUR],
      ],
      ms: 200,
      name: "waits its usual length when it can't tell a pause from a soft word",
    },
    {
      after: [
        [300, VOICE],
        [1000, ROOM],
      ],
      before: [
        [1000, ROOM],
        [1000, VOICE],
      ],
      ms: 460,
      name: "waits for the word being said, and the gap after it",
    },
    {
      after: [[2000, VOICE]],
      before: [
        [1000, ROOM],
        [1000, VOICE],
      ],
      ms: 600,
      name: "stops waiting for someone who goes on talking",
    },
  ] satisfies {
    after: [number, number][];
    before: [number, number][];
    ms: number;
    name: string;
  }[])("$name", ({ after, before, ms }) => {
    expect(tailMs(before, after)).toBe(ms);
  });
});
