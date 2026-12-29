import { Worker, type WorkerOptions } from "node:worker_threads";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import { pdfBytes } from "../../test/helpers/pdf-bytes";
import { measureImage } from "../render-image";
import { pdfPictures, pdfText, setPdfWorker } from "./pdf-pages";

const wasmPath = createRequire(import.meta.url).resolve(
  "@embedpdf/pdfium/pdfium.wasm",
);
const threePages = pdfBytes({
  pages: ["Apples 12", "Pears 34", "Plums 56"],
  typed: "Rosa Lind",
});
const ALL = [{ first: 1, last: 99 }];

const textOf = async (options: Parameters<typeof pdfText>[0]) => {
  const answer = await pdfText(options);
  return answer.state === "done"
    ? answer.pages.map(({ page, text }) => `${page}: ${text}`)
    : answer.state;
};

describe("pdfText", () => {
  it("reads the pages asked for, with what was typed in their form boxes", async () => {
    const ranges = [
      { first: 3, last: 9 },
      { first: 1, last: 1 },
    ];
    expect(await textOf({ pdf: threePages, ranges })).toEqual([
      expect.stringMatching(/1: Apples 12\s+Rosa Lind/),
      "3: Plums 56",
    ]);
  });

  it("stops after the page that passes its limit", async () => {
    expect(
      await textOf({
        pdf: pdfBytes({ pages: ["One", "Two", "Three"] }),
        ranges: ALL,
        textLimit: 4,
      }),
    ).toEqual(["1: One", "2: Two"]);
  });

  it("tells a locked file from one that is no PDF", async () => {
    const locked = pdfBytes({ locked: true, pages: ["Secret"] });
    expect(await textOf({ pdf: locked, ranges: ALL })).toBe("locked");
    expect(await textOf({ pdf: Buffer.from("<html>"), ranges: ALL })).toBe(
      "unreadable",
    );
  });

  it("gives the address behind a link, which its words do not say", async () => {
    const answer = await pdfText({
      pdf: pdfBytes({
        link: { address: "https://example.com/plots", page: 1 },
        pages: ["Plot map"],
      }),
      ranges: ALL,
    });
    expect(answer.state === "done" && answer.pages[0]?.links).toEqual([
      { address: "https://example.com/plots", text: "Plot map" },
    ]);
  });
});

describe("pdfPictures", () => {
  it("draws a page at the size a picture is shown at", async () => {
    const answer = await pdfPictures({ pdf: threePages, ranges: ALL });
    if (answer.state !== "done") {
      throw new Error(answer.state);
    }
    expect(answer.pages.map(({ page }) => page)).toEqual([1, 2, 3]);
    expect(measureImage(Buffer.from(answer.pages[0]?.png ?? []))).toEqual({
      format: "png",
      height: 896,
      mediaType: "image/png",
      width: 1344,
    });
  });

  it("draws nothing after its time is up", async () => {
    expect(
      await pdfPictures({ pdf: threePages, ranges: ALL, stopAt: 0 }),
    ).toEqual({ failed: [], pageCount: 3, pages: [], state: "done" });
  });

  // Last: from here on this file's jobs run in a worker.
  it("does the same in a worker, as Studio runs it", async () => {
    const drawn = async () => {
      const answer = await pdfPictures({ pdf: threePages, ranges: ALL });
      return (
        answer.state === "done" &&
        answer.pages.map(({ page, png }) => [
          page,
          Buffer.from(png).toString("base64"),
        ])
      );
    };
    const here = await drawn();
    setPdfWorker({
      start: (options: WorkerOptions) =>
        new Worker(new URL("worker.ts", import.meta.url), options),
      wasmPath,
    });
    expect(here).toHaveLength(3);
    expect(await drawn()).toEqual(here);
  });

  it("goes on past a page that never finishes and one that fails", async () => {
    // Stands in for the worker: page 2 hangs it, and page 4 is an error.
    const code = `
      const { parentPort, workerData: { job } } = require("node:worker_threads");
      const say = (progress) => parentPort.postMessage({ kind: "progress", progress });
      say({ kind: "opened", pageCount: 5 });
      let answer = { answer: { state: "done" }, kind: "answer" };
      for (const page of [1, 2, 3, 4, 5].slice(job.skip)) {
        if (page === 2) for (;;) {}
        if (page === 4) { answer = { error: new Error("bad"), kind: "error" }; break; }
        say({ height: 1, kind: "drawn", page, png: new Uint8Array(1), width: 1 });
      }
      parentPort.postMessage(answer);`;
    setPdfWorker({
      pageTimeoutMs: 500,
      start: (options: WorkerOptions) =>
        new Worker(code, { ...options, eval: true }),
      wasmPath,
    });
    const answer = await pdfPictures({ pdf: threePages, ranges: ALL });
    expect(
      answer.state === "done" && {
        drawn: answer.pages.map(({ page }) => page),
        failed: answer.failed,
      },
    ).toEqual({ drawn: [1, 3, 5], failed: [2, 4] });
  });

  it("rejects where the file fails before any page", async () => {
    setPdfWorker({
      pageTimeoutMs: 200,
      start: (options: WorkerOptions) =>
        new Worker("for (;;) {}", { ...options, eval: true }),
      wasmPath,
    });
    await expect(pdfPictures({ pdf: threePages, ranges: ALL })).rejects.toThrow(
      "took longer than 0.2 s",
    );
  });
});
