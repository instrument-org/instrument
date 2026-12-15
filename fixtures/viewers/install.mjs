// Puts the Pixquare skill and its viewer into a workspace, at
// `Skills/pixquare/`, and generated sample files into `Pixel art/` beside it.
// `--samples-from <folder>` copies the .px files in that folder there too
// (copies only: the folder is read, never written).
//
//   node fixtures/viewers/install.mjs <workspace folder> [--samples-from <folder>]
//
// The viewer is off until the person turns it on in the app.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [workspace, flag, samplesFrom] = process.argv.slice(2);
if (!workspace || !fs.existsSync(path.join(workspace, ".instrument"))) {
  throw new Error(
    "Name a workspace folder (one with an .instrument folder in it)",
  );
}

const skill = path.join(workspace, "Skills", "pixquare");
fs.mkdirSync(skill, { recursive: true });
fs.cpSync(
  path.join(here, "pixquare", "SKILL.md"),
  path.join(skill, "SKILL.md"),
);
fs.cpSync(path.join(here, "pixquare", "viewer"), path.join(skill, "viewer"), {
  recursive: true,
});

const art = path.join(workspace, "Pixel art");
execFileSync(
  process.execPath,
  [path.join(here, "pixquare", "make-samples.mjs"), art],
  { stdio: "inherit" },
);
if (flag === "--samples-from" && samplesFrom) {
  for (const name of fs.readdirSync(samplesFrom)) {
    if (name.endsWith(".px")) {
      fs.copyFileSync(path.join(samplesFrom, name), path.join(art, name));
    }
  }
}
console.log(`Installed ${skill} and samples in ${art}`);
