import { describe, expect, it } from "vitest";

import { EXTENSION_MAP } from "@/client/lib/file-extension-to-language";
import {
  getFileKindLabel,
  getFileType,
  opensInSystemApp,
} from "./get-file-type";

describe("getFileType", () => {
  it.each([
    // Office formats route by extension, including the macro-enabled variants
    // that are the same container underneath.
    ["report.docx", "docx"],
    ["report.docm", "docx"],
    ["deck.pptx", "pptx"],
    ["deck.pptm", "pptx"],
    ["model.xlsx", "xlsx"],
    ["model.xlsm", "xlsx"],
    // Legacy binary formats the engines decode on a reduced path.
    ["deck.ppt", "pptx"],
    ["model.xls", "xlsx"],
    ["report.doc", "docx"],
    ["data.csv", "csv"],
    ["data.tsv", "csv"],
    ["scan.pdf", "pdf"],
    ["analysis.ipynb", "notebook"],
  ] as const)("maps %s to %s", (filename, expected) => {
    expect(getFileType({ filename })).toBe(expected);
  });

  // A notebook is JSON, so without the mime route it would land in the syntax
  // highlighter as soon as the extension were missing or unusual.
  it.each([
    ["analysis", "application/x-ipynb+json"],
    ["analysis.ipynb", "application/json"],
  ] as const)("routes %s (%s) to the notebook viewer", (filename, mimeType) => {
    expect(getFileType({ filename, mimeType })).toBe("notebook");
  });

  it("routes delimited files to the grid rather than the text highlighter", () => {
    // text/csv satisfies isTextMimeType, so without the extension check first
    // this would fall through to "code".
    expect(getFileType({ filename: "data.csv", mimeType: "text/csv" })).toBe(
      "csv",
    );
  });

  it("prefers the document extension over a generic mime type", () => {
    expect(
      getFileType({
        filename: "report.docx",
        mimeType: "application/octet-stream",
      }),
    ).toBe("docx");
  });

  it.each([
    ["artwork.ai", undefined],
    ["ARTWORK.AI", "application/postscript"],
    ["artwork.ai", "application/octet-stream"],
  ])("previews Illustrator artwork in %s (%s)", (filename, mimeType) => {
    expect(getFileType({ filename, mimeType })).toBe("pdf");
    expect(getFileKindLabel({ filename, mimeType })).toBe(
      "Illustrator artwork",
    );
  });

  it("does not send all PostScript files to the PDF viewer", () => {
    expect(
      getFileType({
        filename: "artwork.eps",
        mimeType: "application/postscript",
      }),
    ).toBe("unknown");
  });

  it.each([
    ["artwork.psd", undefined],
    ["ARTWORK.PSD", "image/vnd.adobe.photoshop"],
    ["artwork.psd", "application/octet-stream"],
  ])("uses a system preview for %s (%s)", (filename, mimeType) => {
    expect(getFileType({ filename, mimeType })).toBe("photoshop");
    expect(getFileKindLabel({ filename, mimeType })).toBe("Photoshop document");
  });

  it("does not treat a document extension mid-filename as the type", () => {
    expect(getFileType({ filename: "notes.docx.txt" })).toBe("text");
  });
});

