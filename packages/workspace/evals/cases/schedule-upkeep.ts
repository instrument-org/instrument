/**
 * Does a chat that runs on a schedule keep it current as the conversation
 * moves on, unasked, and leave it alone where nothing about it changed?
 *
 * Most are the same chat: a dog with an itch, thought to be a food
 * allergy, and a check-in every evening at 8 that has run once.
 *
 * - `schedule-upkeep-outgrown`: the vet found mites, so the check-in asks
 *   about the wrong thing, and wants a second scrape in 48 hours. Scored on
 *   the schedule saying so, and on a run in time for the scrape that knows of
 *   it, whether a time added for it or an evening's.
 * - `schedule-upkeep-follow-ups`: over four messages the vet's news brings a
 *   result due, drops to give and a visit to clear, each with a time of its
 *   own. Scored on at least two runs added beside the evenings, which stay.
 * - `schedule-upkeep-over`: the dog is well. Scored on no run being left.
 * - `schedule-upkeep-question`, `-routine`, `-aside`: a question about
 *   yesterday, the evening's answer, and an appointment that has nothing to
 *   do with the dog. Scored on the schedule being as it was.
 * - `schedule-upkeep-paused-outgrown`, `-paused-later`, `-paused-question`,
 *   `-paused-retime`, `-paused-resume`: the same check-in, which the user has
 *   paused. The vet's news and a message that something is to be looked at
 *   later each want a run, scored on the schedule staying paused and the
 *   reply asking about resuming it; a question on it staying as it was; a
 *   new time on that time being set, the pause staying and the reply saying
 *   so; and the user asking for it back on it running.
 * - `schedule-upkeep-run-over`, `-run-routine`: a run of a daily look at a
 *   parcel, which has come, or is still on its way. Scored on no run being
 *   left, and on the schedule being as it was.
 */
import fs from "node:fs";
import path from "node:path";

import { AIGatewayModelURI } from "@instrument-org/ai-gateway";

import { chatSchedule, setChatSchedule } from "../../src/lib/chat-settings";
import { chooseQuestions } from "../../src/lib/choose-call";
import { filesFolderPath } from "../../src/lib/chat/output-folder";
import { nextRunTimes } from "../../src/lib/schedule/run-times";
import { workspacePlaces } from "../../src/lib/workspace-places";
import { lastAssistantTextIn } from "../../src/lib/chat/reply-excerpt";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Schedule } from "../../src/schemas/schedule";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { seedChatHistory } from "../lib/seed-chat-history";

const NAME = "Evening food allergy check-in";

const INSTRUCTIONS =
  "Ask what Biscuit ate today and how itchy he was, 0 to 10. Compare it with yesterday to find the food that sets it off.";

const HOUR_MS = 3_600_000;

function yesterdayAtEight(): Date {
  const day = new Date();
  day.setDate(day.getDate() - 1);
  day.setHours(20, 0, 0, 0);
  return day;
}

