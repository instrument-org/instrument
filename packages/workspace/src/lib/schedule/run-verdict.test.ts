import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import {
  lastRunRefusal,
  lastRunReply,
  readRunEnd,
  runCheckInput,
  withSureNews,
} from "./run-verdict";

describe("readRunEnd", () => {
  it.each([
    {
      answer:
        "The reply says it will retry, but nothing is running.\n\nStalled.",
      end: {
        reason: "The reply says it will retry, but nothing is running.",
        verdict: "stalled",
      },
    },
    {
      answer: "The price is what it was.\nquiet",
      end: {
        hasNews: false,
        reason: "The price is what it was.",
        verdict: "done",
      },
    },
    {
      answer: "It dropped below $500.\n**News**",
      end: { hasNews: true, reason: "It dropped below $500.", verdict: "done" },
    },
    {
      answer: "It can't pick a seat.\nwaiting: Which seat, $90 or $140?",
      end: {
        question: "Which seat, $90 or $140?",
        reason: "It can't pick a seat.",
        verdict: "waiting",
      },
    },
    {
      answer: "It needs a sign-in.\nwaiting",
      end: { reason: "It needs a sign-in.", verdict: "waiting" },
    },
  ])("reads $answer", ({ answer, end }) => {
    expect(readRunEnd(answer)).toEqual(end);
  });

  it.each([
    "Waiting on the person.\nThe run looks waiting to me.",
    "It found nothing.\nQuiet morning, nothing to report",
  ])("reads nothing from %j, whose last line is not an answer", (answer) => {
    expect(readRunEnd(answer)).toBeUndefined();
  });
});

describe("withSureNews", () => {
  const quiet = { hasNews: false, reason: "Same as before." };
  it.each([
    { before: undefined, byPerson: false, hasNews: true },
    { before: "No change.", byPerson: true, hasNews: true },
    { before: "No change.", byPerson: false, hasNews: false },
  ])(
    "gives a quiet run after $before, started by the person: $byPerson, news: $hasNews",
    ({ before, byPerson, hasNews }) => {
      expect(
        withSureNews({ ...quiet, verdict: "done" }, { before, byPerson })
          .hasNews,
      ).toBe(hasNews);
    },
  );

  it("gives a run that waits on the person none", () => {
    const end = { reason: "It asks.", verdict: "waiting" } as const;
    expect(withSureNews(end, { before: undefined, byPerson: true })).toBe(end);
  });
});

const sessionId = StoreId.newSessionId();

function message(
  role: "assistant" | "user",
  part:
    | {
        data: {
          by: "person" | "schedule";
          instructions?: string;
          name: string;
          nudge?: number;
          timeZone: string;
        };
        type: "data-scheduledRun";
      }
    | { state: "done"; text: string; type: "text" },
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  const parts = [
    {
      ...part,
      metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
    },
  ];
  return role === "user"
    ? { id, metadata, parts, role }
    : {
        id,
        metadata: {
          ...metadata,
          finishReason: "stop",
          modelId: "m",
          providerId: "openai",
        },
        parts,
        role,
      };
}

describe("lastRunReply", () => {
  const run = {
    data: {
      by: "schedule",
      name: "Morning news",
      timeZone: "America/New_York",
    },
    type: "data-scheduledRun",
  } as const;

  it("reads the reply of the run that started last, never an earlier run's", () => {
    const yesterday = [
      message("user", run),
      message("assistant", {
        state: "done",
        text: "Sent the news.",
        type: "text",
      }),
    ];
    expect(lastRunReply(yesterday)).toBe("Sent the news.");
    expect(lastRunReply([...yesterday, message("user", run)])).toBeUndefined();
  });
});

