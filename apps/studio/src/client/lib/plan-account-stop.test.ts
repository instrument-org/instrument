import { type SessionMessage } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  lastPlanAccountStop,
  planAccountNoteText,
  planAccountStop,
  planAccountStopLine,
  untimedStopAge,
  untimedStopAgesAt,
} from "./plan-account-stop";

const STOPPED_AT = new Date(2026, 9, 8, 14, 0);
// 3:40 PM the same day, in seconds since the epoch.
const RESET = new Date(2026, 9, 8, 15, 40).getTime() / 1000;

function stoppedTurn({
  body,
  classification = "usage-limit",
  provider,
}: {
  body?: object;
  classification?: string;
  provider: string;
}) {
  return {
    id: "msg_stopped",
    metadata: {
      aiGatewayModel: { name: "Model", params: { provider } },
      createdAt: STOPPED_AT,
      error: {
        classification,
        kind: "api-call",
        message: "Refused",
        name: "AI_APICallError",
        responseBody: body ? JSON.stringify({ error: body }) : undefined,
        statusCode: 429,
        url: "http://localhost",
      },
      sessionId: "s",
    },
    parts: [],
    role: "assistant",
  } as unknown as SessionMessage.WithParts;
}

describe("planAccountStop", () => {
  it.each([
    {
      line: "Stopped: Claude usage limit reached.",
      name: "Claude out of usage with its reset",
      note: {
        line: "It resets at 3:40 PM.",
        title: "You’ve reached your Claude usage limit.",
      },
      turn: stoppedTurn({
        body: {
          resets_at: RESET,
          type: "claude_account_usage_limit_exceeded",
        },
        provider: "claude-account",
      }),
    },
    {
      line: "Stopped: Claude usage limit reached.",
      name: "Claude at one model's weekly limit",
      note: {
        line: "It resets at 3:40 PM.",
        title: "You’ve reached your Claude usage limit for Opus this week.",
      },
      turn: stoppedTurn({
        body: {
          limit: "seven_day_opus",
          resets_at: RESET,
          type: "claude_account_usage_limit_exceeded",
        },
        provider: "claude-account",
      }),
    },
    {
      line: "Stopped: Claude usage limit reached.",
      name: "Claude at the account's weekly limit",
      note: {
        line: "It resets at 3:40 PM.",
        title: "You’ve reached your Claude usage limit.",
      },
      turn: stoppedTurn({
        body: {
          limit: "seven_day",
          resets_at: RESET,
          type: "claude_account_usage_limit_exceeded",
        },
        provider: "claude-account",
      }),
    },
    {
      line: "Stopped: out of Claude usage credits.",
      name: "Claude out of usage credits with its plan spent",
      note: {
        line: "Your usage limit resets at 3:40 PM.",
        title: "You’re out of Claude usage credits.",
      },
      turn: stoppedTurn({
        body: { resets_at: RESET, type: "claude_account_credits_required" },
        provider: "claude-account",
      }),
    },
    {
      line: "Stopped: out of Claude usage credits.",
      name: "a Claude model that needs usage credits",
      note: { title: "You’re out of Claude usage credits." },
      turn: stoppedTurn({
        body: { type: "claude_account_credits_required" },
        provider: "claude-account",
      }),
    },
    {
      line: "Stopped: ChatGPT usage limit reached.",
      name: "ChatGPT out of usage with no reset",
      note: { title: "You’ve reached your ChatGPT usage limit." },
      turn: stoppedTurn({
        body: { code: "subscription_sharing_usage_limit_exceeded" },
        provider: "chatgpt-account",
      }),
    },
    {
      line: "Stopped: this ChatGPT account needs a paid plan.",
      name: "ChatGPT with no paid plan",
      note: { title: "Your ChatGPT account doesn’t have a paid plan." },
      turn: stoppedTurn({
        body: { code: "subscription_sharing_user_not_eligible" },
        classification: "auth",
        provider: "chatgpt-account",
      }),
    },
    {
      line: "Stopped: this Grok account needs a paid plan.",
      name: "a Grok account with no plan",
      note: { title: "Your Grok account doesn’t have a paid plan." },
      turn: stoppedTurn({ classification: "auth", provider: "grok-account" }),
    },
    {
      line: "Stopped: Grok usage limit reached.",
      name: "Grok out of usage",
      note: { title: "You’ve reached your Grok usage limit." },
      turn: stoppedTurn({ provider: "grok-account" }),
    },
    {
      line: "Stopped: this ChatGPT account needs a paid plan.",
      name: "ChatGPT with plan access left out",
      note: { title: "Your ChatGPT account doesn’t have a paid plan." },
      turn: stoppedTurn({
        body: { code: "chatpass_v2_scope_not_authorized" },
        classification: "auth",
        provider: "chatgpt-account",
      }),
    },
  ])("says what stopped $name", ({ line, note, turn }) => {
    const stop = planAccountStop(turn as SessionMessage.Assistant);
    if (!stop) {
      throw new Error("expected a stop");
    }
    expect(planAccountStopLine(stop)).toBe(line);
    expect(planAccountNoteText(stop, STOPPED_AT)).toEqual(note);
  });

  it.each([
    {
      name: "a usage limit on the person’s own key",
      turn: stoppedTurn({ provider: "openai" }),
    },
    {
      name: "a sign-in problem on ChatGPT",
      turn: stoppedTurn({
        body: { code: "token_revoked" },
        classification: "auth",
        provider: "chatgpt-account",
      }),
    },
  ])("leaves $name to the error card", ({ turn }) => {
    expect(planAccountStop(turn as SessionMessage.Assistant)).toBeUndefined();
  });

  it("says the usage is back once the reset has passed", () => {
    const stop = planAccountStop(
      stoppedTurn({
        body: { resets_at: RESET, type: "claude_account_usage_limit_exceeded" },
        provider: "claude-account",
      }) as SessionMessage.Assistant,
    );
    if (!stop) {
      throw new Error("expected a stop");
    }
    expect(planAccountNoteText(stop, new Date(2026, 9, 8, 16, 0))).toEqual({
      title: "Your Claude usage limit has reset.",
    });
  });
});

