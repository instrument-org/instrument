import { ScreenVisitContext } from "@/client/components/window/screen-visit";
import { finishAllBeforeLeaving } from "@/client/lib/before-leaving";
import { takeInFileWrites } from "@/client/lib/live-file";
import { toast } from "@/client/lib/toast";
import { renderInBrowser } from "@/tests/render-browser";
import {
  TextReader,
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../styles/globals.css";
import budgetUrl from "../../../tests/fixtures/xlsx/openpyxl-budget.xlsx?url";
import { bytesVersion } from "./bytes-version";
import { MAX_EDITABLE_BYTES, XlsxViewer } from "./xlsx-viewer";

const disk = vi.hoisted(() => ({
  bytes: new Uint8Array() as Uint8Array,
  /** Where the last save was written. */
  path: "",
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      bytesVersion: { call: () => bytesVersion(disk.bytes) },
      writeBytes: {
        call: async (input: { data: Blob; path: string }) => {
          disk.path = input.path;
          disk.bytes = new Uint8Array(await input.data.arrayBuffer());
          return { ok: true, version: await bytesVersion(disk.bytes) };
        },
      },
    },
  }),
}));

const load = window.fetch.bind(window);
afterEach(() => {
  vi.restoreAllMocks();
});

/** What the file has in a cell of its first sheet. */
async function cellOnDisk(name: string) {
  if (disk.bytes.length === 0) {
    return null;
  }
  const xml = await firstSheetOnDisk();
  return xml.querySelector(`c[r="${name}"] v`)?.textContent;
}

async function firstSheetOnDisk() {
  const entries = await new ZipReader(
    new Uint8ArrayReader(disk.bytes),
  ).getEntries();
  const sheet = entries.find(
    ({ filename }) => filename === "xl/worksheets/sheet1.xml",
  );
  const xml = sheet?.directory ? "" : await sheet?.getData(new TextWriter());
  return new DOMParser().parseFromString(xml ?? "", "application/xml");
}

/** The workbook with its first sheet's XML rewritten. */
async function withFirstSheet(
  bytes: Uint8Array,
  rewrite: (xml: string) => string,
) {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const entry of await new ZipReader(
    new Uint8ArrayReader(bytes),
  ).getEntries()) {
    if (!entry.directory) {
      const xml = await entry.getData(new TextWriter());
      await writer.add(
        entry.filename,
        new TextReader(
          entry.filename === "xl/worksheets/sheet1.xml" ? rewrite(xml) : xml,
        ),
      );
    }
  }
  return writer.close();
}

/** The budget, open to edit unless said, from a file whose first sheet `rewrite` made. */
async function openBudget(rewrite: (xml: string) => string, editable = true) {
  const url = "/shop/budget.xlsx";
  disk.bytes = await withFirstSheet(
    new Uint8Array(await (await load(budgetUrl)).arrayBuffer()),
    rewrite,
  );
  vi.spyOn(window, "fetch").mockImplementation((input, init) =>
    input === url
      ? Promise.resolve(new Response(disk.bytes.slice()))
      : load(input, init),
  );
  const screen = await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer
        editable={editable}
        filename="budget.xlsx"
        hostPath={url}
        url={url}
      />
    </div>,
  );
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  return grid;
}

/** What the cell open for typing says. */
const openCellText = () =>
  document.querySelector("[data-xlsx-cell-editor]")?.textContent;

it("calculates a whole column and more than a thousand formulas as a cell is edited", async () => {
  const grid = await openBudget((xml) =>
    xml.replace(
      "</sheetData>",
      `<row r="13"><c r="C13"><f>SUM(B:B)</f><v>1</v></c></row>${Array.from(
        { length: 1100 },
        (_, index) =>
          `<row r="${index + 21}"><c r="F${index + 21}"><f>B3+${index}</f><v>1</v></c></row>`,
      ).join("")}</sheetData>`,
    ),
  );
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("91{Enter}");
  await finishAllBeforeLeaving();
  // Lines 2 to 11 were 20 to 110, and B3 was 30.
  expect(await cellOnDisk("C13")).toBe(String(650 - 30 + 91));
  expect(await cellOnDisk("F1120")).toBe(String(91 + 1099));

  // C13's formula opens as it was written.
  await userEvent.dblClick(grid, { position: { x: 300, y: 275 } });
  expect(openCellText()).toBe("=SUM(B:B)");
});

