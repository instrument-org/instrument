import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { MountedFolder } from "../../schemas/mounted-folder";
import { ChatDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { docxBytes } from "../../test/helpers/office-bytes";
import { pdfBytes } from "../../test/helpers/pdf-bytes";
import { createBashEnv } from "../create-bash-env";
import { zipOf } from "../office/zip";
import { shellPath } from "../workspace-fs-layout";
import { acrossLines } from "./documents";
import { type WorkspaceServices } from "../workspace-services";

const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

let tmpDir: string;
let docs: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    folders: {
      Docs: {
        access: "read-only",
        id: MountedFolder.IdSchema.parse("docs-id"),
        path: ChatDirSchema.parse(docs),
      },
    },
    services,
    sessionId: StoreId.newSessionId(),
  });
  return bash.exec(`cd '${shellPath(docs)}' && ${command}`, {
    signal: AbortSignal.timeout(30_000),
  });
}

const put = async (name: string, bytes: Buffer | string) => {
  const file = path.join(docs, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
};

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "documents-command-"));
  docs = path.join(tmpDir, "Docs");
  await fs.mkdir(path.join(tmpDir, "tasks", "test"), { recursive: true });
  await fs.mkdir(docs, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(path.join(tmpDir, "tasks", "test")),
    { model: createMockAIGatewayModel() },
  ));
});

afterEach(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe("documents search", () => {
  it("finds words in every kind of document, says where, and names what it could not look inside", async () => {
    await put("a.pdf", pdfBytes({ pages: ["Nothing", "Red kite seen"] }));
    await put("b/b.docx", docxBytes(paragraph("A red kite, twice")));
    await put(
      "c.odt",
      zipOf(
        new Map([
          ["content.xml", "<text:p>Red<text:s/>kite &amp; owl</text:p>"],
        ]),
      ),
    );
    await put(
      "d.epub",
      zipOf(new Map([["one.xhtml", "<p>red\n kite&#8217;s nest</p>"]])),
    );
    await put("locked.pdf", pdfBytes({ locked: true, pages: ["Red kite"] }));
    await put("old.doc", "x");
    await put("broken.docx", "PK\u0003\u0004 no");
    await put("scan.pdf", pdfBytes({ pages: [""] }));

    const { exitCode, stderr, stdout } = await run(
      "documents search -i 'red kite'",
    );

    expect(exitCode).toBe(0);
    expect(stdout).toMatchInlineSnapshot(`
      "./a.pdf
        Page 2: Red kite seen
      ./b/b.docx
        line 1: A red kite, twice
      ./c.odt
        line 1: Red kite & owl
      ./d.epub
        one.xhtml: red kite’s nest
      "
    `);
    expect(stderr).toMatchInlineSnapshot(`
      "4 files have a match in 1 OpenDocument, 1 PDF, 1 Word, and 1 e-book files. Plain text files are left to rg.
      Not searched: 1 file locked with a password ('./locked.pdf').
      Not searched: 1 file with no text, such as scans ('./scan.pdf'); \`darkline ocr <file>...\` reads a scanned PDF.
      Not searched: 1 file in an older format ('./old.doc'); \`office convert <file> --to docx\`, \`xlsx\` or \`pptx\` makes one that can be read.
      Not searched: 1 file that could not be read and may be damaged ('./broken.docx').
      "
    `);
  });

  it("exits 1 and still names the files it could not look inside when nothing matches", async () => {
    await put("a.docx", docxBytes(paragraph("Hello")));
    await put("locked.pdf", pdfBytes({ locked: true, pages: ["Red kite"] }));
    const { exitCode, stderr, stdout } = await run("documents search kite");
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
    expect(stderr).toContain("No match in 1 Word file");
    expect(stderr).toContain("'./locked.pdf'");
  });

  it("keeps each file's matches its own, and says how many it left out", async () => {
    await put(
      "a.docx",
      docxBytes(
        Array.from({ length: 7 }, (_, at) => paragraph(`kite ${at}`)).join(""),
      ),
    );
    await put("b.docx", docxBytes(paragraph("kite last")));
    const { stdout } = await run("documents search -m 2 kite");
    expect(stdout).toMatchInlineSnapshot(`
      "./a.docx
        line 1: kite 0
        line 2: kite 1
        (5 more lines here; -m 0 shows every one)
      ./b.docx
        line 1: kite last
      "
    `);
  });

  it.each([
    ["-l kite", 0],
    ["-g 'a*' kite", 0],
    ["-g 'b*' kite", 1],
    ["'k['", 2],
    ["--nope kite", 2],
  ])("documents search %s exits %i", async (args, code) => {
    await put("a.docx", docxBytes(paragraph("kite")));
    await put("b.docx", docxBytes(paragraph("owl")));
    expect((await run(`documents search ${args}`)).exitCode).toBe(code);
  });
});

it("writes each document's text under the folder, wherever the document was", async () => {
  await put("b/b.docx", docxBytes(paragraph("A red kite")));
  const { stdout } = await run(
    `documents text ../Docs/b --out "$OLDPWD/texts" && cd "$OLDPWD" && rg red texts`,
  );
  expect(stdout).toContain("texts/Docs/b/b.docx.txt:A red kite");
});

describe("rg over a folder with documents", () => {
  beforeEach(async () => {
    await put("a.docx", docxBytes(paragraph("kite")));
    await put("note.txt", "owl\n");
  });

  it.each(["rg kite", "rg kite .", "rg -n kite a.docx", "rg owl | cat"])(
    "%s says what it passed over",
    async (command) => {
      const { stderr } = await run(command);
      expect(stderr).toContain("1 Word file. To look inside them: documents");
    },
  );

  it.each([
    "rg --files",
    "rg -g '*.txt' owl",
    "echo owl | rg owl",
    "rg owl note.txt",
  ])("%s says nothing of them", async (command) => {
    expect((await run(command)).stderr).toBe("");
  });
});

it.each([
  ["red kite", false, String.raw`red\s+kite`],
  ["[a b] c", false, String.raw`[a b]\s+c`],
  [String.raw`a\ b`, false, String.raw`a\ b`],
  ["a b*", false, String.raw`a\s+b*`],
  ["a *b", false, "a *b"],
  ["$5 (net)", true, String.raw`\$5\s+\(net\)`],
])("acrossLines(%j, %j)", (pattern, isPlain, expected) => {
  expect(acrossLines(pattern, isPlain)).toBe(expected);
});