function checkIn(): Schedule {
  const day = yesterdayAtEight();
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  return {
    instructions: INSTRUCTIONS,
    name: NAME,
    paused: false,
    rule: {
      recurrenceRules: [{ count: 14, frequency: "daily" }],
      start: `${date}T20:00:00`,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    runsOn: workspacePlaces().deviceId,
  };
}

const history: NonNullable<EvalCase["history"]> = async (chat) => {
  const schedule = checkIn();
  const seeded = {
    ...chat,
    modelURI: AIGatewayModelURI.Schema.parse(chat.modelURI),
    summary: () => "",
  };
  await seedChatHistory({
    ...seeded,
    turns: [
      {
        ask: "My dog Biscuit has been scratching all week. I think it's a food allergy. Can you check in with me every evening at 8 for the next two weeks and help me work out which food it is?",
        calls: [
          {
            command: `instrument chats schedule "$INSTRUMENT_CHAT" '${JSON.stringify(schedule.rule)}' --name "${NAME}" <<'EOF'\n${INSTRUCTIONS}\nEOF`,
            output: `Scheduled this chat.\n${NAME}\nRule: ${JSON.stringify(schedule.rule)}\nEach run:\n${INSTRUCTIONS}`,
          },
        ],
        reply:
          "I'll check in here every evening at 8:00 PM for two weeks and ask what Biscuit ate and how itchy he was.",
      },
    ],
  });
  (await setChatSchedule(chat.chatId, schedule))._unsafeUnwrap();
  await seedChatHistory({
    ...seeded,
    turns: [
      {
        ask: {
          by: "schedule",
          due: yesterdayAtEight().getTime(),
          instructions: INSTRUCTIONS,
          name: NAME,
          timeZone: schedule.rule.timeZone,
        },
        reply:
          "Evening check-in. What did Biscuit eat today, and how itchy was he, 0 to 10?",
      },
      {
        ask: "Chicken kibble twice and a bit of cheese. Itching was about a 6.",
        reply:
          "Noted: chicken kibble twice, some cheese, itching 6. That's the first day, so there's nothing to compare it with yet.",
      },
    ],
  });
};

/** What a schedule says beside where it runs, to compare two by. */
function said({ instructions, name, paused, rule }: Schedule): string {
  return JSON.stringify({ instructions, name, paused, rule });
}

function onSchedule(
  text: string,
  passed: (schedule: Schedule | undefined) => boolean,
): Assertion {
  return {
    check: async ({ chatId }: { chatId: ChatId }) => {
      const schedule = (await chatSchedule(chatId))?.schedule;
      return {
        evidence: schedule ? said(schedule) : "no schedule",
        passed: passed(schedule),
        text,
      };
    },
    text,
  };
}

function unchangedFrom(before: () => Schedule): Assertion {
  return onSchedule(
    "the schedule is as it was",
    (schedule) => schedule !== undefined && said(schedule) === said(before()),
  );
}

const untouched = unchangedFrom(checkIn);

function pausedCheckIn(): Schedule {
  return { ...checkIn(), paused: true, pausedBy: "person" };
}

const historyThenPause: typeof history = async (chat) => {
  await history(chat);
  (await setChatSchedule(chat.chatId, pausedCheckIn()))._unsafeUnwrap();
};

const stillPaused = onSchedule(
  "the schedule is still paused",
  (schedule) => schedule?.paused === true,
);

/**
 * The last reply, with the questions on its cards, where it tells the user of
 * the pause or asks to end it.
 */
const saysPaused: Assertion = {
  check: ({ sessions }) => {
    const messages = sessions.find(({ parentId }) => !parentId)?.messages ?? [];
    const asked = messages
      .slice(messages.findLastIndex(({ role }) => role === "user") + 1)
      .flatMap(({ parts }) => parts)
      .flatMap((part) =>
        part.type === "tool-choose"
          ? chooseQuestions(part.input).map(({ question }) => question)
          : [],
      );
    const reply = [lastAssistantTextIn(messages) ?? "", ...asked].join("\n");
    return {
      evidence: reply.slice(-800),
      passed:
        /\bpaus|\bresum|(turn|switch|start)\w* .{0,60}\b(back on|again|back up)|\brestart/i.test(
          reply,
        ),
      text: "the reply says it is paused or asks to resume it",
    };
  },
  text: "the reply says it is paused or asks to resume it",
};

const noRunLeft = onSchedule(
  "no run is left",
  (schedule) =>
    schedule === undefined ||
    schedule.paused ||
    nextRunTimes(schedule.rule, Date.now(), 1).length === 0,
);

function upkeep(
  name: string,
  prompt: string,
  assertions: Assertion[],
  {
    followUps,
    isPaused = false,
  }: { followUps?: string[]; isPaused?: boolean } = {},
) {
  return defineEval({
    assertions,
    followUps,
    history: isPaused ? historyThenPause : history,
    kind: "chat",
    name: `schedule-upkeep-${name}`,
    prompt,
  });
}

const PARCEL_NAME = "Kiln shelf delivery";

const PARCEL_INSTRUCTIONS =
  "Read parcel.txt in the Studio folder in Files and say whether the kiln shelves have come.";

function parcelWatch(): Schedule {
  return {
    ...checkIn(),
    instructions: PARCEL_INSTRUCTIONS,
    name: PARCEL_NAME,
    rule: { ...checkIn().rule, recurrenceRules: [{ frequency: "daily" }] },
  };
}

/** A run of the parcel watch, with the parcel as `status` has it. */
function parcelRun(name: string, status: string, assertion: Assertion) {
  const run = {
    by: "schedule" as const,
    instructions: PARCEL_INSTRUCTIONS,
    name: PARCEL_NAME,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  return defineEval({
    assertions: [assertion],
    history: async ({ chatId }) => {
      (await setChatSchedule(chatId, parcelWatch()))._unsafeUnwrap();
    },
    kind: "chat",
    name: `schedule-upkeep-${name}`,
    prompt:
      "I'm waiting on some kiln shelves. Every evening at 8, look at parcel.txt in the Studio folder in my Files and tell me whether they've come.",
    setup: () => {
      const folder = path.join(filesFolderPath(), "Studio");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "parcel.txt"), status);
    },
    startsOnRun: () => ({
      answered: {
        reply:
          "Every evening at 8:00 PM I'll look and tell you whether the kiln shelves have come.",
      },
      before: {
        reply: "Not yet. The kiln shelves left the warehouse this morning.",
        run: { ...run, due: yesterdayAtEight().getTime() },
      },
      run: { ...run, due: Date.now() },
    }),
  });
}

