import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { transcribeDictation } from "./dictation";
import { getToken } from "./utils";

vi.mock(import("./headers"), () => ({
  getPlatformApiHeaders: () => ({
    authorization: "Bearer test-token",
    "user-agent": "Instrument/1.4.2",
    "x-client-arch": "arm64",
    "x-client-name": "studio",
    "x-client-os-version": "15.6",
    "x-client-platform": "darwin",
    "x-client-version": "1.4.2",
  }),
}));
vi.mock(import("./utils"), () => ({
  getToken: vi.fn(),
}));
vi.mock(import("./base-url"), () => ({
  platformApiBaseUrl: () => "https://api.example.test",
}));

const mockGetToken = vi.mocked(getToken);

const audio = new Blob([new Uint8Array([1, 2, 3])], {
  type: "audio/webm;codecs=opus",
});

describe("transcribeDictation", () => {
  beforeEach(() => {
    mockGetToken.mockReturnValue("test-token");
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("asks for a sign-in without making a request when signed out", async () => {
    mockGetToken.mockReturnValue(undefined);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await transcribeDictation({ audio, surface: "composer" });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchInlineSnapshot(`
      {
        "failure": {
          "kind": "signed-out",
        },
        "ok": false,
      }
    `);
  });

  it("posts the raw recording with its type, surface, and language", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        Response.json({ durationSeconds: 4.2, text: "Hello there." }),
      );

    const result = await transcribeDictation({
      audio,
      language: "fr",
      surface: "report",
    });

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe("https://api.example.test/dictation?language=fr");
    expect(init?.body).toBe(audio);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchInlineSnapshot(`
      {
        "authorization": "Bearer test-token",
        "content-type": "audio/webm;codecs=opus",
        "user-agent": "Instrument/1.4.2",
        "x-client-arch": "arm64",
        "x-client-name": "studio",
        "x-client-os-version": "15.6",
        "x-client-platform": "darwin",
        "x-client-version": "1.4.2",
        "x-instrument-dictation-surface": "report",
      }
    `);
    expect(result).toMatchInlineSnapshot(`
      {
        "ok": true,
        "text": "Hello there.",
      }
    `);
  });

  it("leaves the language out when none was picked", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ durationSeconds: 1, text: "Hi" }));

    await transcribeDictation({ audio, surface: "composer" });

    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      "https://api.example.test/dictation",
    );
  });

  it.each([
    [401, { error: "Unauthorized" }, { kind: "signed-out" }],
    [
      429,
      {
        error: {
          code: "rate-limit-exceeded",
          message: "Slow down",
          retryable: true,
        },
      },
      { kind: "rate-limited" },
    ],
    [
      429,
      {
        error: {
          code: "usage-limit-exceeded",
          message: "You've reached your limit",
          resetsAt: "2026-10-14T00:00:00.000Z",
          retryable: false,
          window: "5h",
          windows: [],
        },
      },
      {
        kind: "billing-refused",
        refusal: {
          code: "usage-limit-exceeded",
          resetsAt: "2026-10-14T00:00:00.000Z",
        },
      },
    ],
    [
      402,
      {
        error: {
          code: "subscription-required",
          message: "Choose a plan",
          reason: "trial-ended",
        },
      },
      {
        kind: "billing-refused",
        refusal: { code: "subscription-required", reason: "trial-ended" },
      },
    ],
    [
      429,
      { error: { code: "concurrency-limit", retryable: true } },
      { kind: "rate-limited" },
    ],
    [
      503,
      { error: { code: "meter-unavailable", retryable: true } },
      { kind: "server" },
    ],
    [
      413,
      { error: { code: "too-large", message: "Too big", retryable: false } },
      { kind: "too-large" },
    ],
    [
      502,
      { error: { code: "upstream-failed", message: "Nope", retryable: true } },
      { kind: "server" },
    ],
    [502, { error: "Transcription failed" }, { kind: "server" }],
    [413, { error: "Recording too large" }, { kind: "too-large" }],
    [400, { error: "No audio" }, { kind: "no-audio" }],
    [400, { error: "Unsupported language" }, { kind: "rejected" }],
    [415, { error: "Unsupported audio type" }, { kind: "unsupported-audio" }],
    [500, "not json", { kind: "server" }],
  ])("maps a %i response to a failure", async (status, body, failure) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      typeof body === "string"
        ? new Response(body, { status })
        : Response.json(body, { status }),
    );

    const result = await transcribeDictation({ audio, surface: "composer" });

    expect(result).toEqual({ failure, ok: false });
  });

  describe("refused for too many requests", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const refused = (code: string, retryAfter: string) =>
      Response.json(
        { error: { code, retryable: true } },
        { headers: { "retry-after": retryAfter }, status: 429 },
      );

    it.each(["concurrency-limit", "rate-limit-exceeded"])(
      "sends the recording again once the wait for %s is over",
      async (code) => {
        const fetchSpy = vi
          .spyOn(globalThis, "fetch")
          .mockResolvedValueOnce(refused(code, "5"))
          .mockResolvedValueOnce(Response.json({ text: "Hello there." }));

        const result = transcribeDictation({ audio, surface: "composer" });
        await vi.advanceTimersByTimeAsync(4999);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);

        expect(await result).toEqual({ ok: true, text: "Hello there." });
        expect(fetchSpy.mock.calls[1]?.[1]?.body).toBe(audio);
      },
    );

    it("gives up once a wait would outlast the time a recording gets", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(() =>
          Promise.resolve(refused("concurrency-limit", "50")),
        );

      const result = transcribeDictation({ audio, surface: "composer" });
      await vi.advanceTimersByTimeAsync(150_000);

      expect(await result).toEqual({
        failure: { kind: "rate-limited" },
        ok: false,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(4);
    });

    it("never waits out a spent plan", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        refused("usage-limit-exceeded", "5"),
      );

      expect(
        await transcribeDictation({ audio, surface: "composer" }),
      ).toMatchObject({ failure: { kind: "billing-refused" } });
    });

    it("ends the wait when the take is dropped", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(refused("concurrency-limit", "5"));
      const stop = new AbortController();

      const result = transcribeDictation({
        audio,
        signal: stop.signal,
        surface: "composer",
      });
      await vi.advanceTimersByTimeAsync(1000);
      stop.abort();

      expect(await result).toEqual({
        failure: { kind: "canceled" },
        ok: false,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("reports a request that never got an answer as a lost connection", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("fetch failed"),
    );

    const result = await transcribeDictation({ audio, surface: "composer" });

    expect(result).toEqual({ failure: { kind: "connection" }, ok: false });
  });

  it("reports a request the renderer abandoned as canceled", async () => {
    const controller = new AbortController();
    vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      controller.abort();
      return Promise.reject(new DOMException("aborted", "AbortError"));
    });

    const result = await transcribeDictation({
      audio,
      signal: controller.signal,
      surface: "composer",
    });

    expect(result).toEqual({ failure: { kind: "canceled" }, ok: false });
  });

  it("treats a success it can't read as a server failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ words: "Hello" }),
    );

    const result = await transcribeDictation({ audio, surface: "composer" });

    expect(result).toEqual({ failure: { kind: "server" }, ok: false });
  });
});
