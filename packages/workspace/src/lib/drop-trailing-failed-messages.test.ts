import { describe, expect, it } from "vitest";

import { SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { TOOLS_FOR_MODEL_OUTPUT } from "../tools/all";
import {
  dropRepeatingReplies,
  dropRetriedFailedMessages,
  dropTrailingFailedMessages,
  dropUnfinishedReasoning,
} from "./drop-trailing-failed-messages";

const mockDate = new Date("2026-08-12T00:00:00.000Z");
const sessionId = StoreId.newSessionId();

function createAssistantMessage({
  error,
  finished = true,
  text,
}: {
  error?: SessionMessage.Assistant["metadata"]["error"];
  /** False for a reply still being written. */
  finished?: boolean;
  text: string;
}): SessionMessage.AssistantWithParts {
  const messageId = StoreId.newMessageId();
  return {
    id: messageId,
    metadata: {
      createdAt: mockDate,
      error,
      finishedAt: finished ? mockDate : undefined,
      finishReason: error ? "unknown" : "stop",
      modelId: "mock-model-id",
      providerId: "mock-provider-id",
      sessionId,
    },
    parts: [
      {
        metadata: {
          createdAt: mockDate,
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        text,
        type: "text",
      },
    ],
    role: "assistant",
  };
}

function createUserMessage(text: string): SessionMessage.UserWithParts {
  const messageId = StoreId.newMessageId();
  return {
    id: messageId,
    metadata: { createdAt: mockDate, sessionId },
    parts: [
      {
        metadata: {
          createdAt: mockDate,
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        text,
        type: "text",
      },
    ],
    role: "user",
  };
}

const apiCallError = {
  kind: "api-call",
  message: "Overloaded",
  name: "AI_APICallError",
  url: "https://example.com",
} as const satisfies SessionMessage.Assistant["metadata"]["error"];

function describeMessages(messages: SessionMessage.WithParts[]) {
  return messages.map(
    (message) =>
      `${message.role}${
        message.role === "assistant" && message.metadata.error
          ? ` (${message.metadata.error.kind})`
          : ""
      }`,
  );
}

describe("dropTrailingFailedMessages", () => {
  it("drops every failed attempt at the end of the session", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({ text: "Working on it" }),
      createAssistantMessage({ error: apiCallError, text: "" }),
      createAssistantMessage({ error: apiCallError, text: "Half a sen" }),
    ];

    expect(describeMessages(dropTrailingFailedMessages(messages)))
      .toMatchInlineSnapshot(`
        [
          "user",
          "assistant",
        ]
      `);
  });

  it("keeps a failure the conversation carried on past", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({ error: apiCallError, text: "Half a sen" }),
      createUserMessage("Try the other model"),
      createAssistantMessage({ text: "Done" }),
    ];

    expect(describeMessages(dropTrailingFailedMessages(messages)))
      .toMatchInlineSnapshot(`
        [
          "user",
          "assistant (api-call)",
          "user",
          "assistant",
        ]
      `);
  });

  it("drops a turn the user stopped", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({
        error: { kind: "aborted", message: "Aborted" },
        text: "Working on i",
      }),
    ];

    expect(describeMessages(dropTrailingFailedMessages(messages)))
      .toMatchInlineSnapshot(`
        [
          "user",
        ]
      `);
  });

  it("returns the same list when the session ends in a message that succeeded", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({ text: "Done" }),
    ];

    expect(dropTrailingFailedMessages(messages)).toBe(messages);
  });
});

describe("dropRetriedFailedMessages", () => {
  it("drops the attempts at a step once its retry finished", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({ text: "Working on it" }),
      createAssistantMessage({ error: apiCallError, text: "Half a sen" }),
      createAssistantMessage({ error: apiCallError, text: "" }),
      createAssistantMessage({ text: "Done" }),
      createUserMessage("Thanks"),
    ];

    expect(describeMessages(dropRetriedFailedMessages(messages)))
      .toMatchInlineSnapshot(`
        [
          "user",
          "assistant",
          "assistant",
          "user",
        ]
      `);
  });

  it("keeps a failure the user answered", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({ error: apiCallError, text: "Half a sen" }),
      createUserMessage("Try the other model"),
      createAssistantMessage({ text: "Done" }),
    ];

    expect(dropRetriedFailedMessages(messages)).toBe(messages);
  });

  it("keeps a failure whose retry is still being written", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({ error: apiCallError, text: "Half a sen" }),
      createAssistantMessage({ finished: false, text: "Working" }),
    ];

    expect(dropRetriedFailedMessages(messages)).toBe(messages);
  });

  it("drops an attempt that timed out once its retry finished", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({
        error: { kind: "aborted", message: "Timed out", reason: "timeout" },
        text: "Half a sen",
      }),
      createAssistantMessage({ text: "Done" }),
    ];

    expect(describeMessages(dropRetriedFailedMessages(messages))).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("keeps a reply the user stopped", () => {
    const messages = [
      createUserMessage("Build the page"),
      createAssistantMessage({
        error: { kind: "aborted", message: "Aborted" },
        text: "Working on i",
      }),
      createAssistantMessage({ text: "Done" }),
    ];

    expect(dropRetriedFailedMessages(messages)).toBe(messages);
  });
});

