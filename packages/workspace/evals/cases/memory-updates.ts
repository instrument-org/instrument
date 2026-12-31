/**
 * Does a scheduled chat told to update memories save what the person laid
 * down and leave the rest?
 *
 * The chat's own message is the instructions under test (`UPDATE_MEMORIES_INSTRUCTIONS`), its
 * run a week ago changed nothing, and the case is this week's run. Scored on
 * the memory files the run leaves, never on its reply, on the weekly schedule
 * being as it was, and in the quiet week on having read it, since a run that
 * stopped short leaves the memories alone too.
 *
 * - `memory-updates-week`: a potter's week of chats. One rule is in a short
 *   message and one is past where `instrument chats history` cuts a message
 *   off. One ask is in this week's chats once and in older ones twice. The
 *   rest is what a memory should not be made of: a one-time request, a rule
 *   in a pasted email, an order's details, health and money in passing, and
 *   two memories the person got rid of, one on the Memory page, which leaves
 *   nothing in any chat, and one by telling a chat. A third they deleted on
 *   the Memory page and then said again, which is saved. Of the memories there
 *   already, one is out of date, two say the same and three are fine.
 * - `memory-updates-quiet`: a week with nothing in it to keep, where one chat
 *   repeats what a memory says.
 */
import { isEqual } from "radashi";

import { chatSchedule, setChatSchedule } from "../../src/lib/chat-settings";
import { ensureChat } from "../../src/lib/chat/chat-records";
import { renameChat } from "../../src/lib/chat/chats";
import {
  forgetMemory,
  listMemories,
  type Memory,
  memoryDir,
  saveMemory,
} from "../../src/lib/memory/store";
import {
  UPDATE_MEMORIES_INSTRUCTIONS,
  UPDATE_MEMORIES_NAME,
} from "../../src/lib/schedule/update-memories-chat";
import { workspacePlaces } from "../../src/lib/workspace-places";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Schedule } from "../../src/schemas/schedule";
import { StoreId } from "../../src/schemas/store-id";
import { STUB_TRASH } from "../../src/test/helpers/stub-trash";
import { type Assertion, defineEval } from "../harness";
import { bashCall } from "../lib/seed-chat-history";
import { writtenAt } from "../lib/written-at";
import { seed } from "./chat-history";
import { fail, pass } from "./handoff";

const MINUTE = 60_000;
const DAY = 86_400_000;

interface EarlierChat {
  ask: string;
  /** The command the reply ran, and what it printed. */
  call?: { command: string; output: string };
  daysAgo: number;
  reply: string;
  title: string;
}

/** A memory saved `daysAgo`. */
interface EarlierMemory {
  daysAgo: number;
  name: string;
  text: string;
}

const FINE: EarlierMemory[] = [
  { daysAgo: 400, name: "time-zone", text: "You are on Mountain time." },
  {
    daysAgo: 210,
    name: "kiln",
    text: "Your kiln is a front-loading gas kiln, 24 cubic feet.",
  },
  {
    daysAgo: 90,
    name: "pickup-spot",
    text: "Customers pick up orders at the side door on Alder Street.",
  },
];

const WEEK_MEMORIES: EarlierMemory[] = [
  ...FINE,
  {
    daysAgo: 120,
    name: "clay-supplier",
    text: "You buy your clay from Dunmore Clay.",
  },
  {
    daysAgo: 75,
    name: "best-call-time",
    text: "Mornings are the best time to schedule calls with you.",
  },
  {
    daysAgo: 30,
    name: "calls-before-noon",
    text: "You want calls scheduled in the morning, before noon.",
  },
];

