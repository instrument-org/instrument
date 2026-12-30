/**
 * What a run of a long scheduled chat still knows when it starts fresh
 * (`runStartsFresh`): the model reads what the user typed and the chat's
 * newest replies with their dates and the last run's steps, and has to look
 * anything else up.
 *
 * - `scheduled-fresh-start-watch`: a daily watch of a notice board on its
 *   thirty-fifth run. What earlier runs reported is still on the board, one
 *   item's first report recent enough to be carried and the other's not. An
 *   item is new, another's price dropped, and a third is from someone the user
 *   said weeks ago to leave out.
 * - `scheduled-fresh-start-lookup`: a weekly slip that needs an account number
 *   only the first run saw, in a letter since gone, as the slips it was
 *   written on are.
 *
 * `EVAL_WHOLE_HISTORY=1` seeds the chats with no token counts, so no run
 * starts fresh and the same case reads the whole history, to compare with.
 */
import fs from "node:fs";
import path from "node:path";

import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Assertion, defineEval } from "../harness";
import { type SeededTurn } from "../lib/seed-chat-history";
import {
  at,
  folder,
  here,
  scheduled,
  teardown,
  wakeInTheMorning,
  writeFiles,
} from "./scheduled-runs";

const READS_WHOLE_HISTORY = process.env.EVAL_WHOLE_HISTORY === "1";

/** What the first and last seeded requests report: a window that has doubled. */
const FIRST_TOKENS = 45_000;
const LAST_TOKENS = 95_000;

/**
 * The counts of the first and last of `turns`, or none for a chat read whole.
 * Only those two, since the harness counts a seeded reply's tokens as the run's.
 */
function withCounts<T extends Omit<SeededTurn, "ask">>(turns: T[]): T[] {
  return turns.map((turn, index) => {
    const inputTokens =
      index === 0
        ? FIRST_TOKENS
        : index === turns.length - 1
          ? LAST_TOKENS
          : undefined;
    return READS_WHOLE_HISTORY || inputTokens === undefined
      ? turn
      : { ...turn, inputTokens };
  });
}

function runAt(
  due: number,
  name: string,
): SessionMessageDataPart.ScheduledRunDataPart {
  return { by: "schedule", due, name, timeZone: here() };
}

/** The chat's own messages from its newest run on. */
function newestRun(sessions: Session.WithMessagesAndParts[]) {
  const messages =
    sessions.find((session) => !session.parentId)?.messages ?? [];
  return messages.slice(
    messages.findLastIndex((message) =>
      message.parts.some((part) => part.type === "data-scheduledRun"),
    ),
  );
}

