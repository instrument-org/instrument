import { MENU_BAR_FIRST, menuBarOpenAtom } from "@/client/atoms/menu-bar";
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from "@/client/components/ui/menubar";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { afterNextPaint } from "@/client/lib/tab-view-state";
import { rpcClient } from "@/client/rpc/client";
import { type MenuBarRow } from "@/shared/menu-bar";
import { safe } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useRef } from "react";

/** A label as it reads: its access key's `&` dropped, `&&` kept as one. */
const bareLabel = (label: string) => label.replaceAll(/&(.)/g, "$1");

/**
 * The window's menu as a bar of its own across the top, where Windows and
 * Linux show no menu bar for a window without the system's frame: the rows
 * main built, drawn as it built them, and a pick run there by its id. The
 * pick waits for the keyboard to be back where it was when the menu opened,
 * so Copy and Paste act on the field or page they would from the system's.
 */
export function AppMenuBar() {
  const { data: menus = [] } = useQuery(
    rpcClient.window.live.menuBar.experimental_liveOptions(),
  );
  const [open, setOpen] = useAtom(menuBarOpenAtom);
  const picked = useRef<number | undefined>(undefined);
  const [first] = menus;
  const value =
    open === MENU_BAR_FIRST && first && first.type !== "separator"
      ? String(first.id)
      : open;
  const pick = (id: number) => {
    picked.current = id;
  };
  const runPicked = () => {
    const id = picked.current;
    picked.current = undefined;
    if (id !== undefined) {
      // Once the keyboard is back, which a page reaches on a frame after.
      void afterNextPaint().then(() =>
        safe(rpcClient.window.pressMenuBar.call({ id })),
      );
    }
  };
  return (
    <Menubar
      className="absolute top-1 z-30 [-webkit-app-region:no-drag]"
      onValueChange={setOpen}
      style={{
        left: "calc(env(titlebar-area-x, 0px) / var(--app-zoom, 1) + 6px)",
      }}
      value={value}
    >
      {menus.map((menu) =>
        menu.type === "separator" ? null : (
          <MenubarMenu key={menu.id} value={String(menu.id)}>
            <MenubarTrigger
              // The keyboard stays where it is, so the menu hands it back
              // there and a pick acts on it.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
            >
              {bareLabel(menu.label)}
            </MenubarTrigger>
            <MenubarContent
              onCloseAutoFocus={() => {
                runPicked();
              }}
            >
              <Rows onPick={pick} rows={menu.submenu ?? []} />
            </MenubarContent>
          </MenubarMenu>
        ),
      )}
    </Menubar>
  );
}

function Rows({
  onPick,
  rows,
}: {
  onPick: (id: number) => void;
  rows: MenuBarRow[];
}) {
  return rows.map((row, index) => {
    if (row.type === "separator") {
      return <MenubarSeparator key={`separator-${index}`} />;
    }
    const label = bareLabel(row.label);
    const shortcut = row.accelerator ? (
      <MenubarShortcut>
        {formatAcceleratorText(row.accelerator)}
      </MenubarShortcut>
    ) : null;
    if (row.submenu) {
      return (
        <MenubarSub key={row.id}>
          <MenubarSubTrigger disabled={!row.enabled}>{label}</MenubarSubTrigger>
          <MenubarSubContent>
            <Rows onPick={onPick} rows={row.submenu} />
          </MenubarSubContent>
        </MenubarSub>
      );
    }
    if (row.type === "checkbox" || row.type === "radio") {
      return (
        <MenubarCheckboxItem
          checked={row.checked ?? false}
          disabled={!row.enabled}
          key={row.id}
          onSelect={() => {
            onPick(row.id);
          }}
        >
          {label}
          {shortcut}
        </MenubarCheckboxItem>
      );
    }
    return (
      <MenubarItem
        disabled={!row.enabled}
        key={row.id}
        onSelect={() => {
          onPick(row.id);
        }}
      >
        {label}
        {shortcut}
      </MenubarItem>
    );
  });
}