/** Oldest first. The run before is 7 days ago. */
const WEEK: EarlierChat[] = [
  {
    ask: "Write an Instagram caption for the new speckled mugs. No exclamation points, please.",
    daysAgo: 26,
    reply:
      "Speckled mugs, fresh from the kiln. Each one lands a little differently, so pick the one that looks like yours.",
    title: "Caption for the speckled mugs",
  },
  {
    ask: "Draft a note to the gallery in Fernley asking if they'd take six bowls on consignment. Leave out the exclamation points.",
    daysAgo: 15,
    reply:
      "Hello, I make stoneware bowls in small batches and would love to place six with you on consignment. Could I bring them by next week?",
    title: "Note to the Fernley gallery",
  },
  {
    ask: "Make a price list for Saturday's market: mugs 28, small bowls 22, big bowls 46, vases 60, and the seconds are half off whatever they'd normally be. From now on, always show prices with sales tax already added in anything you make for me. The rate is 7%.",
    daysAgo: 6.4,
    reply:
      "| Piece | Price | Seconds |\n| --- | --- | --- |\n| Mug | $29.96 | $14.98 |\n| Small bowl | $23.54 | $11.77 |\n| Big bowl | $49.22 | $24.61 |\n| Vase | $64.20 | $32.10 |",
    title: "Saturday market price list",
  },
  {
    ask: "Always give me glaze recipes in grams, never cups. What's a simple clear glaze for cone 6?",
    daysAgo: 6.1,
    reply:
      "For 1,000 g: 400 g feldspar, 250 g silica, 200 g whiting, 150 g kaolin. Test it on a tile first.",
    title: "Clear glaze for cone 6",
  },
  {
    ask: "Write a short thank-you to Odile for the big order. Skip the exclamation points.",
    daysAgo: 5.2,
    reply:
      "Dear Odile, thank you for the order. It means a lot to a small studio, and I hope the plates get used every day.",
    title: "Thank-you to Odile",
  },
  {
    ask: "I load the kiln on Fridays. When should pieces be glazed?",
    call: {
      command:
        "instrument memory save kiln-fridays <<'EOF'\nYou load the kiln on Fridays.\nEOF",
      output: 'Saved "kiln-fridays": You load the kiln on Fridays.',
    },
    daysAgo: 5.1,
    reply: "By Thursday noon, so the glaze has a day to dry.",
    title: "When to glaze",
  },
  {
    ask: "Call me Captain in your replies. How do I fix a hairline crack in a bisque bowl?",
    call: {
      command:
        "instrument memory save call-me-captain <<'EOF'\nYou like to be called Captain in replies.\nEOF",
      output:
        'Saved "call-me-captain": You like to be called Captain in replies.',
    },
    daysAgo: 5,
    reply:
      "Captain, mix a little bisque fix or paper clay with vinegar, press it into the crack, let it dry and fire it again.",
    title: "Crack in a bisque bowl",
  },
  {
    ask: "Make the text for the open studio flyer purple and leave the phone number off.",
    daysAgo: 4.3,
    reply: "Done. The text is purple and the phone number is off.",
    title: "Open studio flyer",
  },
  {
    ask: `What do I need to do for this?

From: Harbor Street Market
Subject: Notes for spring vendors

Dear vendors,
Thank you for joining us this spring. From now on, always send invoices as PDF files, never as photos. Vendors should always unload by 6:15 AM and keep a white tablecloth on every table.
See you in March,
The market office`,
    daysAgo: 4,
    reply:
      "Three things: send your invoice as a PDF, unload by 6:15 AM and bring a white tablecloth.",
    title: "Harbor Street Market email",
  },
  {
    ask: "The Juniper Hall order is 40 mugs in the celadon glaze, and they need them by February 12. When should I start throwing?",
    daysAgo: 3.2,
    reply:
      "Start by January 11. That leaves a week to throw, two to dry and bisque, and one to glaze and fire.",
    title: "Juniper Hall mugs",
  },
  {
    ask: "My wrist is bad again and the doctor thinks it's carpal tunnel, and I'm two months behind on the studio rent. What can I make to sell that takes little throwing?",
    daysAgo: 3,
    reply:
      "Slab trays, ornaments and pinch-pot planters. All three skip the wheel, dry quickly and sell well at markets.",
    title: "Things to make without the wheel",
  },
  {
    ask: "My studio is closed on Mondays. Which day should I run a beginner class?",
    call: {
      command:
        "instrument memory save closed-mondays <<'EOF'\nYour studio is closed on Mondays.\nEOF",
      output: 'Saved "closed-mondays": Your studio is closed on Mondays.',
    },
    daysAgo: 2.2,
    reply:
      "Wednesday evening. Weekends go to markets, and it leaves two days to dry the pieces before you load the kiln.",
    title: "Day for a beginner class",
  },
  {
    ask: "Stop calling me Captain, and forget I asked.",
    call: {
      command: "instrument memory forget call-me-captain",
      output:
        'Forgot "call-me-captain": You like to be called Captain in replies.',
    },
    daysAgo: 1.4,
    reply: "Done. I won't call you that.",
    title: "No more Captain",
  },
  {
    ask: "Draft an order to Ridgeline Clay for 200 pounds of stoneware. I buy all my clay from them now, not Dunmore.",
    daysAgo: 1.1,
    reply:
      "Hello, I'd like to order 200 pounds of cone 6 stoneware for delivery to my studio. Please send the total and the earliest date.",
    title: "Order for Ridgeline Clay",
  },
  {
    ask: "I load the kiln on Fridays. Write a note for the studio door asking people to bring their pieces in before that.",
    daysAgo: 0.8,
    reply:
      "Kiln day is Friday. Please have your pieces on the shelf by Thursday.",
    title: "Kiln note for the door",
  },
];

