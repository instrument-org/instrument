import { describe, expect, it } from "vitest";

import { apiURL } from "./api-url";
import { openAICompatibleURL } from "./openai-compatible-url";

describe("apiURL", () => {
  it("sends MiniMax replies to its Anthropic-compatible API and the rest to its OpenAI-compatible one", () => {
    const minimax = (path: `/${string}`, baseURL?: string) =>
      apiURL({ config: { baseURL, type: "minimax" }, path });

    expect({
      china: minimax("/messages", "https://api.minimaxi.com/v1"),
      messages: minimax("/messages"),
      models: minimax("/models"),
    }).toMatchInlineSnapshot(`
      {
        "china": "https://api.minimaxi.com/anthropic/v1/messages",
        "messages": "https://api.minimax.io/anthropic/v1/messages",
        "models": "https://api.minimax.io/v1/models",
      }
    `);
  });

  // The key check and the model list go through `openAICompatibleURL`.
  it.each(["http://localhost:1234", "http://localhost:1234/v1"])(
    "sends a chat at %s to the root its models are listed from",
    (baseURL) => {
      const config = { baseURL, type: "openai-compatible" } as const;

      expect({
        chat: apiURL({ config, path: "/chat/completions" }),
        models: openAICompatibleURL({ config, path: "/models" }),
      }).toEqual({
        chat: "http://localhost:1234/v1/chat/completions",
        models: "http://localhost:1234/v1/models",
      });
    },
  );

  it("sends Ollama chats to its own API when the address is its OpenAI-compatible one", () => {
    expect(
      apiURL({
        config: { baseURL: "http://localhost:11434/v1", type: "ollama" },
        path: "/api/chat",
      }),
    ).toBe("http://localhost:11434/api/chat");
  });
});