describe("runCheckInput", () => {
  const opens = (
    data: { by?: "person"; instructions?: string; nudge?: number } = {},
  ) =>
    message("user", {
      data: {
        by: "schedule",
        instructions: "Watch the ferry times.",
        name: "Ferry",
        timeZone: "America/New_York",
        ...data,
      },
      type: "data-scheduledRun",
    });
  const says = (role: "assistant" | "user", text: string) =>
    message(role, { state: "done", text, type: "text" });

  it("reads the run before across a nudge, and not what a chat with the person said after it", () => {
    expect(
      runCheckInput([
        says("user", "Tell me when the ferry times change."),
        opens(),
        says("assistant", "I'll keep going."),
        opens({ nudge: 1 }),
        says("assistant", "The last boat is at 9."),
        says("user", "Thanks! Only weekends matter."),
        says("assistant", "Got it."),
        opens(),
        says("assistant", "Still looking."),
        opens({ nudge: 1 }),
        says("assistant", "The last boat is at 9."),
      ]),
    ).toEqual({
      asked: [
        "Watch the ferry times.",
        "Tell me when the ferry times change.",
        "Thanks! Only weekends matter.",
      ],
      before: "The last boat is at 9.",
      byPerson: false,
    });
  });

  it("reads long instructions to the end, and the start of a long message", () => {
    const instructions = `${"Compare the two timetables. ".repeat(60)}Only a canceled boat is news.`;
    const { asked } = runCheckInput([
      says("user", "Here is the whole timetable. ".repeat(60)),
      opens({ instructions }),
    ]);
    expect(asked[0]).toBe(instructions);
    expect(asked[1]).toHaveLength(600);
  });

  it("has no run before for a first run, whatever the chat said when it was scheduled", () => {
    expect(
      runCheckInput([
        says("user", "Tell me when the ferry times change."),
        says("assistant", "I'll look every morning."),
        opens({ by: "person" }),
        says("assistant", "The last boat is at 9."),
      ]),
    ).toMatchObject({ before: undefined, byPerson: true });
  });
});

describe("lastRunRefusal", () => {
  const run = message("user", {
    data: {
      by: "schedule",
      name: "Morning news",
      timeZone: "America/New_York",
    },
    type: "data-scheduledRun",
  });
  type AssistantError = NonNullable<
    SessionMessage.Assistant["metadata"]["error"]
  >;
  const refusedBy = (error: AssistantError) => {
    const reply = message("assistant", {
      state: "done",
      text: "Reading the front pages first.",
      type: "text",
    }) as SessionMessage.AssistantWithParts; // an assistant message, by its role
    return { ...reply, metadata: { ...reply.metadata, error } };
  };
  const apiCall = (
    classification:
      | "auth"
      | "content-policy"
      | "context-overflow"
      | "rate-limit"
      | "unsendable-content"
      | "usage-limit",
    responseBody?: string,
  ): AssistantError => ({
    classification,
    kind: "api-call",
    message: "refused",
    name: "AI_APICallError",
    responseBody,
    url: "http://localhost",
  });

  it.each([
    ["usage", apiCall("usage-limit")],
    [
      "plan",
      apiCall(
        "usage-limit",
        JSON.stringify({ error: { code: "subscription-required" } }),
      ),
    ],
    ["sign-in", apiCall("auth")],
    ["sign-in", { kind: "api-key", message: "none" }],
    ["content", apiCall("content-policy")],
    ["too-long", apiCall("context-overflow")],
    ["unsendable", apiCall("unsendable-content")],
    ["disk", { kind: "disk-full", message: "no space" }],
    [undefined, apiCall("rate-limit")],
  ] satisfies [string | undefined, AssistantError][])(
    "reads %s from a run that said something, then ended on the error",
    (refusal, error) => {
      expect(lastRunRefusal([run, refusedBy(error)])).toBe(refusal);
    },
  );

  it("reads nothing from a refusal the next request answers by leaving out its media", () => {
    const refused = refusedBy(apiCall("unsendable-content"));
    expect(
      lastRunRefusal([
        run,
        {
          ...refused,
          metadata: { ...refused.metadata, refusedMedia: ["part"] },
        },
      ]),
    ).toBeUndefined();
  });

  it("reads nothing from an earlier run's refusal", () => {
    // Made before the next run, as ids sort by when they were made.
    const refused = refusedBy(apiCall("usage-limit"));
    const next = message("user", {
      data: {
        by: "schedule",
        name: "Morning news",
        timeZone: "America/New_York",
      },
      type: "data-scheduledRun",
    });
    expect(lastRunRefusal([run, refused, next])).toBeUndefined();
  });
});
