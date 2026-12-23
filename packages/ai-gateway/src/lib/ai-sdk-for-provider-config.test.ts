import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  type WorkspaceServerURL,
} from "@instrument-org/shared";
import { streamText } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AIGatewayProviderConfig } from "../schemas/provider-config";
import { aiSDKForProviderConfig } from "./ai-sdk-for-provider-config";
import { reportedContextLength } from "./reported-context-windows";

const STREAM = [
  { choices: [{ delta: { content: "Hi", role: "assistant" }, index: 0 }] },
  { choices: [{ delta: {}, finish_reason: "stop", index: 0 }] },
];
const USAGE = {
  choices: [],
  usage: { completion_tokens: 2, prompt_tokens: 1234, total_tokens: 1236 },
};

function configOf(id: string) {
  return AIGatewayProviderConfig.Schema.parse({
    apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
    baseURL: "http://localhost:9/v1",
    cacheIdentifier: id,
    id,
    type: "openai-compatible",
  });
}

/** A chat server, which reports usage when asked or, `strict`, refuses to be asked. */
function chatServer({ strict = false } = {}) {
  const asked: boolean[] = [];
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    const body = await new Response(init?.body).text();
    const asksUsage = body.includes("stream_options");
    asked.push(asksUsage);
    if (strict && asksUsage) {
      return Response.json({ error: { message: "bad" } }, { status: 422 });
    }
    const events = asksUsage ? [...STREAM, USAGE] : STREAM;
    return new Response(
      [...events.map((event) => JSON.stringify(event)), "[DONE]"]
        .map((data) => `data: ${data}\n\n`)
        .join(""),
      { headers: { "content-type": "text/event-stream" } },
    );
  };
  return { asked, fetch };
}

async function reply(id: string, fetch: typeof globalThis.fetch) {
  const sdk = await aiSDKForProviderConfig(
    configOf(id),
    "http://localhost:1" as WorkspaceServerURL, // Branded, never reached.
    { fetch },
  );
  const result = streamText({ model: sdk("m"), prompt: "Hello" });
  return { text: await result.text, usage: await result.usage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a custom OpenAI-compatible server", () => {
  it("reports the tokens a reply used", async () => {
    const { usage } = await reply("counts", chatServer().fetch);
    expect(usage.inputTokens).toBe(1234);
  });

  it("still answers when it refuses to report them, and is asked only once", async () => {
    const { asked, fetch } = chatServer({ strict: true });
    expect((await reply("strict", fetch)).text).toBe("Hi");
    expect((await reply("strict", fetch)).text).toBe("Hi");
    expect(asked).toEqual([true, false, false]);
  });

  describe("whose loaded window", () => {
    async function windowAfterReply(loaded: number) {
      const probe = vi.fn((input: string) =>
        Promise.resolve(
          input.endsWith("/props")
            ? Response.json({ default_generation_settings: { n_ctx: loaded } })
            : new Response(null, { status: 404 }),
        ),
      );
      vi.stubGlobal("fetch", probe);
      const id = `window-${loaded}`;
      await reply(id, chatServer().fetch);
      await vi.waitFor(() => {
        expect(probe).toHaveBeenCalledWith(
          "http://localhost:9/props",
          expect.anything(),
        );
      });
      const model = { params: { providerConfigId: id }, providerId: "m" };
      return () => reportedContextLength(model);
    }

    it("fits a chat is the model's window", async () => {
      const read = await windowAfterReply(131_072);
      await vi.waitFor(() => {
        expect(read()).toBe(131_072);
      });
    });

    it("is too small for a chat stays unknown", async () => {
      const read = await windowAfterReply(8192);
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      expect(read()).toBeUndefined();
    });
  });
});