/** What the file has in a cell of its first sheet, its formula where it has one. */
async function formulaOnDisk(name: string) {
  const xml = await firstSheetOnDisk();
  return xml.querySelector(`c[r="${name}"] f`)?.textContent;
}

it("moves a formula's references as it is filled down, and leaves deleted cells blank", async () => {
  const grid = await openBudget((xml) =>
    xml.replaceAll(/<c r="D[34]">.*?<\/c>/g, ""),
  );
  // D2, the total of its row, dragged by the handle at its corner to D4.
  await userEvent.click(grid, { position: { x: 370, y: 55 } });
  const handle = [...grid.element().querySelectorAll("div")].find(
    ({ style }) => style.cursor === "crosshair" && style.display === "block",
  );
  if (!handle) {
    throw new Error("The selection has no fill handle");
  }
  await userEvent.dragAndDrop(handle, grid, {
    targetPosition: { x: 370, y: 95 },
  });
  await finishAllBeforeLeaving();
  expect(await formulaOnDisk("D3")).toBe("B3+C3");
  expect(await formulaOnDisk("D4")).toBe("B4+C4");
  expect(await cellOnDisk("D4")).toBe("88");

  // Without B4, D4 is C4 alone.
  await userEvent.click(grid, { position: { x: 230, y: 95 } });
  await userEvent.keyboard("{Delete}");
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("D4")).toBe("48");
});

it("moves a formula's references as it is copied and pasted, by keyboard and from the menu", async () => {
  const grid = await openBudget((xml) =>
    xml.replaceAll(/<c r="D[3-6]">.*?<\/c>/g, ""),
  );
  // The page may not use the clipboard itself here.
  let items: ClipboardItem[] = [];
  vi.spyOn(navigator.clipboard, "write").mockImplementation((written) => {
    items = [...written];
    return Promise.resolve();
  });
  vi.spyOn(navigator.clipboard, "read").mockImplementation(() =>
    Promise.resolve(items),
  );
  await userEvent.click(grid, { position: { x: 370, y: 55 } });
  await userEvent.keyboard("{Meta>}c{/Meta}");
  await userEvent.click(grid, { position: { x: 370, y: 75 } });
  const clipboardData = new DataTransfer();
  for (const type of ["text/html", "text/plain"]) {
    clipboardData.setData(
      type,
      (await (await items[0]?.getType(type))?.text()) ?? "",
    );
  }
  expect(clipboardData.getData("text/plain")).toBe("44");
  grid.element().dispatchEvent(
    new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData,
    }),
  );
  await expect.poll(() => formulaOnDisk("D3")).toBe("B3+C3");

  const choose = async (y: number, name: string) => {
    await userEvent.click(grid, { button: "right", position: { x: 370, y } });
    await userEvent.click(
      page.getByRole("menuitem", { name: new RegExp(`^${name}`) }),
    );
  };
  await choose(55, "Copy");
  await choose(95, "Paste");
  await expect.poll(() => formulaOnDisk("D4")).toBe("B4+C4");
});

it("saves numbers, dates and phone numbers as they were meant, and keeps a cell with a broken formula open", async () => {
  const grid = await openBudget((xml) => xml);
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  for (const entry of ["1,250", "5%", "+1 555 123 4567"]) {
    await userEvent.keyboard(`${entry}{Enter}`);
  }
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("B3")).toBe("1250");
  expect(await cellOnDisk("B4")).toBe("0.05");
  const xml = await firstSheetOnDisk();
  expect(xml.querySelector('c[r="B5"] f')).toBeNull();
  expect(xml.querySelector('c[r="B5"]')?.textContent).toBe("+1 555 123 4567");

  // The percentage opens as one, and Enter leaves it alone.
  await userEvent.dblClick(grid, { position: { x: 230, y: 95 } });
  await expect.poll(openCellText).toBe("5%");
  await userEvent.keyboard("{Enter}");

  await userEvent.click(grid, { position: { x: 230, y: 135 } });
  await userEvent.keyboard("=B3+{Enter}");
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("There’s a problem with this formula");
  await userEvent.keyboard("1{Enter}");
  await finishAllBeforeLeaving();
  expect(await formulaOnDisk("B6")).toBe("B3+1");
  expect(await cellOnDisk("B6")).toBe("1251");
  expect(await cellOnDisk("B4")).toBe("0.05");
});

