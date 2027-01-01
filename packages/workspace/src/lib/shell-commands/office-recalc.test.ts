import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { MountedFolder } from "../../schemas/mounted-folder";
import {
  AbsolutePathSchema,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { createBashEnv } from "../create-bash-env";
import { zipOf } from "../office/zip";
import { shellPath } from "../workspace-fs-layout";
import { usePlaces } from "../../test/helpers/use-places";
import { type WorkspaceServices } from "../workspace-services";

/** Stands in for the seconds LibreOffice takes, and what it writes. */
const soffice = vi.hoisted(() => ({
  during: undefined as (() => Promise<void>) | undefined,
  exported: undefined as Uint8Array | undefined,
  lastArgs: [] as readonly string[],
}));
vi.mock(import("../office/install"), async (importOriginal) => ({
  ...(await importOriginal()),
  ensureOffice: () =>
    Promise.resolve({
      profileTemplate: "/nowhere",
      soffice: "/nowhere/soffice",
      source: "own" as const,
      version: "test",
    }),
}));
vi.mock(import("../office/run"), async (importOriginal) => ({
  ...(await importOriginal()),
  linkSoffice: () => Promise.resolve(),
  runSoffice: async (_install, args) => {
    soffice.lastArgs = args;
    const to = args[args.indexOf("--convert-to") + 1] ?? "";
    const outDir = args[args.indexOf("--outdir") + 1] ?? "";
    const input = args.at(-1) ?? "";
    if (path.basename(input).startsWith("broken")) {
      return { exitCode: 1, stderr: "no", stdout: "" } as never;
    }
    const target = path.join(outDir, `${path.parse(input).name}.${to}`);
    await (soffice.exported
      ? fs.writeFile(target, soffice.exported)
      : fs.copyFile(input, target));
    await soffice.during?.();
    return { exitCode: 0, stderr: "", stdout: "" } as never;
  },
}));

let tmp: string;
let docs: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const sessionId = StoreId.newSessionId();
  const bash = await createBashEnv({
    chatId,
    folders: {
      docs: {
        access: "read-write",
        id: MountedFolder.IdSchema.parse("docs"),
        path: AbsolutePathSchema.parse(docs),
      },
    },
    services,
    sessionId,
  });
  return bash.exec(`cd '${shellPath(docs)}' && ${command}`, {
    signal: AbortSignal.timeout(30_000),
  });
}

const MAIN =
  'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const workbook = (rows: string) =>
  zipOf(
    new Map<string, string>([
      [
        "_rels/.rels",
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ],
      [
        "xl/workbook.xml",
        `<workbook ${MAIN} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ],
      [
        "xl/_rels/workbook.xml.rels",
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet1.xml"/></Relationships>',
      ],
      [
        "xl/worksheets/sheet1.xml",
        `<worksheet ${MAIN}><sheetData>${rows}</sheetData></worksheet>`,
      ],
    ]),
  );
const FORMULA = '<row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row>';

beforeAll(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "office-recalc-")),
  );
  const chatRoot = path.join(tmp, "chats", "c");
  await fs.mkdir(chatRoot, { recursive: true });
  docs = path.join(tmp, "docs");
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(tmp),
    // Where the recalculated copy is read from. Windows reads nothing outside
    // the folders the shell mounts.
    tempFolders: [AbsolutePathSchema.parse(os.tmpdir())],
  });
});
beforeEach(async () => {
  soffice.during = undefined;
  soffice.exported = undefined;
  await fs.rm(docs, { force: true, recursive: true });
  await fs.mkdir(docs);
});
afterAll(() => fs.rm(tmp, { force: true, recursive: true }));

it("writes nothing over a workbook saved while LibreOffice ran", async () => {
  const file = path.join(docs, "budget.xlsx");
  await fs.writeFile(file, workbook(FORMULA));
  const saved = workbook(
    `${FORMULA}<row r="2"><c r="A2" t="str"><v>NEW ROW</v></c></row>`,
  );
  soffice.during = () => fs.writeFile(file, saved);
  const result = await run("office recalc budget.xlsx");
  expect(await fs.readFile(file)).toEqual(Buffer.from(saved));
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toMatchInlineSnapshot(`
    "office: budget.xlsx was changed while it was being recalculated, so nothing was written; run it again.
    "
  `);
});

it("lists each saved value it corrected", async () => {
  const total = (value: number) =>
    workbook(`<row r="1"><c r="A1"><f>4850+24150</f><v>${value}</v></c></row>`);
  await fs.writeFile(path.join(docs, "budget.xlsx"), total(28_600));
  soffice.exported = total(29_000);
  const result = await run("office recalc budget.xlsx");
  expect(result.stdout).toMatchInlineSnapshot(`
    "✓ budget.xlsx  1 formula recalculated, 1 saved value was out of date, values written, the rest of the file left as it was
      Budget!A1  28600 -> 29000
    "
  `);
});

it("recalculates every file named, going on past one that fails", async () => {
  for (const name of ["april.xlsx", "broken.xlsx", "may.xlsx"]) {
    await fs.writeFile(path.join(docs, name), workbook(FORMULA));
  }
  const result = await run("office recalc *.xlsx --check");
  expect(result.exitCode).toBe(1);
  expect(result.stdout).toMatchInlineSnapshot(`
    "✓ april.xlsx  1 formula recalculated, nothing written (--check)
    ✓ may.xlsx  1 formula recalculated, nothing written (--check)
    "
  `);
  expect(result.stderr).toMatchInlineSnapshot(`
    "office: broken.xlsx: LibreOffice could not open the workbook (exit 1):
    no
    "
  `);
});

it("does nothing when one of the files named is not there", async () => {
  await fs.writeFile(path.join(docs, "april.xlsx"), workbook(FORMULA));
  const result = await run("office recalc april.xlsx mya.xlsx");
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatchInlineSnapshot(`
    "office: mya.xlsx: no such file
    "
  `);
});

it("refuses two files whose converted copy would have one name", async () => {
  await fs.mkdir(path.join(docs, "old"));
  await fs.writeFile(path.join(docs, "budget.xlsx"), workbook(FORMULA));
  await fs.writeFile(path.join(docs, "old", "budget.xlsx"), workbook(FORMULA));
  const result = await run(
    "office convert budget.xlsx old/budget.xlsx --to pdf",
  );
  expect(result.exitCode).toBe(2);
  expect(result.stderr.split("\n")[0]).toMatchInlineSnapshot(
    `"office: budget.xlsx and old/budget.xlsx would both be written to budget.pdf; run them apart, each with its own --out"`,
  );
  expect(await fs.readdir(docs)).not.toContain("budget.pdf");
});

it("has LibreOffice read a CSV's codes as text, and says which columns are", async () => {
  await fs.writeFile(path.join(docs, "people.csv"), "Name;Zip\nAda;02139\n");
  const result = await run("office convert people.csv --to xlsx");
  expect(soffice.lastArgs[0]).toBe(
    "--infilter=CSV:59,34,76,1,2/2,1033,false,false",
  );
  expect(result.stdout).toBe(
    "✓ people.xlsx\n  stored as text, so no digits are lost: Zip\n",
  );
});
