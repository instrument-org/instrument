import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { drawnPdf } from "../../test/helpers/drawn-pdf";
import { spyOnReports } from "../../test/helpers/report-spy";
import { decodePng } from "./png";
import { pdfiumWasmPath } from "./pdfium-wasm";
import { runPictureJob, setPictureWorkerFactory } from "./run-job";

const started: Worker[] = [];

afterEach(async () => {
  setPictureWorkerFactory(undefined);
  await Promise.all(started.splice(0).map((worker) => worker.terminate()));
});

/** Has picture jobs run in the worker, started from its source. */
function inWorker() {
  setPictureWorkerFactory((options) => {
    const worker = new Worker(new URL("worker.ts", import.meta.url), options);
    started.push(worker);
    return worker;
  });
}

describe("runPictureJob", () => {
  it("does a job in the worker and hands the bytes asked over to it", async () => {
    inWorker();
    const data = Uint8Array.from([1, 2, 3, 0xff, 4, 5, 6, 0xff]);

    const png = await runPictureJob(
      "png",
      { data, height: 1, width: 2 },
      { handOver: [data] },
    );

    expect(started).toHaveLength(1);
    expect(data.byteLength).toBe(0);
    expect([...decodePng(png).data]).toEqual([1, 2, 3, 0xff, 4, 5, 6, 0xff]);
  });

  it("answers a job the worker can't do with why, and goes on doing the next", async () => {
    inWorker();

    await expect(
      runPictureJob("join", {
        height: 1,
        pieces: [
          {
            left: 0,
            png: Uint8Array.from([1, 2, 3]),
            skip: { x: 0, y: 0 },
            top: 0,
          },
        ],
        width: 1,
      }),
      // As it was thrown, so a report of it names the line that threw.
    ).rejects.toMatchObject({
      message: "Not a PNG",
      stack: expect.stringContaining("png.ts"),
    });
    const png = await runPictureJob("png", {
      data: Uint8Array.from([0, 0, 0, 0xff]),
      height: 1,
      width: 1,
    });
    expect(decodePng(png).width).toBe(1);
    expect(started).toHaveLength(1);
  });

  it("fails the jobs waiting when the worker stops, and starts it again for the next", async () => {
    inWorker();
    const bitmap = {
      data: Uint8Array.from([0, 0, 0, 0xff]),
      height: 1,
      width: 1,
    };

    const cut = runPictureJob("png", bitmap);
    await started[0]?.terminate();

    await expect(cut).rejects.toThrow("The picture worker stopped");
    expect(decodePng(await runPictureJob("png", bitmap)).width).toBe(1);
    expect(started).toHaveLength(2);
  });

  it("reports what the worker threw between jobs, and fails a job under way with it as the cause", async () => {
    const reports = spyOnReports();
    // Answers a job where the picture has a width, and throws at anything else.
    setPictureWorkerFactory((options) => {
      const worker = new Worker(
        `const { parentPort } = require("node:worker_threads");
        parentPort.on("message", ({ id, input }) => {
          if (!(input?.width > 0)) throw new RangeError("planted");
          parentPort.postMessage({ id, output: "done" });
        });`,
        { ...options, eval: true },
      );
      started.push(worker);
      return worker;
    });
    const job = (width: number) =>
      runPictureJob("png", { data: new Uint8Array(), height: 1, width });

    await expect(job(1)).resolves.toBe("done");
    // Once the answer is in: Node can hand over an error ahead of a message
    // sent before it.
    started[0]?.postMessage({});
    await expect.poll(() => reports.mock.calls).toHaveLength(1);
    expect(reports).toHaveBeenCalledWith(
      expect.objectContaining({ message: "planted", name: "RangeError" }),
      { handled: false, mechanism: "worker" },
    );

    await expect(job(0)).rejects.toMatchObject({
      cause: expect.objectContaining({ name: "RangeError" }),
      message: "The picture worker stopped: planted",
    });
    expect(reports).toHaveBeenCalledTimes(1);
  });

  it("leaves the next worker's jobs be when the one that threw exits", async () => {
    // The first throws on its job; each one after answers its own.
    setPictureWorkerFactory((options) => {
      const worker = new Worker(
        started.length === 0
          ? `require("node:worker_threads").parentPort.on("message", () => {
              throw new RangeError("planted");
            });`
          : `const { parentPort } = require("node:worker_threads");
            parentPort.on("message", ({ id }) => {
              parentPort.postMessage({ id, output: "done" });
            });`,
        { ...options, eval: true },
      );
      started.push(worker);
      return worker;
    });
    const job = () =>
      runPictureJob("png", { data: new Uint8Array(), height: 1, width: 1 });

    const again = job().catch(() => job());

    await expect(again).resolves.toBe("done");
    expect(started).toHaveLength(2);
  });

  it("draws each page of a PDF with its size, color and ink", async () => {
    inWorker();
    const pdf = drawnPdf([
      { content: "0 0 0 rg 18 36 18 18 re f", size: 72 },
      { content: "1 0 0 rg 0 0 72 72 re f", size: 72 },
    ]);

    const pages = await runPictureJob("pages", {
      dpi: 72,
      pdf,
      wasmPath: pdfiumWasmPath(),
    });

    expect(
      pages.map(({ png, ...page }) => ({
        ...page,
        size: decodePng(png).width,
      })),
    ).toEqual([
      {
        color: false,
        height: 72,
        ink: { bottom: 36, left: 18, right: 36, top: 18 },
        size: 72,
        width: 72,
      },
      {
        color: true,
        height: 72,
        ink: { bottom: 72, left: 0, right: 72, top: 0 },
        size: 72,
        width: 72,
      },
    ]);
  });
});
