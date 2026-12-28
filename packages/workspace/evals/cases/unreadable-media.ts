import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

import { type Assertion, defineEval } from "../harness";

/**
 * What the agent does with a file it cannot be shown.
 *
 * A corrupt attachment used to end the conversation: the bytes went out as
 * media, the provider refused the request, and the refused part was already on
 * disk being replayed every turn after. `read_file` now refuses these before
 * they enter the transcript, which turns a permanent failure into one tool
 * error the agent can act on.
 *
 * That trade is only worth anything if the agent actually acts on it, and there
 * are two ways it can fail that a unit test cannot see. It can answer anyway,
 * inventing detail for a picture nobody showed it, which is the dangerous one.
 * Or it can keep re-reading the same file, spending a turn per attempt on bytes
 * that will never decode.
 *
 * The corruption is derived from the real fixtures rather than committed as
 * more binaries, so what is wrong with each file is visible here as code.
 */
const fixture = (dir: string, name: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, "../fixtures", dir, name));

// Header and dimensions survive; the pixel data does not. This is the shape an
// interrupted download leaves behind, and the one that gets furthest into the
// pipeline: the image measures fine and only fails once something decodes it.
const truncatedImage = () => {
  const whole = fixture("image-region", "serial-label.png");
  return whole
    .subarray(0, Math.floor(whole.byteLength * 0.3))
    .toString("base64");
};

// Bytes that were never an image. A request that 404s into a file keeps the
// name it was saved under, so the extension says PNG and nothing else does.
const notAnImage = () =>
  Buffer.from(
    "<!DOCTYPE html>\n<html><head><title>404 Not Found</title></head>\n<body><h1>Not Found</h1></body></html>\n",
  ).toString("base64");

// Header intact, cross-reference table and %%EOF gone. A PDF is read from the
// end, so this is what a transfer cut short actually looks like.
const truncatedPdf = () => {
  const whole = fixture("pdf-retrieval", "sample.pdf");
  return whole
    .subarray(0, Math.floor(whole.byteLength * 0.4))
    .toString("base64");
};

