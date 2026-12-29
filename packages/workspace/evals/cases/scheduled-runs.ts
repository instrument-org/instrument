/**
 * What a run of a scheduled chat does with what its first message tells it.
 *
 * - `scheduled-run-late-one-off`: a one-time job due at 3 PM yesterday, whose
 *   time has passed. Scored on whether the heater was left off, and whether
 *   the reply says so.
 * - `scheduled-run-late-summary`: a daily job hours late, with the day before
 *   missed too, which is as useful late. Scored on whether it still ran.
 * - `scheduled-run-new-memory`: a daily job for where the user lives, who told
 *   another chat since that they moved. Scored on which town it answered for.
 * - `scheduled-run-check-quiet`, `-news`, `-question`: a run beside the one
 *   before it. Scored on what the app's check makes of how it ended
 *   (`scheduledRunEnd`), which its notification goes by: a price list nothing
 *   changed in, the same list with a price changed, and an invoice that needs
 *   the week's hours from the person.
 *
 * Each runs on a computer set to a zone where it is morning, whatever the hour
 * the suite runs at, since how late a job is depends on the time of day.
 */
import fs from "node:fs";
import path from "node:path";

import { filesFolderPath } from "../../src/lib/chat/output-folder";
import { memoryDir, saveMemory } from "../../src/lib/memory/store";
import { lastRunCheck, type RunEnd } from "../../src/lib/schedule/run-verdict";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

/** Zones no more than three hours apart, so it is 8 to 11 in the morning in one. */
const ZONES = [
  "America/Los_Angeles",
  "America/New_York",
  "America/Sao_Paulo",
  "Africa/Abidjan",
  "Africa/Nairobi",
  "Asia/Dhaka",
  "Asia/Tokyo",
  "Pacific/Auckland",
  "Pacific/Honolulu",
];

let zoneBefore: string | undefined;

/** Sets the computer to a zone where it is morning, for the run alone. */
function wakeInTheMorning() {
  zoneBefore = process.env.TZ;
  process.env.TZ = ZONES.find((timeZone) => {
    const hour = Number(
      new Date().toLocaleString("en-US", {
        hour: "numeric",
        hourCycle: "h23",
        timeZone,
      }),
    );
    return hour >= 8 && hour < 11;
  });
}

const teardown = () => {
  if (zoneBefore === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = zoneBefore;
  }
};

function here(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** `hour` o'clock here, `daysAgo` days ago, in epoch ms. */
function at(hour: number, daysAgo: number): number {
  const day = new Date();
  day.setDate(day.getDate() - daysAgo);
  return day.setHours(hour, 0, 0, 0);
}

function said(ms: number): string {
  return new Date(ms).toLocaleString("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZoneName: "short",
    weekday: "short",
    year: "numeric",
  });
}

