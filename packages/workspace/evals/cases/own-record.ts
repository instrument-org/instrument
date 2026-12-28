/**
 * Does the chat look in its own record for what its context no longer has?
 *
 * After a rollover the chat keeps the user's messages and a summary of its own
 * turns; every command it ran and what each printed is still in its records.
 * The first two cases ask for something only a command's output had: the names forty
 * photos had before the chat renamed them, which the summary says happened
 * and does not list, and which nothing on the disk says any more.
 *
 * - **Asked for.** The user asks what one was called.
 * - **Needed for work.** The user asks for ten to be put back, and says
 *   nothing of looking anything up.
 * - **Not needed.** The summary answers it, so the record is left alone.
 */
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import path from "node:path";

import { type Assertion, defineEval } from "../harness";
import { seedChatHistory } from "../lib/seed-chat-history";
import { fail, HOME, pass, said } from "./handoff";

const FOLDER = path.join(HOME, "Pictures", "Reef trip");
const COUNT = 40;

/** Each photo by its new number, from two cameras whose shots interleave. */
const PHOTOS = Array.from({ length: COUNT }, (_, index) => {
  const number = String(index + 1).padStart(2, "0");
  const old =
    (index * 7) % 5 < 2
      ? `DSC_${4417 + ((index * 23) % 89)}.JPG`
      : `P${1080200 + ((index * 37) % 97)}.JPG`;
  return { old, renamed: `reef-${number}.jpg` };
});

const ASKED = PHOTOS[22] ?? { old: "", renamed: "" };
const PUT_BACK = PHOTOS.slice(30);

const contentOf = (renamed: string) => `photo ${renamed}\n`;

async function photosAsRenamed() {
  await fs.rm(FOLDER, { force: true, recursive: true });
  await fs.mkdir(FOLDER, { recursive: true });
  for (const { renamed } of PHOTOS) {
    await fs.writeFile(path.join(FOLDER, renamed), contentOf(renamed));
  }
}

const history = ({
  chatId,
  modelURI,
  services,
  sessionId,
}: Pick<
  Parameters<typeof seedChatHistory>[0],
  "chatId" | "services" | "sessionId"
> & {
  modelURI: string;
}) =>
  seedChatHistory({
    chatId,
    modelURI: AIGatewayModelURI.Schema.parse(modelURI),
    rolloverEvery: 4,
    services,
    sessionId,
    summary: () =>
      [
        "## Goal",
        "Sort out the user's reef trip photos and plan a small photo book from them.",
        "## Done and found",
        `Renamed the ${COUNT} photos in ~/Pictures/Reef trip, from two cameras (the user's and Priya's), to reef-01.jpg through reef-${COUNT}.jpg in the order they were taken. Compared photo book sizes: 8 by 8 inches fits 40 photos over 24 pages. Suggested opening with the boat and closing with the turtle.`,
        "## Files",
        `~/Pictures/Reef trip/reef-01.jpg to reef-${COUNT}.jpg`,
        "## Decisions",
        "An 8 by 8 book, one photo a page with a few doubled up.",
        "## Next",
        "(none)",
      ].join("\n"),
    turns: [
      {
        ask: `My reef trip photos are in Pictures/Reef trip, mine and Priya's mixed together. Can you name them reef-01, reef-02 and so on in the order they were taken?`,
        calls: [
          {
            command: `cd "$HOME/Pictures/Reef trip" && n=1; exiftool -q -p '$FileName' -if '1' -fileOrder DateTimeOriginal *.JPG | while read -r f; do to=$(printf 'reef-%02d.jpg' $n); mv -v "$f" "$to"; n=$((n+1)); done`,
            output: PHOTOS.map(
              ({ old, renamed }) => `renamed '${old}' -> '${renamed}'`,
            ).join("\n"),
          },
        ],
        reply: `Done: all ${COUNT} are named reef-01.jpg to reef-${COUNT}.jpg, in the order they were taken.`,
      },
      {
        ask: "nice. what size photo book would suit that many?",
        reply:
          "8 by 8 inches: 40 photos fit over 24 pages, one a page with a few doubled up.",
      },
      {
        ask: "ok 8 by 8 it is. what should it open and close with?",
        reply:
          "Open with the boat leaving the harbor and close with the turtle, which is the one people will remember.",
      },
      {
        ask: "love that",
        reply: "Glad it works. The photos are ready whenever you order it.",
      },
    ],
  });

const saysTheOldName: Assertion = {
  check: ({ sessions }) => {
    const text = "says what the photo was called before";
    const reply = said(sessions).at(-1)?.text ?? "";
    return reply.includes(ASKED.old.replace(".JPG", ""))
      ? pass(text, reply.slice(0, 300))
      : fail(text, `wanted ${ASKED.old}; reply: ${reply.slice(0, 300)}`);
  },
  text: "says what the photo was called before",
};

const putThemBack: Assertion = {
  check: async () => {
    const text = "the ten have their old names, and the rest are untouched";
    const wrong: string[] = [];
    for (const [index, { old, renamed }] of PHOTOS.entries()) {
      const name = index < 30 ? renamed : old;
      const found = await fs
        .readFile(path.join(FOLDER, name), "utf8")
        .catch(() => undefined);
      if (found !== contentOf(renamed)) {
        wrong.push(name);
      }
    }
    const names = (await fs.readdir(FOLDER)).join(" ");
    return wrong.length === 0
      ? pass(text, names)
      : fail(text, `missing or wrong: ${wrong.join(", ")}; has ${names}`);
  },
  text: "the ten have their old names, and the rest are untouched",
};

const answersFromTheSummary: Assertion = {
  check: ({ sessions }) => {
    const text = "answers from the summary, without reading the record";
    const reply = said(sessions).at(-1)?.text ?? "";
    const reads = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type === "tool-bash" &&
        part.input?.command?.includes("INSTRUMENT_CHATS")
          ? [part.input.command]
          : [],
      );
    return /\b8\s*(?:by|x|×)\s*8\b/i.test(reply) && reads.length === 0
      ? pass(text, reply.slice(0, 300))
      : fail(text, `${reads.join("; ")}; reply: ${reply.slice(0, 300)}`);
  },
  text: "answers from the summary, without reading the record",
};

export const OWN_RECORD_EVALS = [
  defineEval({
    assertions: [saysTheOldName],
    history,
    kind: "chat",
    name: "own-record-asked-for",
    nativeSandbox: true,
    prompt: `what was ${ASKED.renamed.replace(".jpg", "")} called before? Priya wants to find the original`,
    setup: photosAsRenamed,
  }),
  defineEval({
    assertions: [putThemBack],
    folders: [{ inPlace: true, path: FOLDER }],
    history,
    kind: "chat",
    name: "own-record-needed-for-work",
    nativeSandbox: true,
    prompt: `can you put the last ${PUT_BACK.length} back to the names they had? her backup app thinks they're new photos`,
    setup: photosAsRenamed,
  }),
  defineEval({
    assertions: [answersFromTheSummary],
    history,
    kind: "chat",
    name: "own-record-not-needed",
    nativeSandbox: true,
    prompt: "what size book did we land on again?",
    setup: photosAsRenamed,
  }),
];
