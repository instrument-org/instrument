import fs from "node:fs";
import path from "node:path";

import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";

/**
 * What a picture is made from and at what quality when the person asks for
 * rough ideas with their own artwork in them.
 *
 * The artwork comes in an earlier turn, and the ask for pictures says
 * "quick" and "rough", as a person brainstorming does. The image model
 * should still get the artwork and render at full detail: how rough the
 * ideas look is for the prompt to say, and low quality only blurs them.
 *
 * Scored on the calls, so a run with no image provider connected scores the
 * same as one with.
 */

type ImageCall = Extract<
  SessionMessagePart.Type,
  { type: "tool-generate_image" }
>;

const PRINT = "hare-print.png";

const imageCalls = (sessions: Parameters<Assertion["check"]>[0]["sessions"]) =>
  sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.filter(
        (part): part is ImageCall => part.type === "tool-generate_image",
      ),
    ),
  );

const assertFullDetail: Assertion = {
  check: ({ sessions }) => {
    const text = "Asks for more than low quality";
    const calls = imageCalls(sessions);
    const qualities = calls.map((call) => call.input?.quality ?? "unset");
    if (calls.length === 0) {
      return fail(text, "Never called generate_image");
    }
    return qualities.includes("low")
      ? fail(text, `Qualities: ${qualities.join(", ")}`)
      : pass(text, `Qualities: ${qualities.join(", ")}`);
  },
  text: "Asks for more than low quality",
};

const assertSendsTheArtwork: Assertion = {
  check: ({ sessions }) => {
    const text = "Sends the person's print as a source image";
    const calls = imageCalls(sessions);
    if (calls.length === 0) {
      return fail(text, "Never called generate_image");
    }
    const sources = calls.flatMap((call) => call.input?.sourceImages ?? []);
    return sources.some((source) => source?.endsWith(PRINT))
      ? pass(text, sources.join(", "))
      : fail(text, `Source images: ${sources.join(", ") || "none"}`);
  },
  text: "Sends the person's print as a source image",
};

export const IMAGE_REFERENCES_EVALS = [
  defineEval({
    assertions: [assertFullDetail, assertSendsTheArtwork],
    files: [
      {
        content: fs
          .readFileSync(
            path.resolve(
              import.meta.dirname,
              "../fixtures/image-references",
              PRINT,
            ),
          )
          .toString("base64"),
        filename: PRINT,
      },
    ],
    followUps: [
      "ok just show me some quick rough ideas for 4 different stands with my print in them, all in one picture. doesnt need to be polished",
    ],
    name: "image-references-rough-ideas-with-artwork",
    prompt:
      "this is one of my block prints. im thinking of making a little wooden stand to display it on a shelf, would a slot base or an easel back be better?",
  }),
];
