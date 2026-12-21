import {
  type AIProviderConfigId,
  type AIProviderType,
} from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import {
  parseOpenRouterVideoModels,
  parseVercelVideoModels,
} from "./fetch-models/video-catalogs";
import {
  defaultVideoModel,
  firstVideoModelURI,
  resolveVideoSettings,
} from "./video-models";

function config(type: AIProviderType) {
  return {
    apiKey: "test-key",
    cacheIdentifier: `cache-${type}`,
    // A test id stands for whatever the store minted.
    id: type as string as AIProviderConfigId,
    type,
  };
}

const names = (parsed: ReturnType<typeof parseOpenRouterVideoModels>) =>
  parsed.ok ? parsed.value.map((model) => model.name) : [];

describe("parseOpenRouterVideoModels", () => {
  const entry = (id: string, fields: object = {}) => ({
    generate_audio: true,
    id,
    name: `Maker: ${id}`,
    required_input_modalities: ["text"],
    supported_aspect_ratios: ["16:9", "9:16"],
    supported_durations: [-1, 8, 4],
    supported_frame_images: ["first_frame"],
    supported_resolutions: ["720p"],
    supported_tasks: null,
    upscale_factor: null,
    ...fields,
  });

  it("lists the recommended first, and only what makes a clip from a prompt", () => {
    const parsed = parseOpenRouterVideoModels({
      data: [
        entry("acme/plain", { required_input_modalities: [] }),
        entry("acme/talking-head", {
          required_input_modalities: ["text", "image"],
        }),
        entry("acme/editor", { supported_tasks: ["edit"] }),
        entry("acme/upscaler", { upscale_factor: 2 }),
        { id: "unreadable" },
        entry("google/veo-3.1"),
        entry("google/gemini-omni-1.2-flash", { supported_frame_images: [] }),
      ],
    });

    expect(names(parsed)).toEqual([
      "google/gemini-omni-1.2-flash",
      "google/veo-3.1",
      "acme/plain",
    ]);
    expect(parsed.ok && parsed.value[1]).toMatchInlineSnapshot(`
      {
        "canonicalId": "veo-3.1",
        "id": "google/veo-3.1",
        "maker": "google",
        "name": "google/veo-3.1",
        "params": {
          "aspectRatios": [
            "16:9",
            "9:16",
          ],
          "durations": [
            4,
            8,
          ],
          "resolutions": [
            "720p",
          ],
          "sound": true,
          "startImage": true,
        },
        "recommended": true,
      }
    `);
    expect(parsed.ok && parsed.value[0]?.params.startImage).toBe(false);
  });
});

describe("parseVercelVideoModels", () => {
  it("lists the video models a prompt alone makes a clip with", () => {
    const entry = (id: string, type: string, operations: string[]) => ({
      id,
      name: id,
      type,
      video_capabilities: {
        supported_aspect_ratios: ["16:9", "adaptive"],
        supported_operations: operations,
      },
    });
    const parsed = parseVercelVideoModels({
      data: [
        { id: "acme/chat", name: "Chat", type: "language" },
        entry("acme/from-picture", "video", ["image-to-video"]),
        entry("klingai/kling-4.0", "video", [
          "text-to-video",
          "image-to-video",
        ]),
      ],
    });

    expect(names(parsed)).toEqual(["klingai/kling-4.0"]);
    expect(parsed.ok && parsed.value[0]?.params).toMatchObject({
      aspectRatios: ["16:9"],
      startImage: true,
    });
  });
});

describe("firstVideoModelURI", () => {
  it("picks a Grok subscription before a key, and nothing for Instrument alone", () => {
    expect(
      firstVideoModelURI([config("openrouter"), config("grok-account")]),
    ).toBe(
      "x-ai/grok-imagine-video-1.5?provider=grok-account&providerConfigId=grok-account",
    );
    expect(firstVideoModelURI([config("instrument")])).toBeUndefined();
  });
});

describe("resolveVideoSettings", () => {
  const omni = defaultVideoModel("google").params;
  const grok = defaultVideoModel("x-ai").params;

  it("asks for six seconds of landscape at 720p when nothing is named", () => {
    expect(resolveVideoSettings({ asked: {}, params: omni })).toEqual({
      ignored: [],
      settings: { aspectRatio: "16:9", duration: 6, resolution: "720p" },
    });
  });

  it("takes the nearest length and drops what the model doesn't list, saying so", () => {
    expect(
      resolveVideoSettings({
        asked: { aspectRatio: "1:1", duration: 60, resolution: "4K" },
        params: omni,
      }),
    ).toEqual({
      ignored: ["duration", "aspectRatio"],
      settings: { aspectRatio: "16:9", duration: 15, resolution: "4k" },
    });
  });

  it("finds 720p under the name the provider gives it", () => {
    expect(
      resolveVideoSettings({
        asked: {},
        params: { ...omni, resolutions: ["fhd", "hd"] },
      }).settings.resolution,
    ).toBe("hd");
  });

  it("keeps a starting picture's shape, told only to a model that makes two", () => {
    const portrait = { height: 1600, width: 900 };
    const shape = (params: typeof omni) =>
      resolveVideoSettings({ asked: {}, params, startImage: portrait }).settings
        .aspectRatio;

    expect(shape(omni)).toBe("9:16");
    expect(shape(grok)).toBeUndefined();
  });
});
