import { OUR_MODELS } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import {
  defaultImageModel,
  describeImageParameters,
  knownImageModels,
  resolveImageParameters,
  sizeForAspectRatio,
} from "./image-capabilities";
import { type ImageGenerationProviderType } from "./providers/metadata";

const INSTRUMENT = OUR_MODELS.providerType;

/** What a kind of connection's own model, the one picked for it first, resolves a call's settings to. */
function resolveFor(
  providerType: ImageGenerationProviderType,
  parameters?: Record<string, boolean | number | string>,
) {
  return resolveImageParameters({
    model: defaultImageModel(providerType),
    parameters,
    providerType,
  });
}

describe("resolveImageParameters", () => {
  it("routes quality/background to the provider-option bag for the default model", () => {
    expect(
      resolveFor(INSTRUMENT, { background: "opaque", quality: "high" }),
    ).toEqual({
      aspectRatio: undefined,
      namespace: "openrouter",
      providerParams: { background: "opaque", quality: "high" },
    });
  });

  it("passes aspectRatio as a standard param where supported", () => {
    const result = resolveFor("openrouter", { aspectRatio: "16:9" });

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
      expect(resolveFor(providerType, {}).providerParams.quality).toBe(quality);
    },
  );

  const droppedCases: {
    note: string;
    parameters: Record<string, string>;
    providerType: ImageGenerationProviderType;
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
      const result = resolveFor(providerType, parameters);

      expect(result.aspectRatio).toBeUndefined();
      for (const [name, value] of Object.entries(parameters)) {
        expect(result.providerParams[name]).not.toBe(value);
      }
    },
  );

  it("ignores prototype keys without throwing", () => {
    expect(() =>
      resolveFor(INSTRUMENT, { constructor: "x", hasOwnProperty: "y" }),
    ).not.toThrow();

    const result = resolveFor(INSTRUMENT, {
      constructor: "x",
      quality: "high",
    });
    expect(result.providerParams).toEqual({ quality: "high" });
  });

  it("uses each provider's own option namespace", () => {
    expect(resolveFor("openai", { quality: "high" }).namespace).toBe("openai");
    expect(resolveFor("x-ai", { quality: "high" }).namespace).toBe("xai");
  });
});

describe("describeImageParameters", () => {
  it("lists the default model's knobs and shape guidance", () => {
    expect(describeImageParameters(defaultImageModel(INSTRUMENT)))
      .toMatchInlineSnapshot(`
        "The selected image model takes:
        - background: one of auto, opaque
        - quality: one of auto, low, medium, high
        Other values are ignored.
        This model has no aspect ratio; describe the desired dimensions, orientation, or framing in the prompt."
      `);
  });

  it("notes when a model takes no parameters", () => {
    expect(describeImageParameters(defaultImageModel("fireworks")))
      .toMatchInlineSnapshot(`
      "The selected image model takes no settings.
      This model has no aspect ratio; describe the desired dimensions, orientation, or framing in the prompt."
    `);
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

describe("the catalog keyed by model", () => {
  it("reads a call's settings off the model it names, not its connection's first", () => {
    const nanoBanana = knownImageModels(INSTRUMENT).find(
      (model) => model.name === "Nano Banana",
    );
    if (!nanoBanana) {
      throw new Error("Instrument lists no Nano Banana");
    }
    expect(
      resolveImageParameters({
        model: nanoBanana,
        parameters: { aspectRatio: "16:9", quality: "high" },
        providerType: INSTRUMENT,
      }),
    ).toEqual({
      aspectRatio: "16:9",
      namespace: "openrouter",
      providerParams: {},
      size: undefined,
    });
  });
});
