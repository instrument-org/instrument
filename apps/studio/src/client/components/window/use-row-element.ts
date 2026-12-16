import { writeKept } from "@/client/lib/kept-state";
import { CARD_INSETS_KEY } from "@/shared/kept-state";
import { rowWidthAtom, sidebarRoomAtom } from "@/client/atoms/window";
import { useSetAtom } from "jotai";
import { useEffect, useState } from "react";

export function useRowElement() {
  // The card the tabs are drawn in, measured in layout px (`rowWidthAtom`).
  const [rowElement, setRowElement] = useState<HTMLDivElement | null>(null);
  const setRowWidth = useSetAtom(rowWidthAtom);
  const setSidebarRoom = useSetAtom(sidebarRoomAtom);
  useEffect(() => {
    if (!rowElement) {
      return;
    }
    // Where the card stands, kept for the next launch to draw the window in
    // its shape before this page loads (`launch-page.ts`).
    let written = "";
    const measure = () => {
      setRowWidth(rowElement.offsetWidth);
      // The card's column starts where the sidebar's room ends.
      setSidebarRoom(rowElement.parentElement?.offsetLeft ?? 0);
      const box = rowElement.getBoundingClientRect();
      const kept = {
        left: Math.round(box.left),
        right: Math.max(0, Math.round(window.innerWidth - box.right)),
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
  }, [rowElement, setRowWidth, setSidebarRoom]);
  return { rowElement, setRowElement };
}
