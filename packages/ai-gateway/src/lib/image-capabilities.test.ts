import { OUR_MODELS } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import {
  describeImageParameters,
  imageCapabilitiesForProvider,
  resolveImageParameters,
  sizeForAspectRatio,
} from "./image-capabilities";

const INSTRUMENT = OUR_MODELS.providerType;

describe("resolveImageParameters", () => {
  it("routes quality/background to the provider-option bag for the default model", () => {
    expect(
      resolveImageParameters({
        parameters: { background: "opaque", quality: "high" },
        providerType: INSTRUMENT,
      }),
    ).toEqual({
      aspectRatio: undefined,
      namespace: "openrouter",
      providerParams: { background: "opaque", quality: "high" },
    });
  });

  it("passes aspectRatio as a standard param where supported", () => {
    const result = resolveImageParameters({
      parameters: { aspectRatio: "16:9" },
      providerType: "openrouter",
    });

    expect(result.aspectRatio).toBe("16:9");
    expect(result.providerParams).toEqual({ quality: "medium" });
  });

  it.each([
    { providerType: INSTRUMENT, quality: "medium" },
    { providerType: "x-ai", quality: "medium" },
    { providerType: "google", quality: undefined },
  ] as const)(
    "asks $providerType for $quality when no quality is named",
    ({ providerType, quality }) => {
      expect(
        resolveImageParameters({ parameters: {}, providerType }).providerParams
          .quality,
      ).toBe(quality);
    },
  );

  const droppedCases: {
    note: string;
    parameters: Record<string, string>;
    providerType: Parameters<typeof resolveImageParameters>[0]["providerType"];
  }[] = [
    {
      note: "default model has no aspect ratio",
      parameters: { aspectRatio: "16:9" },
      providerType: INSTRUMENT,
    },
    {
      note: "Flare on OpenRouter does not accept Gemini’s 8:1 ratio",
      parameters: { aspectRatio: "8:1" },
      providerType: "openrouter",
    },
    {
      note: "ratio outside the Google set",
      parameters: { aspectRatio: "2:1" },
      providerType: "google",
    },
    {
      note: "a quality Grok Imagine 2.0 does not take",
      parameters: { quality: "high" },
      providerType: "x-ai",
    },
    {
      note: "unknown knob",
      parameters: { unknown: "x" },
      providerType: INSTRUMENT,
    },
  ];

  it.each(droppedCases)(
    "drops unsupported params ($note)",
    ({ parameters, providerType }) => {
      const result = resolveImageParameters({ parameters, providerType });

      expect(result.aspectRatio).toBeUndefined();
      for (const [name, value] of Object.entries(parameters)) {
        expect(result.providerParams[name]).not.toBe(value);
      }
    },
  );

  it("ignores prototype keys without throwing", () => {
    expect(() =>
      resolveImageParameters({
        parameters: { constructor: "x", hasOwnProperty: "y" },
        providerType: INSTRUMENT,
      }),
    ).not.toThrow();

    const result = resolveImageParameters({
      parameters: { constructor: "x", quality: "high" },
      providerType: INSTRUMENT,
    });
    expect(result.providerParams).toEqual({ quality: "high" });
  });

  it("uses each provider's own option namespace", () => {
    expect(
      resolveImageParameters({
        parameters: { quality: "high" },
        providerType: "openai",
      }).namespace,
    ).toBe("openai");
    expect(
      resolveImageParameters({
        parameters: { quality: "high" },
        providerType: "x-ai",
      }).namespace,
    ).toBe("xai");
  });
});

describe("describeImageParameters", () => {
  it("lists the default model's knobs and shape guidance", () => {
    expect(describeImageParameters(imageCapabilitiesForProvider(INSTRUMENT)))
      .toMatchInlineSnapshot(`
        "The selected image model takes:
        - background: one of auto, opaque
        - quality: one of auto, low, medium, high
        Other values are ignored.
        This model has no aspect ratio; describe the desired dimensions, orientation, or framing in the prompt."
      `);
  });

  it("notes when a model takes no parameters", () => {
    expect(
      describeImageParameters(imageCapabilitiesForProvider("fireworks")),
    ).toMatchInlineSnapshot(`"The selected image model takes no settings."`);
  });
});

describe("sizeForAspectRatio", () => {
  // OpenAI refuses a size whose edges are not multiples of 16, whose ratio is
  // past 1:3 or 3:1, or whose pixels are under 655,360.
  // Square, wide, and the tallest ratio offered.
  it.each(["1:1", "16:9", "1:3"])(
    "gives %s a size GPT Image takes",
    (ratio) => {
      const [width = 0, height = 0] = sizeForAspectRatio(ratio)
        .split("x")
        .map(Number);
      expect(width % 16).toBe(0);
      expect(height % 16).toBe(0);
      expect(
        Math.max(width, height) / Math.min(width, height),
      ).toBeLessThanOrEqual(3);
      expect(width * height).toBeGreaterThanOrEqual(655_360);
    },
  );
});
