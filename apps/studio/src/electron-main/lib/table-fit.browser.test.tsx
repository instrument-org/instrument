import { afterEach, describe, expect, it } from "vitest";

import { FIT_TABLE_SCRIPT } from "./table-fit";

/** A table of `columns` columns each `width` px wide, laid out as a sheet sets one. */
function table(columns: number, width: number) {
  const row = `<tr>${`<td style="padding:0"><div style="width:${width}px;height:10px"></div></td>`.repeat(columns)}</tr>`;
  document.body.innerHTML = `<table style="border-collapse:collapse;white-space:nowrap">${row.repeat(3)}</table>`;
  return document.querySelector("table") ?? new HTMLTableElement();
}

async function fit(): Promise<unknown> {
  // The script as the drawing window runs it, a string of its own.
  // oxlint-disable-next-line no-eval -- the string is the product's own script, run as it is in the window
  return (0, eval)(FIT_TABLE_SCRIPT);
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("FIT_TABLE_SCRIPT", () => {
  it("ends a wide table at the last whole column, at the sheet's right edge", async () => {
    const width = document.documentElement.clientWidth;
    const fitted = table(12, Math.round(width / 3.5));
    await fit();
    const cells = Array.from(fitted.rows[1]?.cells ?? []);
    expect(cells.length).toBe(3);
    expect(cells.at(-1)?.getBoundingClientRect().right).toBeCloseTo(width, 0);
  });

  it("widens a narrow table to the sheet's width", async () => {
    const width = document.documentElement.clientWidth;
    const fitted = table(2, 20);
    const bottom = await fit();
    expect(fitted.rows[0]?.cells.length).toBe(2);
    expect(fitted.getBoundingClientRect().right).toBeCloseTo(width, 0);
    // Where the picture of a short table is cut.
    expect(bottom).toBe(Math.ceil(fitted.getBoundingClientRect().bottom));
  });
});
