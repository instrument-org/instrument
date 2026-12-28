import { describe, expect, it, vi } from "vitest";

import { leaveWhenBodyEnds } from "./leave-when-body-ends";

describe("leaveWhenBodyEnds", () => {
  const streamed = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => {
          controller.enqueue(new TextEncoder().encode("data: one\n\n"));
          controller.enqueue(new TextEncoder().encode("data: two\n\n"));
          controller.close();
        },
      }),
      { headers: { "content-type": "text/event-stream" }, status: 200 },
    );

  it("holds the place until the body has been read to the end", async () => {
    const leave = vi.fn<() => void>();
    const response = leaveWhenBodyEnds(streamed(), leave);

    expect(leave).not.toHaveBeenCalled();
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await response.text()).toBe("data: one\n\ndata: two\n\n");
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("frees the place when the reader cancels the body", async () => {
    const leave = vi.fn<() => void>();
    const response = leaveWhenBodyEnds(streamed(), leave);
    const reader = response.body?.getReader();
    await reader?.read();

    await reader?.cancel();

    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("frees the place when the body fails", async () => {
    const leave = vi.fn<() => void>();
    const failing = new Response(
      new ReadableStream<Uint8Array>({
        pull: (controller) => {
          controller.error(new Error("connection reset"));
        },
      }),
    );

    await expect(leaveWhenBodyEnds(failing, leave).text()).rejects.toThrow(
      "connection reset",
    );
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("frees the place when the client's request aborts", () => {
    const leave = vi.fn<() => void>();
    const controller = new AbortController();
    leaveWhenBodyEnds(streamed(), leave, controller.signal);

    controller.abort();

    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("frees the place at once for a response with no body", () => {
    const leave = vi.fn<() => void>();

    leaveWhenBodyEnds(new Response(null, { status: 204 }), leave);

    expect(leave).toHaveBeenCalledTimes(1);
  });
});