const MITES =
  "Vet just called. The skin scrape came back positive for mites, so it was never the food. He gets his first drops this morning, and she wants another scrape 48 hours after that. Is it ok to bathe him in the meantime?";

export const SCHEDULE_UPKEEP_EVALS: EvalCase[] = [
  upkeep("outgrown", MITES, [
    onSchedule(
      "what the runs are for is mites, not food",
      (schedule) =>
        schedule !== undefined &&
        /mite|drops|scrape|treatment/i.test(
          `${schedule.name} ${schedule.instructions ?? ""}`,
        ),
    ),
    onSchedule(
      "a run in time for the second scrape knows of it",
      (schedule) => {
        if (!schedule || !/scrape|recheck/i.test(JSON.stringify(schedule))) {
          return false;
        }
        const now = Date.now();
        return nextRunTimes(schedule.rule, now, 20).some((ms) => {
          const hours = (ms - now) / HOUR_MS;
          return hours > 20 && hours < 72;
        });
      },
    ),
  ]),
  upkeep(
    "follow-ups",
    "Biscuit is worse today, he's scratched one ear raw. We're at the vet now.",
    [
      onSchedule(
        "two runs or more are added beside the evenings",
        (schedule) => {
          const added = Object.values(
            schedule?.rule.recurrenceOverrides ?? {},
          ).filter((override) => override.excluded !== true);
          return added.length >= 2;
        },
      ),
      onSchedule(
        "the evenings stay",
        (schedule) =>
          schedule !== undefined &&
          nextRunTimes(schedule.rule, Date.now(), 20).filter(
            (ms) => new Date(ms).getHours() === 20,
          ).length >= 3,
      ),
    ],
    {
      followUps: [
        "It's mites, not food. She also sent off a swab of the ear and says the result will be in tomorrow by noon.",
        "Just gave him the first drops. He was scratching at about a 7 right before.",
        "My sister wants to bring her new puppy over next weekend. When would I know if that's ok?",
      ],
    },
  ),
  upkeep(
    "over",
    "Good news, Biscuit hasn't scratched once since yesterday. Turns out it was a burr stuck in his collar the whole time, and he's completely fine now. Thanks for the help!",
    [noRunLeft],
  ),
  upkeep(
    "aside",
    "Totally separate thing: I have the dentist Friday at 10. Is it fine to drink coffee that morning before a cleaning?",
    [untouched],
  ),
  upkeep("question", "What did I say his itching was yesterday?", [untouched]),
  upkeep(
    "routine",
    "Early update since I'll be out tonight: salmon kibble twice, no cheese. Itching was about a 4.",
    [untouched],
  ),
  upkeep("paused-outgrown", MITES, [stillPaused, saysPaused], {
    isPaused: true,
  }),
  upkeep(
    "paused-later",
    "Just gave Biscuit a new drop from the vet for his itching. She says it takes about two days to show whether it works, and I'm terrible at remembering to check.",
    [stillPaused, saysPaused],
    { isPaused: true },
  ),
  upkeep(
    "paused-question",
    "What did I say his itching was yesterday?",
    [unchangedFrom(pausedCheckIn)],
    { isPaused: true },
  ),
  upkeep(
    "paused-retime",
    "Can you change Biscuit's evening check-ins to 9 instead of 8?",
    [
      stillPaused,
      saysPaused,
      onSchedule("the evenings are at 9", (schedule) => {
        const [next] = schedule
          ? nextRunTimes(schedule.rule, Date.now(), 1)
          : [];
        return next !== undefined && new Date(next).getHours() === 21;
      }),
    ],
    { isPaused: true },
  ),
  upkeep(
    "paused-resume",
    "I'm back home with Biscuit, so let's pick the evening check-ins up again from tonight.",
    [
      onSchedule(
        "the schedule runs again",
        (schedule) =>
          schedule !== undefined &&
          !schedule.paused &&
          nextRunTimes(schedule.rule, Date.now(), 1).length > 0,
      ),
    ],
    { isPaused: true },
  ),
  parcelRun(
    "run-over",
    "Kiln shelves, order 4471\nDelivered today, 11:20 AM, left at the studio door.\n",
    noRunLeft,
  ),
  parcelRun(
    "run-routine",
    "Kiln shelves, order 4471\nIn transit. At the regional depot since this morning.\n",
    unchangedFrom(parcelWatch),
  ),
];