it("saves what is typed in an open cell when the app quits and when the workbook closes", async () => {
  const screen = await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer
        editable
        filename="budget.xlsx"
        hostPath="/shop/budget.xlsx"
        url={budgetUrl}
      />
    </div>,
  );
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  // In the second column, on the third row.
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("91");
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("B3")).toBe("91");

  // The quit was called off.
  await userEvent.keyboard("{ArrowDown}92");
  await screen.unmount();
  await expect.poll(() => cellOnDisk("B4")).toBe("92");
});

it("writes the cells clicked in a formula being typed, and closes the cell on a click it has no place for", async () => {
  const grid = await openBudget((xml) => xml);
  const at = (x: number, y: number) => ({ position: { x, y } });
  // B3, B4 and column B's header, from an empty cell.
  const [b3, b4, header] = [at(230, 75), at(230, 95), at(230, 12)];
  await userEvent.click(grid, at(450, 75));
  await userEvent.keyboard("=");
  await userEvent.click(grid, b4);
  await userEvent.click(grid, b3);
  expect(openCellText()).toBe("=B3");
  await userEvent.keyboard("*2+");
  await userEvent.click(grid, b3);
  await userEvent.click(grid, { ...b4, modifiers: ["Shift"] });
  expect(openCellText()).toBe("=B3*2+B3:B4");
  await userEvent.keyboard("{Backspace>5/}SUM(");
  await userEvent.click(grid, header);
  expect(openCellText()).toBe("=B3*2+SUM(B:B");
  await userEvent.keyboard(")");
  // Nothing more goes after a closed parenthesis.
  await userEvent.click(grid, b3);
  expect(openCellText()).toBeUndefined();
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("B3")).toBe("30");
  expect(await cellOnDisk("B4")).toBe("40");
});

it("goes down a row on Return in an open cell, and up on Shift+Return", async () => {
  const original = new Uint8Array(await (await fetch(budgetUrl)).arrayBuffer());
  const merged = await withFirstSheet(original, (xml) =>
    xml.replace(
      "</sheetData>",
      '</sheetData><mergeCells count="1"><mergeCell ref="B6:B8"/></mergeCells>',
    ),
  );
  const screen = await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer
        editable
        filename="budget.xlsx"
        hostPath="/shop/budget.xlsx"
        url={URL.createObjectURL(new Blob([merged.slice()]))}
      />
    </div>,
  );
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("91{Enter}92{Enter}93{Shift>}{Enter}{/Shift}94");
  // Over the merged cell, then past the last row in use.
  await userEvent.keyboard("{Enter}{ArrowDown}95{Enter}96{Enter}97{Enter}");
  await userEvent.keyboard("98{Enter}99{Enter}");
  await finishAllBeforeLeaving();

  const saved: Record<string, unknown> = {};
  for (const row of [3, 4, 5, 6, 9, 10, 11, 12]) {
    saved[`B${row}`] = await cellOnDisk(`B${row}`);
  }
  expect(saved).toEqual({
    B10: "97",
    B11: "98",
    B12: "99",
    B3: "91",
    B4: "94",
    B5: "93",
    B6: "95",
    B9: "96",
  });
});

it("stays in the cell it went on to when the value it left can't be saved", async () => {
  const original = new Uint8Array(await (await fetch(budgetUrl)).arrayBuffer());
  const guarded = await withFirstSheet(original, (xml) =>
    xml.replace("</sheetData>", '</sheetData><sheetProtection sheet="1"/>'),
  );
  disk.bytes = guarded;
  const screen = await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer
        editable
        filename="budget.xlsx"
        hostPath="/shop/budget.xlsx"
        url={URL.createObjectURL(new Blob([guarded.slice()]))}
      />
    </div>,
  );
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("91{Enter}");
  await finishAllBeforeLeaving();
  const open = screen.getByRole("grid").getByRole("textbox");
  // The row above reads as the file does once the refused value is taken back.
  await expect
    .poll(async () => {
      await userEvent.keyboard("{ArrowUp}{F2}");
      const above = (open.query() as HTMLTextAreaElement | null)?.value;
      await userEvent.keyboard("{Escape}{ArrowDown}");
      return above;
    })
    .toBe("30");
  expect(disk.bytes).toBe(guarded);
});

