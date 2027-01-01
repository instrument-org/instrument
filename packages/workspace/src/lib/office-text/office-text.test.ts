import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  docxBytes,
  pptxBytes,
  xlsxBytes,
} from "../../test/helpers/office-bytes";
import { downloadedOffice, ownOffice } from "../office/install";
import { officeArtifact } from "../office/manifest";
import { zipOf } from "../office/zip";
import {
  isOfficeFile,
  readOfficeFile,
  setOfficeTextWorkerFactory,
} from "./office-text";

vi.mock(import("../office/install"), async (original) => ({
  ...(await original()),
  downloadedOffice: vi.fn(() => undefined),
  ownOffice: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock(import("../office/manifest"), async (original) => ({
  ...(await original()),
  officeArtifact: vi.fn(() => ({
    original: { bytes: 0, file: "office.msi", folder: "", sha256: "" },
    repack: { bytes: 110 * 1024 * 1024, file: "office.tar.zst", sha256: "" },
  })),
}));

const hello = docxBytes("<w:p><w:r><w:t>Hello</w:t></w:r></w:p>");
const older = Buffer.concat([
  Buffer.from("d0cf11e0a1b11ae1", "hex"),
  Buffer.from("Workbook", "utf16le"),
]);

const read = (
  bytes: Buffer,
  {
    filePath = "./file",
    room = 100_000,
    signal = new AbortController().signal,
    ...rest
  }: Partial<Parameters<typeof readOfficeFile>[0]> = {},
) =>
  readOfficeFile({
    bytes,
    filePath,
    limit: undefined,
    offset: undefined,
    room,
    signal,
    slides: undefined,
    ...rest,
  });

const refused = async (...asked: Parameters<typeof read>) => {
  const answer = await read(...asked);
  return "refused" in answer ? answer.refused : undefined;
};

afterEach(() => {
  setOfficeTextWorkerFactory(undefined);
});

describe("isOfficeFile", () => {
  const zip = zipOf(new Map([["a", "a"]]));
  it.each([
    ["a.docx", zip, true],
    ["a.xls", older, true],
    ["a.rtf", Buffer.from("{\\rtf1 hi}"), true],
    // One a chat app saved with no extension.
    ["attachment", zip, true],
    ["a.zip", zip, false],
    // Web pages and CSV saved as .xls open as the text they are.
    ["a.xls", Buffer.from("<table><tr>"), false],
    ["a.docx", Buffer.from(""), false],
  ])("%s", (name, bytes, is) => {
    expect(isOfficeFile(name, bytes)).toBe(is);
  });
});

describe("readOfficeFile", () => {
  // What an agent is told, kept so review shows a change to it.
  it("names the command that converts an older file, and what a first use costs", async () => {
    expect(
      await refused(older, { filePath: "./Bob's hall.xls" }),
    ).toMatchInlineSnapshot(
      `"\`./Bob's hall.xls\` is in a format this tool does not open: an older Excel one, RTF or OpenDocument. Run \`office convert './Bob'\\''s hall.xls' --to xlsx --out converted\` in your work folder (LibreOffice, which does it, is not on this computer yet: its first use downloads about 110MB and takes a while) and read \`./converted/Bob's hall.xlsx\`."`,
    );
    expect(await refused(Buffer.from("{\\rtf1 hi}"))).toContain("--to docx");
    vi.mocked(ownOffice).mockResolvedValueOnce({
      profileTemplate: "",
      soffice: "soffice",
      source: "own",
      version: "26.2",
    });
    expect(await refused(older)).toMatchInlineSnapshot(
      `"\`./file\` is in a format this tool does not open: an older Excel one, RTF or OpenDocument. Run \`office convert './file' --to xlsx --out converted\` in your work folder and read \`./converted/file.xlsx\`."`,
    );
    vi.mocked(officeArtifact).mockReturnValueOnce(undefined);
    expect(await refused(older)).toContain("there is none for this computer");
    expect(downloadedOffice).toHaveBeenCalled();
  });

  it("says what to do with a file it cannot read", async () => {
    expect({
      cutShort: await refused(hello.subarray(0, hello.length - 30)),
      locked: await refused(
        Buffer.concat([
          Buffer.from("d0cf11e0a1b11ae1", "hex"),
          Buffer.from("EncryptedPackage", "utf16le"),
        ]),
      ),
      noSlide: await refused(pptxBytes([""]), {
        slides: { ranges: [{ first: 9, last: 9 }], typed: "9" },
      }),
      notOffice: await refused(zipOf(new Map([["a", "a"]]))),
      pastTheEnd: await refused(hello, { offset: 5 }),
    }).toMatchInlineSnapshot(`
      {
        "cutShort": "\`./file\` could not be read: not a ZIP file. It may be damaged, or too large to read here: try it once in \`python\` (python-docx, python-pptx or openpyxl), and if that fails too, it needs to be sent or downloaded again.",
        "locked": "\`./file\` is locked with a password, so nothing in it can be read. Ask the user for a copy saved without one, or for the password: \`python\` with msoffcrypto-tool (from \`pip\`) unlocks a copy with it.",
        "noSlide": "\`./file\` has 1 slide, and no slide 9.",
        "notOffice": "\`./file\` is not a Word, PowerPoint or Excel file, whatever its name says. \`file './file'\` tells what it is, and \`unzip -l './file'\` lists what is in it if it is a ZIP.",
        "pastTheEnd": "\`./file\` has 1 line.",
      }
    `);
  });

  it("gives less where a chat is nearly full, and says so", async () => {
    const long = xlsxBytes([
      {
        name: "S",
        rows: Array.from(
          { length: 3000 },
          (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`,
        ).join(""),
      },
    ]);
    const full = await read(long);
    const little = await read(long, { room: 1 });
    if ("refused" in full || "refused" in little) {
      throw new Error("refused");
    }
    expect(full.content).toContain("| 3000 | 2999 |");
    expect(little.content.length).toBeLessThan(2000);
    expect(little.summary).toMatch(/to fit the room left in this chat\.$/);
  });

  it("reads the same in a worker as here", async () => {
    const here = await read(hello);
    setOfficeTextWorkerFactory(
      (options) => new Worker(new URL("worker.ts", import.meta.url), options),
    );
    expect(here).toMatchObject({ content: "Hello" });
    expect(await read(hello)).toEqual(here);
    expect(await refused(hello.subarray(0, 60))).toContain("may be damaged");
  });

  it("stops the worker when the read is canceled", async () => {
    let stopped: Promise<unknown> | undefined;
    setOfficeTextWorkerFactory((options) => {
      const worker = new Worker("for (;;) {}", { ...options, eval: true });
      stopped = new Promise((resolve) => worker.once("exit", resolve));
      return worker;
    });
    const cancel = new AbortController();
    const reading = read(hello, { signal: cancel.signal });
    await vi.waitFor(() => {
      expect(stopped).toBeDefined();
    });
    cancel.abort(new Error("stop"));
    await expect(reading).rejects.toThrow("stop");
  });
});
