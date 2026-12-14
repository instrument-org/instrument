import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AIGatewayProviderConfig } from "../../schemas/provider-config";
import { clearCachedResults } from "../cache";
import { fetchAndParseGoogleModels } from "./google";

const googleConfig = AIGatewayProviderConfig.Schema.parse({
  apiKey: "test-key",
  cacheIdentifier: "test-google",
  id: "test-google-config-id",
  type: "google",
});

function googleModel(name: string) {
  return {
    displayName: name,
    inputTokenLimit: 1_000_000,
    name,
    outputTokenLimit: 65_536,
    supportedGenerationMethods: ["generateContent"],
    version: "001",
  };
}

describe("fetchAndParseGoogleModels", () => {
  beforeEach(() => {
    clearCachedResults();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows nextPageToken until the list is complete", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [googleModel("models/gemini-2.5-pro")],
            nextPageToken: "page-2",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ models: [googleModel("models/gemini-2.5-flash")] }),
          { status: 200 },
        ),
      );

    const result = await fetchAndParseGoogleModels(googleConfig);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.value.map((m) => m.canonicalId)).toEqual([
      "gemini-2.5-pro",
      "gemini-2.5-flash",
    ]);

    const requestedUrls = vi
      .mocked(fetch)
      .mock.calls.map(
        ([input]) => new URL(input instanceof Request ? input.url : input),
      );
    expect(requestedUrls[0]?.searchParams.get("pageSize")).toBe("1000");
    expect(requestedUrls[0]?.searchParams.get("pageToken")).toBeNull();
    expect(requestedUrls[1]?.searchParams.get("pageToken")).toBe("page-2");
  });

  it("leaves out an entry missing a field instead of failing the list", async () => {
    const { supportedGenerationMethods: _, ...mediaModel } =
      googleModel("models/genie-4");
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [googleModel("models/gemini-4-neon"), mediaModel],
        }),
        { status: 200 },
      ),
    );

    const result = await fetchAndParseGoogleModels(googleConfig);

    expect(result.ok && result.value.map((m) => m.canonicalId)).toEqual([
      "gemini-4-neon",
    ]);
  });

  // A `baseURL` is user-settable on this provider, so the loop cannot assume
  // the endpoint paginates. A token that never moves is the same page forever.
  it("stops on a nextPageToken that has not moved", async () => {
    // A fresh Response per call, since a body can only be read once.
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            models: [googleModel("models/gemini-2.5-pro")],
            nextPageToken: "stuck",
          }),
          { status: 200 },
        ),
      ),
    );

    const result = await fetchAndParseGoogleModels(googleConfig);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    // Counted in models rather than in requests: a repeated token means a
    // repeated URL, which `fetchJson` serves from its cache, so `fetch` is
    // called twice however many times the loop goes round. One model per pass,
    // and two passes is the first token followed once and the page it reaches
    // answering with the same one.
    expect(result.value).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("returns a single page when there is no nextPageToken", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({ models: [googleModel("models/gemini-2.5-pro")] }),
        { status: 200 },
      ),
    );

    const result = await fetchAndParseGoogleModels(googleConfig);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.value.map((m) => m.canonicalId)).toEqual(["gemini-2.5-pro"]);
  });
});