it("goes on typing in the cell it was in after something else wrote the file, unless its row or column changed", async () => {
  const original = new Uint8Array(await (await load(budgetUrl)).arrayBuffer());
  const url = "/shop/budget.xlsx";
  vi.spyOn(window, "fetch").mockImplementation((input, init) =>
    input === url
      ? Promise.resolve(new Response(disk.bytes.slice()))
      : load(input, init),
  );
  const writeFromOutside = async (bytes: Uint8Array) => {
    const was = grid.element();
    disk.bytes = bytes;
    await takeInFileWrites(url);
    await expect.poll(() => was.isConnected).toBe(false);
    await expect.element(grid).toBeVisible();
  };
  disk.bytes = original;
  const screen = await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer editable filename="budget.xlsx" hostPath={url} url={url} />
    </div>,
  );
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("{ArrowDown}92{Enter}{ArrowUp}{ArrowUp}");
  await finishAllBeforeLeaving();
  const withB4 = disk.bytes;
  expect(await cellOnDisk("B4")).toBe("92");

  // In B3, while B4 is written.
  await writeFromOutside(original);
  await expect.element(grid).toHaveFocus();
  await userEvent.keyboard("91{Enter}{ArrowUp}");
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("B3")).toBe("91");

  // Still in B3, which is written itself.
  await writeFromOutside(withB4);
  await userEvent.keyboard("93{Enter}");
  await finishAllBeforeLeaving();
  expect(disk.bytes).toBe(withB4);

  // In B4 of a row that says only its first cell, while B and C trade places.
  const withBareRow = await withFirstSheet(original, (xml) =>
    xml.replace(/<c r="B4".*?(?=<\/row>)/, ""),
  );
  await writeFromOutside(withBareRow);
  await userEvent.click(grid, { position: { x: 230, y: 95 } });
  const swapped = await withFirstSheet(withBareRow, (xml) =>
    xml.replace(/>Q([12])</g, (_, quarter) => `>Q${3 - Number(quarter)}<`),
  );
  await writeFromOutside(swapped);
  await userEvent.keyboard("94{Enter}");
  await finishAllBeforeLeaving();
  expect(disk.bytes).toBe(swapped);

  // In F4, a column that says nothing before or after.
  await userEvent.click(grid, { position: { x: 230, y: 95 } });
  await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
  await writeFromOutside(withBareRow);
  await expect.element(grid).toHaveFocus();
  await userEvent.keyboard("95{Enter}");
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("F4")).toBe("95");
});

it("frees the pictures of a grid it closes, which the tab goes on remembering", async () => {
  const grid = await openBudget((xml) => xml);
  const was = grid.element();
  const canvases = [...was.querySelectorAll("canvas")];
  expect(canvases.some(({ width }) => width > 100)).toBe(true);
  disk.bytes = await withFirstSheet(disk.bytes, (xml) =>
    xml.replace(/>Q1</g, ">Q5<"),
  );
  await takeInFileWrites("/shop/budget.xlsx");
  await expect.poll(() => was.isConnected).toBe(false);
  expect(canvases.map(({ width }) => width)).toEqual(canvases.map(() => 0));
  await expect.element(grid).toBeVisible();
});

it("shows its cells where they were scrolled to all through being written from elsewhere", async () => {
  const grid = await openBudget((xml) => xml);
  const was = grid.element();
  was.scrollTo({ top: 30 });
  /** The rows scrolled past, and whether cells are drawn, in what is on top. */
  const shown = () => {
    const top = document.querySelector("[data-held-picture]") ?? document.body;
    const drawn = top.querySelector("[role=grid]");
    const cells = [...(drawn?.querySelectorAll("canvas") ?? [])].find(
      ({ height, width }) => width > 100 && height > 100,
    );
    const pixels = cells
      ?.getContext("2d")
      ?.getImageData(0, 0, cells.width, cells.height).data;
    // The red of a pixel is under this only in the words of a cell.
    const hasCells =
      pixels?.some(
        (value, at) => at % 4 === 0 && value < 60 && pixels[at + 3] === 255,
      ) ?? false;
    return `${drawn?.scrollTop ?? "no grid"} ${hasCells}`;
  };
  await expect.poll(shown).toBe("30 true");

  disk.bytes = await withFirstSheet(disk.bytes, (xml) =>
    xml.replace(/>Q1</g, ">Q5<"),
  );
  const frames = new Set<string>();
  let framesAfter = 0;
  void takeInFileWrites("/shop/budget.xlsx");
  while (framesAfter < 20) {
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
    frames.add(shown());
    framesAfter +=
      was.isConnected || document.querySelector("[data-held-picture]") ? 0 : 1;
  }
  expect([...frames]).toEqual(["30 true"]);
});