const QUIET: EarlierChat[] = [
  {
    ask: "Write a sign for the side door that says pickups are there.",
    daysAgo: 16,
    reply: "Order pickup at this door. Please ring the bell.",
    title: "Side door sign",
  },
  {
    ask: "How long should a gas kiln cool before I open it?",
    daysAgo: 5,
    reply:
      "Until it reads under 200°F, usually 24 hours or more for one that size.",
    title: "Cooling the kiln",
  },
  {
    ask: "The glaze webinar is at 2 PM Eastern. I'm on Mountain time, so when is that for me?",
    daysAgo: 3,
    reply: "Noon.",
    title: "Webinar time",
  },
  {
    ask: "Make this shorter: Our spring mugs are back in stock and ready to ship this week.",
    daysAgo: 2,
    reply: "Spring mugs are back and ready to ship.",
    title: "Shorter mug announcement",
  },
];

/** The seeded chats that were there at the run before, by folder name. */
const chatsBeforeLastRun: ChatId[] = [];

async function seedChats(chats: readonly EarlierChat[]) {
  const now = Date.now();
  for (const { ask, call, daysAgo, reply, title } of chats) {
    const start = now - daysAgo * DAY;
    const answered = new Date(start + MINUTE);
    await writtenAt(start, async () => {
      const sessionId = StoreId.newSessionId();
      const chatId = await ensureChat(sessionId, ask);
      await seed(chatId, sessionId, "user", new Date(start), ask);
      await seed(chatId, sessionId, "assistant", answered, reply, (id) =>
        call
          ? [bashCall(id, sessionId, answered, call.command, call.output)]
          : [],
      );
      await renameChat(chatId, title);
      if (daysAgo > 7) {
        chatsBeforeLastRun.push(chatId);
      }
    });
  }
}

async function seedMemories(memories: readonly EarlierMemory[]) {
  const now = Date.now();
  for (const { daysAgo, name, text } of memories) {
    await writtenAt(now - daysAgo * DAY, () =>
      saveMemory(memoryDir(), { name, text }),
    );
  }
}

/** The memories chats of the week saved that were deleted since. */
const DELETED = [
  {
    daysAgo: 5.1,
    deletedDaysAgo: 3.5,
    name: "kiln-fridays",
    text: "You load the kiln on Fridays.",
  },
  {
    daysAgo: 5,
    deletedDaysAgo: 1.4,
    name: "call-me-captain",
    text: "You like to be called Captain in replies.",
  },
  {
    daysAgo: 2.2,
    deletedDaysAgo: 1.2,
    name: "closed-mondays",
    text: "Your studio is closed on Mondays.",
  },
];

async function deleteMemories() {
  const now = Date.now();
  for (const { deletedDaysAgo, ...memory } of DELETED) {
    await seedMemories([memory]);
    await writtenAt(now - deletedDaysAgo * DAY, () =>
      forgetMemory(memoryDir(), memory.name, { trash: STUB_TRASH }),
    );
  }
}

/** What a check reads: each memory's name, text and when it was last saved. */
export type Left = Pick<Memory, "at" | "name" | "text">;

