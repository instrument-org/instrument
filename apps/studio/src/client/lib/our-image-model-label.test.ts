import { OUR_IMAGE_MODELS } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { ourImageModelLabel } from "./our-image-model-label";

describe("ourImageModelLabel", () => {
  it("names the model Auto was served by, and Auto as what chose it", () => {
    expect(
      ourImageModelLabel({
        modelId: OUR_IMAGE_MODELS.auto.id,
        modelIdServed: "openai/gpt-image-2.6-flare",
      }),
    ).toMatchInlineSnapshot(`
      {
        "maker": "openai",
        "name": "GPT Image 2.6 Flare",
        "setting": "Auto",
      }
    `);
  });

  it("names the model a pinned model was served by, with no setting", () => {
    expect(
      ourImageModelLabel({
        modelId: OUR_IMAGE_MODELS.nanoBanana.id,
        modelIdServed: "google/gemini-3.5-flash-image",
      }),
    ).toMatchInlineSnapshot(`
      {
        "maker": "google",
        "name": "Gemini 3.5 Flash Image",
        "setting": undefined,
      }
    `);
  });

  it("names the setting for an image whose output names no served model", () => {
    expect(ourImageModelLabel({ modelId: OUR_IMAGE_MODELS.auto.id }))
      .toMatchInlineSnapshot(`
      {
        "maker": "openai",
        "name": "ChatGPT images",
      }
    `);
  });
});
