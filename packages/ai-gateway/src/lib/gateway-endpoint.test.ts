import { describe, expect, it, vi } from "vitest";

import { inProcessFetch } from "./gateway-endpoint";

const ADDRESS = "http://ai-gateway.invalid/";

describe("inProcessFetch, given up on by its caller", () => {
  it("fails with why, as fetch does, and lets go of a reply that comes later", async () => {
    let answer: (response: Response) => void = () => {};
    const fetch = inProcessFetch({
      fetch: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    const abort = new AbortController();
    const reply = fetch(ADDRESS, { signal: abort.signal });

    abort.abort("manual");
    await expect(reply).rejects.toBe("manual");

    const canceled = vi.fn();
    answer(new Response(new ReadableStream({ cancel: canceled })));
    await vi.waitFor(() => {
      expect(canceled).toHaveBeenCalledWith("manual");
    });
  });

  it("asks the app nothing when it was given up on already", async () => {
    const app = { fetch: vi.fn(() => new Response("{}")) };
    await expect(
      inProcessFetch(app)(ADDRESS, { signal: AbortSignal.abort("manual") }),
    ).rejects.toBe("manual");
    expect(app.fetch).not.toHaveBeenCalled();
  });
});
