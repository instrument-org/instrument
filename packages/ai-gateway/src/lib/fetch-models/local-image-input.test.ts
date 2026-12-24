import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { AIGatewayProviderConfig } from "../../schemas/provider-config";
import { fetchAndParseOpenAICompatibleModels } from "./openai-compatible";

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

/** A server answering `routes` by path and 404 for everything else. */
async function serve(routes: Record<string, unknown>) {
  server = createServer((request, response) => {
    const body = routes[request.url ?? ""];
    response.writeHead(body === undefined ? 404 : 200, {
      "Content-Type": "application/json",
    });
    response.end(JSON.stringify(body ?? {}));
  });
  await new Promise<void>((resolve) => {
    server?.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo; // listen(0) on TCP answers an AddressInfo
  return `http://127.0.0.1:${port}/v1`;
}

describe("whether a local server's models read images", () => {
  it.each([
    {
      name: "Ollama's installed models",
      routes: {
        "/api/tags": {
          models: [
            { capabilities: ["completion", "vision"], name: "seer" },
            { capabilities: ["completion"], name: "reader" },
            { name: "unsaid" },
          ],
        },
        "/v1/models": {
          data: [{ id: "seer" }, { id: "reader" }, { id: "unsaid" }],
        },
      },
    },
    {
      name: "LM Studio's own list",
      routes: {
        "/api/v0/models": {
          data: [
            { id: "seer", type: "vlm" },
            { id: "reader", type: "llm" },
          ],
        },
        "/v1/models": {
          data: [{ id: "seer" }, { id: "reader" }, { id: "unsaid" }],
        },
      },
    },
    {
      name: "what llama.cpp's list says",
      routes: {
        "/v1/models": {
          data: [
            {
              architecture: { input_modalities: ["text", "image"] },
              id: "seer",
            },
            { architecture: { input_modalities: ["text"] }, id: "reader" },
            { id: "unsaid" },
          ],
        },
      },
    },
  ])("is read from $name, and assumed where unsaid", async ({ routes }) => {
    const models = await fetchAndParseOpenAICompatibleModels(
      AIGatewayProviderConfig.Schema.parse({
        apiKey: "not-needed",
        baseURL: await serve(routes),
        cacheIdentifier: "test-local",
        id: "test-local-config-id",
        type: "openai-compatible",
      }),
    );

    expect(
      models
        .getOrThrow()
        .map(({ assumesImageInput, canonicalId, features }) => ({
          assumed: assumesImageInput ?? false,
          canonicalId,
          reads: features.includes("inputImage"),
        })),
    ).toEqual([
      { assumed: false, canonicalId: "seer", reads: true },
      { assumed: false, canonicalId: "reader", reads: false },
      { assumed: true, canonicalId: "unsaid", reads: true },
    ]);
  });
});