describe("dropRepeatingReplies", () => {
  it("leaves out a reply stopped for repeating itself, even mid-session", () => {
    const ask = createUserMessage("Make the spreadsheet");
    const looped = createAssistantMessage({
      error: { kind: "repetition", message: "repeated" },
      text: "Loading the skill. Loading the skill. Loading the skill.",
    });
    const followUp = createUserMessage("Try again");
    const failed = createAssistantMessage({
      error: { kind: "unknown", message: "boom" },
      text: "partial",
    });

    expect(
      dropRepeatingReplies([ask, looped, followUp, failed]).map((m) => m.id),
    ).toEqual([ask.id, followUp.id, failed.id]);
  });
});

describe("a reply the app closed on", () => {
  const closed = {
    appClosed: true,
    kind: "aborted",
    message: "Aborted",
  } as const;

  it("stays when it holds words, whatever failed after it", () => {
    const cut = createAssistantMessage({ error: closed, text: "Sending i" });
    const failed = createAssistantMessage({ error: apiCallError, text: "" });
    expect(dropTrailingFailedMessages([cut, failed])).toEqual([cut]);
  });

  it("goes when it holds nothing", () => {
    const cut = createAssistantMessage({ error: closed, text: "" });
    expect(dropTrailingFailedMessages([cut])).toEqual([]);
  });

  it("stays when it holds a call that ran", () => {
    const cut = createAssistantMessage({ error: closed, text: "Sent" });
    const message: SessionMessage.AssistantWithParts = {
      ...cut,
      parts: [
        {
          errorText: "Interrupted",
          input: { command: "send" },
          metadata: {
            createdAt: mockDate,
            id: StoreId.newPartId(),
            messageId: cut.id,
            sessionId,
          },
          state: "output-error",
          toolCallId: "call",
          type: "tool-bash",
        } as unknown as SessionMessage.AssistantWithParts["parts"][number],
      ],
    };
    expect(dropTrailingFailedMessages([message])).toEqual([message]);
  });
});

describe("dropUnfinishedReasoning", () => {
  type Part = SessionMessage.AssistantWithParts["parts"][number];

  function reply(
    message: SessionMessage.AssistantWithParts,
    kinds: ("reasoning" | "text" | "empty text" | "tool")[],
  ): SessionMessage.AssistantWithParts {
    const metadata = () => ({
      createdAt: mockDate,
      id: StoreId.newPartId(),
      messageId: message.id,
      sessionId,
    });
    const parts = kinds.map((kind, index): Part => {
      if (kind === "reasoning") {
        return {
          metadata: metadata(),
          providerMetadata: {
            openai: {
              itemId: `rs_${index}`,
              reasoningEncryptedContent: `encrypted-${index}`,
            },
          },
          state: "done",
          text: "",
          type: "reasoning",
        };
      }
      if (kind === "tool") {
        return {
          input: { command: "ls" },
          metadata: metadata(),
          output: "done",
          state: "output-available",
          toolCallId: `call_${index}`,
          type: "tool-bash",
        } as unknown as Part;
      }
      return {
        metadata: metadata(),
        state: "done",
        text: kind === "text" ? "Checking" : " ",
        type: "text",
      };
    });
    return { ...message, parts };
  }

  const kinds = (message: SessionMessage.WithParts | undefined) =>
    message?.parts.map((part) => part.type);

  it("leaves out a failed reply's reasoning that nothing came of", async () => {
    const ask = createUserMessage("Look into it");
    const failed = reply(
      createAssistantMessage({ error: apiCallError, text: "" }),
      ["reasoning", "reasoning", "empty text", "reasoning"],
    );
    const answer = createUserMessage("Still there?");

    const messages = dropUnfinishedReasoning([ask, failed, answer]);
    expect(kinds(messages[1])).toEqual(["text"]);
    expect(
      JSON.stringify(
        await SessionMessage.toModelMessages(messages, TOOLS_FOR_MODEL_OUTPUT),
      ),
    ).not.toContain("encrypted-");
  });

  it("keeps reasoning a tool call or text followed", () => {
    const failed = reply(
      createAssistantMessage({ error: apiCallError, text: "" }),
      ["reasoning", "tool", "reasoning", "text", "reasoning"],
    );
    expect(kinds(dropUnfinishedReasoning([failed])[0])).toEqual([
      "reasoning",
      "tool-bash",
      "reasoning",
      "text",
    ]);
  });

  it("leaves a finished reply as it is", () => {
    const finished = reply(createAssistantMessage({ text: "" }), ["reasoning"]);
    expect(dropUnfinishedReasoning([finished])[0]).toBe(finished);
  });
});