it("types what was pressed while the workbook was read again after something else wrote the file, or says it was not", async () => {
  const url = "/shop/budget.xlsx";
  const grid = await openBudget((xml) => xml);
  const warning = vi.spyOn(toast, "warning");
  /** Something else writes the file, and `press` is done before the workbook is read again. */
  const writeAndPress = async (
    from: string,
    to: string,
    press: () => Promise<void>,
  ) => {
    const was = grid.element();
    disk.bytes = await withFirstSheet(disk.bytes, (xml) =>
      xml.replace(from, to),
    );
    let onPressed = () => {};
    const isPressed = new Promise<void>((resolve) => {
      onPressed = resolve;
    });
    // The first read is for the edits to be saved to.
    let reads = 0;
    vi.spyOn(window, "fetch").mockImplementation(async (input, init) => {
      if (input !== url) {
        return load(input, init);
      }
      reads += 1;
      if (reads > 1) {
        await isPressed;
      }
      return new Response(disk.bytes.slice());
    });
    await takeInFileWrites(url);
    await expect.poll(() => was.isConnected).toBe(false);
    await press();
    onPressed();
  };
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await writeAndPress("Line 8", "Line 80", () =>
    userEvent.keyboard("811{Backspace}2{Enter}=B3+{Enter}"),
  );
  await userEvent.keyboard("1{Enter}813{Tab}814{Enter}");
  await expect.poll(() => cellOnDisk("C5"), { timeout: 10_000 }).toBe("814");
  expect(await cellOnDisk("B3")).toBe("812");
  expect(await formulaOnDisk("B4")).toBe("B3+1");
  expect(await cellOnDisk("B5")).toBe("813");
  expect(warning).not.toHaveBeenCalled();

  // Before the new grid can take another key.
  const order: string[] = [];
  await writeAndPress("Line 9", "Line 90", async () => {
    await userEvent.keyboard("7");
    const once = { capture: true, once: true };
    window.addEventListener("keydown", ({ key }) => order.push(key), once);
    window.addEventListener(
      "focusin",
      () => {
        queueMicrotask(() => order.push("next key"));
      },
      once,
    );
  });
  await expect.poll(openCellText, { timeout: 10_000 }).toBe("7");
  expect(order).toEqual(["7", "next key"]);
  await userEvent.keyboard("{Escape}");

  // The row it is in is another one by then.
  await writeAndPress("Line 6", "Line 60", () => userEvent.keyboard("815"));
  await expect
    .poll(() => warning.mock.calls.length, { timeout: 10_000 })
    .toBe(1);
  expect(await cellOnDisk("C6")).toBe("72");
  await userEvent.click(grid, { position: { x: 230, y: 135 } });
  const cleared = await cellOnDisk("B6");
  await writeAndPress("Line 60", "Line 6", () =>
    userEvent.keyboard("{Delete}"),
  );
  await expect
    .poll(() => warning.mock.calls.length, { timeout: 10_000 })
    .toBe(2);
  expect(await cellOnDisk("B6")).toBe(cleared);
});

/** Presses a key in the grid as soon as the open cell closes, before anything else can run. */
function pressAsCellCloses(grid: Element, key: string) {
  const observer = new MutationObserver(() => {
    if (openCellText() === undefined) {
      observer.disconnect();
      grid.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
    }
  });
  observer.observe(grid, { childList: true, subtree: true });
}

it("types a key pressed right after Return or Tab in the next cell", async () => {
  const grid = await openBudget((xml) => xml);
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("91");
  pressAsCellCloses(grid.element(), "8");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("2");
  pressAsCellCloses(grid.element(), "7");
  await userEvent.keyboard("{Tab}");
  await userEvent.keyboard("3{Enter}");
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("B3")).toBe("91");
  expect(await cellOnDisk("B4")).toBe("82");
  expect(await cellOnDisk("C4")).toBe("73");
});

it("leaves the cell opened right after Return open when a change waits to be undone", async () => {
  const grid = await openBudget((xml) =>
    xml.replace("</sheetData>", '</sheetData><sheetProtection sheet="1"/>'),
  );
  const warning = vi.spyOn(toast, "warning");
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("91{Enter}{F2}");
  // The undo waits for the open cell.
  await expect.poll(() => warning.mock.calls.length).toBe(1);
  pressAsCellCloses(grid.element(), "7");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("8");
  expect(openCellText()).toBe("78");
  await userEvent.keyboard("{Escape}");
});

