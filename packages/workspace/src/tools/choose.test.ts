import { describe, expect, it, vi } from "vitest";

import { takeRoleRefusals } from "../lib/capabilities/role-refusals";
import * as children from "../lib/chat/children";
import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { runTool } from "../test/helpers/run-tool";
import { TOOLS } from "./all";

const input = {
  questions: [
    {
      choices: [{ label: "React" }, { label: "Vue" }],
      header: "Framework",
      question: "Which framework?",
    },
  ],
};

function modelText(
  output: ReturnType<typeof TOOLS.Choose.toModelOutput>,
): string | undefined {
  return output.type === "text" ? output.value : undefined;
}

describe("choose", () => {
  // A session that is not the chat's own is a task's.
  it("refuses a task with what it is, and keeps that it did", async () => {
    const sessionId = StoreId.newSessionId();
    const result = await runTool(TOOLS.Choose, {
      chatId: ChatIdSchema.parse("2026-11-08-not-a-chat"),
      input: { ...input, activity: "Asking", explanation: "Asking" },
      model: createMockAIGatewayModel(),
      sessionId,
      signal: AbortSignal.timeout(10_000),
    });
    expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(
      `"You are a task the chat started, running in the background, where nobody sees a card: the chat asks the user its questions itself. Do your assignment, and end your last message with a needs fence naming what you need from the user, if anything."`,
    );
    expect(takeRoleRefusals(sessionId)).toEqual(["choose"]);
  });

  it.each([
    { question: `${"Which one of these ".repeat(11)}?` },
    {
      question:
        "Both sets are in one order:\n\n- Lime\n- Coconut\n\nReturn both?",
    },
  ])(
    "refuses a question past one sentence and sends its context to the message: $question",
    async ({ question }) => {
      vi.spyOn(children, "sessionRole").mockReturnValue("chat");
      const result = await runTool(TOOLS.Choose, {
        chatId: ChatIdSchema.parse("2026-11-08-not-a-chat"),
        input: {
          activity: "Asking",
          explanation: "Asking",
          questions: [
            {
              choices: [{ label: "React" }, { label: "Vue" }],
              header: "Framework",
              question,
            },
          ],
        },
        model: createMockAIGatewayModel(),
        signal: AbortSignal.timeout(10_000),
      });
      vi.restoreAllMocks();
      expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(
        `"No card went up: a question is one sentence of at most 200 characters, with no line breaks. Put what the user needs to know in your message before the card, then call choose again."`,
      );
    },
  );

  it("tells the model the card is up and its answers come later", () => {
    expect(
      modelText(
        TOOLS.Choose.toModelOutput({
          input,
          output: { asked: true },
          toolCallId: "test",
        }),
      ),
    ).toMatchInlineSnapshot(
      `"The user now sees your questions and their choices on a card above the reply box, and answers there. Their answers reach you together as a message of their own."`,
    );
  });

  // Transcripts from when the turn waited on the card hold the answer as the
  // call's output.
  it("reads an answer a waiting turn returned", () => {
    const outputs = [
      { selectedChoice: "Vue" },
      { selectedChoice: "Plain HTML" },
      { note: "The team knows it.", selectedChoice: "React" },
      { declined: true as const, note: "Ask design." },
    ];
    expect(
      outputs.map((output) =>
        modelText(
          TOOLS.Choose.toModelOutput({ input, output, toolCallId: "test" }),
        ),
      ),
    ).toMatchInlineSnapshot(`
      [
        "The user answered your question "Which framework?": Vue",
        "The user answered your question "Which framework?": Plain HTML (in their own words)",
        "The user answered your question "Which framework?": React
      Their note: The team knows it.",
        "The user skipped your question "Which framework?". If it settled where or how to make a change outside this chat (adding, sending, deleting, booking, writing to an app), leave that change undone and say so in a line. Otherwise decide without the answer: take the likelier reading and say which, or say what you cannot do without it.
      Their note: Ask design.",
      ]
    `);
  });

  it("asks one to four questions, each with two choices or more", () => {
    const question = input.questions[0];
    expect(
      [
        { questions: [] },
        { questions: [question, question, question, question] },
        { questions: [question, question, question, question, question] },
        { questions: [{ ...question, choices: [{ label: "React" }] }] },
      ].map((each) => TOOLS.Choose.inputSchema.safeParse(each).success),
    ).toEqual([false, true, false, false]);
  });
});
