import {
  type PlatformRefusal,
  resetConnectionPaces,
} from "@instrument-org/ai-gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type PlatformSearchRequest } from "../schemas/web-search";
import { platformWebSearch } from "./platform-web-search";

const noteRefusal = vi.fn<(refusal: PlatformRefusal) => void>();
let sent: PlatformSearchRequest | undefined;

const searchWeb = platformWebSearch({
  noteRefusal,
  request: () => Promise.resolve(sent),
});

describe("platformWebSearch", () => {
  beforeEach(() => {
    sent = {
      headers: {
        authorization: "Bearer test-token",
        "user-agent": "Instrument/1.4.2",
        "x-client-arch": process.arch,
        "x-client-name": "studio",
        "x-client-os-version": "15.6",
        "x-client-platform": process.platform,
        "x-client-version": "1.4.2",
      },
      url: "https://api.example.com/search",
      userLocation: "US",
    };
    resetConnectionPaces();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { code: "concurrency-limit" },
    { code: "rate-limit-exceeded", limitedBy: "account" },
  ])(
    "waits as long as the platform asks and searches again after $code",
    async (error) => {
      vi.useFakeTimers();
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          Response.json(
            { error: { ...error, message: "Too many" } },
            { headers: { "retry-after": "5" }, status: 429 },
          ),
        )
        .mockResolvedValueOnce(Response.json({ results: [] }));

      const searched = searchWeb({
        input: { query: "weather" },
        sessionId: "ses_1",
        signal: new AbortController().signal,
      });
      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);

      expect(await searched).toEqual({ data: { results: [] }, ok: true });
      expect(fetchSpy.mock.calls[1]).toEqual(fetchSpy.mock.calls[0]);
      expect(noteRefusal).not.toHaveBeenCalled();
    },
  );

  it("fails at once when the search itself is throttled, with no word of the plan", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        Response.json(
          { error: { code: "rate-limit-exceeded", limitedBy: "model" } },
          { headers: { "retry-after": "60" }, status: 429 },
        ),
      );

    const result = await searchWeb({
      input: { query: "weather" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({ errorType: "request-failed", ok: false });
    expect(result).not.toHaveProperty("refusal");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(noteRefusal).not.toHaveBeenCalled();
  });

  it("tells the app of a search refused for the account's plan", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        { error: { code: "subscription-required", reason: "trial-ended" } },
        { status: 402 },
      ),
    );

    const result = await searchWeb({
      input: { query: "weather" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(!result.ok && result.refusal?.code).toBe("subscription-required");
    expect(noteRefusal).toHaveBeenCalledExactlyOnceWith({
      at: expect.any(Number),
      code: "subscription-required",
      details: {},
      path: "search",
      status: 402,
    });
  });

  it("ends a search canceled while it waited", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(
          Response.json(
            { error: { code: "concurrency-limit" } },
            { headers: { "retry-after": "5" }, status: 429 },
          ),
        ),
      );
    const stop = new AbortController();

    const searched = searchWeb({
      input: { query: "weather" },
      sessionId: "ses_1",
      signal: stop.signal,
    });
    await vi.advanceTimersByTimeAsync(1000);
    stop.abort();

    expect(await searched).toMatchInlineSnapshot(`
      {
        "errorMessage": "Web search was cancelled.",
        "errorType": "request-failed",
        "ok": false,
      }
    `);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("requires an Instrument account before making a request", async () => {
    sent = undefined;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await searchWeb({
      input: { query: "latest TypeScript release" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchInlineSnapshot(`
      {
        "errorMessage": "Sign in to Instrument to search the web.",
        "errorType": "not-authenticated",
        "ok": false,
      }
    `);
  });

  it("posts the query and validates ranked search results", async () => {
    const signal = new AbortController().signal;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        results: [
          {
            publishedDate: "2026-07-28",
            text: "TypeScript release details.",
            title: "TypeScript",
            url: "https://example.com/typescript",
          },
        ],
      }),
    );

    const result = await searchWeb({
      input: { query: "latest TypeScript release" },
      sessionId: "ses_1",
      signal,
    });

    expect(fetchSpy).toHaveBeenCalledWith("https://api.example.com/search", {
      body: JSON.stringify({
        query: "latest TypeScript release",
        userLocation: "US",
      }),
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
        "user-agent": "Instrument/1.4.2",
        "x-client-arch": process.arch,
        "x-client-name": "studio",
        "x-client-os-version": "15.6",
        "x-client-platform": process.platform,
        "x-client-session-id": "ses_1",
        "x-client-version": "1.4.2",
      },
      method: "POST",
      signal,
    });
    expect(result).toMatchInlineSnapshot(`
      {
        "data": {
          "results": [
            {
              "publishedDate": "2026-07-28",
              "text": "TypeScript release details.",
              "title": "TypeScript",
              "url": "https://example.com/typescript",
            },
          ],
        },
        "ok": true,
      }
    `);
  });

  it("preserves platform API failures for the tool card", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Out of credits" }), {
        status: 402,
      }),
    );

    const result = await searchWeb({
      input: { query: "current news" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(result).toMatchInlineSnapshot(`
      {
        "errorMessage": "Out of credits",
        "errorType": "payment-required",
        "ok": false,
        "responseBody": "{"error":"Out of credits"}",
      }
    `);
  });

  // The workspace only falls back to a provider's own search for failures the
  // user cannot act on, so these statuses have to stay distinguishable.
  it.each([
    { errorType: "not-authenticated", status: 401 },
    { errorType: "payment-required", status: 402 },
    { errorType: "request-failed", status: 429 },
    { errorType: "request-failed", status: 503 },
  ])("reports HTTP $status as $errorType", async ({ errorType, status }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "nope" }), { status }),
    );

    const result = await searchWeb({
      input: { query: "current news" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.errorType).toBe(errorType);
  });

  it("rejects an unexpected success payload", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ results: "not-an-array" }),
    );

    const result = await searchWeb({
      input: { query: "current news" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(result).toMatchInlineSnapshot(`
      {
        "errorMessage": "Web search returned an unexpected response.",
        "errorType": "request-failed",
        "ok": false,
        "responseBody": "{"results":"not-an-array"}",
      }
    `);
  });

  it("rejects a non-JSON success payload", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not JSON"));

    const result = await searchWeb({
      input: { query: "current news" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(result).toMatchInlineSnapshot(`
      {
        "errorMessage": "Web search returned an unexpected response.",
        "errorType": "request-failed",
        "ok": false,
        "responseBody": "not JSON",
      }
    `);
  });
});
