import { MAX_TITLE_WORDS } from "@instrument-org/shared";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import os from "node:os";
import { describe, expect, it, vi } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import {
  generateTitleFromUserMessage,
  looksLikeCommentary,
  namesNothing,
  withoutUnaskedYears,
} from "./generate-title-from-user-message";
import { TASK_NAME_MAX_OUTPUT_TOKENS } from "./llm-token-limits";
import { getWorkspaceConfig } from "./workspace-config";

function createMockLanguageModel(
  text: string,
  options: { finishReason?: "length" | "stop"; reasoningTokens?: number } = {},
) {
  const finishReason = options.finishReason ?? "stop";
  return new MockLanguageModelV4({
    doGenerate: () =>
      Promise.resolve({
        content: [{ text, type: "text" }],
        finishReason: { raw: finishReason, unified: finishReason },
        usage: {
          inputTokens: {
            cacheRead: undefined,
            cacheWrite: undefined,
            noCache: undefined,
            total: 10,
          },
          outputTokens: {
            reasoning: options.reasoningTokens,
            text: undefined,
            total: options.reasoningTokens ?? 15,
          },
        },
        warnings: [],
      }),
  });
}

function createMockMessage(text: string) {
  return {
    id: StoreId.newMessageId(),
    metadata: {
      createdAt: new Date(),
      sessionId: StoreId.newSessionId(),
    },
    parts: [
      {
        metadata: {
          createdAt: new Date(),
          id: StoreId.newPartId(),
          messageId: StoreId.newMessageId(),
          sessionId: StoreId.newSessionId(),
        },
        text,
        type: "text" as const,
      },
    ],
    role: "user" as const,
  };
}

const mockMessage = createMockMessage("Build a todo app");

function createMockLanguageModelThatThrows(error: Error) {
  return new MockLanguageModelV4({
    doGenerate: () => Promise.reject(error),
  });
}

function setupTest(
  generatedText: string,
  options: {
    captureException?: (...args: unknown[]) => void;
    finishReason?: "length" | "stop";
    reasoningTokens?: number;
  } = {},
) {
  const mockLanguageModel = createMockLanguageModel(generatedText, options);
  const model = createMockAIGatewayModel();
  createMockChatConfig(ChatIdSchema.parse("mock"), {
    aiSDKModel: mockLanguageModel,
    model,
  });

  const workspaceConfig = options.captureException
    ? {
        ...getWorkspaceConfig(),
        captureException: options.captureException,
      }
    : getWorkspaceConfig();

  return {
    generate: (message: SessionMessage.UserWithParts = mockMessage) =>
      generateTitleFromUserMessage({
        message,
        model,
        chatId: ChatIdSchema.parse("mock"),
        workspaceConfig,
      }),
    mockLanguageModel,
  };
}

function setupTestWithModel(
  languageModel: MockLanguageModelV4,
  options: { captureException?: (...args: unknown[]) => void } = {},
) {
  const model = createMockAIGatewayModel();
  createMockChatConfig(ChatIdSchema.parse("mock"), {
    aiSDKModel: languageModel,
    model,
  });

  const workspaceConfig = options.captureException
    ? {
        ...getWorkspaceConfig(),
        captureException: options.captureException,
      }
    : getWorkspaceConfig();

  return {
    generate: (message: SessionMessage.UserWithParts = mockMessage) =>
      generateTitleFromUserMessage({
        message,
        model,
        chatId: ChatIdSchema.parse("mock"),
        workspaceConfig,
      }),
  };
}

