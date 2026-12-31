import { letGo, moveBy, pressOn } from "@/tests/pointer-drag";
import { renderInBrowser } from "@/tests/render-browser";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../styles/globals.css";
import { type CellValue, DataGrid, type GridColumn } from "./data-grid";

const columns: GridColumn[] = [
  { name: "name" },
  { align: "right", name: "count" },
];

// The first row's count is blank, so a column whose first value is missing is
// still sorted and searched like any other.
const rows: CellValue[][] = [
  ["pear", null],
  ["apple", "10"],
  ["fig", "9"],
  ["kiwi", "120"],
];

/**
 * The grid in a box the size of a viewer, since both virtualizers draw only
 * what fits in their scroll element.
 */
async function renderGrid() {
  return renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <DataGrid columns={columns} rows={rows} />
    </div>,
  );
}

/** The cells of one column, top to bottom, as drawn. */
function columnText(index: number) {
  return [...document.querySelectorAll('[role="row"]')]
    .slice(1)
    .map(
      (row) => row.querySelectorAll('[role="gridcell"]')[index]?.textContent,
    );
}

function header(name: string) {
  const found = [...document.querySelectorAll('[role="columnheader"]')].find(
    (cell) => cell.textContent === name,
  );
  if (!(found instanceof HTMLElement)) {
    throw new Error(`No header named ${name}`);
  }
  return found;
}

it("sorts a column by number, keeping blanks last both ways", async () => {
  await renderGrid();

  await userEvent.click(page.getByRole("button", { name: "count" }));
  await expect.poll(() => columnText(1)).toEqual(["9", "10", "120", "NULL"]);
  expect(header("count").querySelector("svg")).not.toBeNull();

  await userEvent.click(page.getByRole("button", { name: "count" }));
  await expect.poll(() => columnText(1)).toEqual(["120", "10", "9", "NULL"]);
});

it("filters rows across every column", async () => {
  await renderGrid();

  await userEvent.fill(
    page.getByRole("textbox", { name: "Filter rows" }),
    "12",
  );
  await expect.poll(() => columnText(0)).toEqual(["kiwi"]);
  await expect.element(page.getByText("1 of 4 rows")).toBeVisible();
});

it("hides a column from the column menu and shows it unchecked", async () => {
  await renderGrid();

  await userEvent.click(page.getByRole("button", { name: "Columns" }));
  const count = page.getByRole("menuitemcheckbox", { name: "count" });
  await expect.element(count).toHaveAttribute("aria-checked", "true");
  await userEvent.click(count);

  await expect.element(count).toHaveAttribute("aria-checked", "false");
  await expect
    .poll(() => document.querySelectorAll('[role="columnheader"]').length)
    .toBe(1);
});

it("resizes a column by dragging its header's edge", async () => {
  await renderGrid();

  const cell = header("name");
  const before = cell.getBoundingClientRect().width;
  const handle = cell.lastElementChild;
  if (!(handle instanceof HTMLElement)) {
    throw new Error("No resize handle");
  }
  await pressOn(page.elementLocator(handle));
  await moveBy(60, 0);
  await letGo();

  await expect
    .poll(() => header("name").getBoundingClientRect().width)
    .toBeCloseTo(before + 60, 0);
});

it("types after a line break in a cell where the break is", async () => {
  const nothing = () => {
    // Only the cell being typed in matters here.
  };
  await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <DataGrid
        columns={columns}
        editing={{
          flashed: new Set(),
          follow: (_from, block) => ({ ...block, isOwn: true }),
          onAddColumn: nothing,
          onChange: nothing,
          onDeleteRows: nothing,
          onInsertRow: nothing,
          onPaste: nothing,
          onRedo: nothing,
          onRenameColumn: nothing,
          onUndo: nothing,
        }}
        rows={rows}
      />
    </div>,
  );
  await userEvent.dblClick(page.getByText("apple"));
  await expect.element(page.getByLabelText("Cell")).toHaveFocus();
  const cell = page.getByLabelText("Cell").element() as HTMLTextAreaElement;
  cell.setSelectionRange(2, 2);
  cell.dispatchEvent(
    new KeyboardEvent("keydown", {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: "Enter",
    }),
  );
  // The next key, before another frame, as a dictation or an agent types it.
  document.execCommand("insertText", false, "X");
  await expect.poll(() => cell.value).toBe("ap\nXple");
});

