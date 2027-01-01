// Guards against shipping without the speech model Listen and the agent's
// `speak` run: every file scripts/download-speech.ts vendors is packaged with
// the bytes it was pinned at. The model is data, so nothing here runs it.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { speechFiles } from "./speech-release";

export function verifySpeechDir(dir: string, files = speechFiles()) {
  let size = 0;
  for (const { path: name, sha256 } of files) {
    const file = path.join(dir, name);
    if (!existsSync(file)) {
      throw new Error(
        `Speech file not found at ${file}. Run \`pnpm --filter @instrument-org/studio speech:download\` before packaging.`,
      );
    }
    const bytes = readFileSync(file);
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
      throw new Error(`${file} is not the file it is pinned to.`);
    }
    size += bytes.length;
  }
  return { count: files.length, size };
}