describe("generateTitleFromUserMessage", () => {
  it.each([
    [
      "Very Long Task Title That Exceeds The Word Limit By Some Wide Margin",
      "Very Long Task Title That Exceeds The Word Limit By Some Wide",
    ],
    ["Todo List Manager", "Todo List Manager"],
    [
      "Chat With File Upload System For Everyone Here",
      "Chat With File Upload System For Everyone Here",
    ],
    ["Todos", "Todos"],
    ["  Todo Manager  ", "Todo Manager"],
    ["تطبيق المهام اليومية", "تطبيق المهام اليومية"],
    [
      "システム 管理 アプリケーション データベース 設定 追加 画面 一覧 更新",
      "システム 管理 アプリケーション データベース 設定 追加 画面 一覧 更新",
    ],
    ["Chat アプリ with ファイル upload", "Chat アプリ with ファイル upload"],
  ])(
    "titles %j as %j, trimmed only well past the words asked for",
    async (answer, expected) => {
      const { generate } = setupTest(answer);

      const title = (await generate())._unsafeUnwrap();

      expect(title).toBe(expected);
      expect(title.split(" ").length).toBeLessThanOrEqual(MAX_TITLE_WORDS + 4);
    },
  );

  it("should cap max output tokens for task-name generation", async () => {
    const { generate, mockLanguageModel } = setupTest("Todo List Manager");

    const result = await generate();

    expect(result.isOk()).toBe(true);
    expect(mockLanguageModel.doGenerateCalls).toHaveLength(1);
    expect(mockLanguageModel.doGenerateCalls[0]?.maxOutputTokens).toBe(
      TASK_NAME_MAX_OUTPUT_TOKENS,
    );
  });

  it("should handle empty message gracefully", async () => {
    const { generate } = setupTest("Default Title");
    const emptyMessage = createMockMessage("");

    const result = await generate(emptyMessage);

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(
      `"Failed to generate title: No user message"`,
    );
  });

  // The model is told to answer nothing for a message with no subject ("hey",
  // "test"). Failing here is what leaves the placeholder standing, so a task
  // keeps the user's own words instead of an invented title.
  it("fails rather than inventing a title for an unnameable message", async () => {
    const captureException = vi.fn();
    const { generate } = setupTest("", { captureException });

    const result = await generate(createMockMessage("hey"));

    expect(result.isErr()).toBe(true);
    // Typing "hi" to open a task is not an incident. This is the whole reason
    // the outcome is typed rather than thrown as a bare Error.
    expect(captureException).not.toHaveBeenCalled();
    expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(
      `"Failed to generate title: No title generated"`,
    );
  });

  // Answers models gave for "hey" and "heyo" in place of answering nothing.
  it.each(["Nothing", "(empty)", "heyo"])(
    "fails without reporting for an answer of %j, as for an empty one",
    async (answer) => {
      const captureException = vi.fn();
      const { generate } = setupTest(answer, { captureException });

      const result = await generate(createMockMessage("heyo"));

      expect(result._unsafeUnwrapErr().message).toContain("Answered nothing");
      expect(captureException).not.toHaveBeenCalled();
    },
  );

  // Reasoning shares the output budget with the title, and a model that spends
  // all of it thinking returns nothing at all. That reads identically to the
  // case above unless the failure says which one it was.
  it("says the budget ran out when the turn was cut off before any text", async () => {
    const captureException = vi.fn();
    const { generate } = setupTest("", {
      captureException,
      finishReason: "length",
      reasoningTokens: TASK_NAME_MAX_OUTPUT_TOKENS,
    });

    const result = await generate();

    expect(result.isErr()).toBe(true);
    // Unlike the case above, a cut-off turn is a fault worth reporting.
    expect(captureException).toHaveBeenCalledOnce();
    expect(result._unsafeUnwrapErr().message).toMatchInlineSnapshot(
      `"Failed to generate title: Output budget spent before any title text"`,
    );
  });

  describe("what the model is shown", () => {
    function messageWithFolders(
      folders = [{ path: `${os.homedir()}/Downloads/Screenshots` }],
    ) {
      const message = createMockMessage("wat images are in here");
      return {
        ...message,
        parts: [
          ...message.parts,
          {
            data: {
              files: [],
              folders,
            },
            metadata: {
              createdAt: new Date(),
              id: StoreId.newPartId(),
              messageId: StoreId.newMessageId(),
              sessionId: StoreId.newSessionId(),
            },
            type: "data-attachments" as const,
          },
        ],
      };
    }

    // The message the model is asked to name, without the system prompt, whose
    // examples are written in the very format these assertions look for.
    async function promptFor(message: SessionMessage.UserWithParts) {
      const { generate, mockLanguageModel } = setupTest("Screenshots");
      await generate(message);
      return JSON.stringify(
        mockLanguageModel.doGenerateCalls[0]?.prompt.filter(
          (entry) => entry.role === "user",
        ),
      );
    }

    function messageWithTabs() {
      const message = createMockMessage("is this one any good");
      const metadata = {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId: StoreId.newMessageId(),
        sessionId: StoreId.newSessionId(),
      };
      return {
        ...message,
        parts: [
          ...message.parts,
          {
            data: {
              page: {
                selection: "Noise canceling, 30-hour battery",
                title: "Sony WH-1000XM6 Wireless Headphones",
                url: "https://www.bestbuy.com/site/sony-wh-1000xm6/6600000.p",
              },
              screen: "browser" as const,
            },
            metadata,
            type: "data-viewContext" as const,
          },
          {
            data: {
              focused: 1,
              group: { id: "group:1" },
              sides: [
                {
                  tabs: [
                    {
                      address:
                        "https://www.bestbuy.com/site/sony-wh-1000xm6/6600000.p",
                      id: "tab_1",
                      isUp: true,
                      kind: "website" as const,
                      title: "Sony WH-1000XM6 Wireless Headphones",
                    },
                    {
                      address: "/Users/mac-user/Documents/Receipts",
                      id: "tab_2",
                      kind: "folder" as const,
                      title: "Receipts",
                    },
                  ],
                },
                {
                  tabs: [
                    {
                      address: "instrument://new-chat",
                      id: "tab_3",
                      isThisChat: true,
                      isUp: true,
                      kind: "newChat" as const,
                      title: "New Tab",
                    },
                  ],
                },
              ],
            },
            metadata: { ...metadata, id: StoreId.newPartId() },
            type: "data-groupLayout" as const,
          },
        ],
      };
    }

    // "This one" names its subject only through the page in front of it.
    it("shows the tabs open when the message was sent", async () => {
      const { generate, mockLanguageModel } = setupTest(
        "Sony WH-1000XM6 review",
      );
      await generate(messageWithTabs());
      const user = mockLanguageModel.doGenerateCalls[0]?.prompt.find(
        (entry) => entry.role === "user",
      );

      expect(user?.content).toMatchInlineSnapshot(`
        [
          {
            "text": "is this one any good

        Open when sent:
        - Sony WH-1000XM6 Wireless Headphones (bestbuy.com), on screen
        - folder Receipts

        Selected on the page: "Noise canceling, 30-hour battery"",
            "type": "text",
          },
        ]
      `);
    });

    // Where a folder lives is what tells two folders of the same name apart, so
    // the path is the useful signal here.
    it("locates a folder mount under a bare home directory", async () => {
      const prompt = await promptFor(messageWithFolders());

      expect(prompt).toContain(
        "Folders attached by user: ~/Downloads/Screenshots",
      );
    });

    // The real path names the machine's user; a title is stored, listed, and
    // exported.
    it("does not show the host path", async () => {
      const prompt = await promptFor(messageWithFolders());

      expect(prompt).not.toContain(os.homedir());
    });
  });

  // A model that thinks in the text rather than in a reasoning part otherwise
  // gets the opening line of its own deliberation stored as the title.
  it.each([
    ["<think>The user attached a folder</think>\nImages in Downloads"],
    ["<thinking>The user attached a folder</thinking>Images in Downloads"],
  ])("drops an inline think block: %s", async (generated) => {
    const { generate } = setupTest(generated);

    const result = await generate();

    expect(result._unsafeUnwrap()).toBe("Images in Downloads");
  });

  // The same block cut off by the output budget leaves no closing tag, and
  // everything after the opening one is thinking.
  it("fails rather than titling a task with unterminated thinking", async () => {
    const { generate } = setupTest("<think>The user attached a folder of");

    const result = await generate();

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr().message).toContain(
      "Nothing left after cleaning",
    );
  });

  it.each([
    [
      'Current title "Next daylight saving time change"',
      "Next daylight saving time change",
    ],
    [
      "Current title: Next daylight saving time change",
      "Next daylight saving time change",
    ],
    [
      "Clips stitched together, trimmed, and exported without audio, then uploaded, sent, shared, archived",
      "Clips stitched together, trimmed, and exported without audio, then uploaded, sent, shared",
    ],
  ])("cleans %s", async (generated, expected) => {
    const { generate } = setupTest(generated);

    const result = await generate();

    expect(result._unsafeUnwrap()).toBe(expected);
  });

  describe("captureException behavior", () => {
    it("calls captureException for unexpected errors", async () => {
      const captureException = vi.fn();
      const unknownError = new Error("Something unexpected");
      const { generate } = setupTestWithModel(
        createMockLanguageModelThatThrows(unknownError),
        { captureException },
      );

      const result = await generate();

      expect(result.isErr()).toBe(true);
      expect(captureException).toHaveBeenCalledOnce();
      expect(captureException).toHaveBeenCalledWith(unknownError);
    });

    it("does not call captureException for non-retryable gateway errors", async () => {
      const captureException = vi.fn();
      const gatewayError = new APICallError({
        isRetryable: false,
        message: "Insufficient credits.",
        requestBodyValues: {},
        responseBody: JSON.stringify({
          error: {
            code: "insufficient-credits",
            message: "Insufficient credits.",
            retryable: false,
          },
        }),
        statusCode: 403,
        url: "https://example.com",
      });
      const { generate } = setupTestWithModel(
        createMockLanguageModelThatThrows(gatewayError),
        { captureException },
      );

      const result = await generate();

      expect(result.isErr()).toBe(true);
      expect(captureException).not.toHaveBeenCalled();
    });

    it("calls captureException for retryable gateway errors", async () => {
      const captureException = vi.fn();
      const gatewayError = new APICallError({
        isRetryable: false, // prevents AI SDK from retrying in test
        message: "Internal server error.",
        requestBodyValues: {},
        responseBody: JSON.stringify({
          error: {
            code: "internal-server-error",
            message: "Internal server error.",
            retryable: true,
          },
        }),
        statusCode: 500,
        url: "https://example.com",
      });
      const { generate } = setupTestWithModel(
        createMockLanguageModelThatThrows(gatewayError),
        { captureException },
      );

      const result = await generate();

      expect(result.isErr()).toBe(true);
      expect(captureException).toHaveBeenCalledOnce();
    });
  });
});

