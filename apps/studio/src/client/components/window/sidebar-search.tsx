import { SoftKey } from "@/client/components/soft-key";
import { commandMenuOpenAtom } from "@/client/atoms/command-menu";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { useSetAtom } from "jotai";
import { useRef } from "react";

/** How far a press moves, in CSS px, before it is a drag of the window and no longer a click. */
const DRAG_THRESHOLD = 4;

/**
 * The search field in the sidebar's top row, beside the window's corner: a
 * field to look at, with the command menu's key at its end, which opens the
 * command menu when pressed. The menu's own field is the one typed into.
 * It takes the room the row's pills leave it, dropping the key and then the
 * word as it narrows, down to its magnifier. On a Mac a press that moves
 * moves the window instead, as the row around it does.
 */
export function SidebarSearch() {
  const setMenuOpen = useSetAtom(commandMenuOpenAtom);
  // Where the press started, until it moves far enough to drag the window;
  // `dragged` then keeps the click it ends in from opening the menu.
  const pressRef = useRef<{ dragged: boolean; x: number; y: number } | null>(
    null,
  );
  return (
    <button
      className={cn(
        "@container relative flex-1 cursor-default rounded-lg border border-transparent bg-foreground/4 text-[13px] text-muted-foreground outline-hidden hover:bg-foreground/6 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40",
        // Off the Mac the row is the 32px band the system's window buttons
        // stand in, so search is shorter to clear its top edge.
        isMacOS() ? "h-7 min-w-7" : "h-6 min-w-6",
      )}
      onClick={() => {
        const dragged = pressRef.current?.dragged ?? false;
        pressRef.current = null;
        if (!dragged) {
          setMenuOpen(true);
        }
      }}
      onPointerDown={(event) => {
        pressRef.current =
          isMacOS() && event.button === 0
            ? { dragged: false, x: event.clientX, y: event.clientY }
            : null;
      }}
      onPointerMove={(event) => {
        const press = pressRef.current;
        if (
          !press ||
          press.dragged ||
          (event.buttons & 1) === 0 ||
          Math.hypot(event.clientX - press.x, event.clientY - press.y) <
            DRAG_THRESHOLD
        ) {
          return;
        }
        press.dragged = true;
        void safe(rpcClient.utils.startWindowDrag.call());
      }}
      type="button"
    >
      {/* The button is the container, so what folds sits inside it. */}
      <span className="flex h-full items-center gap-2 @[5.5rem]:pr-2 @[5.5rem]:pl-8">
        <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-1/2 size-3.5 -translate-1/2 @[5.5rem]:left-3 @[5.5rem]:translate-x-0" />
        <span className="sr-only min-w-0 flex-1 text-left @[5.5rem]:not-sr-only">
          <span className="block truncate">Search</span>
        </span>
        <span className="hidden @[8rem]:contents">
          <SoftKey>
            {formatAcceleratorText(WINDOW_SHORTCUTS.commandMenu.accelerator)}
          </SoftKey>
        </span>
      </span>
    </button>
  );
}
