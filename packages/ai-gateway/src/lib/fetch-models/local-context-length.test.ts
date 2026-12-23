import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";

import { AI_GATEWAY_API_KEY_NOT_NEEDED } from "@instrument-org/shared";
import { afterEach, describe, expect, it } from "vitest";

import {
  fetchLocalContextLength,
  fetchModelContextLength,
} from "./local-context-length";

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

/** A server answering `routes` by path and 404 for everything else. */
async function serve(routes: Record<string, unknown>) {
  server = createServer((request, response) => {
    const body = routes[request.url ?? ""];
    if (body === undefined) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => {
    server?.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo; // listen(0) on TCP answers an AddressInfo
  return `http://127.0.0.1:${port}/v1`;
}

describe("fetchLocalContextLength", () => {
  it.each([
    [
      "llama.cpp",
      { "/props": { default_generation_settings: { n_ctx: 8192 } } },
      8192,
    ],
    [
      "LM Studio, smallest loaded model, embeddings and unloaded left out",
      {
        "/api/v0/models": {
          data: [
            { loaded_context_length: 32_768, type: "llm" },
            { loaded_context_length: 2048, type: "embeddings" },
            { type: "llm" },
            { loaded_context_length: 16_384, type: "vlm" },
          ],
        },
      },
      16_384,
    ],
    ["Ollama", { "/api/ps": { models: [{ context_length: 4096 }] } }, 4096],
    ["a server that reports none", { "/v1/models": { data: [] } }, undefined],
  ])("reads %s", async (_name, routes, expected) => {
    const baseURL = await serve(routes);
    await expect(
      fetchLocalContextLength({
        apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
        baseURL,
        type: "openai-compatible",
      }),
    ).resolves.toBe(expected);
  });
});

describe("fetchModelContextLength", () => {
  it.each([
    [
      "the named model's own window in LM Studio",
      {
        "/api/v0/models": {
          data: [
            { id: "small", loaded_context_length: 16_384, type: "llm" },
            { id: "asked", loaded_context_length: 131_072, type: "llm" },
          ],
        },
      },
      131_072,
    ],
    [
      "nothing for a model LM Studio has not loaded",
      {
        "/api/v0/models": {
          data: [
            { id: "small", loaded_context_length: 16_384, type: "llm" },
            { id: "asked", type: "llm" },
          ],
        },
      },
      undefined,
    ],
    [
      "the one model llama.cpp runs, which it does not name",
      { "/props": { default_generation_settings: { n_ctx: 8192 } } },
      8192,
    ],
    [
      "vLLM's model list",
      { "/v1/models": { data: [{ id: "asked", max_model_len: 40_960 }] } },
      40_960,
    ],
  ])("reads %s", async (_name, routes, expected) => {
    const baseURL = await serve(routes);
    await expect(
      fetchModelContextLength(
        {
          apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
          baseURL,
          type: "openai-compatible",
        },
        "asked",
      ),
    ).resolves.toBe(expected);
  });
});