// Nothing resolves a file over the network to draw a reference to it, so a
// filename is all these have. Every case here would reach the fallback card if
// the extension did not answer on its own.
describe("resolving from the extension alone", () => {
  it.each([
    ["chart.png", "image"],
    ["photo.JPG", "image"],
    ["logo.svg", "image"],
    ["clip.mp4", "video"],
    ["clip.mov", "video"],
    ["theme.mp3", "audio"],
    ["voice.m4a", "audio"],
    ["walkthrough.mkv", "video"],
    ["demo-2019.AVI", "video"],
    ["take.aiff", "audio"],
    ["book.m4b", "audio"],
    // `.ts` and `.mts` are also MPEG transport streams; by name alone they are
    // code, and the viewer reads their first bytes.
    ["main.ts", "code"],
    ["types.mts", "code"],
    ["main.tsx", "code"],
    ["script.py", "code"],
    ["styles.css", "code"],
    ["config.yaml", "code"],
    ["idea.json", "code"],
    ["tsconfig.jsonc", "code"],
    ["bundle.js", "code"],
    ["feed.xml", "code"],
    [".env", "code"],
    ["settings.ini", "code"],
    ["Cargo.lock", "code"],
    ["notes.md", "markdown"],
    ["index.html", "html"],
    ["notes.txt", "text"],
  ] as const)("resolves %s to %s", (filename, expected) => {
    expect(getFileType({ filename })).toBe(expected);
  });

  // A file the syntax highlighter has a language for is a file the code viewer
  // can show, so leaving one unknown puts it on the download card instead --
  // which is what `.json` did for want of an entry in the extension table.
  // `.wasm` is the exception: its language reads the text disassembly, not the
  // binary a task stores.
  it("previews every extension the highlighter has a language for", () => {
    const unknown = Object.keys(EXTENSION_MAP).filter(
      (extension) =>
        extension !== "wasm" &&
        getFileType({ filename: `file.${extension}` }) === "unknown",
    );
    expect(unknown).toEqual([]);
  });

  // A name with no extension in it, or one whose "extension" is the whole name.
  // Prose reads as text and the rest as code; anything unlisted stays unknown,
  // which is what keeps `.DS_Store` out of a text viewer.
  it.each([
    [".gitignore", "code"],
    [".npmrc", "code"],
    [".prettierrc", "code"],
    ["Makefile", "code"],
    ["Dockerfile", "code"],
    ["CODEOWNERS", "code"],
    ["LICENSE", "text"],
    ["README", "text"],
    ["CHANGELOG", "text"],
    [".DS_Store", "unknown"],
  ] as const)("resolves %s to %s", (filename, expected) => {
    expect(getFileType({ filename })).toBe(expected);
  });

  // The server labels a response's Content-Type from the same table, so a file
  // has to read the same way whether or not that label reached the client.
  it.each([
    ["chart.png", "image/png"],
    ["clip.mp4", "video/mp4"],
    ["main.ts", "text/typescript"],
    ["script.py", "text/plain"],
    ["notes.md", "text/markdown"],
    ["index.html", "text/html"],
  ] as const)("resolves %s the same way with %s", (filename, mimeType) => {
    expect(getFileType({ filename })).toBe(getFileType({ filename, mimeType }));
  });

  // A binary with no extension entry has nothing to go on and belongs on the
  // fallback card rather than being guessed into a viewer.
  it.each(["program.exe", "data.bin", "font.woff2"] as const)(
    "leaves %s unknown",
    (filename) => {
      expect(getFileType({ filename })).toBe("unknown");
    },
  );
});

// Extension alone has to be enough for the formats with a viewer: these files
// reach the panel from agent output and downloads, which do not always carry a
// mime type. The Office, PDF and notebook formats are in `getFileType` above.
describe("types a viewer exists for", () => {
  it.each([
    ["archive.zip", "archive"],
    ["notes.db", "sqlite"],
    ["notes.sqlite", "sqlite"],
    ["notes.sqlite3", "sqlite"],
    ["budget.numbers", "iwork"],
    ["letter.pages", "iwork"],
    ["talk.key", "iwork"],
  ] as const)("resolves %s to %s without a mime type", (filename, expected) => {
    expect(getFileType({ filename })).toBe(expected);
  });

  // The iWork formats are themselves zip containers, and the archive viewer
  // would happily list one, so what keeps a `.numbers` showing its page image
  // rather than its internals is that the extension table answers first.
  it("prefers the iWork preview over an archive listing", () => {
    expect(
      getFileType({
        filename: "budget.numbers",
        mimeType: "application/vnd.apple.numbers",
      }),
    ).toBe("iwork");
  });

  // Only zip. The other archive containers have no reader here and keep their
  // labeled download card.
  it.each(["bundle.7z", "bundle.rar", "bundle.tar", "bundle.tgz"] as const)(
    "leaves %s on the fallback card",
    (filename) => {
      expect(getFileType({ filename })).toBe("unknown");
    },
  );
});

describe("opensInSystemApp", () => {
  it.each([
    // No viewer here, so the system's app takes them.
    ["Installer.dmg", true],
    ["setup.pkg", true],
    ["backup.7z", true],
    ["notes.rtf", true],
    // Shown here.
    ["photo.png", false],
    ["notes.md", false],
    ["bundle.zip", false],
    // A variant or a copy of one shown here, and one of a kind that is not.
    ["Dockerfile.dev", false],
    [".env.example", false],
    ["config.yml.example", false],
    ["index.html.template", false],
    ["report.docx.bak", true],
    // Run the moment they open.
    ["build.command", false],
    ["Setup.exe", false],
    ["tool.AppImage", false],
    ["invoice.hta", false],
    ["Report.fileloc", false],
    ["shortcut.url", false],
    // No extension: the system decides by contents and may run it.
    ["archive.tar.gz", true],
    ["mystery", false],
    [".hidden", false],
  ])("%s → %s", (filename, expected) => {
    expect(opensInSystemApp(filename)).toBe(expected);
  });
});
