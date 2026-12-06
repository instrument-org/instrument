import { rowWidthAtom } from "@/client/atoms/window";
import { useAtomValue } from "jotai";
import { type ComponentProps } from "react";
import { sidebarBounds } from "./group-sidebar";
import { sidebarWidthAtom } from "@/client/atoms/tab-groups";
import { StudioSidebarRail } from "@/client/components/studio-sidebar-rail";

/**
 * The sidebar's rail, as wide as the window's card leaves it room for
 * (`sidebarBounds`), read here so the card's width changing as the side
 * panel slides draws only the rail.
 */
export function SidebarRail(
  props: Omit<ComponentProps<typeof StudioSidebarRail>, "bounds">,
) {
  const rowWidth = useAtomValue(rowWidthAtom);
  const sidebarWidth = useAtomValue(sidebarWidthAtom);
  return (
    <StudioSidebarRail
      bounds={sidebarBounds(
        rowWidth + (props.isOpen && !props.isPeeking ? sidebarWidth : 0),
      )}
      {...props}
    />
  );
}
