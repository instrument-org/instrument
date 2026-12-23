import { act, render } from "@testing-library/react";
import { type ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { DrawnRow, useDrawnRows } from "./drawn-row";
import { gapBetween, type RowKind, rowGaps } from "./row-gaps";

const edges = (kind: RowKind) => ({ bottom: kind, top: kind });

function Rows({ rows }: { rows: [RowKind, ReactNode][] }) {
  const { drawn, onDraws } = useDrawnRows();
  const { gaps } = rowGaps(
    rows.map(([kind], index) => ({
      edges: drawn.get(index.toString()) ?? edges(kind),
      expected: edges(kind),
    })),
    gapBetween,
  );
  return rows.map(([kind, children], index) => (
    <DrawnRow
      expected={edges(kind)}
      gap={gaps[index] ?? 0}
      id={index.toString()}
      key={index}
      mayBeBox
      onDraws={onDraws}
    >
      {children}
    </DrawnRow>
  ));
}

const gapsIn = (container: HTMLElement) =>
  [...container.children].map((row) =>
    row instanceof HTMLElement && row.childElementCount > 0
      ? row.style.marginTop
      : undefined,
  );

describe("DrawnRow", () => {
  it("leaves the rows around one that draws nothing as far apart as without it", () => {
    const { container } = render(
      <Rows
        rows={[
          ["words", <p key="a" />],
          ["box", null],
          ["line", <p key="b" />],
        ]}
      />,
    );
    expect(gapsIn(container)).toEqual(["0px", undefined, "14px"]);
  });

  it("closes up as a row empties by itself, and opens as it fills", async () => {
    const { container } = render(
      <Rows
        rows={[
          ["words", <p key="a" />],
          ["box", <div className="chat-box" key="b" />],
          ["line", <p key="c" />],
        ]}
      />,
    );
    expect(gapsIn(container)).toEqual(["0px", "18px", "18px"]);

    const row = container.children[1];
    const card = row?.firstElementChild;
    if (!row || !card) {
      throw new Error("The box was not drawn.");
    }
    await act(async () => {
      card.remove();
      await Promise.resolve();
    });
    expect(gapsIn(container)).toEqual(["0px", undefined, "14px"]);

    await act(async () => {
      row.append(card);
      await Promise.resolve();
    });
    expect(gapsIn(container)).toEqual(["0px", "18px", "18px"]);
  });

  it("is a box where one is what it draws, whatever was expected", () => {
    const { container } = render(
      <Rows
        rows={[
          ["box", <div className="chat-box" key="a" />],
          [
            "line",
            <div key="b">
              <div className="chat-box" />
            </div>,
          ],
        ]}
      />,
    );
    expect(gapsIn(container)).toEqual(["0px", "8px"]);
  });
});