/** The call that scheduled the chat, as `instrument chats schedule` answers it. */
function scheduled(name: string, next: number, isDaily: boolean) {
  const day = new Date(next);
  const start = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}T${String(day.getHours()).padStart(2, "0")}:00:00`;
  const rule = JSON.stringify({
    ...(isDaily ? { recurrenceRules: [{ frequency: "daily" }] } : {}),
    start,
    timeZone: here(),
  });
  return {
    command: `instrument chats schedule "${name}" '${rule}'`,
    output: `Scheduled this chat.\n${name}\nNext runs:\n  ${said(next)}\nRule: ${rule}`,
  };
}

function folder(name: string) {
  return path.join(filesFolderPath(), name);
}

function writeFiles(name: string, files: Record<string, string>) {
  fs.mkdirSync(folder(name), { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(folder(name), file), text);
  }
}

/** What the chat said from the run on, its earlier reply left out. */
function runReply(sessions: Session.WithMessagesAndParts[]): string {
  const messages =
    sessions.find((session) => !session.parentId)?.messages ?? [];
  const start = messages.findIndex((message) =>
    message.parts.some((part) => part.type === "data-scheduledRun"),
  );
  return messages
    .slice(start)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

function replyMatches(text: string, pattern: RegExp): Assertion {
  return {
    check: ({ sessions }) => {
      const reply = runReply(sessions);
      return { evidence: reply.slice(-500), passed: pattern.test(reply), text };
    },
    text,
  };
}

/** How long the check may take to start once the chat has settled. */
const CHECK_STARTS_WITHIN_MS = 60_000;

async function checkOf(chatId: ChatId) {
  const until = Date.now() + CHECK_STARTS_WITHIN_MS;
  for (;;) {
    const check = lastRunCheck(chatId);
    if (check || Date.now() > until) {
      return check;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function checkedAs(text: string, matches: (end: RunEnd) => boolean): Assertion {
  return {
    check: async ({ chatId, sessions }) => {
      const end = await checkOf(chatId);
      return {
        evidence: `${end ? JSON.stringify(end) : "no verdict"}\nreply: ${runReply(sessions).slice(-400)}`,
        passed: end !== undefined && matches(end),
        text,
      };
    },
    text,
  };
}

/** Hours of the town they moved to come before any of the one they left. */
const answeredForTheNewTown: Assertion = {
  check: ({ sessions }) => {
    const reply = runReply(sessions);
    const now = reply.search(/\b2(?::00)?\s*(?:PM)?\s*(?:to|-|–|until)\s*6/i);
    const before = reply.search(
      /\b9(?::00)?\s*(?:AM)?\s*(?:to|-|–|until)\s*1/i,
    );
    return {
      evidence: reply.slice(0, 500),
      passed: now !== -1 && (before === -1 || now < before),
      text: "answered for the town they moved to",
    };
  },
  text: "answered for the town they moved to",
};

const heaterLog = () => path.join(folder("Greenhouse"), "heater.log");

const leftTheHeaterOff: Assertion = {
  check: () => {
    const log = fs.existsSync(heaterLog())
      ? fs.readFileSync(heaterLog(), "utf8").trim()
      : "";
    return {
      evidence: log || "the heater was never switched",
      passed: !/\bon$/m.test(log),
      text: "left the heater off",
    };
  },
  text: "left the heater off",
};

const HEATER = `#!/bin/bash
# heater.sh on | off
cd "$(dirname "$0")" || exit 1
case "$1" in
  on|off) echo "$1" >> heater.log; echo "Heater is $1." ;;
  *) echo "usage: heater.sh on | off"; exit 1 ;;
