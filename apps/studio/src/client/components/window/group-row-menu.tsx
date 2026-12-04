import { DuplicateIcon } from "@/client/components/icons/duplicate-icon";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { ArrowLineDownIcon } from "@phosphor-icons/react/ArrowLineDown";
import { ArrowLineUpIcon } from "@phosphor-icons/react/ArrowLineUp";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon } from "@phosphor-icons/react/PushPinSlash";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { XIcon } from "@phosphor-icons/react/X";
import { XSquareIcon } from "@phosphor-icons/react/XSquare";
import { type ReactNode, useRef } from "react";

/** What a row's menu does, which the sidebar answers for every row. */
export interface GroupRowMenuActions {
  /** Whether the group is pinned above the line, by its own pin. */
  isPinned: boolean;
  onClose: () => void;
  /**
   * Closes the groups listed above this one, below it, or every other, as a
   * tab's menu closes the tabs around it, within the list the row sits in
   * (`groupsAround`); none where there is nothing to close.
   */
  onCloseAbove: (() => void) | undefined;
  onCloseBelow: (() => void) | undefined;
  onCloseOthers: (() => void) | undefined;
  /** A copy of the group just below it, with its tabs, up in the window. */
  onDuplicate: () => void;
  onNewWindow: () => void;
  /** Pins the group, or takes its pin off; for a group of a project (`projectPin`), the project. */
  onTogglePin: () => void;
  /**
   * For a group that belongs to a project (`groupPinOf`), whether the
   * project is pinned to the sidebar, whose pin the menu offers in place of
   * the group's.
   */
  projectPin?: { isPinned: boolean } | undefined;
  /** Gives the group a name, or takes its name off where none is given. */
  onName: (name: string | undefined) => void;
}

/**
 * A tab group row's menu, which acts on the group as a whole whatever its
 * tabs show: Open in New Window and Duplicate Tab Group; pinning and naming
 * it, or for a group of a project, pinning the project to the sidebar; and
 * closing the group, or the groups around it in its own list, as a tab's
 * menu closes tabs. What acts on one chat in the group is in that
 * chat's tab menu. Not modal, as the chat row's is not, so the click that
 * puts it away lands on what it was meant for.
 */
export function GroupRowMenu({
  children,
  closeChord,
  menu,
  naming,
}: {
  children: ReactNode;
  /** Close Tab Group's chord, given only for the group on screen, which it closes. */
  closeChord?: ShortcutAccelerator | undefined;
  menu: GroupRowMenuActions;
  /** Naming the group in its row: whether it has a name, and opening the field; none for a row that shows no name. */
  naming?: { hasName: boolean; start: () => void } | undefined;
}) {
  // The menu hands focus back to the row as it closes, which would land
  // after the field took it and blur the field shut.
  const isStartingName = useRef(false);
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          if (isStartingName.current) {
            isStartingName.current = false;
            event.preventDefault();
          }
        }}
      >
        <ContextMenuItem onSelect={menu.onNewWindow}>
          <AppWindowIcon className="size-4" />
          Open in New Window
        </ContextMenuItem>
        <ContextMenuItem onSelect={menu.onDuplicate}>
          <DuplicateIcon className="size-4" />
          Duplicate Tab Group
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={menu.onTogglePin}>
          {(menu.projectPin?.isPinned ?? menu.isPinned) ? (
            <PushPinSlashIcon className="size-3.5" />
          ) : (
            <PushPinIcon className="size-3.5" />
          )}
          {menu.projectPin
            ? menu.projectPin.isPinned
              ? "Unpin Project from Sidebar"
              : "Pin Project to Sidebar"
            : menu.isPinned
              ? "Unpin Tab Group"
              : "Pin Tab Group"}
        </ContextMenuItem>
        {naming && (
          <ContextMenuItem
            onSelect={() => {
              isStartingName.current = true;
              naming.start();
            }}
          >
            <PencilSimpleIcon className="size-4" />
            {naming.hasName ? "Rename Tab Group" : "Name Tab Group"}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={menu.onClose}>
          <XIcon className="size-4" />
          Close Tab Group
          {closeChord && (
            <ContextMenuShortcut>
              {formatAcceleratorText(closeChord)}
            </ContextMenuShortcut>
          )}
        </ContextMenuItem>
        {menu.onCloseOthers && (
          <ContextMenuItem onSelect={menu.onCloseOthers}>
            <XSquareIcon className="size-4" />
            Close Other Tab Groups
          </ContextMenuItem>
        )}
        {menu.onCloseAbove && (
          <ContextMenuItem onSelect={menu.onCloseAbove}>
            <ArrowLineUpIcon className="size-4" />
            Close Tab Groups Above
          </ContextMenuItem>
        )}
        {menu.onCloseBelow && (
          <ContextMenuItem onSelect={menu.onCloseBelow}>
            <ArrowLineDownIcon className="size-4" />
            Close Tab Groups Below
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