it("writes an open cell to the row it was opened in when the table changes under it", async () => {
  const nothing = () => {
    // Only cell changes matter here.
  };
  const onChange = vi.fn();
  // Each table names itself in the changes made to it, as the file's does.
  const gridOf = (table: string, tableRows: CellValue[][]) => (
    <div className="flex h-96 w-[48rem] flex-col">
      <DataGrid
        columns={columns}
        editing={{
          flashed: new Set(),
          follow: (_from, block) => ({ ...block, isOwn: true }),
          onAddColumn: nothing,
          onChange: (changes) => {
            onChange(table, changes);
          },
          onDeleteRows: nothing,
          onInsertRow: nothing,
          onPaste: nothing,
          onRedo: nothing,
          onRenameColumn: nothing,
          onUndo: nothing,
        }}
        rows={tableRows}
      />
    </div>
  );
  const screen = await renderInBrowser(gridOf("opened", rows));
  await userEvent.dblClick(page.getByText("apple"));
  await userEvent.fill(page.getByLabelText("Cell"), "plum");
  await screen.rerender(gridOf("written", [["new", "1"], ...rows]));
  await userEvent.keyboard("{Enter}");

  expect(onChange).toHaveBeenCalledExactlyOnceWith("opened", [
    { column: 0, row: 1, value: "plum" },
  ]);
  await expect.poll(() => columnText(0)[0]).toBe("new");

  // Opened and left as it was, over a cell someone else changed meanwhile.
  onChange.mockReset();
  await userEvent.dblClick(page.getByText("fig"));
  await screen.rerender(gridOf("written again", [["date", "9"]]));
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => columnText(0)).toEqual(["date"]);
  expect(onChange).not.toHaveBeenCalled();
});

it("undoes the delete of the last row, then the edit before it", async () => {
  const nothing = () => {
    // Only the undo matters here.
  };
  const undone = vi.fn();
  function Table() {
    const [tableRows, setTableRows] = useState([["pear", "1"]]);
    const onUndo = () => {
      undone();
      setTableRows([["pear", "1"]]);
    };
    return (
      <div className="flex h-96 w-[48rem] flex-col">
        <DataGrid
          columns={columns}
          editing={{
            flashed: new Set(),
            follow: (_from, block) => ({ ...block, isOwn: true }),
            onAddColumn: nothing,
            onChange: nothing,
            onDeleteRows: () => {
              setTableRows([]);
            },
            onInsertRow: nothing,
            onPaste: nothing,
            onRedo: nothing,
            onRenameColumn: nothing,
            onUndo,
          }}
          rows={tableRows}
        />
      </div>
    );
  }
  await renderInBrowser(<Table />);
  await userEvent.click(page.getByText("pear"));
  await userEvent.click(page.getByText("pear"), { button: "right" });
  await userEvent.click(page.getByText("Delete Row"));
  await expect.element(page.getByText("This table has no rows.")).toBeVisible();
  await userEvent.keyboard("{Meta>}z{/Meta}");
  await expect.element(page.getByText("pear")).toBeVisible();
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(undone).toHaveBeenCalledTimes(2);
});

/** A grid whose cells can be pasted over, and what each paste asks for. */
async function renderPasteGrid() {
  const nothing = () => {
    // Only the paste matters here.
  };
  const onPaste = vi.fn();
  await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <DataGrid
        columns={columns}
        editing={{
          flashed: new Set(),
          follow: (_from, block) => ({ ...block, isOwn: true }),
          onAddColumn: nothing,
          onChange: nothing,
          onDeleteRows: nothing,
          onInsertRow: nothing,
          onPaste,
          onRedo: nothing,
          onRenameColumn: nothing,
          onUndo: nothing,
        }}
        rows={rows}
      />
    </div>,
  );
  return onPaste;
}

async function selectCells(from: string, to: string) {
  await userEvent.click(page.getByText(from, { exact: true }));
  await userEvent.click(page.getByText(to, { exact: true }), {
    modifiers: ["Shift"],
  });
}

function pasteInGrid(text: string) {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  page
    .getByRole("grid")
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }),
    );
}

// Dragged from its first cell to its last, or back from its last to its first.
it.each([
  ["apple", "9"],
  ["9", "apple"],
])(
  "pastes from the top left of a block dragged from %s to %s",
  async (from, to) => {
    const onPaste = await renderPasteGrid();
    await selectCells(from, to);
    pasteInGrid("a\t1\tx\nb\t2\ty\nc\t3\tz\nd\t4\tw\n");
    expect(onPaste).toHaveBeenCalledExactlyOnceWith({
      columns: [0, 1, null],
      rows: [1, 2, 3, null],
      values: [
        ["a", "1", "x"],
        ["b", "2", "y"],
        ["c", "3", "z"],
        ["d", "4", "w"],
      ],
    });
  },
);

it("fills the selected block with a single pasted value", async () => {
  const onPaste = await renderPasteGrid();
  await selectCells("apple", "9");
  pasteInGrid("x\n");
  expect(onPaste).toHaveBeenCalledExactlyOnceWith({
    columns: [0, 1],
    rows: [1, 2],
    values: [
      ["x", "x"],
      ["x", "x"],
    ],
  });
});

it("leaves out the column names its own copy added", async () => {
  const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
  const onPaste = await renderPasteGrid();
  await userEvent.click(page.getByText("apple", { exact: true }));
  await userEvent.keyboard("{Meta>}c{/Meta}");
  const item = write.mock.calls[0]?.[0][0];
  const text = await (await item?.getType("text/plain"))?.text();
  expect(text).toBe("name\napple");

  await selectCells("fig", "kiwi");
  // As the clipboard gives it back on Windows.
  pasteInGrid("name\r\napple");
  expect(onPaste).toHaveBeenCalledExactlyOnceWith({
    columns: [0],
    rows: [2, 3],
    values: [["apple"], ["apple"]],
  });
});
