import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createHttpsFallback, FALLBACK_DELAY_MS } from "./https-fallback";

function tab({ marked = ["https://example.com/"] } = {}) {
  const marks = new Set(marked);
  const loads: string[] = [];
  const fallback = createHttpsFallback({
    clearTimer: clearTimeout,
    load: (url) => {
      loads.push(url);
    },
    setTimer: setTimeout,
    takeHttpsByDefault: (url) => marks.delete(url),
  });
  return { fallback, loads };
}

describe("createHttpsFallback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["refused connection", -102],
    ["reset connection", -101],
    ["timed-out connection", -118],
    ["TLS handshake", -107],
    ["refused certificate", -202],
  ])("tries http after a %s", (_name, errorCode) => {
    const { fallback, loads } = tab();
    fallback.start("https://example.com/");
    fallback.failed("https://example.com/", errorCode);
    expect(loads).toEqual(["http://example.com/"]);
  });

  it.each([
    ["name not resolved", -105],
    ["offline", -106],
    ["stopped load", -3],
    ["blocked by client", -20],
  ])("leaves a %s failure as it is", (_name, errorCode) => {
    const { fallback, loads } = tab();
    fallback.start("https://example.com/");
    fallback.failed("https://example.com/", errorCode);
    vi.advanceTimersByTime(FALLBACK_DELAY_MS * 2);
    expect(loads).toEqual([]);
  });

  it("tries http when https is not answered in time", () => {
    const { fallback, loads } = tab();
    fallback.start("https://example.com/");
    vi.advanceTimersByTime(FALLBACK_DELAY_MS - 1);
    expect(loads).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(loads).toEqual(["http://example.com/"]);
  });

  it("keeps https once the server answers", () => {
    const { fallback, loads } = tab();
    fallback.start("https://example.com/");
    fallback.answered();
    vi.advanceTimersByTime(FALLBACK_DELAY_MS * 2);
    fallback.failed("https://example.com/", -102);
    expect(loads).toEqual([]);
  });

  it("falls back only once", () => {
    const { fallback, loads } = tab();
    fallback.start("https://example.com/");
    fallback.failed("https://example.com/", -102);
    fallback.start("http://example.com/");
    fallback.failed("http://example.com/", -102);
    fallback.start("https://example.com/");
    fallback.failed("https://example.com/", -102);
    expect(loads).toEqual(["http://example.com/"]);
  });

  it.each([
    ["typed with its scheme, or opened from a link", "https://elsewhere.com/"],
    ["marked but over http already", "http://example.com/"],
  ])("leaves an address %s alone", (_name, url) => {
    const { fallback, loads } = tab({
      marked: ["https://example.com/", "http://example.com/"],
    });
    fallback.start(url);
    fallback.failed(url, -102);
    vi.advanceTimersByTime(FALLBACK_DELAY_MS * 2);
    expect(loads).toEqual([]);
  });

  it("stops watching when the tab goes somewhere else", () => {
    const { fallback, loads } = tab();
    fallback.start("https://example.com/");
    fallback.start("https://other.com/");
    vi.advanceTimersByTime(FALLBACK_DELAY_MS * 2);
    fallback.failed("https://example.com/", -102);
    expect(loads).toEqual([]);
  });

  it("keeps the path and query", () => {
    const { fallback, loads } = tab({
      marked: ["https://example.com/a/b?c=1"],
    });
    fallback.start("https://example.com/a/b?c=1");
    fallback.failed("https://example.com/a/b?c=1", -102);
    expect(loads).toEqual(["http://example.com/a/b?c=1"]);
  });
});