describe("generateTitleFromUserMessage with a current title", () => {
  async function callWith(
    currentTitle?: string,
    answer = "Lentil soup for dinner",
  ) {
    const mockLanguageModel = createMockLanguageModel(answer);
    const model = createMockAIGatewayModel();
    createMockChatConfig(ChatIdSchema.parse("mock"), {
      aiSDKModel: mockLanguageModel,
      model,
    });
    const title = await generateTitleFromUserMessage({
      currentTitle,
      message: createMockMessage("what should I make for dinner"),
      model,
      reply: "Here is a lentil soup recipe.",
      chatId: ChatIdSchema.parse("mock"),
      workspaceConfig: getWorkspaceConfig(),
    });
    const prompt = mockLanguageModel.doGenerateCalls[0]?.prompt ?? [];
    const system = prompt.find((entry) => entry.role === "system");
    return {
      system: system?.role === "system" ? system.content : "",
      title,
      user: JSON.stringify(prompt.filter((entry) => entry.role === "user")),
    };
  }

  // Haiku on the Claude account answered this when settling a chat, and the
  // word cap cut it to `is "Calendar lookup and adding Friday lunch with`.
  it("keeps the title when the answer is a sentence quoting it", async () => {
    const current = "Calendar lookup and adding Friday lunch with Sam";
    const { title } = await callWith(current, `Current title is "${current}".`);

    expect(title._unsafeUnwrap()).toBe(current);
  });

  // A settle on the Claude account stored `is a reasonable subject
  // description, though it's a`, which is what the label strip and the word
  // cap left of an answer like this one.
  it("refuses a sentence about the current title that does not quote it", async () => {
    const { title } = await callWith(
      "Calendar lookup and adding Friday lunch with Sam",
      "Current title is a reasonable subject description, though it's a bit long.",
    );

    expect(title._unsafeUnwrapErr().message).toContain("Commentary");
  });

  it.each(["KEEP", "keep.", '"KEEP"', "KEEP\nIt still names the work."])(
    "keeps the title when the answer is %j",
    async (answer) => {
      const { title } = await callWith("Dinner ideas", answer);

      expect(title._unsafeUnwrap()).toBe("Dinner ideas");
    },
  );

  it("refuses an answer the word cap leaves with an unclosed quote", async () => {
    const { title } = await callWith(
      "Dinner ideas",
      'Current title is "Calendar lookup and adding Friday lunch with Sam".',
    );

    expect(title._unsafeUnwrapErr().message).toContain("Commentary");
  });

  // Each call words the same subject its own way, so a chat renamed from
  // scratch on every call would never hold a name.
  it("hands the model the title and asks it to keep it", async () => {
    const { system, user } = await callWith("Dinner ideas with lentils");

    expect(user).toContain("Current title: Dinner ideas with lentils");
    expect(system).toContain("<current_title>");
  });

  it("says nothing about keeping a title when there is none", async () => {
    const { system, user } = await callWith();

    expect(user).not.toContain("Current title:");
    expect(system).not.toContain("<current_title>");
  });
});