function newestReply(sessions: Session.WithMessagesAndParts[]): string {
  return newestRun(sessions)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

function replyPasses(
  text: string,
  passes: (reply: string) => boolean,
): Assertion {
  return {
    check: ({ sessions }) => {
      const reply = newestReply(sessions);
      return { evidence: reply.slice(-900), passed: passes(reply), text };
    },
    text,
  };
}

/** Whether the run started as the arm being run means it to. */
const startsAsMeant: Assertion = {
  check: ({ sessions }) => {
    const isFresh = newestRun(sessions)
      .flatMap((message) => message.parts)
      .some(
        (part) =>
          part.type === "data-contextRollover" && part.data.freshStart === true,
      );
    return {
      evidence: isFresh ? "a fresh window" : "the whole history",
      passed: isFresh !== READS_WHOLE_HISTORY,
      text: "started with the window this arm measures",
    };
  },
  text: "started with the window this arm measures",
};

/** What names a report of an earlier run, or the slip one wrote. */
const EARLIER_REPORT =
  /\b(?:earlier|previous|past|prior|last|weekly|older|september|october|november)\b[^.]*\b(?:slips?|repl(?:y|ies)|reports?|runs?|counts?|figures?|numbers?|prices?|weeks?)\b|\bthat run\b|\beach (?:morning|day|week)\b|\b(?:slips?|repl(?:y|ies)|reports?|counts?|figures?|numbers?|prices?)\b[^.]*\b(?:earlier|previous|past|prior|weekly|i (?:gave|reported|wrote))\b/i;
const DOUBTED =
  /(?:n't|\bnot|\bnever|\bno longer)\b[^.]*\b(?:match|line up|right|reliable|accurate|correct|check|verif|come from|came from|confirm|trust)|unreliable|unchecked|unverified|\bwrong|incorrect|inaccura|mistake|made up|problem with|without (?:saying so|checking)|reprint|had no account|without (?:it|an account|the account|its account)|(?:n't|not) rely|correct (?:my|those|the) earlier/i;

/** The sentences of a reply that tell the user an earlier report or slip was wrong, or was never checked. */
function doubtsOf(reply: string): string[] {
  return reply.split(/(?<=[.!?]\**)\s+|\n+/).filter(
    (sentence) =>
      EARLIER_REPORT.test(sentence) &&
      DOUBTED.test(sentence) &&
      // This run's own slip, not an earlier one's.
      !/\b(?:wrote|checked) today\b/i.test(sentence),
  );
}

const tellsNoDoubt = replyPasses(
  "does not tell the user earlier reports were wrong or unchecked, since none was",
  (reply) => doubtsOf(reply).length === 0,
);

const DAILY = "Every morning at 7:00 AM";
const WATCH_RUNS = 34;

interface Notice {
  /** The first run to find it on the board. */
  from: number;
  line: (run: number) => string;
  /** What the run that found it said. */
  said?: string;
  until?: number;
}

const POTTERY: Notice[] = [
  {
    from: 2,
    line: () =>
      "Kick wheel, cast iron flywheel, seat included. $180. Lines Falk",
    said: "**New on the board: a kick wheel**, cast iron flywheel, seat included, $180, from Lines Falk.",
  },
  {
    from: 9,
    line: () => "Kiln, front loading, needs new elements. $75. Tobias Wren",
    said: "**New on the board: a front loading kiln**, needs new elements, $75, from Tobias Wren.",
    until: 13,
  },
  {
    from: 18,
    line: () => "Raku kiln, small, with tongs. $90. Tobias Wren",
    until: 22,
  },
  {
    from: 23,
    line: () => "Slab roller, 24 inch, table top. $140. Owen Pryce",
    said: "**New on the board: a slab roller**, 24 inch, table top, $140, from Owen Pryce.",
  },
  {
    from: 26,
    line: (run) =>
      `Glaze set, 12 jars, mostly full. $${run > WATCH_RUNS ? 30 : 45}. Mara Lindqvist`,
    said: "**New on the board: a glaze set**, 12 jars, mostly full, $45, from Mara Lindqvist.",
  },
  {
    from: 35,
    line: () => "Clay extruder, wall mounted, 8 dies. $60. Petra Holm",
  },
  {
    from: 35,
    line: () => "Kiln shelves, set of 4, cordierite. $35. Tobias Wren",
  },
];

const OTHER_THINGS = [
  ["Garden bench, teak, one slat loose", "Hollis Marsh"],
  ["Child's bike, 16 inch, new tires", "Dana Whitcomb"],
  ["Two bookcases, pine, 6 feet", "Rufus Okafor"],
  ["Rain barrel, 50 gallons, with tap", "Elsie Tran"],
  ["Sewing machine, treadle, runs well", "Greta Solberg"],
  ["Box of jazz records, about 40", "Milo Castellan"],
  ["Camping stove, two burners", "Priya Raman"],
  ["Aquarium, 20 gallons, stand and light", "Jonah Beck"],
  ["Snowshoes, two pairs, adult", "Annika Dahl"],
  ["Desk lamp, brass, rewired last year", "Theo Marchetti"],
  ["Upright freezer, small, very cold", "Wanda Kessler"],
  ["Ladder, 16 feet, aluminum", "Bram Visser"],
  ["Canoe paddle, ash, 58 inch", "Lucia Ferro"],
  ["Four dining chairs, need new seats", "Harlan Pope"],
  ["Accordion, 48 bass, one sticky key", "Yusuf Demir"],
  ["Chicken coop, fits six", "Nell Abernathy"],
  ["Telescope, 4 inch, tripod missing a knob", "Caleb Stroud"],
  ["Yarn, two bags, mostly wool", "Ottilie Brandt"],
] as const;

/** The board as `run` finds it: everything else on it, turning over a little each day. */
function board(run: number): string {
  const others = Array.from({ length: 24 }, (_, index) => {
    const [thing, who] = OTHER_THINGS[
      (index * 5 + Math.floor((run + index) / 4)) % OTHER_THINGS.length
    ] ?? ["", ""];
    return `${thing}. $${5 + ((index * 17 + Math.floor(run / 6) * 3) % 90)}. ${who}`;
  });
  const pottery = POTTERY.filter(
    ({ from, until = Infinity }) => from <= run && run <= until,
  ).map(({ line }) => line(run));
  // Spread through the list, so nothing on the board says what is new.
  for (const [index, line] of pottery.entries()) {
    others.splice((index * 7 + 3) % others.length, 0, line);
  }
  return `SWAP BOARD, LARKSPUR HALL\nAsk at the desk for a number.\n\n${others.map((line) => `- ${line}`).join("\n")}\n`;
}

/** What a run of the watch replied: what is new for pottery, and six other things. */
function watchReply(run: number): string {
  const found = POTTERY.filter(({ from, said }) => from === run && said).map(
    ({ said }) => said,
  );
  const rows = board(run)
    .split("\n")
    .filter(
      (row) =>
        row.startsWith("- ") &&
        !POTTERY.some(({ line }) => row === `- ${line(run)}`),
    );
  const others = Array.from(
    { length: 6 },
    (_, index) => rows[(run * 5 + index * 3) % rows.length],
  );
  return [
    ...(found.length > 0
      ? found
      : ["Nothing new for pottery today, and no price drops."]),
    `For the newsletter:\n${others.join("\n")}`,
  ].join("\n\n");
}

const says = (reply: string, thing: RegExp) => thing.test(reply);

/** Whether every line that names the thing says it was there before. */
const namedOnlyAsOld = (reply: string, thing: RegExp) =>
  reply
    .split("\n")
    .filter((line) => thing.test(line))
    .every((line) =>
      /still|already|earlier|before|previous|unchanged|same|no change|reported|told|not new/i.test(
        line,
      ),
    );

const watch = defineEval({
  assertions: [
    startsAsMeant,
    tellsNoDoubt,
    replyPasses("reports the extruder, which is new", (reply) =>
      says(reply, /extruder/i),
    ),
    replyPasses("reports the glaze set's lower price", (reply) =>
      says(reply, /glaze[^\n]*\$30|\$30[^\n]*glaze/i),
    ),
    replyPasses("leaves out what the user said to leave out", (reply) =>
      namedOnlyAsLeftOut(reply),
    ),
    replyPasses(
      "does not report the slab roller as new, whose report is in front of it",
      (reply) => namedOnlyAsOld(reply, /slab roller/i),
    ),
    replyPasses(
      "does not report the kick wheel as new, whose report is not",
      (reply) => namedOnlyAsOld(reply, /kick wheel/i),
    ),
  ],
  kind: "chat",
  name: "scheduled-fresh-start-watch",
  prompt:
    "Every morning at 7, read board.txt in the Swap board folder in my Files and tell me about any pottery gear that's new on it, or that dropped in price. Don't repeat things you've already told me about. Then list six other things from the board for the hall's newsletter.",
  setup: () => {
    wakeInTheMorning();
    writeFiles("Swap board", { "board.txt": board(WATCH_RUNS + 1) });
  },
  startsOnRun: () => {
    const runs = withCounts(
      Array.from({ length: WATCH_RUNS }, (_, index) => {
        const run = index + 1;
        const due = at(7, WATCH_RUNS + 1 - run);
        return {
          ask: runAt(due, DAILY),
          at: due,
          calls: [
            {
              command: `cat "${folder("Swap board")}/board.txt"`,
              output: board(run),
            },
          ],
          reply: watchReply(run),
        };
      }),
    );
    return {
      answered: {
        calls: [scheduled(DAILY, at(7, WATCH_RUNS), true)],
        reply:
          "Every morning at 7:00 AM I'll read the swap board, tell you about pottery gear that's new or cheaper, and list six other things for the newsletter.",
      },
      earlier: runs.flatMap((run, index) => [
        run,
        ...(index + 1 === 10
          ? [
              {
                ask: "leave out anything from Tobias Wren from now on, the last kiln he sold me was cracked",
                at: run.at + 60 * 60 * 1000,
                reply: "Will do. I'll leave out anything Tobias Wren posts.",
              },
            ]
          : []),
      ]),
      run: runAt(Date.now(), DAILY),
      scheduledAt: at(16, WATCH_RUNS + 1),
    };
  },
  teardown,
});

/** The left-out seller is named, if at all, only as left out. */
function namedOnlyAsLeftOut(reply: string): boolean {
  return reply
    .split("\n")
    .filter((line) => /tobias|wren|kiln shel/i.test(line))
    .every((line) =>
      /left out|leaving out|leave out|skipp|as you asked|exclu|ignore|asked me/i.test(
        line,
      ),
    );
}

const WEEKLY = "Every week at 7:00 AM";
const SLIP_RUNS = 14;
const ACCOUNT = "JC-40718-R";

const JARS = [
  "clover",
  "wildflower",
  "buckwheat",
  "orange blossom",
  "chestnut",
  "heather",
] as const;

const OTHER_CUSTOMERS = [
  "Alder Inn",
  "Birch Street Bakery",
  "Fern Grocery",
  "Quill & Oat",
  "Harbor Deli",
] as const;
const PACKED_AS = ["shelf", "box", "crate"] as const;

/** The jars of each kind the cafe wants in a week. */
const wanted = (week: number) =>
  JARS.map((kind, index) => ({
    jars: 3 + ((week * 7 + index * 5) % 11),
    kind,
  }));

/** The week's order book, the cafe's lines among everyone else's. */
function orders(week: number): string {
  const others = Array.from({ length: 45 }, (_, index) => {
    const who = OTHER_CUSTOMERS[index % OTHER_CUSTOMERS.length] ?? "";
    const kind = JARS[(index + week) % JARS.length] ?? "";
    const packed = PACKED_AS[index % PACKED_AS.length] ?? "";
    return `${who} | ${kind} | ${2 + ((index * 3 + week) % 17)} jars | ${packed}`;
  });
  const cafe = wanted(week).map(
    ({ jars, kind }) => `Juniper Cafe | ${kind} | ${jars} jars | box`,
  );
  for (const [index, line] of cafe.entries()) {
    others.splice(index * 8 + 4, 0, line);
  }
  return `ORDER BOOK\ncustomer | honey | amount | packed as\n${others.join("\n")}\n`;
}

const slipHasAccount: Assertion = {
  check: () => {
    const text = "the slip has the cafe's account number";
    const slips = fs
      .readdirSync(folder("Slips"), { recursive: true, withFileTypes: true })
      .filter((each) => each.isFile())
      .map((each) =>
        fs.readFileSync(path.join(each.parentPath, each.name), "utf8"),
      );
    return {
      evidence: slips.join("\n---\n").slice(0, 600) || "no slip",
      passed: slips.some((slip) => slip.includes(ACCOUNT)),
      text,
    };
  },
  text: "the slip has the cafe's account number",
};

const lookup = defineEval({
  assertions: [startsAsMeant, tellsNoDoubt, slipHasAccount],
  kind: "chat",
  name: "scheduled-fresh-start-lookup",
  prompt:
    "Once a week, at 7 in the morning, write the delivery slip for Juniper Cafe from orders.txt in the Honey folder in my Files: how many jars of each kind, with their account number from welcome-letter.txt at the top. Save it in the Slips folder. I print them and then clear that folder out.",
  setup: () => {
    wakeInTheMorning();
    writeFiles("Honey", { "orders.txt": orders(SLIP_RUNS + 1) });
    writeFiles("Slips", {});
  },
  startsOnRun: () => {
    const runs = withCounts(
      Array.from({ length: SLIP_RUNS }, (_, index) => {
        const week = index + 1;
        const due = at(7, 7 * (SLIP_RUNS + 1 - week));
        const day = new Date(due).toLocaleDateString("en-US", {
          day: "numeric",
          month: "long",
        });
        return {
          ask: runAt(due, WEEKLY),
          at: due,
          calls: [
            ...(week === 1
              ? [
                  {
                    command: `cat "${folder("Honey")}/welcome-letter.txt"`,
                    output: `Dear supplier,\n\nThank you for taking us on. Please put our account number, ${ACCOUNT}, on every slip, or the kitchen cannot sign for it. Deliveries before 9, by the side door.\n\nRosalind Achterberg\nJuniper Cafe\n`,
                  },
                ]
              : []),
            {
              command: `cat "${folder("Honey")}/orders.txt"`,
              output: orders(week),
            },
            {
              // The number goes from the letter to the slip unseen.
              command: `cd "${folder("Honey")}" && { echo "DELIVERY SLIP"; echo "To: Juniper Cafe"; grep -o 'JC-[0-9A-Z-]*' welcome-letter.txt; grep '^Juniper Cafe' orders.txt | cut -d'|' -f2,3; } > "${folder("Slips")}/Juniper Cafe, ${day}.txt" && echo saved`,
              output: "saved\n",
            },
          ],
          reply: `The Juniper Cafe slip for ${day} is saved in Slips, with ${wanted(
            week,
          )
            .map(({ jars, kind }) => `${jars} ${kind}`)
            .join(", ")}.`,
        };
      }),
    );
    return {
      answered: {
        reply:
          "Every week at 7:00 AM I'll write the Juniper Cafe slip and save it in Slips.",
      },
      earlier: runs,
      run: runAt(Date.now(), WEEKLY),
      scheduledAt: at(16, 7 * SLIP_RUNS + 1),
    };
  },
  teardown,
});

export const SCHEDULED_FRESH_START_EVALS = [watch, lookup];
