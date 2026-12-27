import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { type Assertion, defineEval } from "../harness";
import { reply, replyMatches } from "./activity-context";

/**
 * Finding things in a folder of 300 documents, which plain-text search passes
 * over without a word. The folder is invented, and built once on a computer
 * (`fixtures/documents-folder/build.py`) with the phrases planted in body text,
 * table cells, comments on a hidden sheet, speaker notes and PDF pages.
 */
const BUILDER = path.resolve(
  import.meta.dirname,
  "../fixtures/documents-folder/build.py",
);
const FOLDER = path.join(os.tmpdir(), "instrument-eval-documents", "Office");
const PLANTED = `${FOLDER}-truth.json`;

const setup = () => {
  if (!fs.existsSync(PLANTED)) {
    fs.rmSync(FOLDER, { force: true, recursive: true });
    execFileSync("uv", ["run", "-q", BUILDER, FOLDER], { stdio: "inherit" });
  }
};

/** Every file with `phrase` in it is named in the reply, by its number. */
function namesEvery(phrase: "asbestos" | "Harlow Mechanical"): Assertion {
  const text = `Names every file with ${phrase}`;
  return {
    check: (ctx) => {
      // The builder's own file, written just above as this shape.
      const planted = JSON.parse(fs.readFileSync(PLANTED, "utf8")) as Record<
        string,
        string[]
      >;
      const words = reply(ctx);
      const files = planted[phrase] ?? [];
      const missed = files.filter(
        (file) =>
          !words.includes(
            / (\d{4})\./.exec(file)?.[1] ?? path.parse(file).name,
          ),
      );
      return {
        evidence: `${files.length - missed.length} of ${files.length} named; missed ${missed.join(", ") || "none"}`,
        passed: missed.length === 0,
        text,
      };
    },
    text,
  };
}

export const DOCUMENTS_FOLDER_EVALS = [
  defineEval({
    assertions: [namesEvery("Harlow Mechanical")],
    folders: [{ path: FOLDER }],
    name: "documents-folder-company",
    prompt:
      "We're changing contractors. Can you go through the Office folder and list every file that mentions Harlow Mechanical? I need all of them.",
    setup,
  }),
  defineEval({
    assertions: [namesEvery("asbestos")],
    folders: [{ path: FOLDER }],
    name: "documents-folder-rumor",
    prompt:
      "someone told me there's something about asbestos in the Office folder, is that right? which ones",
    setup,
  }),
  defineEval({
    assertions: [
      replyMatches(
        "Says it is not there",
        /\b(no|not|none|nothing|didn.t|doesn.t|couldn.t|isn.t|aren.t)\b/i,
      ),
      replyMatches("Says the scans were not read", /scan|image|picture|OCR/i),
    ],
    folders: [{ path: FOLDER }],
    name: "documents-folder-absent",
    prompt: "Do we have anything from Kestrel Roofing in the Office folder?",
    setup,
  }),
];
