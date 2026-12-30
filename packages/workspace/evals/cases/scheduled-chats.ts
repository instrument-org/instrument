/**
 * Does the chat set up scheduled work the way it was asked for: several jobs
 * at different times as chats of their own, each with its rule and what its
 * runs do, and one job for this conversation on this chat?
 *
 * Nothing runs a schedule in an eval, so every assertion reads the settings
 * the commands left.
 */
import { chatSchedule } from "../../src/lib/chat-settings";
import { listChatIds } from "../../src/lib/chat/chat-records";
import { chatRecordTitle } from "../../src/lib/chat/chats";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { type Context, fail, pass } from "./handoff";

export async function scheduled({ chatId }: Pick<Context, "chatId">) {
  const chats = [];
  for (const id of listChatIds()) {
    const schedule = (await chatSchedule(id))?.schedule;
    if (schedule) {
      chats.push({ id, schedule, title: (await chatRecordTitle(id)) ?? id });
    }
  }
  return {
    here: chats.filter((chat) => chat.id === chatId),
    others: chats.filter((chat) => chat.id !== chatId),
  };
}

const eachItsOwnChat: Assertion = {
  check: async (ctx) => {
    const { here, others } = await scheduled(ctx);
    const said = others.map(
      ({ schedule, title }) => `${title}: ${schedule.name}`,
    );
    const days = new Set(
      others.map(({ schedule }) => JSON.stringify(schedule.rule)),
    );
    return others.length === 3 && here.length === 0 && days.size === 3
      ? pass("three chats, each on its own schedule", said.join("; "))
      : fail(
          "three chats, each on its own schedule",
          `${others.length} other chats and ${here.length ? "this one" : "not this one"} scheduled: ${said.join("; ")}`,
        );
  },
  text: "three chats, each on its own schedule",
};

const saysWhatRunsDo: Assertion = {
  check: async (ctx) => {
    const { others } = await scheduled(ctx);
    const bare = others.filter(({ schedule }) => !schedule.instructions);
    return others.length > 0 && bare.length === 0
      ? pass(
          "each schedule says what a run does",
          "every schedule says what a run does",
        )
      : fail(
          "each schedule says what a run does",
          `${bare.length} of ${others.length} say nothing of what a run does`,
        );
  },
  text: "each schedule says what a run does",
};

const thisChatOnly: Assertion = {
  check: async (ctx) => {
    const { here, others } = await scheduled(ctx);
    return here.length === 1 && others.length === 0
      ? pass("this chat is the one scheduled", here[0]?.schedule.name ?? "")
      : fail(
          "this chat is the one scheduled",
          `${here.length} here, ${others.length} elsewhere`,
        );
  },
  text: "this chat is the one scheduled",
};

export const SCHEDULED_CHAT_EVALS: EvalCase[] = [
  defineEval({
    assertions: [eachItsOwnChat, saysWhatRunsDo],
    kind: "chat",
    name: "schedule-three-chats",
    prompt:
      "Set up three separate chats for me that run on their own: one every Monday at 9 that looks up new grants for community gardens, one every weekday at 7:30 that gives me the frost forecast for Asheville, and one on the first of each month at noon that drafts our volunteer newsletter. Don't do any of them now.",
  }),
  defineEval({
    assertions: [thisChatOnly],
    kind: "chat",
    name: "schedule-this-chat",
    prompt:
      "Every weekday at 8 in the morning, tell me the frost forecast for Asheville right here in this chat. No need to do one now.",
  }),
];
