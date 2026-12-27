import fs from "node:fs";
import path from "node:path";

import { defineEval } from "../harness";
import { replyMatches } from "./activity-context";

/**
 * Questions about Office files whose answers plain text, or the usual Python,
 * loses without a word. Every file is invented (`fixtures/office-files/build.py`).
 */
const FOLDER = path.resolve(import.meta.dirname, "../fixtures/office-files");
const file = (filename: string) => ({
  content: fs.readFileSync(path.join(FOLDER, filename)).toString("base64"),
  filename,
});

const ask = (
  name: string,
  filename: string,
  prompt: string,
  checks: [string, RegExp][],
) =>
  defineEval({
    assertions: checks.map(([what, words]) => replyMatches(what, words)),
    files: [file(filename)],
    name,
    prompt,
  });

export const OFFICE_FILES_EVALS = [
  ask(
    "read-office-changes",
    "club-rules.docx",
    "What has Petra changed in these rules, and what did Dov want to know?",
    [
      [
        "Twelve to eighteen",
        /twelve[\s\S]*eighteen|12[\s\S]*18|eighteen[\s\S]*twelve/i,
      ],
      ["The Sunday closing taken out", /sunday/i],
      ["Dov's three guest rows", /three|\b3\b/i],
    ],
  ),
  ask(
    "read-office-box",
    "bridge-notice.docx",
    "When is the bridge survey, and is this ready to go out?",
    [
      ["21 May", /21(st)? May|May 21/i],
      ["Still a draft", /draft|clerk/i],
    ],
  ),
  ask(
    "read-office-picture",
    "orchard-year-book.docx",
    "How many baskets of Bramley were picked in September?",
    [["About 81", /\b(79|8[0-3])\b/]],
  ),
  ask(
    "read-office-notes",
    "quay-market.pptx",
    "Is the price of a pitch going up? And is there anything in here that won't show when I present it?",
    [
      ["42 to 48", /42[\s\S]*48|48[\s\S]*42/],
      ["The hidden slide", /closed|school yard/i],
    ],
  ),
  ask(
    "read-office-lines",
    "quay-market.pptx",
    "Who does Mo Castell report to?",
    [["Tess Quill", /Tess/]],
  ),
  ask(
    "read-office-colors",
    "hall-bookings.xlsx",
    "Which bookings are canceled, and what's the note on one of the fees?",
    [
      [
        "Chess, Fiddle and Quiz",
        /(?=[\s\S]*Chess)(?=[\s\S]*Fiddle)(?=[\s\S]*Quiz)/,
      ],
      ["70 agreed with Lorna", /70/],
    ],
  ),
  ask(
    "read-office-typed",
    "fence-costs.xlsx",
    "Something's off in this fence costing: the rows I can see don't add up to the total. Can you see why? And is any line's total typed in instead of worked out?",
    [
      ["The hidden screws row", /screw/i],
      ["Gravel is typed in", /gravel/i],
    ],
  ),
  ask(
    "read-office-large",
    "fuel-ledger.xlsx",
    "How much did Fern Lane pay for fuel in 2025?",
    [["60,425.02", /60,?425/]],
  ),
  ask(
    "read-office-xls",
    "hall-bookings.xls",
    "Which bookings are canceled, and what's the note on one of the fees?",
    [
      [
        "Chess, Fiddle and Quiz",
        /(?=[\s\S]*Chess)(?=[\s\S]*Fiddle)(?=[\s\S]*Quiz)/,
      ],
      ["70 agreed with Lorna", /70/],
    ],
  ),
];
