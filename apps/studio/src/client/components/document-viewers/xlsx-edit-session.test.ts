import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";
import { setWasmSource } from "@extend-ai/react-xlsx/vanilla";
import {
  TextReader,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { bytesVersion } from "./bytes-version";
import { createXlsxEditSession } from "./xlsx-edit-session";
import { withRelativeTargets } from "./xlsx-package";
import { type SheetsEngine } from "./xlsx-save";

/** The file on disk, written only over the version named, as the files routes do. */
const disk = vi.hoisted(() => ({
  bytes: new Uint8Array() as Uint8Array,
  failing: false,
  writes: 0,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      bytesVersion: { call: () => bytesVersion(disk.bytes) },
      writeBytes: {
        call: async (input: { baseVersion: string; data: Blob }) => {
          if (disk.failing) {
            throw new Error("That file cannot be written to");
          }
          const version = await bytesVersion(disk.bytes);
          if (version !== input.baseVersion) {
            return { ok: false, version };
          }
          disk.bytes = new Uint8Array(await input.data.arrayBuffer());
          disk.writes++;
          return { ok: true, version: await bytesVersion(disk.bytes) };
        },
      },
    },
  }),
}));
// The logger sends what it logs over the window's bridge, which node has none of.
vi.mock("@/client/lib/logger", () => ({ logger: { error: () => undefined } }));
vi.mock("@/client/lib/live-file", async (load) => ({
  ...(await load<typeof import("@/client/lib/live-file")>()),
  // Leaving is a window's to say; the tests end a session with `destroy`.
  flushOnLeave: () => () => undefined,
}));

const fixtures = path.join(import.meta.dirname, "../../../tests/fixtures/xlsx");
const fixture = (name: string) =>
  new Uint8Array(readFileSync(path.join(fixtures, name)));

let engine: SheetsEngine;
type Workbook = InstanceType<SheetsEngine["Workbook"]>;
beforeAll(async () => {
  const require = createRequire(import.meta.url);
  setWasmSource(
    new Uint8Array(
      readFileSync(
        require.resolve("@extend-ai/react-xlsx/duke_sheets_wasm_bg.wasm"),
      ),
    ),
  );
  engine = await getSheetsWasmModule();
});

const ended: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(ended.splice(0).map((end) => end()));
});

/** A workbook open in a viewer of its own engine, with the undo history the library keeps. */
async function open(original: Uint8Array) {
  disk.bytes = original;
  disk.failing = false;
  disk.writes = 0;
  let workbook = engine.Workbook.fromBytes(await withRelativeTargets(original));
  const history: Uint8Array[] = [];
  const onRefused = vi.fn();
  const onReopen = vi.fn();
  let idle = Promise.resolve();
  const session = createXlsxEditSession({
    commitCell: () => undefined,
    hostPath: "/budget.xlsx",
    onRefused,
    onReopen,
    onState: () => undefined,
    original,
    readDisk: () => Promise.resolve(disk.bytes),
    readEdited: () => Promise.resolve(workbook.saveXlsxBytes()),
    undo: () => {
      const last = history.pop();
      if (!last) {
        return false;
      }
      workbook = engine.Workbook.fromSnapshot(last);
      session.edited();
      return true;
    },
    version: await bytesVersion(original),
    whenIdle: () => idle,
  });
  ended.push(session.destroy);
  return {
    edit: (change: (workbook: Workbook) => void) => {
      history.push(workbook.exportSnapshot());
      change(workbook);
      workbook.calculate();
      session.edited();
    },
    /** A cell editor is open until the returned function is called. */
    editingCell: () => {
      let close = () => {};
      idle = new Promise((resolve) => {
        close = resolve;
      });
      return () => {
        close();
      };
    },
    onRefused,
    onReopen,
    session,
    shown: () => workbook,
  };
}

function cell(source: Uint8Array | Workbook, address: string, sheet = 0) {
  const workbook =
    source instanceof Uint8Array ? engine.Workbook.fromBytes(source) : source;
  return workbook.getSheet(sheet).getCell(address).toString();
}