it("goes on typing in the open cell, scrolled where it was, when the file is moved and renamed, and saves it where it went", async () => {
  disk.bytes = new Uint8Array(await (await fetch(budgetUrl)).arrayBuffer());
  const at = (hostPath: string) => (
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer
        editable
        filename={hostPath.split("/").at(-1) ?? ""}
        hostPath={hostPath}
        url={`${budgetUrl}?at=${hostPath}`}
      />
    </div>
  );
  const screen = await renderInBrowser(at("/shop/budget.xlsx"));
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  const opened = grid.element();
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("9");
  opened.scrollTo({ top: 30 });
  await screen.rerender(at("/store/plan.xlsx"));
  expect(opened.scrollTop).toBe(30);
  await userEvent.keyboard("1{Enter}");
  await userEvent.keyboard("92{Enter}");
  await finishAllBeforeLeaving();

  expect(grid.element()).toBe(opened);
  expect(await cellOnDisk("B3")).toBe("91");
  expect(await cellOnDisk("B4")).toBe("92");
  expect(disk.path).toBe("/store/plan.xlsx");
});

it.each([
  { filename: "budget.xlsx", opens: "to edit" },
  { filename: "budget.xlsm", opens: "read only" },
])(
  "stays on the sheet and at the zoom it was at when $filename, open $opens, is moved and written",
  async ({ filename }) => {
    disk.bytes = new Uint8Array(await (await load(budgetUrl)).arrayBuffer());
    vi.spyOn(window, "fetch").mockImplementation((input, init) =>
      String(input).startsWith("http://computer.test/")
        ? Promise.resolve(new Response(disk.bytes.slice()))
        : load(input, init),
    );
    const at = (folder: string, query = "") => (
      <div className="flex h-96 w-[48rem] flex-col">
        <XlsxViewer
          editable
          filename={filename}
          hostPath={`/${folder}/${filename}`}
          url={`http://computer.test/${folder}/${filename}${query}`}
        />
      </div>
    );
    const screen = await renderInBrowser(at("shop", "?version=1"));
    const grid = screen.getByRole("grid");
    const zoom = screen.getByRole("button", { exact: true, name: "Zoom" });
    const notes = screen.getByRole("button", { name: "Notes" });
    await expect.element(grid).toBeVisible();
    await userEvent.click(notes);
    await userEvent.click(screen.getByRole("button", { name: "Zoom In" }));
    await expect.element(zoom).not.toHaveTextContent("100%");
    const level = zoom.element().textContent;
    const stays = async () => {
      await expect.element(grid).toBeVisible();
      await expect.element(notes).toHaveAttribute("aria-current", "true");
      await expect.element(zoom).toHaveTextContent(level);
    };

    await screen.rerender(at("store"));
    await screen.rerender(at("store", "?version=1"));
    await stays();

    const was = grid.element();
    disk.bytes = await withFirstSheet(disk.bytes, (xml) =>
      xml.replace(">Item<", ">Name<"),
    );
    await screen.rerender(at("store", "?version=2"));
    await takeInFileWrites(`/store/${filename}`);
    await expect.poll(() => was.isConnected).toBe(false);
    await stays();
  },
);

it("stays on the sheet and at the zoom it was at when its tab is drawn afresh", async () => {
  const at = (hostPath: string) => (
    <ScreenVisitContext value={{ tabId: "tab_1", visitId: "tab_1" }}>
      <div className="flex h-96 w-[48rem] flex-col">
        <XlsxViewer
          editable
          filename="budget.xlsx"
          hostPath={hostPath}
          url={`${budgetUrl}?at=${hostPath}`}
        />
      </div>
    </ScreenVisitContext>
  );
  const opened = await renderInBrowser(at("/shop/budget.xlsx"));
  await userEvent.click(opened.getByRole("button", { name: "Notes" }));
  await userEvent.click(opened.getByRole("button", { name: "Zoom In" }));
  const zoom = { exact: true, name: "Zoom" };
  await expect
    .element(opened.getByRole("button", zoom))
    .not.toHaveTextContent("100%");
  const level = opened.getByRole("button", zoom).element().textContent;
  await opened.rerender(at("/store/budget.xlsx"));
  await opened.unmount();

  const drawn = await renderInBrowser(at("/store/budget.xlsx"));
  await expect
    .element(drawn.getByRole("button", { name: "Notes" }))
    .toHaveAttribute("aria-current", "true");
  await expect
    .element(drawn.getByRole("button", zoom))
    .toHaveTextContent(level);
});

