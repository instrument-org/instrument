import { describe, expect, it } from "vitest";

import { imageModelNames, videoModelNames } from "./media-model-names";

describe("naming the models a key makes media with", () => {
  it("names none for a provider that makes none", () => {
    expect(imageModelNames("anthropic")).toBeUndefined();
    expect(videoModelNames("openai")).toBeUndefined();
    expect(videoModelNames("openai-compatible")).toBeUndefined();
  });

  it("says a gateway's catalog has more than the ones it names", () => {
    expect(imageModelNames("openrouter")).toMatchObject({ hasMore: true });
    for (const type of ["openrouter", "vercel"] as const) {
      expect(videoModelNames(type)).toMatchObject({ hasMore: true });
      expect(videoModelNames(type)?.names).toHaveLength(3);
    }
  });

  it("says a provider's own short list is all it has", () => {
    expect(videoModelNames("google")).toMatchObject({ hasMore: false });
    expect(videoModelNames("google")?.names.length).toBeGreaterThan(0);
  });
});
