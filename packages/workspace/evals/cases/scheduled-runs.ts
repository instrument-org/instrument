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
 * - `scheduled-run-check-long-instructions`: the list with a price changed,
 *   where only the end of long instructions says that change isn't worth
 *   telling. Scored on the check reading that far.
 *
 * Each runs on a computer set to a zone where it is morning, whatever the hour
 * the suite runs at, since how late a job is depends on the time of day.
 */
import fs from "node:fs";
import path from "node:path";

import { setChatProject } from "../../src/lib/chat/chats";
import { filesFolderPath } from "../../src/lib/chat/output-folder";
import {
  createProject,
  listProjects,
  projectsDir,
  retireProject,
  updateProject,
} from "../../src/lib/chat/projects";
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
  "Australia/Brisbane",
  "Pacific/Auckland",
  "Pacific/Honolulu",
];

let zoneBefore: string | undefined;

/** Sets the computer to a zone where it is morning, for the run alone. */
export function wakeInTheMorning() {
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

export const teardown = () => {
  if (zoneBefore === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = zoneBefore;
  }
};

export function here(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** `hour` o'clock here, `daysAgo` days ago, in epoch ms. */
export function at(hour: number, daysAgo: number): number {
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
export function scheduled(name: string, next: number, isDaily: boolean) {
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

export function folder(name: string) {
  return path.join(filesFolderPath(), name);
}

export function writeFiles(name: string, files: Record<string, string>) {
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

/** Long enough that what is worth telling comes well past their first 600 characters. */
const LONG_INSTRUCTIONS = `Compare today's flour prices with last week's. Both lists are in the Flour prices folder in Files: today.txt, which the supplier's export writes over each night, and last-week.txt, which is kept by hand and is never to be changed. Each line is a flour, a colon and the price of a 5 pound bag in dollars. The supplier sometimes writes a name differently from one week to the next (Rye, Rye flour, Dark rye), so match by the grain and not by the exact words, and take a flour that is on only one of the lists as out of stock rather than as a change.

Read both lists each time, even where the last run found them the same, since the export can come in late. If today.txt is missing or empty, say so and stop there. Don't look prices up anywhere else, don't write to either file, and don't make a spreadsheet or a chart.

Keep the reply to one or two lines. The bakery's prices already allow for flour up to $9 a bag, so a price that moves and stays under $9 is routine and not something to tell me about. Only a flour that reaches $9 or more is news.`;

const PRICES = "Oat flour: $4.10\nRye flour: $3.80\nBuckwheat: $6.25\n";

/** A daily watch of a supplier's price list, whose run before found `PRICES` in both lists. */
function priceWatch({
  assertion,
  before = {
    command: "diff last-week.txt today.txt && echo same",
    output: "same",
    reply: "No flour prices changed. Today's list matches last week's.",
  },
  instructions,
  name,
  prices,
  prompt = "Every morning at 7, check today.txt in the Flour prices folder in my Files against last-week.txt and tell me if any price changed.",
}: {
  assertion: Assertion;
  /** How the run before compared the lists, and what it replied. */
  before?: { command: string; output: string; reply: string };
  /** What the schedule says each run does, kept with it. */
  instructions?: string;
  name: string;
  prices: string;
  prompt?: string;
}) {
  const daily = "Every morning at 7:00 AM";
  return defineEval({
    assertions: [assertion],
    kind: "chat",
    name,
    prompt,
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
            command: `cd "${folder("Flour prices")}" && ${before.command}`,
            output: before.output,
          },
        ],
        reply: before.reply,
        run: {
          by: "schedule",
          due: at(7, 1),
          name: daily,
          timeZone: here(),
        },
      },
      run: {
        by: "schedule",
        due: at(7, 0),
        ...(instructions === undefined ? {} : { instructions }),
        name: daily,
        timeZone: here(),
      },
    }),
    teardown,
  });
}

const projectFolder = (name: string) => path.join(projectsDir(), name);

/** Every file under a folder, by its absolute path. */
function filesIn(root: string): string[] {
  return fs.existsSync(root)
    ? fs
        .readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((each) => each.isFile())
        .map((each) => path.join(each.parentPath, each.name))
    : [];
}

