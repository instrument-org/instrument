import { LINK_ROW_ICONS } from "@/client/components/window/link-row-icons";
import { type MenuComponents } from "@/client/components/ui/menu-components";
import { type OpenDestination } from "@/client/hooks/use-open-target";
import { type LinkMenuRowId } from "@/shared/link-menu";
import { Fragment, type ReactNode } from "react";

/**
 * The rows of a menu the app draws over a link or a file, from the list the
 * OS's own menu shows elsewhere (`useWindowPlaces`, `useBookmarkRow`), so
 * both read the same.
 */
export function PlaceItems({
  components,
  destinations,
}: {
  components: MenuComponents;
  destinations: OpenDestination[];
}) {
  return <LinkRowItems components={components} destinations={destinations} />;
}

/**
 * Rows of the shared link list drawn as a menu's items, a line above each
 * group after the first, each with its icon (`LINK_ROW_ICONS`). A surface
 * hands what it draws its own way: an icon (`icons`), the keys beside a row
 * (`shortcuts`), a row turned off (`disabled`), or a whole row drawn by it,
 * as Open With's submenu is (`render`).
 */
export function LinkRowItems({
  components: { Item, Separator, Shortcut },
  destinations,
  disabled = {},
  icons = {},
  render = {},
  shortcuts = {},
}: {
  components: MenuComponents;
  destinations: OpenDestination[];
  disabled?: Partial<Record<LinkMenuRowId, boolean>>;
  icons?: Partial<Record<LinkMenuRowId, ReactNode>>;
  render?: Partial<Record<LinkMenuRowId, ReactNode>>;
  shortcuts?: Partial<Record<LinkMenuRowId, null | string | undefined>>;
}) {
  return destinations.map((destination, index) => {
    const Icon = LINK_ROW_ICONS[destination.id];
    const shortcut = shortcuts[destination.id];
    const own = render[destination.id];
    return (
      <Fragment key={destination.id}>
        {destination.startsGroup && index > 0 ? <Separator /> : null}
        {own ?? (
          <Item
            disabled={disabled[destination.id] === true}
            onClick={destination.run}
            {...(destination.id === "trash"
              ? { variant: "destructive" as const }
              : {})}
          >
            {icons[destination.id] ?? <Icon className="size-4" />}
            <span>{destination.label}</span>
            {shortcut ? <Shortcut>{shortcut}</Shortcut> : null}
          </Item>
        )}
      </Fragment>
    );
  });
}