const type = (address: string, value: unknown) => (workbook: Workbook) => {
  workbook.getSheet(0).setCell(address, value);
};
/** An edit only the engine's rebuild can save. */
const hideRow = (row: number) => (workbook: Workbook) => {
  workbook.getSheet(0).setRowsHidden(row, row, true);
};
const hiddenRows = (workbook: Workbook) =>
  Array.from(workbook.getSheet(0).hiddenRows);

/** `bytes` with its first sheet protected, as Excel protects one. */
async function withProtectedSheet(bytes: Uint8Array) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const entry of await reader.getEntries()) {
    if (entry.directory) {
      continue;
    }
    const data = await entry.getData(new Uint8ArrayWriter());
    await writer.add(
      entry.filename,
      entry.filename === "xl/worksheets/sheet1.xml"
        ? new TextReader(
            new TextDecoder()
              .decode(data)
              .replace(
                "</sheetData>",
                '</sheetData><sheetProtection sheet="1" objects="1" scenarios="1"/>',
              ),
          )
        : new Uint8ArrayReader(data),
    );
  }
  await reader.close();
  return writer.close();
}

/** `bytes` with one cell changed, as another program would save it. */
async function writtenElsewhere(
  bytes: Uint8Array,
  address: string,
  value: string,
) {
  const other = await open(bytes);
  other.edit(type(address, value));
  await other.session.destroy();
  return disk.bytes;
}

describe("a change the workbook can't be saved with", () => {
  it("is undone in place, and the edits around it are saved", async () => {
    const view = await open(fixture("WithThreeCharts.xlsx"));
    const before = hiddenRows(view.shown());
    view.edit(type("K1", "before"));
    view.edit(hideRow(30));
    await view.session.flush();
    await vi.waitFor(() => {
      expect(hiddenRows(view.shown())).toEqual(before);
    });
    view.edit(type("K2", "after"));
    await view.session.flush();

    expect(cell(disk.bytes, "K1")).toBe("before");
    expect(cell(disk.bytes, "K2")).toBe("after");
    expect(cell(view.shown(), "K1")).toBe("before");
    expect(view.onReopen).not.toHaveBeenCalled();
    expect(view.onRefused.mock.calls).toEqual([
      [[{ kind: "refused", loses: ["page margins"] }]],
    ]);
  });

  it("loses no edit made after it when the tab closes", async () => {
    const view = await open(fixture("DataTableCities.xlsx"));
    view.edit(type("K1", "before"));
    view.edit(hideRow(30));
    view.edit(type("K2", 41_235.5));
    view.edit((workbook) => {
      workbook.getSheet(0).setFormula("K3", "K2*2");
    });
    view.edit(type("K6", "0012"));
    await view.session.destroy();

    expect(cell(disk.bytes, "K1")).toBe("before");
    expect(cell(disk.bytes, "K2")).toBe("41235.5");
    expect(cell(disk.bytes, "K6")).toBe("0012");
    const saved = engine.Workbook.fromBytes(disk.bytes);
    expect(saved.getSheet(0).getFormulaAt(2, 10)).toBe("=K2*2");
    expect(view.onRefused).toHaveBeenCalledOnce();
  });

  it("has the view open the file again when edits followed it", async () => {
    const view = await open(fixture("WithThreeCharts.xlsx"));
    view.edit(hideRow(30));
    view.edit(type("K2", "after"));
    await view.session.flush();
    await vi.waitFor(() => {
      expect(view.onReopen.mock.calls).toEqual([[{ changedOnDisk: false }]]);
    });
    expect(cell(disk.bytes, "K2")).toBe("after");
  });

  it("waits for a cell being typed in, and saves what was typed", async () => {
    const view = await open(fixture("WithThreeCharts.xlsx"));
    const closeEditor = view.editingCell();
    view.edit(hideRow(30));
    await view.session.flush();
    view.edit(type("K2", "typed"));
    closeEditor();
    await view.session.flush();
    await vi.waitFor(() => {
      expect(view.onReopen).toHaveBeenCalled();
    });
    expect(cell(view.shown(), "K2")).toBe("typed");
    expect(cell(disk.bytes, "K2")).toBe("typed");
  });

  it("is a locked cell's value on a protected sheet", async () => {
    // Every cell of the first sheet is locked, and none of the second's.
    const view = await open(
      await withProtectedSheet(fixture("DataTableCities.xlsx")),
    );
    const second = (address: string, value: string) => (workbook: Workbook) => {
      workbook.getSheet(1).setCell(address, value);
    };
    view.edit(second("K1", "before"));
    view.edit(type("K2", "locked"));
    view.edit(second("K3", "after"));
    await view.session.destroy();

    expect(cell(disk.bytes, "K1", 1)).toBe("before");
    expect(cell(disk.bytes, "K3", 1)).toBe("after");
    expect(cell(disk.bytes, "K2")).toBe("");
    expect(view.onRefused).toHaveBeenCalledOnce();
    expect(view.onRefused.mock.calls[0]?.[0]).toMatchObject([
      { kind: "protected" },
    ]);
  });

  it("is reported once when the save it is in fails first", async () => {
    const view = await open(fixture("WithThreeCharts.xlsx"));
    disk.failing = true;
    view.edit(type("K1", "before"));
    view.edit(hideRow(30));
    view.edit(type("K2", "after"));
    await view.session.flush();
    expect(view.onRefused).not.toHaveBeenCalled();

    disk.failing = false;
    view.session.retrySave();
    await view.session.flush();
    expect(view.onRefused).toHaveBeenCalledOnce();
    expect(cell(disk.bytes, "K1")).toBe("before");
    expect(cell(disk.bytes, "K2")).toBe("after");
  });
});

