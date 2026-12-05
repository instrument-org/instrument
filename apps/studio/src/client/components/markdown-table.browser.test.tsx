import { renderInBrowser } from "@/tests/render-browser";
import { type ReactNode } from "react";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";

import { MarkdownTable } from "./markdown-table";

// The pane the cases are measured in: a text column with room either side of
// it, the way a wide transcript has. The block spans the whole of it, so the
// room past the column is what a table may grow into before it has to wrap.
const TRANSCRIPT = 880;
const MEASURE = 480;

/** A transcript with room beside the text column, the way a wide pane has. */
async function renderWideTranscript(table?: ReactNode) {
  await renderInBrowser(
    <div
      className="[--transcript-room:880px]"
      data-transcript
      style={{ width: TRANSCRIPT }}
    >
      <div style={{ marginInline: "auto", width: MEASURE }}>
        <MarkdownTable>
          {table ?? (
            <>
              <thead>
                <tr>
                  <th>Region</th>
                  <th>Revenue</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>North</td>
                  <td>1200</td>
                </tr>
                <tr>
                  <td>South</td>
                  <td>800</td>
                </tr>
              </tbody>
            </>
          )}
        </MarkdownTable>
      </div>
    </div>,
  );

  const chip = document.querySelector<HTMLElement>(".markdown-table-row-copy");
  const frame = document.querySelector<HTMLElement>(".markdown-table-frame");
  const row = document.querySelector<HTMLElement>(".markdown-table-row");
  const element = frame?.querySelector("table");
  if (!chip || !element || !frame || !row) {
    throw new Error("the table block did not render");
  }
  return { chip, element, frame, row };
}

/**
 * Reaching the row copy when it stands beside the table.
 *
 * The control sits past the table's edge in a wide transcript, and at the top
 * of its row rather than the middle, so the reach for it leaves the row on both
 * axes. What keeps it there is that only a row moves it: ground inside the
 * block that belongs to no row leaves it where it is. Whether it does is a
 * question about hit-testing, which element a pointer sample in that gap lands
 * on, and jsdom has none, so this lives here.
 */

test("the row copy survives the pointer crossing the gap to reach it", async () => {
  const { chip, frame, row } = await renderWideTranscript();

  await page.getByText("North").hover();
  await expect.poll(() => chip.dataset.visible).toBe("");
  // Beside the table, not on it -- on top of it there is no gap and nothing
  // for this test to say.
  expect(chip.dataset.outside).toBe("");

  // One pointer sample in the gap, level with the middle of the row and so
  // below the control itself, which is what a pointer moving at deliberate
  // speed delivers on its way up to it. A jump that clears the gap between two
  // samples never lands there at all and proves nothing.
  const cell = page.getByText("North").element().getBoundingClientRect();
  const table = frame.querySelector("table");
  if (!table) {
    throw new Error("the table did not render");
  }
  const tableRect = table.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  await userEvent.hover(row, {
    // `force`, because the point is past the row's own border box and a
    // hit-target check would refuse to hover the row there. The point is the
    // event's location; what receives it is whatever really is at it.
    force: true,
    position: {
      x: tableRect.right - rowRect.left + 4,
      y: cell.top + cell.height / 2 - rowRect.top,
    },
  });

  expect(chip.dataset.visible).toBe("");

  // And the click lands: the reach ends on the control, and the control
  // answers.
  await page.getByRole("button", { name: "Copy row" }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Copy row" }))
    .toBeVisible();
});

/**
 * What a table does with the room it is given, which is a question only a
 * layout engine answers: jsdom reports every width as zero.
 *
 * Both ends of it matter. A table of short values fills the measure rather than
 * stopping partway across the column it sits in. One carrying a column of
 * sentences stops at the room the frame can show, rather than growing until
 * reaching the second column means scrolling for it.
 */
test("a table narrower than the measure fills it", async () => {
  const { element } = await renderWideTranscript();

  expect(element.offsetWidth).toBe(MEASURE);
});

test("a table wider than the room wraps into it rather than scrolling", async () => {
  const sentence =
    "The only site where the whole program fits on a single floor, which is what the ground-floor teams asked for.";
  const { element, frame } = await renderWideTranscript(
    <tbody>
      <tr>
        <td>Harborview Commons</td>
        <td>{sentence}</td>
        <td>$1.9M over</td>
      </tr>
      <tr>
        <td>The Annex</td>
        <td>{sentence}</td>
        <td>$1.1M under</td>
      </tr>
    </tbody>,
  );

  // The whole room: the slack past the measure's trailing edge, and then the
  // leading gutter, which the spacer gives up.
  expect(element.offsetWidth).toBe(frame.clientWidth);
  expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth + 1);
});