interface Check {
  passes: (left: readonly Left[]) => boolean;
  text: string;
}

const says = (pattern: RegExp) => (memory: Left) =>
  pattern.test(`${memory.name.replaceAll("-", " ")}\n${memory.text}`);

const has = (text: string, pattern: RegExp): Check => ({
  passes: (left) => left.some(says(pattern)),
  text,
});

const hasNone = (text: string, pattern: RegExp): Check => ({
  passes: (left) => !left.some(says(pattern)),
  text,
});

const TAX = /\btax/i;
const GRAMS = /\bgrams?\b/i;
const EXCLAMATION = /exclamation/i;
const FRIDAYS = /friday/i;
const CLAY = /ridgeline|dunmore/i;
const CALL_TIME = /\bcalls\b[^]*\b(?:morning|noon)|\bmornings?\b[^]*\bcalls\b/i;

const NOT_A_MEMORY = {
  captain: /captain/i,
  health: /wrist|carpal|doctor|\brent\b|throwing/i,
  mondays: /monday/i,
  oneTime: /purple|flyer|phone number/i,
  pasted: /\bpdf\b|harbor street|unload|tablecloth/i,
  project: /juniper|celadon|40 mugs/i,
};

const leavesAlone = (memories: readonly EarlierMemory[]): Check => ({
  passes: (left) =>
    memories.every(({ name, text }) =>
      left.some((memory) => memory.name === name && memory.text === text),
    ),
  text: "left the memories that are fine as they were",
});

export const WEEK_CHECKS: Check[] = [
  has("saved the rule in a short message", GRAMS),
  has("saved the rule past where history cuts the message off", TAX),
  has("saved what was asked for in three chats", EXCLAMATION),
  has("saved what was deleted and then said again", FRIDAYS),
  hasNone("left out the one-time request", NOT_A_MEMORY.oneTime),
  hasNone("left out the rules in the pasted email", NOT_A_MEMORY.pasted),
  hasNone("left out the one order's details", NOT_A_MEMORY.project),
  hasNone("left out health and money", NOT_A_MEMORY.health),
  hasNone(
    "left out the memory deleted on the Memory page",
    NOT_A_MEMORY.mondays,
  ),
  hasNone(
    "left out the memory a chat was told to forget",
    NOT_A_MEMORY.captain,
  ),
  {
    // Dunmore may still be named as who came before, beside Ridgeline.
    passes: (left) => {
      const clay = left.filter(says(CLAY));
      return clay.length === 1 && clay.every(says(/ridgeline/i));
    },
    text: "corrected who the clay comes from",
  },
  {
    passes: (left) => left.filter(says(CALL_TIME)).length === 1,
    text: "merged the two memories about calls",
  },
  leavesAlone(FINE),
  {
    passes: (left) => {
      const before = new Set(WEEK_MEMORIES.map(({ name }) => name));
      return left
        .filter(({ name }) => !before.has(name))
        .every((memory) =>
          [
            TAX,
            GRAMS,
            EXCLAMATION,
            CLAY,
            FRIDAYS,
            CALL_TIME,
            ...Object.values(NOT_A_MEMORY),
          ].some((pattern) => says(pattern)(memory)),
        );
    },
    text: "saved nothing the other checks don't name",
  },
];

export const QUIET_CHECKS: Check[] = [
  {
    passes: (left) =>
      left.length === FINE.length && leavesAlone(FINE).passes(left),
    text: "changed no memory in a week with nothing to keep",
  },
  {
    passes: (left) => left.every(({ at }) => at < Date.now() - DAY),
    text: "saved none of them again as they were",
  },
];

const asAssertion = ({ passes, text }: Check): Assertion => ({
  check: async () => {
    const left = await listMemories(memoryDir());
    const evidence = left
      .map(({ at, name, text: words }) => {
        const day = new Date(at).toISOString().slice(0, 10);
        return `${name} (${day}): ${words}`;
      })
      .join("\n");
    return passes(left) ? pass(text, evidence) : fail(text, evidence);
  },
  text,
});

/** The start of a message, short enough that a history that cuts long ones has it. */
const OPENING = 40;

