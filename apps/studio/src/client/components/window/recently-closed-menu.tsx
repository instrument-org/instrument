import { openBuiltInPage } from "@/client/atoms/page-requests";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { ToolbarTooltipProvider } from "@/client/components/toolbar-tooltip-surface";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@/client/components/ui/context-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { wantsNewTab, wantsNewWindow } from "@/client/hooks/use-open-target";
import { useScreenLink } from "@/client/hooks/use-screen-link";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { focusHomeIn } from "@/client/lib/keyboard-home";
import { keyboardSide } from "@/client/lib/keyboard-place";
import { SCREENS } from "@/shared/instrument-screens";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { draftsAtom } from "@/client/drafts/store";
import { isUntouched } from "@/shared/drafts";
import { draftOfTab } from "@/shared/window/tab-model";
import { useAtomValue } from "jotai";
import { type ReactNode, useRef, useState } from "react";

import { recentlyClosedAtom } from "./app-tabs";
import { useAppsBySlug } from "./apps-by-slug";
import { type ClosedGroup, closedGroupsOf } from "./closed-groups";
import { ClosedGroupLines } from "./closed-group-lines";
import { draftName } from "./chats";
import { DraftWord } from "./draft-word";
import { GROUP_PICTURE_LOOK } from "./hover-picture";
import {
  OtherComputersRows,
  useTabGroupsOnOtherComputers,
} from "./other-computers-rows";
import { TabMark } from "./row-half";
import { useShell } from "./shell-context";
import {
  SIDEBAR_ICON_BUTTON,
  SIDEBAR_POPOVER_WIDTH,
  SidebarPopoverAnchor,
} from "./sidebar-popover";
import { useTabTitle } from "./tab-title";
import { type WindowTab } from "@/shared/window/window-tab";
import { useClosedGroupPicture } from "./use-closed-group-picture";
import { useRecentlyClosed } from "./window-space-menu";
import { RECENTLY_CLOSED } from "@instrument-org/workspace/client";

/** How many closes a menu lists, newest first; History's page has every one. */
const MOST_LISTED = 10;

/** After a pick, the caret goes where the side with the keyboard puts it, as reopening from History does, and stays off what opened the list. */
function focusHomeAfterPick(event: Event, hasPicked: { current: boolean }) {
  if (!hasPicked.current) {
    return;
  }
  hasPicked.current = false;
  event.preventDefault();
  const side = keyboardSide();
  if (side) {
    focusHomeIn(side);
  }
}

/**
 * The tabs and groups closed lately, as a right click on a strip's plus
 * offers them: each by its mark and name, a group by its first tab's with
 * how many tabs it brings back, and a pick brings that one back where it
 * stood. The first row names Reopen Closed Tab's key, which brings it back,
 * and the last opens History's page. After a pick the caret goes where the
 * side with the keyboard puts it, as reopening from History does.
 */
