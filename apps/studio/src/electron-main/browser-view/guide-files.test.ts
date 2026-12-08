import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { guideFilesIn } from "./guide-files";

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

  it.each([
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
