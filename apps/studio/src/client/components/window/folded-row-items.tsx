import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/client/components/ui/dropdown-menu";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import {
  WINDOW_SHORTCUTS,
  type WindowShortcutId,
} from "@/shared/window-shortcuts";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { DownloadSimpleIcon } from "@phosphor-icons/react/DownloadSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { StarIcon } from "@phosphor-icons/react/Star";
import { type ReactNode, useRef, useState } from "react";

import { type PaneTop, paneTopOfRow, usePaneTop } from "./pane-top";
import { type RowFold, rowFoldsOf } from "./tab-row-folds";

/** How each control a row folds reads in its ⋮ menu, in the menu's order. */
const FOLDED: {
  chord?: WindowShortcutId;
  fold: Exclude<RowFold, "extensions">;
  icon: ReactNode;
  label: string;
}[] = [
  {
    chord: "forward",
    fold: "forward",
    icon: <ArrowRightIcon className="size-4" />,
    label: "Forward",
  },
  {
    chord: "bookmarkTab",
    fold: "star",
    icon: <StarIcon className="size-4" />,
    label: WINDOW_SHORTCUTS.bookmarkTab.label,
  },
  {
    fold: "downloads",
    icon: <DownloadSimpleIcon className="size-4" />,
    label: "Downloads",
  },
  {
    chord: "newTabInSplit",
    fold: "chat",
    icon: <ChatCircleIcon className="size-4" />,
    label: "New Chat in Split",
  },
  {
    chord: "newTab",
    fold: "newTab",
    icon: <PlusIcon className="size-4" />,
    label: "New Tab",
  },
];

/** The press a folded item was picked for, run once its menu has gone; one menu is open at a time, so there is at most one. */
const pending = new Set<() => void>();

/**
 * A row's ⋮ menu's side of folding (`ROW_FOLDS`): the props its trigger
 * takes, which mark the row as one whose controls fold and read which have
 * as the menu opens, and the items that stand in for them at the menu's top.
 * A press on one presses the control itself once the menu has gone, so it
 * does all the control does, and a card it opens (the star's, the
 * downloads') shows the control again to hang from. Over a side of one
 * tab, which draws no strip, where its tab's menu can put the tab comes
 * first (`PaneTop`).
 */
export function useFoldedRowItems({
  extensions,
}: {
  /** The menu's extensions items, shown in their own submenu while the row has folded its extensions group. */
  extensions?: (
    row: Element | null,
    onPress: (press: () => void) => void,
  ) => ReactNode;
} = {}) {
  const top = usePaneTop();
  const trigger = useRef<HTMLButtonElement>(null);
  // What the row had folded as the menu last opened, the row, and its pane
  // top, for a menu drawn into the row from outside the pane.
  const [opened, setOpened] = useState<{
    folds: ReturnType<typeof rowFoldsOf>;
    row: Element | null;
    rowTop: PaneTop | undefined;
  }>(() => ({ folds: new Map(), row: null, rowTop: undefined }));
  const { folds, row, rowTop } = opened;
  const onPress = (press: () => void) => {
    pending.clear();
    pending.add(press);
  };
  const items = FOLDED.flatMap(({ chord, fold, icon, label }) => {
    const element = folds.get(fold);
    if (!element) {
      return [];
    }
    // Chat in a split already opens its new chat in the tab's place
    // (`ChatBesideButton`), with no chord that does the same.
    const isChatHere = fold === "chat" && element.dataset.opens === "here";
    return [
      <DropdownMenuItem
        disabled={element instanceof HTMLButtonElement && element.disabled}
        key={fold}
        onSelect={() => {
          onPress(() => {
            element.click();
          });
        }}
      >
        {icon}
        {/* The star says whether it keeps or edits. */}
        {fold === "star"
          ? (element.getAttribute("aria-label") ?? label)
          : isChatHere
            ? "New Chat"
            : label}
        {chord && !isChatHere && (
          <DropdownMenuShortcut>
            {formatAcceleratorText(WINDOW_SHORTCUTS[chord].accelerator)}
          </DropdownMenuShortcut>
        )}
      </DropdownMenuItem>,
    ];
  });
  const hasExtensions = extensions !== undefined && folds.has("extensions");
  // A side of one tab draws no strip, so the tab's row's menu leads with
  // where the tab's menu can put it.
  const placeItems = row === null ? null : (top ?? rowTop)?.placeItems;
  return {
    /** The extensions submenu's items while the row has folded its group, for the menu to put where its Extensions submenu is. */
    extensionItems: hasExtensions ? extensions(row, onPress) : null,
    /** Where the tab can go, for a side of one tab, then the folded controls, each with a separator under them, for the menu's top. */
    items: (
      <>
        {placeItems}
        {items.length > 0 && (
          <>
            {items}
            <DropdownMenuSeparator />
          </>
        )}
      </>
    ),
    /** For the menu's content: runs a press once the menu has gone. */
    onCloseAutoFocus: (event: Event) => {
      const [press] = pending;
      if (press) {
        pending.clear();
        event.preventDefault();
        press();
      }
    },
    /** For the menu: reads what the row has folded as it opens. */
    onOpenChange: (open: boolean) => {
      if (open) {
        const opensFrom =
          trigger.current?.closest("[data-tab-location]") ?? null;
        setOpened({
          folds: rowFoldsOf(trigger.current),
          row: opensFrom,
          rowTop: opensFrom ? paneTopOfRow(opensFrom) : undefined,
        });
      }
    },
    /** For the menu's trigger. */
    triggerProps: { "data-row-menu": "", ref: trigger },
  };
}