export function RecentlyClosedMenu() {
  const shell = useShell();
  const closed = useRecentlyClosed().slice(0, MOST_LISTED);
  const appsBySlug = useAppsBySlug();
  const titleOf = useTabTitle(shell.chatTitles);
  const drafts = useAtomValue(draftsAtom);
  const draftIn = (tab: WindowTab) => {
    const id = draftOfTab(tab);
    return drafts.find((draft) => draft.id === id);
  };
  const hasPicked = useRef(false);
  const rows = (
    <>
      <ContextMenuLabel>{RECENTLY_CLOSED}</ContextMenuLabel>
      {closed.length === 0 ? (
        <ContextMenuItem disabled>No closed tabs</ContextMenuItem>
      ) : (
        closed.map((entry, index) => {
          const draft = draftIn(entry.tab);
          return (
            <ContextMenuItem
              key={entry.id}
              onClick={() => {
                hasPicked.current = true;
                shell.reopenClosed(entry.id);
              }}
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                <TabMark
                  appsBySlug={appsBySlug}
                  chatTitles={shell.chatTitles}
                  tab={entry.tab}
                />
              </span>
              <span className="truncate">
                {(draft && draftName(draft)) ?? titleOf(entry.tab)}
              </span>
              {draft && !isUntouched(draft) && <DraftWord />}
              {entry.tabCount > 1 ? (
                <span className="shrink-0 text-muted-foreground">
                  {entry.tabCount} tabs
                </span>
              ) : null}
              {index === 0 ? (
                <ContextMenuShortcut className="pl-4">
                  {formatAcceleratorText(
                    WINDOW_SHORTCUTS.reopenTab.accelerator,
                  )}
                </ContextMenuShortcut>
              ) : null}
            </ContextMenuItem>
          );
        })
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        onClick={() => {
          hasPicked.current = true;
          openBuiltInPage(SCREENS.activity.href);
        }}
      >
        Show All History
      </ContextMenuItem>
    </>
  );
  return (
    <ContextMenuContent
      className="max-w-80 min-w-48"
      onCloseAutoFocus={(event) => {
        focusHomeAfterPick(event, hasPicked);
      }}
    >
      {rows}
    </ContextMenuContent>
  );
}

/**
 * The sidebar's History button: a press opens `HistoryPopover` up from the
 * sidebar's foot. ⌘Y opens History's page itself, as the popover's last row
 * does, and a modified click, a right click or a drag takes the page as a
 * link (`useScreenLink`).
 */
export function HistoryButton() {
  const [isOpen, setOpen] = useState(false);
  const link = useScreenLink(SCREENS.activity.href, {
    open: () => undefined,
    title: SCREENS.activity.title,
  });
  return (
    <HistoryPopover isOpen={isOpen} onOpenChange={setOpen} side="top">
      <ToolbarTooltip chord="showActivity" label={SCREENS.activity.title}>
        <PopoverTrigger asChild>
          <button
            aria-label={SCREENS.activity.title}
            className={SIDEBAR_ICON_BUTTON}
            {...link}
            onClick={(event) => {
              // A modified click opens History's page, and the popover stays shut.
              if (wantsNewTab(event) || wantsNewWindow(event)) {
                event.preventDefault();
              }
              link.onClick(event);
            }}
            type="button"
          >
            <ClockCounterClockwiseIcon className="size-4" />
          </button>
        </PopoverTrigger>
      </ToolbarTooltip>
      <SidebarPopoverAnchor side="top" />
    </HistoryPopover>
  );
}

/**
 * The tab groups closed lately, over the sidebar, newest first, each as the
 * sidebar's row showed it as it closed, and a pick brings that group back
 * up. Over them, the groups the workspace's other computers have open, a
 * pick opening a copy here; under them, a row opening History's page.
 * `children` are what it opens from: a trigger or an anchor as wide as the
 * sidebar's rows, which the popover takes the width of.
 */
export function HistoryPopover({
  children,
  isOpen,
  onOpenChange,
  side,
}: {
  children: ReactNode;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  side: "bottom" | "top";
}) {
  const shell = useShell();
  const hasPicked = useRef(false);
  const closed = closedGroupsOf(useAtomValue(recentlyClosedAtom)).slice(
    0,
    MOST_LISTED,
  );
  const elsewhere = useTabGroupsOnOtherComputers(isOpen);
  const pick = (run: () => void) => {
    hasPicked.current = true;
    onOpenChange(false);
    run();
  };
  return (
    <Popover onOpenChange={onOpenChange} open={isOpen}>
      {children}
      {/* As wide as the sidebar's rows and in line with them, on the sidebar's own
          ground, so it reads as the sidebar's list growing from where it opened. */}
      <PopoverContent
        align="start"
        aria-label="Recently Closed"
        className="flex flex-col bg-ground p-1.5 ring-1 ring-foreground/8"
        maxHeight="520px"
        onCloseAutoFocus={(event) => {
          focusHomeAfterPick(event, hasPicked);
        }}
        side={side}
        sideOffset={6}
        style={{ width: SIDEBAR_POPOVER_WIDTH }}
      >
        <div className="flex min-h-0 flex-col overflow-y-auto scroll-fade-y">
          {elsewhere.length > 0 ? (
            <>
              <OtherComputersRows computers={elsewhere} onPick={pick} />
              <div className="mx-2.5 my-1.5 h-px shrink-0 bg-border/60" />
            </>
          ) : null}
          <p className="shrink-0 px-2.5 pt-1 pb-1.5 text-[12px] font-medium text-muted-foreground">
            {RECENTLY_CLOSED}
          </p>
          {closed.length === 0 ? (
            <p className="shrink-0 px-2.5 pb-2 text-[13px] text-muted-foreground">
              Tab groups you close show up here.
            </p>
          ) : (
            <ToolbarTooltipProvider>
              <div className="flex flex-col gap-0.5">
                {closed.map((group) => (
                  <ClosedGroupRow
                    group={group}
                    key={group.id}
                    onPick={() => {
                      pick(() => {
                        shell.reopenClosed(group.id);
                      });
                    }}
                  />
                ))}
              </div>
            </ToolbarTooltipProvider>
          )}
        </div>
        <div className="mt-1 shrink-0 border-t border-border/60 pt-1">
          <button
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-foreground/70 hover:bg-foreground/5 hover:text-foreground focus-visible:-outline-offset-2"
            onClick={() => {
              pick(() => {
                openBuiltInPage(SCREENS.activity.href);
              });
            }}
            type="button"
          >
            Show All History
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A closed tab group in the list, with its last picture beside it on hover. */
function ClosedGroupRow({
  group,
  onPick,
}: {
  group: ClosedGroup;
  onPick: () => void;
}) {
  const { chatTitles } = useShell();
  return (
    <button
      className="flex shrink-0 rounded-lg px-2.5 py-1.5 text-left hover:bg-foreground/[0.04] focus-visible:-outline-offset-2"
      onClick={onPick}
      type="button"
      {...useClosedGroupPicture(group, GROUP_PICTURE_LOOK)}
    >
      <ClosedGroupLines chatTitles={chatTitles} sides={group.sides} />
    </button>
  );
}
