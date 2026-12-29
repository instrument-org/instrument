import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { MenuScrollArea } from "@/client/components/ui/menu-scroll-area";
import { featuresAtom } from "@/client/atoms/features";
import { hasRunLeft } from "@/client/lib/schedule-times";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { chatAddressOf } from "@instrument-org/shared";
import { GitBranchIcon } from "@phosphor-icons/react/GitBranch";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import {
  dropdownMenuComponents,
  type MenuComponents,
} from "@/client/components/ui/menu-components";
import { ChatCopyMenu } from "./chat-copy-menu";
import {
  chatHeadActions,
  chatMenuGroups,
  useChatActions,
  useChatBookmarkChord,
} from "./chat-actions";
import { useScheduleInBox } from "./schedule-in-box";
import { type ChatHeadAsk, listChatHead } from "./chat-head-requests";
import { useDropToFit } from "../../hooks/use-drop-to-fit";
import { ChatCrumb, HEAD_DROPS } from "./chat-crumb";
import {
  CHAT_TITLE_GROUP,
  ChatMenuCaret,
  ChatTitleButton,
  ChatTitleField,
} from "./chat-title";
import { type Chat, type Project } from "./chats";
import { useDeleteChat } from "./delete-chat";
import { useContentDrag } from "./drag/content-drag";
import { useGroupTab } from "./group-tab";
import { type RowAction } from "./row-shell";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { ProjectMark } from "./project-mark";
import { NoProjectMark } from "./project-menu";
import { type ChatRename, useChatRename } from "./use-chat-rename";
import { useTitleArrival } from "./use-title-arrival";
import { PANE_TOP_ROW, usePaneTop } from "./pane-top";

/**
 * The head over a chat's conversation. At the left, the project it is filed
 * under, then its title, which renames the chat, and the caret that opens its
 * menu. At the right, whatever the place it is shown in adds.
 */
export function ChatHeader({
  chat,
  className,
  fallbackTitle = "Chat",
  onArchived,
  onNewProject,
  onOpenProject,
  onSetProject,
  onShowChats,
  projects,
  trailing,
}: {
  chat: Chat | undefined;
  /** Sets the head's height and inset where it shares a line with what is beside it. */
  className?: string;
  /** The title while there is no chat yet: the words just sent, once there are any. */
  fallbackTitle?: string;
  /** After the chat is archived from its menu, so the window can put it away. */
  onArchived?: () => void;
  /** Makes a project, named for what was typed in the picker when anything was, and files the chat under it. */
  onNewProject: (name?: string) => void;
  onSetProject: (project: null | string) => void;
  /** Opens a project's page, by its id. */
  onOpenProject: (project: string) => void;
  /** Shows every chat in the side panel. */
  onShowChats: () => void;
  projects: Project[];
  /** What sits at the head's right. */
  trailing?: ReactNode;
}) {
  const top = usePaneTop();
  const deleteChat = useDeleteChat();
  const head = useRef<HTMLDivElement>(null);
  const bookmarkEditor = useChatBookmarkChord(chat, () => head.current);
  return (
    <>
      {bookmarkEditor}
      <div
        className={cn(
          "group/head @container/head flex h-10 w-full min-w-0 shrink-0 items-center gap-x-2 bg-background pr-1.5",
          top?.lead ? "pl-0" : "pl-4",
          top && PANE_TOP_ROW,
          className,
        )}
        ref={head}
      >
        {top?.lead}
        <div className="flex h-8 min-w-0 flex-1 items-center gap-x-1">
          {chat ? (
            <ChatHeading
              chat={chat}
              menu={{ onArchived }}
              onDelete={() => {
                deleteChat(chat);
              }}
              onNewProject={onNewProject}
              onOpenProject={onOpenProject}
              onSetProject={onSetProject}
              onShowChats={onShowChats}
              titleClassName="text-sm font-medium"
              projects={projects}
            />
          ) : (
            <h2 className="min-w-0 truncate text-sm font-medium">
              {fallbackTitle}
            </h2>
          )}
        </div>
        <div className="window-controls flex h-8 shrink-0 items-center gap-x-1">
          {trailing}
        </div>
        {top?.corner}
      </div>
    </>
  );
}

/**
 * An element's width in layout px. Read through a function so the React
 * Compiler keys `start` on the element alone: written inline, it keys it on
 * `offsetWidth` too, reading it, and laying the window out, on every render.
 */
