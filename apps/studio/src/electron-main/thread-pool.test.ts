import { describe, expect, it, vi } from "vitest";

describe("Node's file thread pools", () => {
  it("add up, over main and each process it starts, to well under sandboxd's limit", async () => {
    vi.stubEnv("UV_THREADPOOL_SIZE", undefined);
    const { SANDBOXD_APPROVAL_LIMIT, THREAD_POOL_SIZES, threadPoolEnv } =
      await import("./thread-pool");
    const children = (["copier", "host", "shell"] as const).map((child) =>
      Number(threadPoolEnv(child).UV_THREADPOOL_SIZE),
    );
    const total = [Number(process.env.UV_THREADPOOL_SIZE), ...children].reduce(
      (sum, size) => sum + size,
      0,
    );
    expect(Object.keys(THREAD_POOL_SIZES)).toHaveLength(children.length + 1);
    expect(total).toBeLessThanOrEqual(SANDBOXD_APPROVAL_LIMIT * 0.75);
    vi.unstubAllEnvs();
  });
});
