import {
  type AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/client";
import { expect, it } from "vitest";

import { type ScheduledChat, stoppedWithout } from "./use-scheduled-chats-here";

const uri = (connection: string, model = "gpt-6.1-sol") =>
  AIGatewayModelURI.Schema.parse(
    `openai/${model}?provider=chatgpt-account&providerConfigId=${connection}`,
  );

/** A connection listing GPT-6.1 Sol, and Luna where it `hasLuna`. */
function listing(connection: string, { hasLuna = false } = {}) {
  const models = ["gpt-6.1-sol", ...(hasLuna ? ["gpt-6-luna"] : [])].map(
    (canonicalId) => ({
      canonicalId,
      params: { provider: "chatgpt-account", providerConfigId: connection },
      uri: uri(connection, canonicalId),
    }),
  );
  return {
    connection: { id: connection, type: "chatgpt-account" },
    // `as`: only what a route reads.
    models: models as unknown as AIGatewayModel.Type[],
  };
}

const here = (...listings: ReturnType<typeof listing>[]) => ({
  // `as`: the ids are made up.
  connections: listings.map(({ connection }) => connection) as never,
  models: listings.flatMap(({ models }) => models),
});

function scheduled(
  id: string,
  modelURI: AIGatewayModelURI.Type,
  { isChosenHere = true, paused = false } = {},
) {
  // `as`: only what is read of a chat and its schedule.
  return {
    chat: { id },
    isChosenHere,
    modelURI,
    schedule: { paused },
  } as unknown as ScheduledChat;
}

const stopped = (...given: Parameters<typeof stoppedWithout>) =>
  stoppedWithout(...given).map(({ chat }) => chat.id);

it("names the running chats on a model only the connection reaches", () => {
  const chats = [
    scheduled("sol", uri("work")),
    scheduled("luna", uri("work", "gpt-6-luna")),
    scheduled("paused", uri("work"), { paused: true }),
    scheduled("home", uri("home")),
  ];
  expect(
    stopped("work", chats, here(listing("work", { hasLuna: true }))),
  ).toEqual(["sol", "luna", "home"]);
  // Another account of the same kind lists Sol, so those runs go on there.
  expect(
    stopped(
      "work",
      chats,
      here(listing("work", { hasLuna: true }), listing("home")),
    ),
  ).toEqual(["luna"]);
});

it("leaves out a chat that has stopped already, and one that falls back to the default", () => {
  const luna = uri("work", "gpt-6-luna");
  const both = here(listing("work", { hasLuna: true }), listing("home"));
  expect(
    stopped("work", [scheduled("gone", luna)], {
      ...here(listing("home")),
      unavailable: new Set(["work"]),
    }),
  ).toEqual([]);
  const elsewhere = [scheduled("elsewhere", luna, { isChosenHere: false })];
  expect(stopped("work", elsewhere, both)).toEqual([]);
  expect(
    stopped("work", elsewhere, here(listing("work", { hasLuna: true }))),
  ).toEqual(["elsewhere"]);
});
