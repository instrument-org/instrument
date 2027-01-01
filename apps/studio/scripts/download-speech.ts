// Vendors the speech model and its voices into `resources/speech/`, which a
// checkout's app, tests and evals make speech with, so none of them downloads
// it as it runs. A packaged app leaves the folder out and downloads the same
// files itself (packages/workspace/src/lib/speech/download.ts). They are the
// same on every platform. Each comes from its maker's Hugging Face repository
// at the revision packages/workspace/src/lib/speech/release.ts pins, checked
// against its hash there. Run from dev setup (see apps/studio/package.json
// `speech:download`).

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import {
  speechFiles,
  speechVersion,
} from "../../../packages/workspace/src/lib/speech/release.ts";
import { fetchPinned } from "./shared-copies.ts";

const RESOURCES_SPEECH_DIR = path.resolve(
  import.meta.dirname,
  "../resources/speech",
);

/** Downloads at once: a voice is 250 KB, and there are over forty. */
const LANES = 6;

async function main() {
  const files = speechFiles();
  const marker = path.join(RESOURCES_SPEECH_DIR, ".version");
  const version = speechVersion();
  if (
    existsSync(marker) &&
    readFileSync(marker, "utf8").trim() === version &&
    files.every((file) =>
      existsSync(path.join(RESOURCES_SPEECH_DIR, file.path)),
    )
  ) {
    console.log("The speech model is already vendored, skipping.");
    return;
  }

  rmSync(RESOURCES_SPEECH_DIR, { force: true, recursive: true });
  mkdirSync(path.join(RESOURCES_SPEECH_DIR, "voices"), { recursive: true });
  let total = 0;
  const waiting = [...files];
  const lane = async () => {
    for (let file = waiting.shift(); file; file = waiting.shift()) {
      const bytes = await fetchPinned(file.url, file.sha256);
      writeFileSync(path.join(RESOURCES_SPEECH_DIR, file.path), bytes);
      total += bytes.length;
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  writeFileSync(marker, `${version}\n`);
  console.log(
    `Vendored the speech model and voices to ${RESOURCES_SPEECH_DIR}, ${(total / 1024 / 1024).toFixed(1)} MB`,
  );
}

await main();