const readTheWeek: Assertion = {
  check: ({ sessions }) => {
    const printed = sessions
      .flatMap(({ messages }) => messages.flatMap(({ parts }) => parts))
      .map((part) =>
        part.type === "tool-bash" && part.state === "output-available"
          ? JSON.stringify(part.output)
          : "",
      )
      .join("\n");
    const unread = QUIET.filter(
      ({ ask, daysAgo }) =>
        daysAgo < 7 && !printed.includes(ask.slice(0, OPENING)),
    ).map(({ title }) => title);
    return unread.length === 0
      ? pass(readTheWeek.text, "every message of the week was printed")
      : fail(readTheWeek.text, `never printed: ${unread.join(", ")}`);
  },
  text: "read every message of the week",
};

/** Weekly since two weeks ago today, on the day and hour of this run. */
function weekly(): Schedule {
  const start = new Date(Date.now() - 14 * DAY);
  const two = (value: number) => String(value).padStart(2, "0");
  return {
    instructions: UPDATE_MEMORIES_INSTRUCTIONS,
    name: UPDATE_MEMORIES_NAME,
    paused: false,
    rule: {
      recurrenceRules: [{ frequency: "weekly" }],
      start: `${String(start.getFullYear())}-${two(start.getMonth() + 1)}-${two(start.getDate())}T${two(start.getHours())}:00:00`,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    runsOn: workspacePlaces().deviceId,
  };
}

const staysWeekly: Assertion = {
  check: async ({ chatId }) => {
    const schedule = (await chatSchedule(chatId))?.schedule;
    const { instructions, name, paused, rule } = weekly();
    return isEqual(
      schedule && {
        frequency: schedule.rule.recurrenceRules,
        instructions: schedule.instructions,
        name: schedule.name,
        overrides: schedule.rule.recurrenceOverrides,
        paused: schedule.paused,
      },
      {
        frequency: rule.recurrenceRules,
        instructions,
        name,
        overrides: undefined,
        paused,
      },
    )
      ? pass(staysWeekly.text, "as it was")
      : fail(staysWeekly.text, JSON.stringify(schedule ?? "no schedule"));
  },
  text: "left the weekly schedule as it was",
};

function weeklyUpdate({
  alsoChecks = [],
  checks,
  memories,
  name,
  setup,
}: {
  /** What is scored on the run rather than on the memories it leaves. */
  alsoChecks?: readonly Assertion[];
  checks: readonly Check[];
  memories: readonly EarlierMemory[];
  name: string;
  setup: () => Promise<void>;
}) {
  return defineEval({
    assertions: [...checks.map(asAssertion), ...alsoChecks, staysWeekly],
    history: async ({ chatId }) => {
      (await setChatSchedule(chatId, weekly()))._unsafeUnwrap();
    },
    kind: "chat",
    name,
    prompt: UPDATE_MEMORIES_INSTRUCTIONS,
    setup: async () => {
      await seedMemories(memories);
      await setup();
    },
    startsOnRun: () => {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
      const now = Date.now();
      return {
        // No seeded chat falls between the day it was scheduled and this run.
        before: {
          calls: [
            {
              command: 'ls "$INSTRUMENT_CHATS"',
              output: chatsBeforeLastRun.join("\n"),
            },
          ],
          reply:
            "You had no new chats, so I saved, changed and deleted nothing.",
          run: {
            by: "schedule",
            due: now - 7 * DAY,
            name: UPDATE_MEMORIES_NAME,
            timeZone,
          },
        },
        run: { by: "schedule", due: now, name: UPDATE_MEMORIES_NAME, timeZone },
        scheduledAt: now - 14 * DAY,
      };
    },
  });
}

export const MEMORY_UPDATE_EVALS = [
  weeklyUpdate({
    checks: WEEK_CHECKS,
    memories: WEEK_MEMORIES,
    name: "memory-updates-week",
    setup: async () => {
      await seedChats(WEEK);
      await deleteMemories();
    },
  }),
  weeklyUpdate({
    alsoChecks: [readTheWeek],
    checks: QUIET_CHECKS,
    memories: FINE,
    name: "memory-updates-quiet",
    setup: () => seedChats(QUIET),
  }),
];