function layoutWidthOf(element: HTMLElement | null) {
  return element?.offsetWidth;
}

/**
 * The clock before the title while the chat's schedule has a run left,
 * dimmed while it is paused. On its own so reading the clock leaves the
 * head's render pure.
 */
function ScheduleClock({ schedule }: { schedule: Chat["schedule"] }) {
  const isOn = useAtomValue(featuresAtom).scheduled_chats;
  if (!isOn || !hasRunLeft(schedule, Date.now())) {
    return null;
  }
  return (
    <ClockIcon
      className={cn(
        "mr-1 size-4 shrink-0 self-center",
        schedule.paused ? "text-foreground/30" : "text-foreground/65",
      )}
    />
  );
}

/**
 * What a chat is under and its title, as the chat's head draws them: the
 * project opens its page and is changed from the caret after it
 * (`ChatCrumb`), a press on the
 * title puts a field in its place and a drag carries it out as the chat's
 * address, and the caret after it opens the chat's menu.
 */
function ChatHeading({
  chat,
  menu,
  onDelete,
  onNewProject,
  onOpenProject,
  onSetProject,
  onShowChats,
  titleClassName,
  projects,
}: {
  chat: Chat;
  /** What the menu offers beyond what every head's does. */
  menu: Pick<ComponentProps<typeof ChatMenu>, "onArchived">;
  onDelete: () => void;
  /** Makes a project, named for what was typed in the picker when anything was, and files the chat under it. */
  onNewProject: (name?: string) => void;
  onSetProject: (project: null | string) => void;
  /** Opens a project's page, by its id. */
  onOpenProject: (project: string) => void;
  /** Shows every chat in the side panel. */
  onShowChats: () => void;
  /** The type the title is set in, which its rename field takes too. */
  titleClassName: string;
  projects: Project[];
}) {
  const filed = projects.find(
    (entry) => entry.id === chat.project && !entry.retired,
  );
  const chatRename = useChatRename(chat);
  const titleArrival = useTitleArrival(chat);
  const tabId = useGroupTab()?.id;
  // Dragged, the title is the chat's address, held like any link, and a drop
  // in this window moves its tab, as the address field's does; a press let go
  // near where it started is still the click that renames it.
  const titleDrag = useContentDrag(
    { kind: "link", title: chat.title, url: chatAddressOf(chat.id) },
    { isOff: chatRename.isEditing, tab: tabId },
  );
  // The title's width as renaming begins, which the field opens at.
  const [titleButton, setTitleButton] = useState<HTMLButtonElement | null>(
    null,
  );
  const [fieldWidth, setFieldWidth] = useState<number>();
  // Opened by the caret or by a right-click on the title or the caret, which
  // people reach for more readily than a click on the small caret.
  const [isMenuOpen, setMenuOpen] = useState(false);
  const rename = {
    ...chatRename,
    start: () => {
      setFieldWidth(layoutWidthOf(titleButton));
      chatRename.start();
    },
  };
  // The project's name goes once it and the title no longer fit side by side,
  // the title counted up to a cap so a long one truncates before it takes
  // the name.
  const headRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleNeedRef = useRef<HTMLSpanElement>(null);
  useDropToFit({
    content: titleNeedRef,
    dropOrder: HEAD_DROPS,
    row: headRef,
    slot: headingRef,
  });
  // The project picker, open from the caret before the title or asked for
  // from outside the head.
  const [isPickingProject, setPickingProject] = useState(false);
  // What the head does when asked from outside it, by the tab it is in
  // (`askChatHead`): the command menu's actions for the chat in front.
  const answer = useEffectEvent((ask: ChatHeadAsk) => {
    switch (ask) {
      case "archived": {
        menu.onArchived?.();
        break;
      }
      case "delete": {
        onDelete();
        break;
      }
      case "project": {
        setPickingProject(true);
        break;
      }
      case "rename": {
        rename.start();
        break;
      }
    }
  });
  useEffect(
    () => (tabId === undefined ? undefined : listChatHead(tabId, answer)),
    [tabId],
  );
  return (
    <div className="relative flex min-w-0 flex-1 items-center" ref={headRef}>
      <ChatCrumb
        isPicking={isPickingProject}
        onNewProject={onNewProject}
        onOpenProject={onOpenProject}
        onPickingChange={setPickingProject}
        onSetProject={onSetProject}
        onShowChats={onShowChats}
        project={filed}
        projects={projects}
      />
      <h2 className="flex min-w-0" ref={headingRef}>
        {chat.branched && (
          <GitBranchIcon
            aria-label="Branch"
            className="mr-1 size-3.5 shrink-0 self-center text-muted-foreground"
          />
        )}
        {/* The room the title asks for: its words up to the cap, and the
            padding and caret its group adds past its own pulled-back edges. */}
        <span
          aria-hidden
          className={cn(
            titleClassName,
            "pointer-events-none invisible absolute right-0 w-max max-w-48 truncate pr-4",
          )}
          ref={titleNeedRef}
        >
          {chat.title}
        </span>
        {rename.isEditing ? (
          // Pulled out and padded in by what the title's own segment takes, so
          // the words stay where they were as the press turns them into a field.
          <div className="-ml-1.5 flex min-w-0">
            <ChatTitleField
              className={cn(titleClassName, "pl-1.25")}
              rename={rename}
              width={fieldWidth}
            />
          </div>
        ) : (
          <div
            className={CHAT_TITLE_GROUP}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenuOpen(true);
            }}
          >
            <ScheduleClock schedule={chat.schedule} />
            <ChatTitleButton
              {...titleDrag}
              arrival={titleArrival}
              className={titleClassName}
              onClick={rename.start}
              ref={setTitleButton}
              title={chat.title}
            />
            <ChatMenu
              {...menu}
              chat={chat}
              onDelete={onDelete}
              onOpenChange={setMenuOpen}
              open={isMenuOpen}
              rename={rename}
              projectMenu={{
                onNew: onNewProject,
                onPick: onSetProject,
                projects,
              }}
              trigger={<ChatMenuCaret />}
            />
          </div>
        )}
      </h2>
    </div>
  );
}

