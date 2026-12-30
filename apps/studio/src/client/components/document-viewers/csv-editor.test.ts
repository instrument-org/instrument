import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createCsvSession } from "./csv-editor";
import { parseCsv } from "./csv-text";

const disk = vi.hoisted(() => ({ text: "", version: 0 }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      read: {
        call: () =>
          Promise.resolve({
            content: disk.text,
            saveable: true,
            version: String(disk.version),
          }),
      },
      write: {
        call: ({ content }: { content: string }) => {
          disk.text = content;
          disk.version += 1;
          return Promise.resolve({ ok: true, version: String(disk.version) });
        },
      },
    },
  }),
}));

const onRefused = vi.fn();
let session: ReturnType<typeof createCsvSession>;

function open(text: string) {
  disk.text = text;
  disk.version = 0;
  session = createCsvSession({
    doc: parseCsv(text, ","),
    hostPath: "/payments.csv",
    initial: { content: text, version: "0" },
    onChange: () => {},
    onNotes: () => {},
    onRefused,
    onStatus: () => {},
    onUnsaveable: () => {},
  });
}

function setCell(record: number, column: number, value: string) {
  session.setCells(session.doc(), [{ column, record, value }]);
}

/** Someone else writes the file, and the open table takes it in. */
async function writeFromOutside(text: string) {
  await session.flush();
  disk.text = text;
  disk.version += 1;
  session.pull();
  await session.flush();
}

beforeEach(() => {
  // What the session listens to for leaving; this project has no DOM.
  vi.stubGlobal("document", new EventTarget());
});

afterEach(async () => {
  await session.destroy();
  onRefused.mockReset();
  vi.unstubAllGlobals();
});

it("refuses an undo whose row was moved and changed, and goes on to the edit before it", async () => {
  open("name,amount\nAnn,10\nBo,20\nCy,30\n");
  setCell(2, 1, "25");
  setCell(1, 1, "99");
  const sorted = "name,amount,status\nCy,30,open\nBo,25,\nAnn,99,paid\n";
  await writeFromOutside(sorted);

  session.undo();
  await session.flush();
  expect(disk.text).toBe(sorted);
  expect(onRefused).toHaveBeenCalledExactlyOnceWith("undo");

  session.undo();
  await session.flush();
  expect(disk.text).toBe(sorted.replace("Bo,25,", "Bo,20,"));
});

it("undoes and redoes an edit in a row that only moved", async () => {
  open("name,amount\nAnn,10\nBo,20\nCy,30\n");
  setCell(1, 1, "99");
  await writeFromOutside("name,amount\nCy,30\nBo,20\nAnn,99\n");

  session.undo();
  expect(session.doc().text).toBe("name,amount\nCy,30\nBo,20\nAnn,10\n");
  session.redo();
  expect(session.doc().text).toBe("name,amount\nCy,30\nBo,20\nAnn,99\n");
  expect(onRefused).not.toHaveBeenCalled();
});

it("undoes each of several rows that read the same once they moved", async () => {
  open("name,amount\nAnn,1\nAnn,2\n");
  session.setCells(session.doc(), [
    { column: 1, record: 1, value: "9" },
    { column: 1, record: 2, value: "9" },
  ]);
  await writeFromOutside("name,amount\nZed,5\nAnn,9\nAnn,9\n");

  session.undo();
  expect(session.doc().text).toBe("name,amount\nZed,5\nAnn,1\nAnn,2\n");
});

// Undoing a value that needed quotes leaves its field quoted, and a new
// column changes the text of every row: neither changes what a row says.
it("undoes the person's earlier edits after a quoted value and a new column", () => {
  open("name,amount\nAnn,10\n");
  setCell(1, 1, "11");
  setCell(1, 0, "Lee, Ann");
  session.apply({ kind: "addColumn", name: "status" });

  session.undo();
  session.undo();
  expect(session.doc().values).toEqual([
    ["name", "amount", "status"],
    ["Ann", "10", ""],
  ]);
  expect(onRefused).not.toHaveBeenCalled();
});