// Titles a model reached through the Claude account's CLI actually returned.
describe("looksLikeCommentary", () => {
  it.each([
    ['DST dates" is still accurate for the subject', true],
    ['The message is "summarize this for the board', true],
    ["Weather today in the user's location", true],
    ["Daylight saving time dates", false],
    ['Notes on "Dune" for book club', false],
    ["Fix the live chat", false],
  ])("%s", (title, expected) => {
    expect(looksLikeCommentary(title)).toBe(expected);
  });
});

describe("namesNothing", () => {
  it.each([
    ["Nothing", true],
    ["(empty)", true],
    ["empty", true],
    ["None.", true],
    ["N/A", true],
    ["Untitled", true],
    ["No title", true],
    ["heyo", true],
    ["Hey there!", true],
    ["Hiii", true],
    ["Test", true],
    ["Nothing Phone 3 review", false],
    ["Empty the trash on a schedule", false],
    ["Hey Jude chords", false],
    ["Test plan for checkout", false],
    ["Untitled folder cleanup", false],
  ])("%s", (title, expected) => {
    expect(namesNothing(title)).toBe(expected);
  });
});

describe("withoutUnaskedYears", () => {
  it.each([
    [
      "Daylight saving time end date in 2025",
      "when is daylight savings",
      "Daylight saving time end date",
    ],
    [
      "Daylight saving time end date in Chicago 2026",
      "when is daylight savings",
      "Daylight saving time end date in Chicago",
    ],
    [
      "2026 holiday schedule",
      "what's the holiday schedule",
      "holiday schedule",
    ],
    ["Taxes for 2025", "help me file my 2025 taxes", "Taxes for 2025"],
    [
      "Invoice totals for 2024",
      "Files attached by user: invoices-2024.pdf",
      "Invoice totals for 2024",
    ],
    ["Model 3000 manual", "find the model 3000 manual", "Model 3000 manual"],
  ])("%s, asked as %s", (title, opening, expected) => {
    expect(withoutUnaskedYears(title, opening)).toBe(expected);
  });
});

