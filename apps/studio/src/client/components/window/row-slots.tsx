import { useState } from "react";

/**
 * The places in a tab's location row that whatever is up draws into: beside
 * the arrows (a page's reload); the end of the field (a page's zoom,
 * "Updated"); after the star (Files' ⋯, a file's ⋮); and the tail (a web
 * page's controls, Files' view, sort and search). Null until the row is up.
 */
interface RowSlots {
  field: HTMLElement | null;
  menu: HTMLElement | null;
  reload: HTMLElement | null;
  tail: HTMLElement | null;
}

/**
 * One row's slots, and the props that draw them in a `TabLocationRow`.
 * Every row draws all four, each hidden while nothing is in it, so a row
 * reads the same whatever is up and what is up decides which it fills.
 */
export function useRowSlots() {
  const [field, setField] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const [reload, setReload] = useState<HTMLDivElement | null>(null);
  const [tail, setTail] = useState<HTMLDivElement | null>(null);
  return {
    rowProps: {
      // No box of its own, so a page's load line inside it is drawn against
      // the field. It takes the field's rounding, so what draws to the
      // field's edges in it (the load line) is cut by the field's corners.
      fieldEnd: <div className="contents rounded-[inherit]" ref={setField} />,
      placeMenu: (
        <div
          className="flex shrink-0 items-center empty:hidden"
          ref={setMenu}
        />
      ),
      reload: (
        <div
          className="flex shrink-0 items-center empty:hidden"
          ref={setReload}
        />
      ),
      trailing: (
        <div
          className="flex shrink-0 items-center gap-1.5 empty:hidden"
          ref={setTail}
        />
      ),
    },
    slots: { field, menu, reload, tail } satisfies RowSlots,
  };
}
