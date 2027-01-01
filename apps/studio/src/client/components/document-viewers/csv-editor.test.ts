import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createCsvSession } from "./csv-editor";
import { parseCsv, recordKey, refTo } from "./csv-text";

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
    commitCell: () => {},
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
it("undoes the person's earlier edits after a quoted value and a new column", async () => {
  open("name,amount\nAnn,10\n");
  setCell(1, 1, "11");
  setCell(1, 0, "Lee, Ann");
  await writeFromOutside('name,amount,status\n"Lee, Ann",11,\n');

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

// `drawn` is the table when the cell was opened, `written` what someone else
// left in the file, and `saved` the file once 55 is set in the open cell.
it.each([
  {
    column: 1,
    drawn: "item,price,qty\nTea,3,20\n",
    name: "is dropped when its column is gone",
    saved: null,
    written: "item,qty\nTea,20\n",
  },
  {
    column: 2,
    drawn: "item,qty,price\nTea,20,3\n",
    name: "is dropped when its column, the last, is gone",
    saved: null,
    written: "item,qty\nTea,20\n",
  },
  {
    column: 1,
    drawn: "item,price,qty\nTea,3,20\n",
    name: "is dropped when its column is gone and another was added",
    saved: null,
    written: "item,qty,note\nTea,20,hot\n",
  },
  {
    column: 2,
    drawn: "Sales January\nTea,20,3\n",
    name: "is dropped when its column has no name and one is gone",
    saved: null,
    written: "Sales January\nTea,20\n",
  },
  {
    column: 1,
    drawn: "item,price,price\nTea,3,20\n",
    name: "is dropped when one of two columns of its name is gone",
    saved: null,
    written: "item,price\nTea,20\n",
  },
  {
    column: 1,
    drawn: "item,price,qty\nTea,3,20\n",
    name: "goes in its column when only its name changed",
    saved: "item,cost,qty\nTea,55,20\n",
    written: "item,cost,qty\nTea,3,20\n",
  },
  {
    column: 1,
    drawn: "item,price,qty\nTea,3,20\n",
    name: "goes in its column when its name changed and another was added",
    saved: "item,cost,qty,total\nTea,55,20,60\n",
    written: "item,cost,qty,total\nTea,3,20,60\n",
  },
  {
    column: 1,
    drawn: "item,price,qty\nTea,3,20\n",
    name: "is dropped when two new columns are where its column was",
    saved: null,
    written: "item,cost,tax,qty\nTea,3,1,20\n",
  },
  {
    column: 1,
    drawn: "Sales January\nTea,3\n",
    name: "goes in its column when that has no name and one was added",
    saved: "Sales January\nTea,55,hot\n",
    written: "Sales January\nTea,3,hot\n",
  },
])("a value typed before the file changed $name", async (row) => {
  const { column, drawn, saved, written } = row;
  // Set after the file is read in again.
  open(drawn);
  const opened = session.doc();
  await writeFromOutside(written);
  onNotes.mockReset();
  session.setCells(opened, [{ column, record: 1, value: "55" }]);
  await session.flush();
  expect(disk.text).toBe(saved ?? written);
  expect(onNotes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ keptYours: 0, lost: saved ? 0 : 1 }),
  );
  await session.destroy();

  // Set before, and not yet saved.
  open(drawn);
  setCell(1, column, "55");
  onNotes.mockReset();
  disk.text = written;
  disk.version += 1;
  session.pull();
  await session.flush();
  expect(disk.text).toBe(saved ?? written);
  expect(onNotes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ keptYours: 0, lost: saved ? 0 : 1 }),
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

/** The rows of the open table, by their numbers on screen, as an edit names them. */
function rowRefs(...rows: number[]) {
  const doc = session.doc();
  return rows.map((row) => {
    const record = doc.rowRecords[row] ?? -1;
    return { key: recordKey(doc, record), record };
  });
}

it("undoes and redoes rows and columns in the order they were edited, to the byte", () => {
  open('name,qty\r\nTea,3\r\n\r\n"Milk, oat",1\r\nCocoa,2\r\nRice,9');
  const steps = [
    () => {
      setCell(1, 1, "4");
    },
    // The first row and the last two, with a blank line between them.
    () => {
      session.apply({ kind: "deleteRows", refs: rowRefs(0, 2, 3) });
    },
    () => {
      const [ref] = rowRefs(0);
      if (ref) {
        session.apply({ kind: "insertRow", ref, where: "below" });
      }
    },
    () => {
      session.apply({ kind: "addColumn", name: "Column 3" });
    },
  ];
  const texts = [session.doc().text];
  for (const step of steps) {
    step();
    texts.push(session.doc().text);
  }
  expect(new Set(texts).size).toBe(5);

  for (const text of texts.slice(0, -1).toReversed()) {
    session.undo();
    expect(session.doc().text).toBe(text);
  }
  for (const text of texts.slice(1)) {
    session.redo();
    expect(session.doc().text).toBe(text);
  }
  expect(onRefused).not.toHaveBeenCalled();
});

it("restores deleted rows to a file someone else sorted, and not under other columns", async () => {
  const deleteTea = () => {
    open("name,qty\nTea,3\nMilk,1\nRice,9\n");
    session.apply({ kind: "deleteRows", refs: rowRefs(0) });
  };
  deleteTea();
  await writeFromOutside("name,qty,note\nRice,9,\nMilk,1,low\n");
  session.undo();
  expect(session.doc().text).toBe(
    "name,qty,note\nTea,3\nRice,9,\nMilk,1,low\n",
  );
  await session.destroy();

  deleteTea();
  const reordered = "qty,name\n1,Milk\n9,Rice\n";
  await writeFromOutside(reordered);
  session.undo();
  expect(session.doc().text).toBe(reordered);
  expect(onRefused).toHaveBeenCalledExactlyOnceWith("undo");
});

it("keeps an added row or column that someone else filled in", async () => {
  open("name\nTea\n");
  session.apply({ kind: "addColumn", name: "Column 2" });
  const [ref] = rowRefs(0);
  if (ref) {
    session.apply({ kind: "insertRow", ref, where: "below" });
  }
  const filled = "name,Column 2\nTea,hot\nMilk,\n";
  await writeFromOutside(filled);

  session.undo();
  session.undo();
  expect(session.doc().text).toBe(filled);
  expect(onRefused).toHaveBeenCalledTimes(2);
});

it("restores a deleted row only while it is missing", async () => {
  const deleteTea = () => {
    open("name,qty\nTea,3\nMilk,1\nTea,3\n");
    session.apply({ kind: "deleteRows", refs: rowRefs(0) });
  };
  deleteTea();
  // Someone else's version from before the delete, with a column of its own.
  const back = "name,qty,note\nTea,3,hot\nMilk,2,\nTea,3,\n";
  await writeFromOutside(back);
  session.undo();
  expect(session.doc().text).toBe(back);
  expect(onRefused).toHaveBeenCalledExactlyOnceWith("undo");
  await session.destroy();

  deleteTea();
  await writeFromOutside("name,qty\nMilk,2\nTea,3\n");
  session.undo();
  expect(session.doc().text).toBe("name,qty\nTea,3\nMilk,2\nTea,3\n");
});

it("leaves a row someone else changed alone after an unsaved delete and its undo", async () => {
  open("name,qty\nTea,3\nMilk,1\n");
  session.apply({ kind: "deleteRows", refs: rowRefs(0) });
  session.undo();
  setCell(2, 1, "5");
  onNotes.mockReset();
  disk.text = "name,qty\nTea,4\nMilk,1\n";
  disk.version += 1;
  session.pull();
  await session.flush();
  expect(session.doc().text).toBe("name,qty\nTea,4\nMilk,5\n");
  expect(onNotes).toHaveBeenCalledExactlyOnceWith({
    byPosition: 0,
    keptYours: 0,
    lost: 0,
  });
});

it("follows a row through the person's edits, their undo and other writes", async () => {
  open("name,amount\nAnn,10\nBo,20\nBo,20\nCy,30\n");
  const drawn = session.doc();
  const now = (rows: number[], columns = [1]) =>
    session.follow(drawn, session.doc(), { columns, rows });
  const refs = (record: number) => [refTo(session.doc(), record)];

  session.apply({ kind: "deleteRows", refs: refs(1) });
  expect(now([0, 1, 3]).rows).toEqual([null, 0, 2]);
  session.undo();
  // Brought back, but no longer the row that was selected.
  expect(now([0, 1, 3]).rows).toEqual([null, 1, 3]);
  const [ref] = refs(2);
  if (ref) {
    // Typing goes on in a row inserted above, not in the row it was made on.
    session.apply({ kind: "insertRow", ref, where: "above" });
  }
  expect(now([1, 2, 3]).rows).toEqual([1, 3, 4]);
  setCell(5, 1, "31");
  expect(now([1]).isOwn).toBe(true);

  // Each of the rows that say the same, in order, and one that also changed.
  await writeFromOutside(
    "id,name,amount\n9,Al,5\n1,Ann,10\n0,,\n2,Bo,20\n3,Bo,20\n4,Cy,31\n",
  );
  expect(now([1, 2, 3])).toEqual({
    columns: [2],
    isOwn: false,
    rows: [2, 4, 5],
  });
  await writeFromOutside("id,name,amount\n9,Al,5\n2,Bo,20\n4,Cy,32\n");
  expect(now([1, 2, 3])).toEqual({
    columns: [2],
    isOwn: false,
    rows: [null, null, null],
  });
});

// Rows that stop early, as a file that leaves off empty cells at the end has.
it("sets several cells past the end of a short row, each under its own column", async () => {
  const header = "name,phone,email,city\n";
  open(`${header}Bob\nAnn,1,a@x,Rome\nCy,2\n`);
  session.setCells(session.doc(), [
    { column: 3, record: 1, value: "Oslo" },
    { column: 1, record: 1, value: "555" },
    { column: 2, record: 1, value: "b@x" },
    { column: 1, record: 3, value: "3" },
    { column: 3, record: 3, value: "Lima" },
  ]);
  const saved = `${header}Bob,555,b@x,Oslo\nAnn,1,a@x,Rome\nCy,3,,Lima\n`;
  expect(session.doc().text).toBe(saved);

  session.undo();
  expect(session.doc().values.slice(1)).toEqual([
    ["Bob", "", "", ""],
    ["Ann", "1", "a@x", "Rome"],
    ["Cy", "2", "", ""],
  ]);
  session.redo();
  expect(session.doc().text).toBe(saved);
  await session.flush();
  expect(disk.text).toBe(saved);
});

it("sets the cells of a short row again on a file someone else wrote meanwhile", async () => {
  open("name,phone,email,city\nBob\n");
  session.setCells(session.doc(), [
    { column: 1, record: 1, value: "555" },
    { column: 2, record: 1, value: "b@x" },
    { column: 3, record: 1, value: "Oslo" },
  ]);
  disk.text = "name,city,phone,email\nZed,Rome\nBob\n";
  disk.version += 1;
  session.pull();
  await session.flush();
  expect(disk.text).toBe("name,city,phone,email\nZed,Rome\nBob,Oslo,555,b@x\n");
});

// Only the first cell is in the table. Its blank last row and column add nothing.
const PAST_THE_EDGE = {
  columns: [1, null, null],
  records: [2, null, null],
  values: [
    ["20", "x, y", ""],
    ["30", "z", ""],
    ["", "", ""],
  ],
};

it("adds the rows and columns a paste runs past the end, as one change", async () => {
  const text = "name,qty\r\nTea,1\r\nMilk,2";
  open(text);
  session.paste(session.doc(), PAST_THE_EDGE);
  const pasted = 'name,qty,Column 3\r\nTea,1,\r\nMilk,20,"x, y"\r\n,30,z';
  expect(session.doc().text).toBe(pasted);
  expect(onNotes).toHaveBeenCalledExactlyOnceWith({
    byPosition: 0,
    keptYours: 0,
    lost: 0,
  });

  session.undo();
  expect(session.doc().values).toEqual(parseCsv(text, ",").values);
  session.redo();
  expect(session.doc().text).toBe(pasted);
  session.undo();
  await session.flush();
  expect(parseCsv(disk.text, ",").values).toEqual(parseCsv(text, ",").values);
  expect(onRefused).not.toHaveBeenCalled();
});

it("pastes past the end again on a file someone else wrote meanwhile", async () => {
  open("name,qty\nTea,1\nMilk,2\n");
  session.paste(session.doc(), PAST_THE_EDGE);
  onNotes.mockReset();
  disk.text = "name,qty\nRice,5\nTea,1\nMilk,2\nOil,9\n";
  disk.version += 1;
  session.pull();
  await session.flush();
  expect(disk.text).toBe(
    'name,qty,Column 3\nRice,5,\nTea,1,\nMilk,20,"x, y"\nOil,9,\n,30,z\n',
  );
  expect(onNotes).toHaveBeenCalledExactlyOnceWith({
    byPosition: 0,
    keptYours: 0,
    lost: 0,
  });

  session.undo();
  expect(session.doc().values).toEqual(
    parseCsv("name,qty\nRice,5\nTea,1\nMilk,2\nOil,9\n", ",").values,
  );
});

it("pastes over an earlier table by its own rows and columns", async () => {
  open("name,qty\nTea,1\nMilk,2\n");
  const drawn = session.doc();
  await writeFromOutside("name,note,qty\nMilk,b,2\nTea,a,1\n");
  onNotes.mockReset();
  session.paste(drawn, PAST_THE_EDGE);
  expect(session.doc().text).toBe(
    'name,note,qty,Column 4\nMilk,b,20,"x, y"\nTea,a,1,\n,,30,z\n',
  );
});

it("changes nothing when part of a paste can't be undone", async () => {
  open("name,qty\nTea,1\nMilk,2\n");
  session.paste(session.doc(), PAST_THE_EDGE);
  await session.flush();
  // Someone else filled in the new column of a row the paste left alone.
  const filled = disk.text.replace("Tea,1,", "Tea,1,hot");
  await writeFromOutside(filled);
  session.undo();
  await session.flush();
  expect(onRefused).toHaveBeenCalledExactlyOnceWith("undo");
  expect(disk.text).toBe(filled);
});

it("adds a blank line pasted past the end of a one-column table as a row", () => {
  open("email\nann@example.com\n");
  session.paste(session.doc(), {
    columns: [0],
    records: [1, null, null],
    values: [["cy@example.com"], [""], ["bo@example.com"]],
  });
  expect(session.doc().text).toBe(
    'email\ncy@example.com\n""\nbo@example.com\n',
  );
});

// More lines than a function call takes arguments.
it("pastes 200,000 lines past the end", () => {
  open("name\nAnn\n");
  const values = Array.from({ length: 200_000 }, (_, i) => [`p${i}`]);
  session.paste(session.doc(), {
    columns: [0],
    records: values.map((_, i) => (i === 0 ? 1 : null)),
    values,
  });
  expect(session.doc().rowRecords).toHaveLength(200_000);
});