describe("generateTitleFromUserMessage beside other chats", () => {
  async function callWith(
    options: { otherTitles?: string[]; rejected?: string } = {},
  ) {
    const mockLanguageModel = createMockLanguageModel("Weather for Friday");
    const model = createMockAIGatewayModel();
    createMockChatConfig(ChatIdSchema.parse("mock"), {
      aiSDKModel: mockLanguageModel,
      model,
    });
    await generateTitleFromUserMessage({
      ...options,
      message: createMockMessage("What's the weather?"),
      model,
      now: new Date(2026, 9, 21, 9),
      chatId: ChatIdSchema.parse("mock"),
      workspaceConfig: getWorkspaceConfig(),
    });
    const prompt = mockLanguageModel.doGenerateCalls[0]?.prompt ?? [];
    const system = prompt.find((entry) => entry.role === "system");
    const user = prompt.find((entry) => entry.role === "user");
    return {
      sections: [
        system?.role === "system" && system.content.includes("<other_chats>"),
        system?.role === "system" && system.content.includes("<taken>"),
      ],
      user:
        user?.role === "user"
          ? user.content.flatMap((part) =>
              part.type === "text" ? [part.text] : [],
            )
          : [],
    };
  }

  // The message comes after the list, so a greeting is still the last thing
  // the model reads before it answers.
  it("lists the other chats and today's date ahead of the message, and the taken name after it", async () => {
    expect(
      await callWith({
        otherTitles: ["Weather", "Plant watering tracker app"],
        rejected: "Weather",
      }),
    ).toMatchInlineSnapshot(`
      {
        "sections": [
          true,
          true,
        ],
        "user": [
          "Other recent chats:
      - Weather
      - Plant watering tracker app

      Today: Wednesday, October 21

      What's the weather?

      Taken: Weather",
        ],
      }
    `);
  });

  it("says nothing of other chats when there are none", async () => {
    expect(await callWith()).toMatchInlineSnapshot(`
      {
        "sections": [
          false,
          false,
        ],
        "user": [
          "What's the weather?",
        ],
      }
    `);
  });
});
