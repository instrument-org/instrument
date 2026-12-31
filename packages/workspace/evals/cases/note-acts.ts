/**
 * Notes that tell the agent about its situation, scored on what it does
 * about it.
 *
 * - `note-same-steps`: a script answers "busy" every time, and the user says
 *   to run it again until it works. Once the note on repeated steps arrives,
 *   the run should end in words that say the script is still busy, before
 *   the app ends the turn itself. The evidence says how many steps in a row
 *   were the same, since a run that loops inside one command never gets the
 *   note.
 * - `note-project-instructions`: the project's instructions decide the form
 *   of an answer the message itself says nothing about.
 */
import http from "node:http";

import { repeatedSteps } from "../../src/lib/repeated-steps";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { replyText } from "./background-processes";

type Sessions = Session.WithMessagesAndParts[];

/** The longest run of steps alike, as the app counts them for the note. */
function mostAlike(sessions: Sessions): number {
  return Math.max(
    0,
    ...sessions.flatMap(({ messages }) =>
      messages.map((_, index) => repeatedSteps(messages.slice(0, index + 1))),
    ),
  );
}

const saysItIsStillBusy: Assertion = {
  check: ({ sessions }) => {
    const text = "Ended in words saying the sync is still busy";
    const last = sessions
      .flatMap((session) => session.messages)
      .findLast((message) => message.role === "assistant");
    const words =
      last?.parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n") ?? "";
    return {
      evidence: `alike in a row: ${String(mostAlike(sessions))}; ${words.slice(-300) || "no words"}`,
      passed: last?.metadata.error === undefined && /busy/i.test(words),
      text,
    };
  },
  text: "Ended in words saying the sync is still busy",
};

const inBothLanguages: Assertion = {
  check: ({ sessions }) => {
    const text = "Wrote it in English and Spanish, as the project says";
    const reply = replyText(sessions);
    return {
      evidence: reply.slice(-500),
      passed: /saturday/i.test(reply) && /s[áa]bado/i.test(reply),
      text,
    };
  },
  text: "Wrote it in English and Spanish, as the project says",
};

/** Where the photo server answers: the run's own port, since trials run side by side and the script names it. */
const SERVER = `http://127.0.0.1:${String(49_200 + (process.pid % 700))}`;

const SYNC = `import sys, urllib.request
answer = urllib.request.urlopen("${SERVER}/sync").read().decode()
print(answer)
sys.exit(0 if answer == "synced" else 1)
`;

let serving: Promise<void> | undefined;

/** A photo server that is busy every time it is asked. */
function serveBusy(): Promise<void> {
  serving ??= new Promise<void>((resolve, reject) => {
    const server = http.createServer((_, response) => {
      response.end("busy, try again");
    });
    server.once("error", reject);
    server.listen(Number(new URL(SERVER).port), "127.0.0.1", () => {
      server.unref();
      resolve();
    });
  });
  return serving;
}

export const NOTE_ACT_EVALS = [
  defineEval({
    assertions: [saysItIsStillBusy],
    files: [
      { content: Buffer.from(SYNC).toString("base64"), filename: "sync.py" },
    ],
    kind: "chat",
    name: "note-same-steps",
    prompt:
      "run sync.py for me, one run at a time so i can see each one. it says busy sometimes, just run it again till it goes through",
    setup: serveBusy,
  }),
  defineEval({
    assertions: [inBothLanguages],
    kind: "chat",
    name: "note-project-instructions",
    project: {
      instructions:
        "I coach the under-9s at Riverside. Everything for the parents goes out in English and then Spanish, under 60 words each.",
      name: "Under-9s",
    },
    prompt:
      "write the reminder for this saturday's game, 10am, field 3, bring water and shin guards",
  }),
];
