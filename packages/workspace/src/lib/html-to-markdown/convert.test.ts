import { Worker, type WorkerOptions } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vitest";

import { htmlToMarkdown, setHtmlToMarkdownWorkerFactory } from "./convert";

/** The worker as Studio starts it, from its source, which Node runs as it is. */
const startWorker = (options: WorkerOptions) =>
  new Worker(new URL("worker.ts", import.meta.url), options);

const started: Worker[] = [];

/** A worker that never answers, as one stuck on a pathological page is. */
const startStuckWorker = (options: WorkerOptions) => {
  const worker = new Worker("setInterval(() => {}, 1000);", {
    ...options,
    eval: true,
  });
  started.push(worker);
  return worker;
};

afterAll(async () => {
  await Promise.all(started.map((worker) => worker.terminate()));
});

describe("htmlToMarkdown in a worker", () => {
  it("converts the page", async () => {
    setHtmlToMarkdownWorkerFactory(startWorker);
    await expect(
      htmlToMarkdown("<h1>Parish records</h1><p>Baptisms, <b>1820</b>"),
    ).resolves.toMatchObject({
      markdown: "# Parish records\n\nBaptisms, **1820**",
    });
  });

  it("stops a worker that runs past its time limit", async () => {
    setHtmlToMarkdownWorkerFactory(startStuckWorker);
    await expect(htmlToMarkdown("<p>x", { timeoutMs: 50 })).rejects.toThrow(
      "took longer than 0.05 s",
    );
    await expect.poll(() => started.at(-1)?.threadId).toBe(-1);
  });

  it("stops the worker when the fetch is cancelled", async () => {
    setHtmlToMarkdownWorkerFactory(startStuckWorker);
    const controller = new AbortController();
    const converting = htmlToMarkdown("<p>x", { signal: controller.signal });
    controller.abort(new Error("Fetch was cancelled."));
    await expect(converting).rejects.toThrow("Fetch was cancelled.");
    await expect.poll(() => started.at(-1)?.threadId).toBe(-1);
  });
});
