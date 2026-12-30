import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import {
  type OpenRouterImageStreamEvent,
  streamOpenRouterImage,
} from "./stream-image";

/** Reaches the gateway as the global `fetch` a test stubs. */
const gatewayFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

async function collect(type = "openrouter") {
  const events: OpenRouterImageStreamEvent[] = [];
  for await (const event of streamOpenRouterImage({
    config: { id: "cfg-1", type } as AIGatewayProviderConfig.Type,
    count: 1,
    modelId: "instrument/auto-image",
    prompt: "a cat",
    sessionId: "ses_1",
    signal: new AbortController().signal,
    gatewayFetch,
  })) {
    events.push(event);
  }
  return events;
}

function sseResponse(events: unknown[], headers: Record<string, string> = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream", ...headers },
    status: 200,
  });
}

describe("streamOpenRouterImage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps partial and completed frames and ignores [DONE]", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([
          {
            b64_json: "data",
            partial_image_index: 0,
            type: "image_generation.partial_image",
          },
          {
            b64_json: "done",
            media_type: "image/png",
            type: "image_generation.completed",
            usage: {
              completion_tokens: 4,
              prompt_tokens: 3,
              total_tokens: 7,
            },
          },
        ]),
      ),
    );

    expect(await collect()).toEqual([
      { base64: "data", index: 0, type: "partial" },
      {
        base64: "done",
        mediaType: "image/png",
        type: "completed",
        usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
      },
    ]);
  });

  it("surfaces an error frame", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([{ error: { message: "bad prompt" }, type: "error" }]),
        ),
    );

    expect(await collect()).toEqual([{ message: "bad prompt", type: "error" }]);
  });

  it("keeps the provider's own reply alongside the summarized message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([
          {
            error: {
              code: 400,
              message: "Your request was rejected by the safety sys",
              metadata: {
                provider_name: "openai",
                raw: "Your request was rejected by the safety system. safety_violations=[sexual_minors]",
              },
            },
            type: "error",
          },
        ]),
      ),
    );

    expect(await collect()).toMatchInlineSnapshot(`
      [
        {
          "message": "Your request was rejected by the safety sys",
          "responseBody": "{
        "message": "Your request was rejected by the safety sys",
        "code": 400,
        "metadata": {
          "provider_name": "openai",
          "raw": "Your request was rejected by the safety system. safety_violations=[sexual_minors]"
        }
      }",
          "type": "error",
        },
      ]
    `);
  });

  it("yields an error when the stream ends without producing an image", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([])));

    expect(await collect()).toEqual([
      {
        message: "Image stream ended without producing an image",
        type: "error",
      },
    ]);
  });

  it("keeps partial frames when the stream ends without completion", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([
          {
            b64_json: "data",
            partial_image_index: 0,
            type: "image_generation.partial_image",
          },
        ]),
      ),
    );

    expect(await collect()).toEqual([
      { base64: "data", index: 0, type: "partial" },
    ]);
  });

  it("maps a fetch rejection to an error event", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network down")),
    );

    expect(await collect()).toEqual([
      { message: "network down", type: "error" },
    ]);
  });

  it("surfaces the status and response body on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("nope", { status: 500 })),
    );

    expect(await collect()).toEqual([
      {
        message: "Image stream failed: HTTP 500",
        responseBody: "nope",
        type: "error",
      },
    ]);
  });

  it("names the quality the platform says the image was generated at", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          sseResponse(
            [{ b64_json: "done", type: "image_generation.completed" }],
            { "x-instrument-image-quality": "low" },
          ),
        ),
    );

    expect(await collect(OUR_PROVIDER_CONFIG.type)).toEqual([
      {
        base64: "done",
        mediaType: "image/png",
        quality: "low",
        type: "completed",
        usage: undefined,
      },
    ]);
  });

  const usageSpent = {
    error: {
      code: "usage-limit-exceeded",
      message: "Usage limit reached.",
      resetsAt: "2026-10-23T09:12:00.000Z",
      window: "5h",
    },
  };

  it("reads our platform's plan refusal into a refused event", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json(usageSpent, { status: 429 })),
    );

    expect(await collect(OUR_PROVIDER_CONFIG.type)).toEqual([
      {
        refusal: {
          code: "usage-limit-exceeded",
          resetsAt: "2026-10-23T09:12:00.000Z",
        },
        type: "refused",
      },
    ]);
  });

  it("leaves the same body from someone else's provider an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json(usageSpent, { status: 429 })),
    );

    expect((await collect("openrouter"))[0]?.type).toBe("error");
  });
});
