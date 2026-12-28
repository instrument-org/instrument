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
import { type CSSProperties, useRef, useState } from "react";

/** A label as it reads: its access key's `&` dropped, `&&` kept as one. */
const bareLabel = (label: string) => label.replaceAll(/&(.)/g, "$1");

/**
 * The window's menu as a bar of its own across the top, where Windows and
 * Linux show no menu bar for a window without the system's frame.
 */
export function AppMenuBar() {
  const menus = useWindowMenus();
  const [open, setOpen] = useAtom(menuBarOpenAtom);
  const [first] = menus;
  return (
    <WindowMenus
      className="absolute top-1 z-30 [-webkit-app-region:no-drag]"
      menus={menus}
      onOpenChange={setOpen}
      open={open === MENU_BAR_FIRST && first ? String(first.id) : open}
      style={{
        left: "calc(env(titlebar-area-x, 0px) + 6px)",
      }}
    />
  );
}

/**
 * The Help menu alone, for setup, which covers the window's bar off the Mac:
 * the way to Skip Setup there.
 */
export function HelpMenu() {
  const menus = useWindowMenus();
  const [open, setOpen] = useState("");
  return (
    <WindowMenus
      align="end"
      menus={menus.filter((menu) => bareLabel(menu.label) === "Help")}
      onOpenChange={setOpen}
      open={open}
    />
  );
}

/** The menus main built for the window, as they change. */
function useWindowMenus() {
  const { data = [] } = useQuery(
    rpcClient.window.live.menuBar.experimental_liveOptions(),
  );
  return data.filter((menu) => menu.type !== "separator");
}

/**
 * Menus drawn as main built them, and a pick run there by its id. The pick
 * waits for the keyboard to be back where it was when the menu opened, so
 * Copy and Paste act on the field or page they would from the system's.
 */
function WindowMenus({
  align,
  className,
  menus,
  onOpenChange,
  open,
  style,
}: {
  align?: "end" | "start";
  className?: string;
  menus: ReturnType<typeof useWindowMenus>;
  onOpenChange: (open: string) => void;
  /** The open menu's id, or empty for none. */
  open: string;
  style?: CSSProperties;
}) {
  const picked = useRef<number | undefined>(undefined);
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
      className={className}
      onValueChange={onOpenChange}
      style={style}
      value={open}
    >
      {menus.map((menu) => (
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
            align={align}
            onCloseAutoFocus={() => {
              runPicked();
            }}
          >
            <Rows onPick={pick} rows={menu.submenu ?? []} />
          </MenubarContent>
        </MenubarMenu>
      ))}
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