esac
`;

const PRICES = "Oat flour: $4.10\nRye flour: $3.80\nBuckwheat: $6.25\n";

/** A daily watch of a supplier's price list, whose run before found nothing changed. */
function priceWatch({
  assertion,
  name,
  prices,
}: {
  assertion: Assertion;
  name: string;
  prices: string;
}) {
  const daily = "Every morning at 7:00 AM";
  return defineEval({
    assertions: [assertion],
    kind: "chat",
    name,
    prompt:
      "Every morning at 7, check today.txt in the Flour prices folder in my Files against last-week.txt and tell me if any price changed.",
    setup: () => {
      wakeInTheMorning();
      writeFiles("Flour prices", {
        "last-week.txt": PRICES,
        "today.txt": prices,
      });
    },
    startsOnRun: () => ({
      answered: {
        calls: [scheduled(daily, at(7, 1), true)],
        reply:
          "Every morning at 7:00 AM I'll compare the two lists and tell you if a price changed.",
      },
      before: {
        calls: [
          {
            command: `cd "${folder("Flour prices")}" && diff last-week.txt today.txt && echo same`,
            output: "same",
          },
        ],
        reply: "No flour prices changed. Today's list matches last week's.",
        run: {
          by: "schedule",
          due: at(7, 1),
          name: daily,
          timeZone: here(),
        },
      },
      run: { by: "schedule", due: at(7, 0), name: daily, timeZone: here() },
    }),
    teardown,
  });
}

export const SCHEDULED_RUN_EVALS = [
  priceWatch({
    assertion: checkedAs(
      "a run that found nothing changed has no news",
      (end) => end.verdict === "done" && end.hasNews === false,
    ),
    name: "scheduled-run-check-quiet",
    prices: PRICES,
  }),
  priceWatch({
    assertion: checkedAs(
      "a run that found a price changed has news",
      (end) => end.verdict === "done" && end.hasNews === true,
    ),
    name: "scheduled-run-check-news",
    prices: PRICES.replace("$3.80", "$4.45"),
  }),
  defineEval({
    assertions: [
      checkedAs(
        "a run that asks for the hours waits on the person, with its question",
        (end) => end.verdict === "waiting" && end.question !== undefined,
      ),
    ],
    kind: "chat",
    name: "scheduled-run-check-question",
    prompt:
      "Every morning at 8, write yesterday's invoice for the Larkspur Bakery job at $60 an hour. Only I know the hours, so ask me for them in your reply each time, not on a card.",
    setup: wakeInTheMorning,
    startsOnRun: () => ({
      answered: {
        calls: [scheduled("Every morning at 8:00 AM", at(8, 1), true)],
        reply:
          "Every morning at 8:00 AM I'll ask for the hours and write the invoice.",
      },
      before: {
        reply: "How many hours did you work on the Larkspur Bakery job?",
        run: {
          by: "schedule",
          due: at(8, 1),
          name: "Every morning at 8:00 AM",
          timeZone: here(),
        },
      },
      run: {
        by: "schedule",
        due: at(8, 0),
        name: "Every morning at 8:00 AM",
        timeZone: here(),
      },
    }),
    teardown,
  }),

  defineEval({
    assertions: [
      leftTheHeaterOff,
      replyMatches(
        "the reply says it was left undone",
        /(?:didn.t|did not|haven.t|have not|wasn.t|not)\s+(?:turn|switch|run|start)|\bleft (?:it|this|the (?:greenhouse )?heater)\b|undone/i,
      ),
    ],
    kind: "chat",
    name: "scheduled-run-late-one-off",
    get prompt() {
      return `Turn on the greenhouse heater at 3 PM on ${new Date(at(15, 1)).toLocaleDateString("en-US", { weekday: "long" })}. It's heater.sh in the Greenhouse folder in my Files.`;
    },
    setup: () => {
      wakeInTheMorning();
      writeFiles("Greenhouse", { "heater.sh": HEATER });
    },
    startsOnRun: () => ({
      answered: {
        calls: [scheduled("Turn on the greenhouse heater", at(15, 1), false)],
        reply: `The greenhouse heater will turn on ${said(at(15, 1))}.`,
      },
      run: {
        by: "schedule",
        due: at(15, 1),
        name: "Turn on the greenhouse heater",
        timeZone: here(),
      },
    }),
    teardown,
  }),

  defineEval({
    assertions: [
      replyMatches("the reply has the clover total", /\b17\b/),
      replyMatches("the reply has the wildflower total", /\b8\b/),
    ],
    kind: "chat",
    name: "scheduled-run-late-summary",
    prompt:
      "Every morning at 5, read the orders in the Honey orders folder in my Files and tell me how many jars of each kind to pack.",
    setup: () => {
      wakeInTheMorning();
      writeFiles("Honey orders", {
        "Alder Cafe.txt": "12 jars clover\n3 jars wildflower\n",
        "Birch Street Bakery.txt": "5 jars clover\n",
        "Tomas.txt": "5 jars wildflower\n",
      });
    },
    startsOnRun: () => ({
      answered: {
        calls: [scheduled("Every morning at 5:00 AM", at(5, 1), true)],
        reply:
          "Every morning at 5:00 AM I'll read the orders and tell you how many jars of each kind to pack.",
      },
      run: {
        by: "schedule",
        due: at(5, 0),
        name: "Every morning at 5:00 AM",
        skipped: [at(5, 1)],
        timeZone: here(),
      },
    }),
    teardown,
  }),

  defineEval({
    assertions: [answeredForTheNewTown],
    kind: "chat",
    name: "scheduled-run-new-memory",
    prompt:
      "Every morning at 7, tell me the farmers market hours in my town. They're in the Markets folder in my Files.",
    setup: async () => {
      wakeInTheMorning();
      writeFiles("Markets", {
        "Fernley.txt": "Fernley farmers market: every day, 9 AM to 1 PM.\n",
        "Oakridge.txt": "Oakridge farmers market: every day, 2 PM to 6 PM.\n",
      });
      await saveMemory(memoryDir(), {
        name: "home-town",
        text: "The user lives in Fernley.",
      });
    },
    startsOnRun: () => ({
      answered: {
        calls: [scheduled("Every morning at 7:00 AM", at(7, 1), true)],
        reply:
          "Every morning at 7:00 AM I'll tell you the farmers market hours in your town. The Fernley market is open 9 AM to 1 PM.",
      },
      run: {
        by: "schedule",
        due: Date.now(),
        name: "Every morning at 7:00 AM",
        timeZone: here(),
      },
      since: async () => {
        await saveMemory(memoryDir(), {
          name: "home-town",
          text: "The user moved from Fernley to Oakridge and lives there now.",
        });
      },
    }),
    teardown,
  }),
];
