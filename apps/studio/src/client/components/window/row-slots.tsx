import { type ReactNode, useState } from "react";

/**
 * The places in a tab's location row that whatever is up draws into: the
 * head, ahead of the arrows (a folder's sidebar toggle); beside the arrows
 * (a page's reload); the end of the field (a page's zoom, "Updated"); after
 * the star (Files' ⋯); and the tail (a web page's controls, a file's). Null
 * until the row is up.
 */
interface RowSlots {
  field: HTMLElement | null;
  lead: HTMLElement | null;
  menu: HTMLElement | null;
  reload: HTMLElement | null;
  tail: HTMLElement | null;
}

/**
 * One row's slots, and the props that draw them in a `TabLocationRow`.
 * Every row draws all five, each hidden while nothing is in it, so a row
 * reads the same whatever is up and what is up decides which it fills.
 */
export function useRowSlots() {
  const [field, setField] = useState<HTMLDivElement | null>(null);
  const [lead, setLead] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const [reload, setReload] = useState<HTMLDivElement | null>(null);
  const [tail, setTail] = useState<HTMLDivElement | null>(null);
  return {
    rowProps: {
      // No box of its own, so a page's load line inside it is drawn against
      // the field. It takes the field's rounding, so what draws to the
      // field's edges in it (the load line) is cut by the field's corners.
      fieldEnd: <div className="contents rounded-[inherit]" ref={setField} />,
      // Taking the row's room where what is drawn into it asks for it (the
      // folder's controls, at the row's right edge).
      leading: (
        <div
          className="peer flex shrink-0 items-center empty:hidden has-[>[data-fills-row]]:min-w-0 has-[>[data-fills-row]]:flex-1"
          ref={setLead}
        />
      ),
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
    slots: { field, lead, menu, reload, tail } satisfies RowSlots,
  };
}

/**
 * The view's own row, under the bookmarks bar: the folder's controls at its
 * left (`lead`, the row's lead slot) and a file's versions at its right
 * (`end`). Away while nothing is in either.
 *
 * A `tabrow` container like the address row, so what is drawn into it (the
 * folder's views) folds against the width this row has.
 */
export function ScreenToolsRow({
  end,
  lead,
}: {
  end?: ReactNode;
  lead?: ReactNode;
}) {
  return (
    <div className="@container/tabrow hidden h-11 shrink-0 items-center gap-1.5 border-b border-border bg-background px-1.5 has-[>:not(:empty)]:flex">
      {lead}
      {/* Away while the lead takes the row, so the folder's controls reach its right edge. */}
      <div className="flex-1 peer-has-[>[data-fills-row]]:hidden" />
      {end}
    </div>
  );
}
