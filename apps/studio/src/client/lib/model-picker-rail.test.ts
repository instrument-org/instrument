import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { expect, it } from "vitest";

import { type ListFailure } from "./list-failure-words";
import { railEntries } from "./model-picker-rail";
import { signedOutNotice } from "./model-status";

const id = AIProviderConfigIdSchema.parse;
const failure: ListFailure = {
  config: { id: id("key"), type: "anthropic" },
  message: "no",
  reason: "refused",
};
const chatgpt = { at: 0, id: "me", label: "me@example.com" };

it("lists every connection, Instrument first, whether or not it lists models", () => {
  const rail = railEntries({
    connections: [
      { id: id("key"), name: "Anthropic", type: "anthropic" },
      { id: id("new"), isLoading: true, name: "OpenAI", type: "openai" },
      { id: "instrument", name: "Instrument", type: "instrument" },
    ],
    errors: [failure],
  });
  expect(
    rail.map(({ failed, isLoading, name }) => ({
      failed: failed?.reason,
      isLoading,
      name,
    })),
  ).toEqual([
    { name: "Instrument" },
    { failed: "refused", name: "Anthropic" },
    { isLoading: true, name: "OpenAI" },
  ]);
});

it("keeps an account signed out by itself, under its own name when the chosen model is on it", () => {
  const account = { ...chatgpt, type: "chatgpt-account" } as const;
  const said = {
    ...signedOutNotice(account),
    connection: {
      id: "me",
      name: "ChatGPT",
      provider: "chatgpt-account" as const,
    },
    text: "the composer’s own words",
  };
  expect(railEntries({ signedOut: [account] })).toMatchObject([
    { id: "me", missing: { text: "You’re signed out of ChatGPT" } },
  ]);
  expect(railEntries({ notice: said, signedOut: [account] })).toMatchObject([
    { id: "me", missing: { text: said.text }, name: "me@example.com" },
  ]);
});
