import { type AIProviderConfigId } from "@instrument-org/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type VideoGenerationProviderType } from "./providers/metadata";
import { videoMakerFor } from "./video-jobs";

/** Reaches the gateway as the global `fetch` a test stubs. */
const gatewayFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

const REQUEST = {
  modelId: "acme/clips",
  prompt: "A paper boat on a pond",
  settings: { aspectRatio: "16:9", duration: 6, resolution: "720p" },
};

function makerFor(type: VideoGenerationProviderType) {
  return videoMakerFor(
    {
      apiKey: "test-key",
      cacheIdentifier: "cache-1",
      // A test id stands for whatever the store minted.
      id: "connection-1" as AIProviderConfigId,
      type,
    },
    gatewayFetch,
  );
}

/** Answers each request in turn, and records what was asked. */
function answering(...answers: Response[]) {
  const asked: { body: unknown; method: string; path: string }[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.text();
    asked.push({
      body: text ? JSON.parse(text) : undefined,
      method: request.method,
      path: new URL(request.url).pathname.replace(/^.*connection-1/, ""),
    });
    const answer = answers.shift();
    if (!answer) {
      throw new TypeError("fetch failed");
    }
    return answer;
  });
  return asked;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a clip's job", () => {
  it("is started and read back through OpenRouter's videos API", async () => {
    const asked = answering(
      json({ id: "gen-1", status: "pending" }, 202),
      json({ id: "gen-1", status: "in_progress" }),
      json({ id: "gen-1", status: "completed" }),
      new Response(new Uint8Array([1, 2, 3])),
    );
    const maker = makerFor("openrouter");

    const operation = await maker.start({
      ...REQUEST,
      startImage: {
        data: new Uint8Array([9]),
        mediaType: "image/png",
        size: { height: 9, width: 16 },
      },
    });
    // What a later launch reads back from disk.
    const kept = JSON.parse(JSON.stringify(operation)) as typeof operation;
    const job = { modelId: REQUEST.modelId, operation: kept };
    const first = await maker.check(job);
    const second = await maker.check(job);

    expect(first.status).toBe("pending");
    expect(second.status === "completed" && (await second.read())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(asked).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "aspect_ratio": "16:9",
            "duration": 6,
            "frame_images": [
              {
                "frame_type": "first_frame",
                "image_url": {
                  "url": "data:image/png;base64,CQ==",
                },
                "type": "image_url",
              },
            ],
            "model": "acme/clips",
            "prompt": "A paper boat on a pond",
            "resolution": "720p",
            "user": "cache-1",
          },
          "method": "POST",
          "path": "/videos",
        },
        {
          "body": undefined,
          "method": "GET",
          "path": "/videos/gen-1",
        },
        {
          "body": undefined,
          "method": "GET",
          "path": "/videos/gen-1",
        },
        {
          "body": undefined,
          "method": "GET",
          "path": "/videos/gen-1/content",
        },
      ]
    `);
  });

  it("is started and read back through Google's Interactions API", async () => {
    const asked = answering(
      json({ id: "v1_1", status: "in_progress" }),
      json({ id: "v1_1", status: "in_progress" }),
      json({
        id: "v1_1",
        status: "completed",
        steps: [
          { content: [{ text: "…", type: "thought" }], type: "thought" },
          {
            content: [
              {
                data: Buffer.from([4, 5]).toString("base64"),
                mime_type: "video/mp4",
                type: "video",
              },
            ],
            type: "model_output",
          },
        ],
      }),
    );
    const maker = makerFor("google");

    const operation = await maker.start(REQUEST);
    const job = { modelId: REQUEST.modelId, operation };
    const first = await maker.check(job);
    const second = await maker.check(job);

    expect(first.status).toBe("pending");
    expect(second.status === "completed" && [...(await second.read())]).toEqual(
      [4, 5],
    );
    expect(asked).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "background": true,
            "input": "A paper boat on a pond",
            "model": "acme/clips",
            "response_format": {
              "aspect_ratio": "16:9",
              "duration": "6s",
              "resolution": "720p",
              "type": "video",
            },
          },
          "method": "POST",
          "path": "/interactions",
        },
        {
          "body": undefined,
          "method": "GET",
          "path": "/interactions/v1_1",
        },
        {
          "body": undefined,
          "method": "GET",
          "path": "/interactions/v1_1",
        },
      ]
    `);
  });

  it("is asked of xAI with the resolution it names", async () => {
    const asked = answering(json({ request_id: "req-1" }));

    const operation = await makerFor("grok-account").start(REQUEST);

    expect(operation).toEqual({ requestId: "req-1" });
    expect(asked).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "aspect_ratio": "16:9",
            "duration": 6,
            "model": "acme/clips",
            "prompt": "A paper boat on a pond",
            "resolution": "720p",
          },
          "method": "POST",
          "path": "/videos/generations",
        },
      ]
    `);
  });

  it("is asked of Vercel with the resolution in pixels", async () => {
    const asked = answering(json({ operation: { token: "t" } }));

    await makerFor("vercel").start({
      ...REQUEST,
      settings: { ...REQUEST.settings, aspectRatio: "9:16" },
    });

    expect(asked[0]?.body).toMatchObject({ resolution: "720x1280" });
  });

  it("is asked of Vercel in the shape of the picture it starts from", async () => {
    const asked = answering(json({ operation: { token: "t" } }));

    await makerFor("vercel").start({
      ...REQUEST,
      settings: { duration: 6, resolution: "720p" },
      startImage: {
        data: new Uint8Array([9]),
        mediaType: "image/png",
        size: { height: 1200, width: 900 },
      },
    });

    expect(asked[0]?.body).toMatchObject({ resolution: "720x960" });
  });

  it.each([
    {
      answer: { error: "Blocked by safety", id: "gen-1", status: "failed" },
      reason: "Blocked by safety",
      type: "openrouter",
    },
    {
      answer: {
        errors: [{ message: "Quota reached" }],
        id: "v1_1",
        status: "failed",
      },
      reason: "Quota reached",
      type: "google",
    },
    {
      answer: {
        id: "v1_1",
        status: "completed",
        steps: [
          {
            content: [{ text: "I can't make that.", type: "text" }],
            type: "model_output",
          },
        ],
      },
      reason: "I can't make that.",
      type: "google",
    },
  ] as const)("fails in $type's own words: $reason", async (given) => {
    answering(json(given.answer));

    const checked = await makerFor(given.type).check({
      modelId: "m",
      operation: { id: "gen-1", interactionId: "v1_1" },
    });

    expect(checked).toEqual({ reason: given.reason, status: "failed" });
  });

  it("raises a refusal with the provider's words and status, and a lost connection with none", async () => {
    answering(json({ error: { message: "Add credits first." } }, 402));
    const refused = makerFor("openrouter").start(REQUEST);
    await expect(refused).rejects.toMatchObject({
      message: "Add credits first.",
      status: 402,
    });

    answering();
    const lost = makerFor("openrouter").start(REQUEST);
    await expect(lost).rejects.toMatchObject({ status: undefined });
  });
});
