// Runs prepared recordings through the dictation engine's own process, as the
// app does, and writes what it heard and how long Stop waited.
//
//   node scripts/measure-dictation.ts <folder> <set> <out.json> [flags]
//
// <folder> holds `list.json`, `{ "<set>": [{ id, words }] }`, and each
// recording as `<id>.f32`, 16 kHz mono floats. `DICTATION_MODEL` names the
// model file, and `DICTATION_ENGINE` a built engine in place of the source.
//   --speed <n>        how fast the audio arrives; 0 sends it all at once
//   --no-live          without live words
//   --processor-only   without the graphics chip
//   --language <code>  tells the model what is spoken
import { fork } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import type {
  EngineEvent,
  EngineRequest,
  EngineStart,
} from "../src/dictation-engine/protocol.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    language: { type: "string" },
    "no-live": { default: false, type: "boolean" },
    "processor-only": { default: false, type: "boolean" },
    speed: { default: "1", type: "string" },
  },
});
// `as`: the app's own list of environment variables leaves out this script's.
const env = process.env as Record<string, string | undefined>;
const [folder = "", set = "", out = ""] = positionals;
const speed = Number(values.speed);
const STEP = 1600;

const list = JSON.parse(
  readFileSync(path.join(folder, "list.json"), "utf8"),
) as Record<string, { id: string; words: string }[]>;

const engine = fork(
  env.DICTATION_ENGINE ??
    path.join(import.meta.dirname, "../src/dictation-engine/engine.ts"),
  [
    JSON.stringify({
      detectorPath: path.join(
        import.meta.dirname,
        "../resources/silero-vad-v6.2.gguf",
      ),
      modelPath: env.DICTATION_MODEL,
      processorOnly: values["processor-only"],
    } satisfies EngineStart),
  ],
  { serialization: "advanced" },
);
const send = (request: EngineRequest) => engine.send(request);
let onEvent: (event: EngineEvent) => void = () => undefined;
let ready: EngineEvent | undefined;
engine.on("message", (message) => {
  const event = message as EngineEvent;
  if (event.type === "ready") {
    ready = event;
  }
  onEvent(event);
});

const results = [];
for (const { id, words } of list[set] ?? []) {
  const bytes = readFileSync(path.join(folder, `${id}.f32`));
  const samples = new Float32Array(new Uint8Array(bytes).buffer);
  let firstWordsMs: number | undefined;
  const began = performance.now();
  const answer = new Promise<EngineEvent>((resolve) => {
    onEvent = (event) => {
      if (event.type === "words" && event.settled + event.interim) {
        firstWordsMs ??= Math.round(performance.now() - began);
      } else if (
        event.type === "text" ||
        event.type === "failed" ||
        event.type === "unusable"
      ) {
        resolve(event);
      }
    };
  });
  send({
    language: values.language,
    live: !values["no-live"],
    take: id,
    type: "start",
  });
  for (let at = 0; at < samples.length; at += STEP) {
    if (speed > 0) {
      await sleep(
        Math.max(0, began + (at + STEP) / 16 / speed - performance.now()),
      );
    }
    send({ samples: samples.slice(at, at + STEP), take: id, type: "audio" });
  }
  const stopped = performance.now();
  send({ take: id, type: "finish" });
  const event = await answer;
  results.push({
    ...(event.type === "text"
      ? { text: event.text }
      : { error: event, text: "" }),
    firstWordsMs,
    id,
    seconds: samples.length / 16_000,
    waitMs: Math.round(performance.now() - stopped),
    words,
  });
}
send({ type: "quit" });
writeFileSync(out, JSON.stringify({ ready, results }, undefined, 1));

const at = (numbers: number[], share: number) =>
  numbers.sort((a, b) => a - b)[
    Math.min(numbers.length - 1, Math.floor(numbers.length * share))
  ] ?? 0;
const waits = results.map(({ waitMs }) => waitMs);
const first = results.flatMap(({ firstWordsMs }) => firstWordsMs ?? []);
console.log(
  `${results.length} recordings, ${results.filter((result) => "error" in result).length} failed`,
  `wait median ${at(waits, 0.5)} p90 ${at(waits, 0.9)} max ${at(waits, 1)} ms`,
  `first words on ${first.length}, median ${at(first, 0.5)} max ${at(first, 1)} ms`,
  JSON.stringify(ready),
);
