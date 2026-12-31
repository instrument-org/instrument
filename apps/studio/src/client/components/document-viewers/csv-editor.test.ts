import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createCsvSession } from "./csv-editor";
import { parseCsv, recordKey } from "./csv-text";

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

const onNotes = vi.fn();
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
    onNotes,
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
  onNotes.mockReset();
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

// The cell was opened before the file changed, and its value comes after.
it("sets a cell of an earlier table in its own row, or drops it when another row took its place", async () => {
  open("item,price\nMilk,1\nTea,2\nCoffee,3\n");
  const drawn = session.doc();
  const setTea = (value: string) => {
    onNotes.mockReset();
    session.setCells(drawn, [{ column: 1, record: 2, value }]);
  };

  await writeFromOutside("item,price\nTea,2\nCoffee,3\nMilk,1\n");
  setTea("5");
  expect(session.doc().text).toBe("item,price\nTea,5\nCoffee,3\nMilk,1\n");

  // The row is still there and says something else: written, with a note.
  await writeFromOutside("item,price\nMilk,1\nGreen tea,2\nCoffee,3\n");
  setTea("6");
  expect(session.doc().text).toBe(
    "item,price\nMilk,1\nGreen tea,6\nCoffee,3\n",
  );
  expect(onNotes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ byPosition: 1, lost: 0 }),
  );

  const without = "item,price\nMilk,1\nCoffee,3\n";
  await writeFromOutside(without);
  setTea("7");
  expect(session.doc().text).toBe(without);
  expect(onNotes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ lost: 1 }),
  );
});

it("sets a cell past the header's last column with nothing to report", () => {
  open("Sales January\nitem,qty,price\nTea,3,5\n");
  setCell(2, 2, "6");
  expect(session.doc().text).toBe("Sales January\nitem,qty,price\nTea,3,6\n");
  expect(onNotes).toHaveBeenCalledExactlyOnceWith({
    byPosition: 0,
    keptYours: 0,
    lost: 0,
  });
});

it("sets a cell of an earlier table in its own row after a column was added and the rows sorted", async () => {
  open("item,price\nMilk,1\nTea,2\nCoffee,3\n");
  const drawn = session.doc();
  await writeFromOutside("item,price,cat\nCoffee,3,x\nMilk,1,y\nTea,2,z\n");
  session.setCells(drawn, [{ column: 1, record: 2, value: "9" }]);
  expect(session.doc().text).toBe(
    "item,price,cat\nCoffee,3,x\nMilk,1,y\nTea,9,z\n",
  );

  // Tea says something else too, so Milk in its place is all there is to go by.
  const changed = "item,price,cat\nCoffee,3,x\nMilk,1,y\nTea,4,z\n";
  await writeFromOutside(changed);
  onNotes.mockReset();
  session.setCells(drawn, [{ column: 1, record: 2, value: "9" }]);
  expect(session.doc().text).toBe(changed);
  expect(onNotes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ lost: 1 }),
  );
});

// By the one column still shared, the row in its place reads the same.
it("asks for a check when an earlier table's row can't be told from others", async () => {
  open("item,state\nMilk,open\nTea,open\n");
  const drawn = session.doc();
  await writeFromOutside("product,state\nGreen tea,open\nOat milk,open\n");
  onNotes.mockReset();
  session.setCells(drawn, [{ column: 1, record: 2, value: "done" }]);
  expect(session.doc().text).toBe(
    "product,state\nGreen tea,open\nOat milk,done\n",
  );
  expect(onNotes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ byPosition: 1 }),
  );
});

it("keeps a cleared row and an inserted one in a file with one column", () => {
  const emails = "email\nann@example.com\nbo@example.com\n";
  open(emails);
  setCell(1, 0, "");
  expect(session.doc().rowRecords).toEqual([1, 2]);
  session.undo();
  expect(session.doc().values).toEqual(parseCsv(emails, ",").values);
  expect(onRefused).not.toHaveBeenCalled();

  session.apply({
    kind: "insertRow",
    ref: { key: recordKey(session.doc(), 2), record: 2 },
    where: "below",
  });
  expect(session.doc().rowRecords).toEqual([1, 2, 3]);
});

it("undoes and redoes a renamed column on the header, never on a row that reads the same", async () => {
  open("name,qty\nTea,3\n");
  setCell(0, 1, "count");
  await writeFromOutside("name,count,status\nname,count,\nTea,3,\n");

  session.undo();
  expect(session.doc().text).toBe("name,qty,status\nname,count,\nTea,3,\n");
  session.redo();
  expect(session.doc().text).toBe("name,count,status\nname,count,\nTea,3,\n");
  expect(onRefused).not.toHaveBeenCalled();

  await writeFromOutside("name,total,status\nname,count,\nTea,3,\n");
  session.undo();
  expect(onRefused).toHaveBeenCalledExactlyOnceWith("undo");
});

it("renames a column of an earlier table by its name, or not at all once it is gone", async () => {
  open("name,qty\nTea,3\n");
  const drawn = session.doc();
  const rename = () => {
    onNotes.mockReset();
    session.setCells(drawn, [{ column: 1, record: 0, value: "count" }]);
  };
  await writeFromOutside("name,qty,status\nTea,3,ok\n");
  rename();
  expect(session.doc().text).toBe("name,count,status\nTea,3,ok\n");
  expect(onNotes).toHaveBeenCalledExactlyOnceWith({
    byPosition: 0,
    keptYours: 0,
    lost: 0,
  });

  const renamed = "name,total\nTea,3\n";
  await writeFromOutside(renamed);
  rename();
  expect(session.doc().text).toBe(renamed);
  expect(onNotes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ lost: 1 }),
  );
});
