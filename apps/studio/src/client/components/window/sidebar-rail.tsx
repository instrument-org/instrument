import { rowWidthAtom, sidebarLayoutWidthAtom } from "@/client/atoms/window";
import { useAtomValue } from "jotai";
import { type ComponentProps } from "react";
import { sidebarBounds } from "./group-sidebar";
import { StudioSidebarRail } from "@/client/components/studio-sidebar-rail";

/**
 * The sidebar's rail, as wide as the window's card leaves it room for
 * (`sidebarBounds`), read here so the card's width changing as the side
 * panel slides draws only the rail. The width the two share is the card's
 * and the sidebar's as measured together, since a sidebar held under its
 * stored width by these bounds is narrower than that width says.
 */
export function SidebarRail(
  props: Omit<ComponentProps<typeof StudioSidebarRail>, "bounds">,
) {
  const rowWidth = useAtomValue(rowWidthAtom);
  const sidebarLayoutWidth = useAtomValue(sidebarLayoutWidthAtom);
  return (
    <StudioSidebarRail
      bounds={sidebarBounds(rowWidth + sidebarLayoutWidth)}
      {...props}
    />
  );
}
