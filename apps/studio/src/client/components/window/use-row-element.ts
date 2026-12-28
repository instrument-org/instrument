import { pageZoom } from "@/client/lib/page-zoom";
import { writeKept } from "@/client/lib/kept-state";
import { CARD_INSETS_KEY } from "@/shared/kept-state";
import {
  rowWidthAtom,
  sidebarLayoutWidthAtom,
  sidePanelLayoutWidthAtom,
} from "@/client/atoms/window";
import { useSetAtom } from "jotai";
import { useEffect, useState } from "react";

export function useRowElement() {
  // The card the tabs are drawn in, measured in layout px (`rowWidthAtom`).
  const [rowElement, setRowElement] = useState<HTMLDivElement | null>(null);
  const setRowWidth = useSetAtom(rowWidthAtom);
  const setSidebarLayoutWidth = useSetAtom(sidebarLayoutWidthAtom);
  const setSidePanelLayoutWidth = useSetAtom(sidePanelLayoutWidthAtom);
  useEffect(() => {
    if (!rowElement) {
      return;
    }
    // Where the card stands, kept for the next launch to draw the window in
    // its shape before this page loads (`launch-page.ts`).
    let written = "";
    const measure = () => {
      setRowWidth(rowElement.offsetWidth);
      // The card's column starts where the sidebar ends and ends where the
      // side panel starts.
      const column = rowElement.parentElement;
      const frame = column?.parentElement;
      const left = column && frame ? column.offsetLeft - frame.offsetLeft : 0;
      setSidebarLayoutWidth(left);
      setSidePanelLayoutWidth(
        column && frame ? frame.offsetWidth - left - column.offsetWidth : 0,
      );
      const box = rowElement.getBoundingClientRect();
      const zoom = pageZoom();
      const kept = {
        left: Math.round(box.left * zoom),
        right: Math.max(0, Math.round((window.innerWidth - box.right) * zoom)),
      };
      if (JSON.stringify(kept) !== written) {
        written = JSON.stringify(kept);
        writeKept("window", CARD_INSETS_KEY, kept);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(rowElement);
    return () => {
      observer.disconnect();
    };
  }, [rowElement, setRowWidth, setSidebarLayoutWidth, setSidePanelLayoutWidth]);
  return { rowElement, setRowElement };
}