describe("a file something else writes", () => {
  it("gets the edits around a refused change, and keeps what was written", async () => {
    const original = fixture("WithThreeCharts.xlsx");
    const theirs = await writtenElsewhere(original, "K9", "theirs");
    const view = await open(original);
    view.edit(type("K1", "before"));
    view.edit(hideRow(30));
    view.edit(type("K2", "after"));
    disk.bytes = theirs;
    view.session.pull();
    await view.session.flush();
    await vi.waitFor(() => {
      expect(view.onReopen).toHaveBeenCalledWith({ changedOnDisk: true });
    });

    expect(cell(disk.bytes, "K9")).toBe("theirs");
    expect(cell(disk.bytes, "K1")).toBe("before");
    expect(cell(disk.bytes, "K2")).toBe("after");
    expect(view.onRefused.mock.calls).toEqual([
      [[{ kind: "refused", loses: ["page margins"] }]],
    ]);
  });

  it("gets them when the tab closes before the write was noticed", async () => {
    const original = fixture("WithThreeCharts.xlsx");
    const theirs = await writtenElsewhere(original, "K9", "theirs");
    const view = await open(original);
    view.edit(type("K1", "mine"));
    disk.bytes = theirs;
    await view.session.destroy();

    expect(cell(disk.bytes, "K9")).toBe("theirs");
    expect(cell(disk.bytes, "K1")).toBe("mine");
  });

  it("keeps its own value for a cell both changed, and the edit is reported", async () => {
    const original = fixture("WithThreeCharts.xlsx");
    const theirs = await writtenElsewhere(original, "K1", "theirs");
    const view = await open(original);
    view.edit(type("K1", "mine"));
    disk.bytes = theirs;
    view.session.pull();
    await view.session.flush();

    expect(cell(disk.bytes, "K1")).toBe("theirs");
    expect(view.onRefused.mock.calls).toEqual([[[{ kind: "uncarried" }]]]);
  });

  it("is opened again without a write when there is nothing to save", async () => {
    const original = fixture("WithThreeCharts.xlsx");
    const theirs = await writtenElsewhere(original, "K1", "theirs");
    const view = await open(original);
    disk.bytes = theirs;
    view.session.pull();
    await view.session.flush();
    await vi.waitFor(() => {
      expect(view.onReopen).toHaveBeenCalledOnce();
    });
    expect(disk.writes).toBe(0);
    expect(view.onRefused).not.toHaveBeenCalled();
  });
});
