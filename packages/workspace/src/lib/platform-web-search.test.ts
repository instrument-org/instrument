import { type PlatformRefusal } from "@instrument-org/ai-gateway";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type PlatformSearchRequest } from "../schemas/web-search";
import { type HostedLeases } from "../types";
import { platformWebSearch } from "./platform-web-search";

const acquire = vi.fn<HostedLeases["acquire"]>();
const release = vi.fn<HostedLeases["release"]>();
const noteRefusal = vi.fn<(refusal: PlatformRefusal) => void>();
let sent: PlatformSearchRequest | undefined;

const searchWeb = platformWebSearch({
  limiter: { acquire, release },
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
    acquire.mockResolvedValue({ lease: "lease-1" });
  });

  it("waits for a slot in the chat's queue, and frees it once answered", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ results: [] }),
    );
    const signal = new AbortController().signal;

    await searchWeb({
      ahead: true,
      input: { query: "weather" },
      sessionId: "ses_1",
      signal,
    });

    expect(acquire).toHaveBeenCalledWith(
      { ahead: true, key: "ses_1" },
      { signal },
    );
    expect(release).toHaveBeenCalledExactlyOnceWith({
      lease: "lease-1",
      refusal: undefined,
    });
  });

  it("tells the limiter which code the platform refused the search with", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        { error: { code: "concurrency-limit", message: "Too many" } },
        { status: 429 },
      ),
    );

    const result = await searchWeb({
      input: { query: "weather" },
      sessionId: "ses_1",
      signal: new AbortController().signal,
    });

    expect(result.ok).toBe(false);
    expect(release).toHaveBeenCalledExactlyOnceWith({
      lease: "lease-1",
      refusal: "concurrency-limit",
    });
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

  it("sends nothing for a search canceled while it waited", async () => {
    acquire.mockRejectedValue(
      new DOMException("The request was aborted.", "AbortError"),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await searchWeb({
      input: { query: "weather" },
      sessionId: "ses_1",
      signal: AbortSignal.abort(),
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchInlineSnapshot(`
      {
        "errorMessage": "Web search was cancelled.",
        "errorType": "request-failed",
        "ok": false,
      }
    `);
  });

  it("fails a search whose wait for a slot failed with no cancel", async () => {
    acquire.mockRejectedValue(new Error("The link to main closed."));
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(
      searchWeb({
        input: { query: "weather" },
        sessionId: "ses_1",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("The link to main closed.");
    expect(fetchSpy).not.toHaveBeenCalled();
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