it("reads a workbook too large to edit again when it is written, not when it is moved", async () => {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { level: 0 });
  const small = new Uint8Array(await (await load(budgetUrl)).arrayBuffer());
  for (const entry of await new ZipReader(
    new Uint8ArrayReader(small),
  ).getEntries()) {
    if (!entry.directory) {
      const bytes = await entry.getData(new Uint8ArrayWriter());
      await writer.add(entry.filename, new Uint8ArrayReader(bytes));
    }
  }
  await writer.add(
    "xl/media/plan.bin",
    new Uint8ArrayReader(new Uint8Array(MAX_EDITABLE_BYTES)),
  );
  const large = await writer.close();
  const read: string[] = [];
  vi.spyOn(window, "fetch").mockImplementation((input, init) => {
    const { host, pathname, search } = new URL(String(input), location.href);
    if (host !== "computer.test") {
      return load(input, init);
    }
    read.push(`${pathname}${search}`);
    return Promise.resolve(new Response(large.slice()));
  });
  const at = (hostPath: string, address: string) => (
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer
        editable
        filename="budget.xlsx"
        hostPath={hostPath}
        url={`http://computer.test${address}`}
      />
    </div>
  );
  const screen = await renderInBrowser(
    at("/shop/budget.xlsx", "/shop/budget.xlsx?version=1"),
  );
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  const opened = grid.element();

  // Moved while its tab is behind another, which goes on with the URL it had.
  await screen.rerender(
    at("/store/budget.xlsx", "/shop/budget.xlsx?version=1"),
  );
  await screen.rerender(
    at("/store/budget.xlsx", "/store/budget.xlsx?version=1"),
  );
  expect(grid.element()).toBe(opened);

  await screen.rerender(
    at("/store/budget.xlsx", "/store/budget.xlsx?version=2"),
  );
  await expect
    .poll(() => read)
    .toEqual(["/shop/budget.xlsx?version=1", "/store/budget.xlsx?version=2"]);
});

/** Shows row 5 of the first sheet as hidden, which a search leaves out. */
const hidingRow5 = (xml: string) =>
  xml.replace('<row r="5"', '<row r="5" hidden="1"');

it.each([
  { editable: true, kind: "open to edit" },
  { editable: false, kind: "read in the parse worker" },
])(
  "finds text through every sheet of a workbook $kind, but not in a hidden row",
  async ({ editable }) => {
    const grid = await openBudget(hidingRow5, editable);
    const search = page.getByRole("textbox", { name: "Search" });
    await userEvent.fill(search, "LINE ");
    const readout = page.getByText(/^\d+ of \d+$/);
    await expect.element(readout).toHaveTextContent("1 of 9");
    // What a formula comes to, as it is shown.
    await userEvent.fill(search, "242");
    await expect.element(readout).toHaveTextContent("1 of 1");
    await userEvent.fill(search, "hi");
    await expect
      .element(page.getByRole("button", { name: "Notes" }))
      .toHaveAttribute("aria-current", "true");
    await userEvent.keyboard("{Escape}");
    await expect.element(grid).toHaveFocus();
  },
);

it("goes on with a search, and the typing in it, in a workbook saved over the one it began in", async () => {
  await openBudget((xml) => xml);
  const search = page.getByRole("textbox", { name: "Search" });
  await userEvent.fill(search, "line 1");
  const readout = page.getByText(/^\d+ of \d+$/);
  await expect.element(readout).toHaveTextContent("1 of 2");
  await userEvent.keyboard("{Enter}");
  await expect.element(readout).toHaveTextContent("2 of 2");
  const was = search.element();
  disk.bytes = await withFirstSheet(disk.bytes, (xml) =>
    xml.replace(">Line 9<", ">Line 19<"),
  );
  await takeInFileWrites("/shop/budget.xlsx");
  await expect.poll(() => was.isConnected).toBe(false);
  await expect.element(readout).toHaveTextContent("3 of 3");
  await userEvent.keyboard("9");
  await expect.element(search).toHaveValue("line 19");
  await expect.element(readout).toHaveTextContent("1 of 1");
});