describe("the note on one of several accounts", () => {
  const account = "sam@finchmail.example";
  const said = (
    turn: Parameters<typeof stoppedTurn>[0],
    now = STOPPED_AT,
    usageBack = false,
  ) => {
    const stop = planAccountStop(stoppedTurn(turn) as SessionMessage.Assistant);
    if (!stop) {
      throw new Error("expected a stop");
    }
    const { line, title } = planAccountNoteText(stop, now, {
      account,
      usageBack,
    });
    return [title, line];
  };
  const claude = (type: string, resetsAt?: number) => ({
    body: { ...(resetsAt && { resets_at: resetsAt }), type },
    provider: "claude-account",
  });
  const limit = "claude_account_usage_limit_exceeded";
  const day = 24 * 60 * 60;

  it("says which account in every form it takes", () => {
    expect({
      "resets another day": said(claude(limit, RESET + 3 * day)),
      "resets later today": said(claude(limit, RESET)),
      "no known reset": said({ provider: "chatgpt-account" }),
      "no known reset, hours on": said(
        { provider: "chatgpt-account" },
        new Date(2026, 9, 8, 20, 0),
      ),
      "past its reset": said(claude(limit, RESET), new Date(2026, 9, 8, 16, 0)),
      "answered since": said({ provider: "grok-account" }, STOPPED_AT, true),
      "out of credits, plan spent": said(
        claude("claude_account_credits_required", RESET),
      ),
      "out of credits": said(claude("claude_account_credits_required")),
      "no paid plan": said({
        classification: "auth",
        provider: "grok-account",
      }),
    }).toMatchInlineSnapshot(`
      {
        "answered since": [
          "Your Grok usage limit has reset.",
          "sam@finchmail.example",
        ],
        "no known reset": [
          "You’ve reached your ChatGPT usage limit.",
          "sam@finchmail.example",
        ],
        "no known reset, hours on": [
          "You reached your ChatGPT usage limit earlier today.",
          "sam@finchmail.example",
        ],
        "no paid plan": [
          "Your Grok account doesn’t have a paid plan.",
          "sam@finchmail.example",
        ],
        "out of credits": [
          "You’re out of Claude usage credits.",
          "sam@finchmail.example",
        ],
        "out of credits, plan spent": [
          "You’re out of Claude usage credits.",
          "sam@finchmail.example · Usage limit resets at 3:40 PM",
        ],
        "past its reset": [
          "Your Claude usage limit has reset.",
          "sam@finchmail.example",
        ],
        "resets another day": [
          "You’ve reached your Claude usage limit.",
          "sam@finchmail.example · Resets Sunday at 3:40 PM",
        ],
        "resets later today": [
          "You’ve reached your Claude usage limit.",
          "sam@finchmail.example · Resets at 3:40 PM",
        ],
      }
    `);
  });
});

describe("a ChatGPT limit with no reset time", () => {
  const stop = planAccountStop(
    stoppedTurn({ provider: "chatgpt-account" }) as SessionMessage.Assistant,
  );
  if (!stop) {
    throw new Error("expected a stop");
  }
  const hoursOn = (hours: number) =>
    new Date(STOPPED_AT.getTime() + hours * 60 * 60 * 1000);

  it.each([
    {
      age: "fresh",
      hours: 4.9,
      title: "You’ve reached your ChatGPT usage limit.",
    },
    {
      age: "stale",
      hours: 5,
      title: "You reached your ChatGPT usage limit earlier today.",
    },
    {
      age: "stale",
      hours: 24,
      title: "You reached your ChatGPT usage limit yesterday.",
    },
    {
      age: "stale",
      hours: 72,
      title: "You reached your ChatGPT usage limit on October 8.",
    },
    { age: "expired", hours: 168, title: undefined },
  ])("is $age $hours hours on", ({ age, hours, title }) => {
    const now = hoursOn(hours);
    expect(untimedStopAge(stop, now)).toBe(age);
    if (title) {
      expect(planAccountNoteText(stop, now).title).toBe(title);
    }
  });

  it("redraws at five hours and then at a week", () => {
    expect(untimedStopAgesAt(stop, hoursOn(1))).toEqual(hoursOn(5));
    expect(untimedStopAgesAt(stop, hoursOn(6))).toEqual(hoursOn(168));
    expect(untimedStopAgesAt(stop, hoursOn(168))).toBeUndefined();
  });

  it("says the usage is back once the connection has answered since", () => {
    expect(planAccountNoteText(stop, hoursOn(1), { usageBack: true })).toEqual({
      title: "Your ChatGPT usage limit has reset.",
    });
  });
});

describe("lastPlanAccountStop", () => {
  const turn = stoppedTurn({ provider: "chatgpt-account" });
  const user = {
    id: "msg_user",
    metadata: {},
    parts: [],
    role: "user",
  } as unknown as SessionMessage.WithParts;

  it.each([
    { expected: true, isAgentRunning: false, messages: [turn] },
    { expected: false, isAgentRunning: true, messages: [turn] },
    { expected: false, isAgentRunning: false, messages: [turn, user] },
  ])(
    "finds the stop: $expected (running: $isAgentRunning, $messages.length messages)",
    ({ expected, isAgentRunning, messages }) => {
      expect(
        lastPlanAccountStop({ isAgentRunning, messages }) !== undefined,
      ).toBe(expected);
    },
  );
});
