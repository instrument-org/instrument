import {
  type XlsxCellAddress,
  type XlsxCellEditorOverlayRenderProps,
} from "@extend-ai/react-xlsx";
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";

import { rangeReference, takesReferenceAt } from "./xlsx-formulas";

type PointedAt = NonNullable<
  ReturnType<XlsxCellEditorOverlayRenderProps["cellAtPoint"]>
>;

/** A reference a click wrote in the open cell, which the next click there or a drag writes over. */
interface Written {
  anchor: PointedAt;
  /** Where it ends in `text`, and the caret with it. */
  end: number;
  start: number;
  /** All the open cell said once it was written: any typing since makes it the person's own. */
  text: string;
}

/**
 * While a formula is typed in the open cell and has a place for a reference
 * where the caret is, a click on the sheet writes the cell it is on there, a
 * drag the range, and a click on a header the whole column or row. Shift
 * extends the last one written. Any other click closes the cell, as the
 * library has it.
 */
export function useFormulaClicks({
  cell,
  grid,
  isText,
}: {
  cell: XlsxCellEditorOverlayRenderProps;
  grid: HTMLDivElement | null;
  /** Whether the cell keeps what is typed as text, a formula included. */
  isText: () => boolean;
}) {
  const writtenRef = useRef<null | Written>(null);
  /** The pointer drawing a range out, until it is let go. */
  const draggingRef = useRef<null | number>(null);
  /** The last press wrote a reference, so the click it ends in is not the grid's. */
  const isTakenRef = useRef(false);

  const write = (
    { start, end }: { end: number; start: number },
    anchor: PointedAt,
    to: XlsxCellAddress,
  ) => {
    const input = cell.editorElement.querySelector("textarea");
    const text = cell.getValue();
    if (!input || text === null) {
      return;
    }
    const reference = rangeReference(anchor, to, anchor.header);
    const next = text.slice(0, start) + reference + text.slice(end);
    // The caret can only be placed in the text once the box shows it.
    flushSync(() => cell.setValue(next));
    const caret = start + reference.length;
    input.setSelectionRange(caret, caret);
    writtenRef.current = { anchor, end: caret, start, text: next };
  };

  const onPointerDown = useEffectEvent((event: PointerEvent) => {
    isTakenRef.current = false;
    const { button, clientX, clientY, ctrlKey, pointerId, shiftKey } = event;
    const input = cell.editorElement.querySelector("textarea");
    const text = cell.getValue();
    if (
      button !== 0 ||
      // A right click on a Mac.
      ctrlKey ||
      !input ||
      text === null ||
      // The cells and headers are canvases; a chart or a scroll bar is not.
      !(event.target instanceof HTMLCanvasElement) ||
      !grid?.contains(event.target) ||
      isText()
    ) {
      return;
    }
    const written = writtenRef.current;
    const isLast =
      written?.text === text &&
      input.selectionStart === written.end &&
      input.selectionEnd === written.end;
    const place = isLast
      ? written
      : { end: input.selectionEnd, start: input.selectionStart };
    const at = cell.cellAtPoint(clientX, clientY);
    if (!at || (!isLast && !takesReferenceAt(text, place))) {
      return;
    }
    // Nothing else hears it: the library closes the cell on any press outside it.
    event.preventDefault();
    event.stopImmediatePropagation();
    isTakenRef.current = true;
    draggingRef.current = pointerId;
    write(place, isLast && shiftKey ? written.anchor : at, at);
  });

  const onPointerMove = useEffectEvent((event: PointerEvent) => {
    const written = writtenRef.current;
    if (event.pointerId !== draggingRef.current || !written) {
      return;
    }
    const at = cell.cellAtPoint(event.clientX, event.clientY);
    if (at) {
      write(written, written.anchor, at);
    }
  });

  useEffect(() => {
    const down = (event: PointerEvent) => {
      onPointerDown(event);
    };
    const move = (event: PointerEvent) => {
      onPointerMove(event);
    };
    const letGo = () => {
      draggingRef.current = null;
    };
    const swallow = (event: Event) => {
      if (isTakenRef.current) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    // On the window, ahead of the library's own on the document.
    const ending = new AbortController();
    const early = { capture: true, signal: ending.signal };
    window.addEventListener("pointerdown", down, early);
    window.addEventListener("pointermove", move, early);
    window.addEventListener("pointerup", letGo, early);
    window.addEventListener("pointercancel", letGo, early);
    for (const type of ["mousedown", "click", "dblclick"]) {
      window.addEventListener(type, swallow, early);
    }
    return () => {
      ending.abort();
    };
  }, []);
}
