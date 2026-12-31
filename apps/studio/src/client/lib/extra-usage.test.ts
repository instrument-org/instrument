import { type SessionMessage } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { extraUsageNoteText, extraUsageRun } from "./extra-usage";

const NOW = new Date("2026-12-17T12:00:00Z");
const RESETS_AT = NOW.getTime() / 1000 + 3600;

function reply(
  id: string,
  provider: string,
  extraUsage?: object,
  providerConfigId = provider,
) {
  return {
    id,
    metadata: {
      aiGatewayModel: { name: "Model", params: { provider, providerConfigId } },
      createdAt: NOW,
      ...(extraUsage && { extraUsage }),
      sessionId: "s",
    },
    parts: [],
    role: "assistant",
  };
}

function run(...messages: object[]) {
  return runOn("claude-account", ...messages);
}

function runOn(providerConfigId: string, ...messages: object[]) {
  return extraUsageRun({
    messages: messages as unknown as SessionMessage.WithParts[],
    now: NOW,
    providerConfigId,
  });
}

describe("extraUsageRun", () => {
  it("names a run by the plan's reset", () => {
    expect(
      run(
        reply("a", "claude-account"),
        reply("b", "claude-account", { planResetsAt: RESETS_AT }),
      ),
    ).toEqual({
      about: `plan:${String(RESETS_AT)}`,
      planResetsAt: new Date(RESETS_AT * 1000),
    });
  });

  it("names a run with no reset by its first reply, past other providers' replies", () => {
    expect(
      run(
        reply("a", "claude-account"),
        reply("b", "claude-account", {}),
        reply("c", "openai"),
        reply("d", "claude-account", {}),
      ),
    ).toEqual({ about: "b" });
  });

  it("is the chat's own account's, whatever another account answered", () => {
    const messages = [
      reply("a", "claude-account", {}),
      reply("b", "claude-account", undefined, "claude-account-a"),
    ];
    expect(runOn("claude-account-a", ...messages)).toBeUndefined();
    expect(runOn("claude-account", ...messages)).toEqual({ about: "a" });
  });

  it.each([
    {
      messages: [
        reply("a", "claude-account", {}),
        reply("b", "claude-account"),
      ],
      name: "the plan's last reply was within its limit",
    },
    {
      messages: [
        reply("a", "claude-account", { planResetsAt: RESETS_AT - 7200 }),
      ],
      name: "the plan has reset since",
    },
  ])("is nothing once $name", ({ messages }) => {
    expect(run(...messages)).toBeUndefined();
  });
});

describe("extraUsageNoteText", () => {
  const planResetsAt = new Date(2026, 11, 17, 15, 40);
  const now = new Date(2026, 11, 17, 12);

  it("names the account where there are several", () => {
    const account = "sam@finchmail.example";
    expect([
      extraUsageNoteText({ planResetsAt }, now).line,
      extraUsageNoteText({ planResetsAt }, now, account).line,
      extraUsageNoteText({}, now, account).line,
    ]).toMatchInlineSnapshot(`
      [
        "Your usage limit resets at 3:40 PM.",
        "sam@finchmail.example · Usage limit resets at 3:40 PM",
        "sam@finchmail.example",
      ]
    `);
  });
});
