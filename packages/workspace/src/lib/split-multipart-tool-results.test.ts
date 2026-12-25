import type { ModelMessage, ToolResultPart } from "ai";

import { describe, expect, it } from "vitest";

import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { splitMultipartToolResults } from "./split-multipart-tool-results";

const toolResult = (
  toolCallId: string,
  output: ToolResultPart["output"],
): ToolResultPart => ({
  output,
  toolCallId,
  toolName: "read_file",
  type: "tool-result",
});

const imageResult: ModelMessage = {
  content: [
    toolResult("call_1", {
      type: "content",
      value: [
        { text: "Image file: test.png", type: "text" },
        { data: "base64data", mediaType: "image/png", type: "file-data" },
      ],
    }),
  ],
  role: "tool",
};

const chatCompletionsModel = createMockAIGatewayModel({ provider: "groq" });

describe("splitMultipartToolResults", () => {
  it("leaves messages with no media in tool results as they are", () => {
    const messages: ModelMessage[] = [
      { content: "Hello", role: "user" },
      {
        content: [
          toolResult("call_1", { type: "text", value: "File contents" }),
          toolResult("call_2", {
            type: "content",
            value: [{ text: "Only text", type: "text" }],
          }),
        ],
        role: "tool",
      },
    ];

    const result = splitMultipartToolResults({
      messages,
      model: chatCompletionsModel,
    });

    expect(result).toEqual(messages);
    expect(result[1]).toBe(messages[1]);
  });

  it("moves media into a user message right after its tool message, joining the text", () => {
    const messages: ModelMessage[] = [
      { content: "Before", role: "user" },
      {
        content: [
          toolResult("call_1", { type: "text", value: "Text file contents" }),
          toolResult("call_2", {
            type: "content",
            value: [
              { text: "First text", type: "text" },
              { text: "Second text", type: "text" },
              {
                data: "image-base64",
                mediaType: "image/png",
                type: "image-data",
              },
              {
                data: "pdf-base64",
                mediaType: "application/pdf",
                type: "file-data",
              },
            ],
          }),
        ],
        role: "tool",
      },
      { content: "After", role: "user" },
    ];

    expect(splitMultipartToolResults({ messages, model: chatCompletionsModel }))
      .toMatchInlineSnapshot(`
      [
        {
          "content": "Before",
          "role": "user",
        },
        {
          "content": [
            {
              "output": {
                "type": "text",
                "value": "Text file contents",
              },
              "toolCallId": "call_1",
              "toolName": "read_file",
              "type": "tool-result",
            },
            {
              "output": {
                "type": "text",
                "value": "First text
      Second text",
              },
              "toolCallId": "call_2",
              "toolName": "read_file",
              "type": "tool-result",
            },
          ],
          "role": "tool",
        },
        {
          "content": [
            {
              "text": "[From the read_file result above, not the user: First text]",
              "type": "text",
            },
            {
              "data": "image-base64",
              "mediaType": "image/png",
              "type": "file",
            },
            {
              "data": "pdf-base64",
              "mediaType": "application/pdf",
              "type": "file",
            },
          ],
          "role": "user",
        },
        {
          "content": "After",
          "role": "user",
        },
      ]
    `);
  });

  it("leaves messages alone for a provider that takes media in tool results", () => {
    const messages = [imageResult];
    const model = createMockAIGatewayModel({ provider: "anthropic" });
    expect(splitMultipartToolResults({ messages, model })).toBe(messages);
  });
});
