// Puts a fixture's skill and its viewer into a workspace, at `Skills/<id>/`,
// and generated sample files into a folder beside it: `Pixel art/` for
// Pixquare, `Photoshop files/` for Photoshop. `--viewer` picks the fixture
// (Pixquare unless named). `--samples-from <folder>` copies that viewer's
// files in that folder there too (copies only: the folder is read, never
// written).
//
//   node fixtures/viewers/install.mjs <workspace folder> [--viewer pixquare|photoshop] [--samples-from <folder>]
//
// The viewer is on as soon as it is there, as long as the Developer flag
// Viewers is.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

// `sample` is the generated file copied into the viewer's folder as the
// one its manifest's `sample` names, for its page's Open Sample.
const FIXTURES = {
  photoshop: {
    folder: "Photoshop files",
    extensions: [".psd", ".psb"],
    sample: ["Sunset poster.psd", "sample.psd"],
  },
  pixquare: {
    folder: "Pixel art",
    extensions: [".px"],
    sample: ["Lantern.px", "sample.px"],
  },
};

const here = path.dirname(fileURLToPath(import.meta.url));
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    "samples-from": { type: "string" },
    viewer: { default: "pixquare", type: "string" },
  },
});
const [workspace] = positionals;
if (!workspace || !fs.existsSync(path.join(workspace, ".instrument"))) {
  throw new Error(
    "Name a workspace folder (one with an .instrument folder in it)",
  );
}
const id = values.viewer;
const fixture = FIXTURES[id];
if (!fixture) {
  throw new Error(`--viewer is one of ${Object.keys(FIXTURES).join(", ")}`);
}

const skill = path.join(workspace, "Skills", id);
fs.mkdirSync(skill, { recursive: true });
fs.cpSync(path.join(here, id, "SKILL.md"), path.join(skill, "SKILL.md"));
fs.cpSync(path.join(here, id, "viewer"), path.join(skill, "viewer"), {
  recursive: true,
});

const samples = path.join(workspace, fixture.folder);
execFileSync(
  process.execPath,
  [path.join(here, id, "make-samples.mjs"), samples],
  { stdio: "inherit" },
);
const [made, sampleName] = fixture.sample;
fs.copyFileSync(
  path.join(samples, made),
  path.join(skill, "viewer", sampleName),
);
const from = values["samples-from"];
if (from) {
  for (const name of fs.readdirSync(from)) {
    if (fixture.extensions.includes(path.extname(name).toLowerCase())) {
      fs.copyFileSync(path.join(from, name), path.join(samples, name));
    }
  }
}
console.log(`Installed ${skill} and samples in ${samples}`);
