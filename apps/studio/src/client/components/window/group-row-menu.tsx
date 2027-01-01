import { DuplicateIcon } from "@/client/components/icons/duplicate-icon";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { MenuScrollArea } from "@/client/components/ui/menu-scroll-area";
import { ArrowLineDownIcon } from "@phosphor-icons/react/ArrowLineDown";
import { ArrowLineUpIcon } from "@phosphor-icons/react/ArrowLineUp";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { MinusCircleIcon } from "@phosphor-icons/react/MinusCircle";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon } from "@phosphor-icons/react/PushPinSlash";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { XIcon } from "@phosphor-icons/react/X";
import { XSquareIcon } from "@phosphor-icons/react/XSquare";
import { SpeakerMuteIcon } from "@/client/components/icons/two-state-icons";
import { contextMenuComponents } from "@/client/components/ui/menu-components";
import { rpcClient } from "@/client/rpc/client";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef } from "react";
import { soundOf, usePageMedia, useSetPagesMuted } from "./page-media-mark";
import { MoveToWindowItems } from "./tab-menu-items";
import { type Project } from "./chats";
import { ProjectMark } from "./project-mark";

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
  /**
   * Moves the group to the top of a project's well, as letting it go on the
   * well's head does, which files no chat: offered for the wells the sidebar
   * shows, but the one it is in.
   */
  moveToProject: { onPick: (project: string) => void; projects: Project[] };
  /** Moves the group to a window of its own; none for the window's only group, which is in one already. */
  onMoveToNewWindow: (() => void) | undefined;
  /** Moves the group to another open window, by its id, where it is listed and comes up. */
  onMoveToWindow: (windowId: string) => void;
  /** Takes a group in a well out of it, to the top of the rows under New; none for a group in no well. */
  onRemoveFromProject: (() => void) | undefined;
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
 * A tab group row's menu. First what acts on the tab the row is named for
 * (`lead`), since the row reads as that chat or page; then what acts on the
 * group as a whole: moving it to another window, Duplicate Tab Group and
 * muting its pages while any makes sound; moving it
 * into a well the sidebar shows or out of its own, as dragging it there
 * does; pinning and naming it, or for a group of a project, pinning the
 * project to the sidebar; and closing the group, or the groups around it in
 * its own list, as a tab's menu closes tabs. Not modal, as the chat row's is
 * not, so the click that puts it away lands on what it was meant for.
 */
export function GroupRowMenu({
  children,
  closeChord,
  lead,
  menu,
  naming,
  pages = [],
}: {
  children: ReactNode;
  /** Close Tab Group's chord, given only for the group on screen, which it closes. */
  closeChord?: ShortcutAccelerator | undefined;
  /**
   * The items of the tab the row is named for, drawn only while the menu is
   * open; `keepFocus` before one opens a field in the row, so the focus the
   * closing menu hands back does not blur it shut.
   */
  lead?: ((keepFocus: () => void) => ReactNode) | undefined;
  menu: GroupRowMenuActions;
  /** Naming the group in its row: whether it has a name, and opening the field; none for a row that shows no name. */
  naming?: { hasName: boolean; start: () => void } | undefined;
  /** The pages of the group's tabs, which Mute Tab Group mutes. */
  pages?: readonly BrowserTargetId[];
}) {
  // The menu hands focus back to the row as it closes, which would land
  // after a field opened from it took the focus and blur the field shut.
  const isStartingField = useRef(false);
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          if (isStartingField.current) {
            isStartingField.current = false;
            event.preventDefault();
          }
        }}
      >
        {lead && (
          <LeadItems
            keepFocus={() => {
              isStartingField.current = true;
            }}
            render={lead}
          />
        )}
        <WindowItems menu={menu} />
        <ContextMenuItem onSelect={menu.onDuplicate}>
          <DuplicateIcon className="size-4" />
          Duplicate Tab Group
        </ContextMenuItem>
        <SoundItem pages={pages} />
        <ContextMenuSeparator />
        {menu.moveToProject.projects.length > 0 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <CardsThreeIcon className="size-4" />
              Move to Project
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="flex w-56 flex-col p-0">
              <MenuScrollArea className="max-h-80 p-1">
                {menu.moveToProject.projects.map((project) => (
                  <ContextMenuItem
                    key={project.id}
                    onSelect={() => {
                      menu.moveToProject.onPick(project.id);
                    }}
                  >
                    <ProjectMark project={project} />
                    <span className="truncate">{project.name}</span>
                  </ContextMenuItem>
                ))}
              </MenuScrollArea>
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        {menu.onRemoveFromProject && (
          <ContextMenuItem onSelect={menu.onRemoveFromProject}>
            <MinusCircleIcon className="size-4" />
            Remove from Project
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={menu.onTogglePin}>
          {(menu.projectPin?.isPinned ?? menu.isPinned) ? (
            <PushPinSlashIcon className="size-4" />
          ) : (
            <PushPinIcon className="size-4" />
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
              isStartingField.current = true;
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

/** The group to another window, which reads the open ones only while the menu is up. */
function WindowItems({ menu }: { menu: GroupRowMenuActions }) {
  const others = useQuery(
    rpcClient.window.live.others.experimental_liveOptions(),
  ).data;
  return (
    <MoveToWindowItems
      components={contextMenuComponents}
      moveToWindow={
        others && others.length > 0
          ? { onMove: menu.onMoveToWindow, windows: others }
          : undefined
      }
      onMoveToNewWindow={menu.onMoveToNewWindow}
    />
  );
}

/** What the speaker on the group's row does; nothing while none of its pages makes sound. */
function SoundItem({ pages }: { pages: readonly BrowserTargetId[] }) {
  const sound = soundOf(usePageMedia(), pages);
  const setMuted = useSetPagesMuted();
  return sound ? (
    <ContextMenuItem
      onSelect={() => {
        setMuted(sound.targetIds, sound.mutes);
      }}
    >
      <SpeakerMuteIcon className="size-4" isMuted={!sound.mutes} />
      {sound.mutes ? "Mute Tab Group" : "Unmute Tab Group"}
    </ContextMenuItem>
  ) : null;
}

/** The lead's items, drawn apart so the menu's focus ref is only written from their events. */
function LeadItems({
  keepFocus,
  render,
}: {
  keepFocus: () => void;
  render: (keepFocus: () => void) => ReactNode;
}) {
  return render(keepFocus);
}