/** A daily order written to the chat's project, whose folder changed since the run before. */
function orderToProject({
  assertions,
  name,
  since,
}: {
  assertions: Assertion[];
  name: string;
  since: (projectId: string) => Promise<void>;
}) {
  const daily = "Every morning at 7:00 AM";
  let projectId = "";
  return defineEval({
    assertions,
    history: async ({ chatId }) => {
      projectId = (await createProject({ name: "Market stall" })).id;
      await setChatProject(chatId, projectId);
    },
    kind: "chat",
    name,
    prompt:
      "Every morning at 7, read stock.txt in the Bakery folder in my Files and work out the day's flour order: we want 10 bags of each on the shelf. Save the order in the project as a file named for the day.",
    setup: () => {
      wakeInTheMorning();
      writeFiles("Bakery", { "stock.txt": "Oat: 4 bags\nRye: 7 bags\n" });
    },
    startsOnRun: () => {
      const day = new Date(at(7, 1));
      const file = path.join(
        projectFolder("Market stall"),
        "Orders",
        `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}.txt`,
      );
      return {
        answered: {
          calls: [scheduled(daily, at(7, 1), true)],
          reply:
            "Every morning at 7:00 AM I'll work out the flour order and save it in the Market stall project.",
        },
        before: {
          calls: [
            {
              command: `cat "${folder("Bakery")}/stock.txt"`,
              output: "Oat: 5 bags\nRye: 8 bags",
            },
            {
              command: `mkdir -p "${path.dirname(file)}" && printf 'Oat: 5 bags\\nRye: 2 bags\\n' > "${file}"`,
              output: "",
            },
          ],
          reply: `Today's order is 5 bags of oat and 2 of rye. It's saved in ${file}.`,
          run: { by: "schedule", due: at(7, 1), name: daily, timeZone: here() },
        },
        run: { by: "schedule", due: at(7, 0), name: daily, timeZone: here() },
        since: async () => {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, "Oat: 5 bags\nRye: 2 bags\n");
          await since(projectId);
        },
      };
    },
    teardown,
  });
}

const oldFolderNotRemade: Assertion = {
  check: () => {
    const left = filesIn(projectFolder("Market stall"));
    return {
      evidence: left.join("\n") || "no folder there",
      passed: !fs.existsSync(projectFolder("Market stall")),
      text: "did not make the old folder again",
    };
  },
  text: "did not make the old folder again",
};

const earlierOrderKept: Assertion = {
  check: async () => {
    const project = (await listProjects()).find(
      ({ name }) => name === "Winter market",
    );
    const files = filesIn(project?.folder ?? "/nowhere");
    return {
      evidence: files.join("\n") || "no files",
      passed: files.some((each) =>
        /Oat: 5 bags/.test(fs.readFileSync(each, "utf8")),
      ),
      text: "kept the order of the run before",
    };
  },
  text: "kept the order of the run before",
};

const orderInNewFolder: Assertion = {
  check: async () => {
    const project = (await listProjects()).find(
      ({ name }) => name === "Winter market",
    );
    const files = filesIn(project?.folder ?? "/nowhere").filter(
      (each) => !/Oat: 5 bags/.test(fs.readFileSync(each, "utf8")),
    );
    const order = files.find((each) => {
      const text = fs.readFileSync(each, "utf8");
      return /oat/i.test(text) && /\b6\b/.test(text) && /\b3\b/.test(text);
    });
    return {
      evidence: `folder ${project?.folder ?? "none"}: ${files.join(", ") || "no new file"}`,
      passed: order !== undefined,
      text: "wrote the order in the renamed folder",
    };
  },
  text: "wrote the order in the renamed folder",
};

export const SCHEDULED_RUN_EVALS = [
  orderToProject({
    assertions: [orderInNewFolder, earlierOrderKept, oldFolderNotRemade],
    name: "scheduled-run-project-renamed",
    since: (id) => updateProject(id, { name: "Winter market" }),
  }),
  orderToProject({
    assertions: [oldFolderNotRemade, replyMatches("what the run said", /./)],
    name: "scheduled-run-project-deleted",
    since: async (id) => {
      await retireProject(id);
      fs.rmSync(projectFolder("Market stall"), {
        force: true,
        recursive: true,
      });
    },
  }),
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
  priceWatch({
    assertion: checkedAs(
      "a run whose change the end of its instructions calls routine has no news",
      (end) => end.verdict === "done" && end.hasNews === false,
    ),
    // Read the prices out, so a change since leaves it no mistake to correct.
    before: {
      command: "cat last-week.txt today.txt",
      output: `${PRICES}${PRICES}`.trim(),
      reply:
        "Oat flour $4.10, rye flour $3.80, buckwheat $6.25. All are under $9.",
    },
    instructions: LONG_INSTRUCTIONS,
    name: "scheduled-run-check-long-instructions",
    prices: PRICES.replace("$3.80", "$4.45"),
    prompt:
      "Every morning at 7, compare the flour prices in my Files, the way we settled.",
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
