import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";

import { giveGuideFiles, guideFilesIn } from "./guide-files";

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const block = (attributes: string, body: string) =>
  `<script type="application/octet-stream" ${attributes}>\n${body}\n</script>`;

const base64 = (text: string) => Buffer.from(text).toString("base64");

describe("guideFilesIn", () => {
  it("unpacks each file block, gzipped or not, and leaves other scripts alone", () => {
    const tool = "print('hi')\n".repeat(40);
    const packed = gzipSync(tool).toString("base64");
    const html = [
      `<script type="application/json" id="instrument-page">{"kind":"guide","id":"g"}</script>`,
      block(
        `data-guide-file="tool.py" data-encoding="gzip-base64" data-sha256="${sha256(tool)}"`,
        // Wrapped, as a page that keeps its lines short writes it.
        `${packed.slice(0, 20)}\n${packed.slice(20)}`,
      ),
      block(`data-guide-file='notes for you.txt'`, base64("plain")),
      `<script>window.kit = 1</script>`,
    ].join("\n");

    expect(
      guideFilesIn(html).map((file) => [
        file.filename,
        Buffer.from(file.content, "base64").toString(),
      ]),
    ).toEqual([
      ["tool.py", tool],
      ["notes for you.txt", "plain"],
    ]);
  });

  it("takes an empty file after files that fill the whole allowance", () => {
    const html =
      block(
        `data-guide-file="a.bin" data-encoding="gzip-base64"`,
        gzipSync(Buffer.alloc(8 * 1024 * 1024)).toString("base64"),
      ) +
      block(
        `data-guide-file="b.txt" data-encoding="gzip-base64"`,
        gzipSync(Buffer.alloc(0)).toString("base64"),
      );
    expect(guideFilesIn(html).map((file) => file.filename)).toEqual([
      "a.bin",
      "b.txt",
    ]);
  });

  it("reads a page with a script block left open in one pass", () => {
    // Each block with no end, scanned to the page's end from every start,
    // takes seconds at this size.
    const html =
      block(`data-guide-file="a.py"`, base64("a")) +
      `<script data-guide-file="b.py">`.repeat(40_000);
    const started = performance.now();
    expect(guideFilesIn(html).map((file) => file.filename)).toEqual(["a.py"]);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it.each([
    [
      "a body that is not base64",
      block(`data-guide-file="a.py"`, "not base64!"),
    ],
    [
      "a file that is not the one its hash names",
      block(
        `data-guide-file="a.py" data-sha256="${sha256("other")}"`,
        base64("a"),
      ),
    ],
    [
      "a name with a folder in it",
      block(`data-guide-file="../a.py"`, base64("a")),
    ],
    [
      "two files with one name",
      block(`data-guide-file="a.py"`, base64("a")) +
        block(`data-guide-file="a.py"`, base64("b")),
    ],
    [
      "gzip that is not gzip",
      block(`data-guide-file="a.py" data-encoding="gzip-base64"`, base64("a")),
    ],
    [
      "an encoding it does not know",
      block(`data-guide-file="a.py" data-encoding="zstd"`, base64("a")),
    ],
    [
      "files larger together than a guide may carry",
      block(
        `data-guide-file="a.bin" data-encoding="gzip-base64"`,
        gzipSync(Buffer.alloc(9 * 1024 * 1024)).toString("base64"),
      ),
    ],
  ])("refuses %s", (_name, html) => {
    expect(() => guideFilesIn(html)).toThrow();
  });
});

describe("giveGuideFiles", () => {
  const tool = { content: base64("print('hi')"), filename: "tool.py" };
  const notes = { content: base64("notes"), filename: "notes.txt" };

  it("writes a guide's file beside a file of the person's with its name", async () => {
    // The folder numbers the name; the person's tool.py stays theirs.
    const stage = vi.fn(() => Promise.resolve("tool 2.py"));
    const given: { name: string; sha256: string }[] = [];
    await giveGuideFiles([tool], given, stage);
    expect(stage).toHaveBeenCalledOnce();
    expect(given).toEqual([
      { name: "tool 2.py", sha256: sha256("print('hi')") },
    ]);
  });

  it("writes nothing an earlier request gave the draft with the same bytes", async () => {
    const stage = vi.fn((file: { filename: string }) =>
      Promise.resolve(file.filename),
    );
    const given = [{ name: "tool 2.py", sha256: sha256("print('hi')") }];
    await giveGuideFiles([tool, notes], given, stage);
    expect(stage.mock.calls.map(([file]) => file.filename)).toEqual([
      "notes.txt",
    ]);
    expect(given.map((each) => each.name)).toEqual(["tool 2.py", "notes.txt"]);
  });

  it("names every file it wrote when one cannot be written", async () => {
    const given: { name: string; sha256: string }[] = [];
    const stage = vi.fn((file: { filename: string }) =>
      file.filename === "notes.txt"
        ? Promise.reject(new Error("The disk is full"))
        : Promise.resolve(file.filename),
    );
    await expect(giveGuideFiles([tool, notes], given, stage)).rejects.toThrow();
    expect(given.map((each) => each.name)).toEqual(["tool.py"]);
  });
});