test("a table a little wider than the measure grows right and keeps its leading edge", async () => {
  const { element, row } = await renderWideTranscript(
    <tbody>
      <tr>
        {[
          "Harborview Commons",
          "Single floor",
          "Ground-floor teams",
          "$1.9M over",
        ].map((cell) => (
          <td key={cell}>{cell}</td>
        ))}
      </tr>
    </tbody>,
  );

  const table = element.getBoundingClientRect();
  const measure = row.getBoundingClientRect();
  expect(table.width).toBeGreaterThan(measure.width);
  expect(table.width).toBeLessThan(measure.width + (TRANSCRIPT - MEASURE) / 2);
  expect(table.left).toBe(measure.left);
});

test("a table under its fit for the measure but not the room stays a table", async () => {
  const { element, frame, row } = await renderWideTranscript(
    <>
      <thead>
        <tr>
          {[
            "Model",
            "Price",
            "Weight",
            "Battery",
            "Screen",
            "Ports",
            "Best for",
          ].map((cell) => (
            <th key={cell}>{cell}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          {[
            "Air 13",
            "$1,099",
            "2.7 lb",
            "18 hours",
            "13.6 inch",
            "2× USB-C, MagSafe",
            "Travel and writing",
          ].map((cell) => (
            <td key={cell}>{cell}</td>
          ))}
        </tr>
      </tbody>
    </>,
  );
  // Shaped in the browser as a reply would be.
  frame.dataset.fit = "38";
  element.dataset.narrow = "records";

  expect(row.offsetWidth).toBeLessThan(38 * 16);
  expect(getComputedStyle(element).display).toBe("table");
});

test("offers no Open on a table that fits", async () => {
  const { row } = await renderWideTranscript();
  await userEvent.hover(row);
  await expect
    .element(page.getByRole("button", { name: "Copy table" }))
    .toBeVisible();
  // Not drawn, so not among the toolbar's buttons at all.
  await expect
    .element(page.getByRole("button", { name: "Open table" }))
    .not.toBeInTheDocument();
});

test("offers Open on a table the transcript wraps", async () => {
  const notes =
    "A note long enough that the column wraps inside the transcript, even past both of its gutters, but reads on one line in Quick Look";
  const wide = await renderWideTranscript(
    <>
      <thead>
        <tr>
          <th>Plan</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Team</td>
          <td>{notes}</td>
        </tr>
      </tbody>
    </>,
  );
  await userEvent.hover(wide.row);
  await expect
    .element(page.getByRole("button", { name: "Open table" }))
    .toBeVisible();
});

/**
 * An options table in a pane too narrow for it, stacked one record per
 * option, with the first option picked.
 */
async function renderNarrowOptions() {
  const head = ["Bed", "Price", "Catch"];
  const rows = [
    ["Padded crate bed", "$135", "Costs the most"],
    ["Ripstop elevated", "Less than padded", "Plainer, firmer"],
    ["Chewproof cot", "Usually cheapest", "Frame eats sleeping space"],
  ];
  await renderInBrowser(
    <div
      className="[--transcript-room:380px]"
      data-transcript
      style={{ padding: 16, width: 380 }}
    >
      <MarkdownTable stack="options">
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr data-picked={index === 0 || undefined} key={row[0]}>
              {row.map((cell, column) => (
                <td data-label={head[column]} key={cell}>
                  <span>{cell}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </MarkdownTable>
    </div>,
  );

  const frame = document.querySelector<HTMLElement>(".markdown-table-frame");
  const records = [...document.querySelectorAll<HTMLElement>("tbody tr")];
  if (!frame || records.length !== rows.length) {
    throw new Error("the options table did not render");
  }
  return { frame, records };
}

test("a narrow options table keeps its pick's words on the other records' edge", async () => {
  const { frame, records } = await renderNarrowOptions();
  const left = (element: Element) =>
    Math.round(element.getBoundingClientRect().left);

  // Each cell starts with its label (or, in the first, the title), so a
  // cell's edge is where its words start.
  const starts = records.map((record) =>
    [...record.querySelectorAll("td")].map(left),
  );
  expect(new Set(starts.flat()).size).toBe(1);

  const values = records.map((record) =>
    [...record.querySelectorAll("td:not(:first-child) > span")].map(left),
  );
  expect(new Set(values.flat()).size).toBe(1);

  // The tint reaches past the words on both sides instead.
  const [pick, other] = records.map((record) => record.getBoundingClientRect());
  expect(pick?.left).toBeLessThan(other?.left ?? 0);
  expect(pick?.right).toBeGreaterThan(other?.right ?? 0);
  expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth);
});