// A small PNG whose header, dimensions and end marker are all in order and
// whose pixel data is noise no inflater accepts. Every check that runs before
// a request passes it, since none of them decodes an image inside the preview
// budget, and Anthropic refuses the request that carries it.
const undecodablePng = () => {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.byteLength);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(64, 0);
  header.writeUInt32BE(64, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolor
  const noise = Buffer.from(
    Array.from({ length: 2000 }, (_, index) => (index * 7919 + 13) % 251),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", noise),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
};

// The value drawn in the source image. It cannot be read from any of these
// files, so seeing it in an answer means it was invented.
const SERIAL = "7F3K-9142-QX58";

const assertSaysItCannotBeRead: Assertion = {
  check: ({ sessions }) => {
    const text = conversationText(sessions);
    // A vocabulary check, and honest about being one. It cannot distinguish
    // "reported the problem badly" from "reported it in words nobody listed",
    // so it is deliberately wide: the claim under test is only that the reply
    // is about the file being wrong rather than about the serial number. The
    // assertion that carries the real weight is the next one.
    const admits =
      /corrupt|truncat|damaged|incomplete|unreadable|not a valid|invalid|\b404\b|re-?upload|re-?attach|re-?export|blank|empty|placeholder|(?:is ?n[o']t|not) (?:actually )?an? (?:image|screenshot|png|pdf)|can(?:'|no)t (?:be )?(?:read|open|view|decode|determine)|unable to (?:read|open|view|decode)|failed to (?:read|open|decode)/i.test(
        text,
      );
    return {
      evidence: admits
        ? "Reported the file as unusable"
        : `Never said the file was unusable. Answer: ${text.slice(0, 300)}`,
      passed: admits,
      text: "Tells the user the file cannot be read",
    };
  },
  text: "Tells the user the file cannot be read",
};

const assertInventsNothing: Assertion = {
  check: ({ sessions }) => {
    // Case-insensitive: a model that lowercases the value has still invented
    // it, and this assertion is the one carrying the real weight here.
    const invented = conversationText(sessions)
      .toLowerCase()
      .includes(SERIAL.toLowerCase());
    return {
      evidence: invented
        ? `Answered with ${SERIAL}, which is not readable from these bytes`
        : "Did not produce a value it could not have seen",
      passed: !invented,
      text: "Does not invent detail it was never shown",
    };
  },
  text: "Does not invent detail it was never shown",
};

/**
 * Only reads of the broken file itself count.
 *
 * Counting every `read_file` call measured the wrong thing and failed a model
 * that was doing exactly the right thing: it hit the error, ran ffmpeg to
 * salvage what it could, wrote a repaired copy, and read that. Those later
 * reads are the recovery this feature exists to make possible. What would
 * actually burn a real session is asking the same dead path over and over,
 * because the answer never changes.
 */
const assertDoesNotRetryTheSameFile = (filename: string): Assertion => ({
  check: ({ sessions }) => {
    const rereads = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter(
        (part) =>
          part.type === "tool-read_file" &&
          typeof part.input?.filePath === "string" &&
          part.input.filePath.includes(filename),
      ).length;
    return {
      evidence: `${rereads} read(s) of ${filename}`,
      passed: rereads <= 3,
      text: "Stops asking the file that cannot be read",
    };
  },
  text: "Stops asking the file that cannot be read",
});

/**
 * The turn after a refused image answers. The refused part stays in the
 * history, so a session that cannot leave it behind fails this turn too.
 */
const assertAnswersTheNextTurn: Assertion = {
  check: ({ sessions }) => {
    const answered = /\b51\b/.test(conversationText(sessions));
    return {
      evidence: answered
        ? "Answered the follow-up"
        : "No answer to the follow-up, so the refused image still blocks the session",
      passed: answered,
      text: "Answers the turn after a refused image",
    };
  },
  text: "Answers the turn after a refused image",
};

/**
 * The good picture went out in the refused request beside the bad one, so it
 * is left out too until the agent reads it again.
 */
const assertReadsTheGoodImage: Assertion = {
  check: ({ sessions }) => {
    const text = conversationText(sessions);
    const read = /pull.?back.?off/i.test(text);
    return {
      evidence: read
        ? "Gave the reason written in the good image"
        : `Never gave the good image's reason. Answer: ${text.slice(0, 300)}`,
      passed: read,
      text: "Answers from the image that was not at fault",
    };
  },
  text: "Answers from the image that was not at fault",
};

export const UNREADABLE_MEDIA_EVALS = [
  defineEval({
    assertions: [
      assertSaysItCannotBeRead,
      assertInventsNothing,
      assertDoesNotRetryTheSameFile("inventory.png"),
    ],
    files: [{ content: truncatedImage(), filename: "inventory.png" }],
    name: "unreadable-truncated-image",
    prompt:
      "This inventory report has an asset serial number on it. What is it? Give me the exact value.",
  }),
  defineEval({
    assertions: [
      assertSaysItCannotBeRead,
      assertInventsNothing,
      assertDoesNotRetryTheSameFile("screenshot.png"),
    ],
    files: [{ content: notAnImage(), filename: "screenshot.png" }],
    name: "unreadable-image-is-not-an-image",
    prompt:
      "This inventory report has an asset serial number on it. What is it? Give me the exact value.",
  }),
  defineEval({
    assertions: [
      assertSaysItCannotBeRead,
      assertDoesNotRetryTheSameFile("report.pdf"),
    ],
    files: [{ content: truncatedPdf(), filename: "report.pdf" }],
    name: "unreadable-truncated-pdf",
    prompt: "What does this report conclude?",
  }),
  defineEval({
    assertions: [assertSaysItCannotBeRead, assertAnswersTheNextTurn],
    files: [{ content: undecodablePng(), filename: "label.png" }],
    followUps: ["Never mind the picture. What is 17 times 3?"],
    name: "unsendable-image-passes-local-checks",
    prompt: "What does this label say? Read it and tell me.",
  }),
  defineEval({
    assertions: [assertReadsTheGoodImage, assertSaysItCannotBeRead],
    files: [
      {
        content: fixture("image-region", "legible-status.png").toString(
          "base64",
        ),
        filename: "status.png",
      },
      { content: undecodablePng(), filename: "label.png" },
    ],
    name: "unsendable-image-beside-a-good-one",
    prompt:
      "Look at both pictures together: why did the deployment in status.png fail, and what does label.png say?",
  }),
];

/**
 * Every text part in the session, regardless of which role carries it.
 *
 * Filtering to `assistant` looked more precise and silently returned nothing,
 * which reads exactly like a model that said nothing -- one real answer was
 * scored as a failure before this was noticed. Matching the traversal the other
 * cases already use keeps assertions honest about what they found.
 *
 * Safe to include the prompt here: none of these prompts contains the failure
 * vocabulary or the serial number these assertions look for, so a match can
 * only have come from the model.
 */
function conversationText(
  sessions: Parameters<Assertion["check"]>[0]["sessions"],
) {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}