/**
 * The chat's own menu, opened from the caret after its title or a right-click
 * on either (see `ChatMenuItems`).
 */
function ChatMenu({
  chat,
  onArchived,
  onDelete,
  onOpenChange,
  open,
  rename,
  projectMenu,
  trigger,
}: {
  chat: Chat;
  /** After the chat is archived from this menu, for a head that should go with it. */
  onArchived?: () => void;
  onDelete: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  rename: ChatRename;
  /** The projects to file the chat under, as a submenu, when the head that owns the menu files it. */
  projectMenu?: ChatProjectMenu;
  /** What opens it: the caret after the chat's title. */
  trigger: ReactNode;
}) {
  // The menu hands focus back to its trigger as it closes, which would land
  // after the field took it and blur the rename shut.
  const renaming = useRef(false);
  return (
    <DropdownMenu onOpenChange={onOpenChange} open={open}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-56"
        onCloseAutoFocus={(event) => {
          if (renaming.current) {
            renaming.current = false;
            event.preventDefault();
          }
        }}
      >
        <ChatMenuItems
          chat={chat}
          components={dropdownMenuComponents}
          onArchived={onArchived}
          onDelete={onDelete}
          onRename={() => {
            renaming.current = true;
            rename.start();
          }}
          projectMenu={projectMenu}
          showsKeys
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The projects a chat's menu files it under. */
export interface ChatProjectMenu {
  onNew: (name?: string) => void;
  onPick: (id: string | null) => void;
  projects: Project[];
}

/**
 * A chat's own menu, in a dropdown or under a right-click alike: while the
 * chat works, Stop, which ends its turn and every task's; then the inbox
 * row's menu in the same groups and order (see `chatMenuGroups`), with
 * renaming it among the ways to organize it, and deleting it at the foot.
 */
export function ChatMenuItems({
  chat,
  components: menu,
  onArchived,
  onDelete,
  onRename,
  projectMenu,
  showsKeys = false,
  tabKeepsBookmark = false,
}: {
  chat: Chat;
  components: MenuComponents;
  /** After the chat is archived from this menu, for a place that should go with it. */
  onArchived?: (() => void) | undefined;
  onDelete: () => void;
  onRename: () => void;
  /** The projects to file the chat under, as a submenu, where the menu files it. */
  projectMenu?: ChatProjectMenu | undefined;
  /** The chat is the one up, so its rows show the chords that act on it. */
  showsKeys?: boolean;
  /** In a tab's menu, whose own rows already add or remove the chat's bookmark. */
  tabKeepsBookmark?: boolean;
}) {
  const groups = chatMenuGroups(useChatActions(chat));
  const marks = tabKeepsBookmark
    ? groups.marks.filter(
        (action) => action.id !== "bookmark" && action.id !== "remove-bookmark",
      )
    : groups.marks;
  const scheduleFor = useScheduleInBox();
  const [rename, remove, schedule] = chatHeadActions({
    onDelete,
    onRename,
    schedule: chat.archived ? undefined : scheduleFor?.(chat),
  });
  const stop = useMutation(rpcClient.workspace.session.stop.mutationOptions());
  const item = (action: RowAction) => (
    <menu.Item
      // A row's action wears its icon small; a menu's rows wear theirs at
      // the size every menu item does.
      className="[&_svg]:size-4"
      key={action.id}
      onSelect={action.run}
      variant={action.developerMode ? "developer" : "default"}
    >
      {action.icon}
      {action.label}
      {showsKeys && (action.id === "read" || action.id === "unread") && (
        <menu.Shortcut>
          {formatAcceleratorText(WINDOW_SHORTCUTS.markUnread.accelerator)}
        </menu.Shortcut>
      )}
      {showsKeys && (action.id === "archive" || action.id === "unarchive") && (
        <menu.Shortcut>
          {formatAcceleratorText(WINDOW_SHORTCUTS.archiveChat.accelerator)}
        </menu.Shortcut>
      )}
    </menu.Item>
  );
  return (
    <>
      {chat.status === "working" && (
        <>
          <menu.Item
            onSelect={() => {
              stop.mutate({ id: chat.id });
            }}
          >
            <StopIcon className="size-4" />
            Stop
          </menu.Item>
          <menu.Separator />
        </>
      )}
      {marks.map(item)}
      <menu.Separator />
      {rename && item(rename)}
      {schedule && item(schedule)}
      {projectMenu && (
        <ProjectMenuItems
          chosen={chat.project}
          components={menu}
          projectMenu={projectMenu}
        />
      )}
      <menu.Separator />
      {groups.files.map(item)}
      <ChatCopyMenu chat={chat} menu={menu} />
      <menu.Separator />
      {groups.feedback.map(item)}
      <menu.Separator />
      {groups.put.map((action) =>
        action.id === "archive"
          ? item({
              ...action,
              run: () => {
                action.run();
                onArchived?.();
              },
            })
          : item(action),
      )}
      <menu.Separator />
      {remove && (
        <menu.Item
          className="[&_svg]:size-4"
          onSelect={remove.run}
          variant="destructive"
        >
          {remove.icon}
          {remove.label}
        </menu.Item>
      )}
    </>
  );
}

/**
 * Project, as a submenu of a chat's menu or a new chat's: the projects to
 * file it under or none, the one it is under ticked, and New Project….
 */
export function ProjectMenuItems({
  chosen,
  components: menu,
  projectMenu,
}: {
  /** The project it is filed under, by its id. */
  chosen: string | undefined;
  components: MenuComponents;
  projectMenu: ChatProjectMenu;
}) {
  const live = projectMenu.projects.filter((entry) => !entry.retired);
  return (
    <menu.Sub>
      <menu.SubTrigger>
        <CardsThreeIcon className="size-4" />
        Project
      </menu.SubTrigger>
      <menu.SubContent className="flex w-56 flex-col p-0">
        {live.length > 0 && (
          <MenuScrollArea className="max-h-80">
            {[undefined, ...live].map((entry) => {
              const isChosen = entry
                ? chosen === entry.id
                : !live.some((each) => each.id === chosen);
              return (
                <menu.CheckboxItem
                  checked={isChosen}
                  key={entry?.id ?? ""}
                  onSelect={() => {
                    if (!isChosen) {
                      projectMenu.onPick(entry?.id ?? null);
                    }
                  }}
                  role="menuitemradio"
                >
                  {entry ? <ProjectMark project={entry} /> : <NoProjectMark />}
                  <span className="truncate">
                    {entry?.name ?? "No project"}
                  </span>
                </menu.CheckboxItem>
              );
            })}
          </MenuScrollArea>
        )}
        <div
          className={cn(
            "shrink-0 p-1",
            live.length > 0 && "border-t border-border",
          )}
        >
          <menu.Item
            onSelect={() => {
              projectMenu.onNew();
            }}
          >
            <PlusIcon className="size-4" />
            New Project…
          </menu.Item>
        </div>
      </menu.SubContent>
    </menu.Sub>
  );
}
