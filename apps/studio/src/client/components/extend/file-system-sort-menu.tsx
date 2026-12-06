import { TOOLBAR_CONTROL_CLASSNAME } from "@/client/components/toolbar-control";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { cn } from "@/client/lib/utils";
import { ArrowUpDown, ChevronDown } from "lucide-react";

import type {
  FileSystemGroupKey,
  FileSystemSortKey,
  FileSystemSortState,
} from "./file-system-types";
import { GROUP_OPTIONS } from "./file-system-grouping";

// An icon-only select in the toolbar's family: sheds the base min-width to hug icon and
// caret at the toolbar's 32px height, and draws the caret at a hint's size so
// the icon reads as the control and the caret as the note that it opens.
export const TOOLBAR_SELECT_TRIGGER_CLASSNAME = cn(
  TOOLBAR_CONTROL_CLASSNAME,
  "min-h-8 w-auto min-w-0 shrink-0 gap-1 bg-none px-1.5 has-[>svg]:px-1.5 dark:border-0 [&>svg:last-child]:size-2.5",
);
// The toolbar's sort menu, as the sort glyph alone: the order in force is one
// press away, and the folder itself shows it. It also holds what changes
// which rows the folder lists, as the Finder's view options do.
export function FileSystemSortMenu({
  onClosed,
  ...props
}: FileSystemSortItemsProps & {
  /** Put away, for the keyboard to go back to the listing rather than stay on the button. */
  onClosed: () => void;
}) {
  const { group } = props;
  return (
    <DropdownMenu>
      <ToolbarTooltip label={group === null ? "Sort by" : "Group by"}>
        <DropdownMenuTrigger asChild>
          <Button
            className={TOOLBAR_SELECT_TRIGGER_CLASSNAME}
            size="sm"
            type="button"
            variant="outline"
          >
            <ArrowUpDown className="size-4" />
            <ChevronDown className="opacity-50" />
          </Button>
        </DropdownMenuTrigger>
      </ToolbarTooltip>
      <DropdownMenuContent
        align="end"
        className="min-w-44"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <FileSystemSortItems {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
type FileSystemSortItemsProps = {
  group: FileSystemGroupKey | null;
  onGroupChange: (group: FileSystemGroupKey | null) => void;
  onKeyChange: (key: FileSystemSortKey) => void;
  onShowHiddenFilesChange: (showHiddenFiles: boolean) => void;
  /** The orders it offers. */
  options: readonly { key: FileSystemSortKey; label: string }[];
  showHiddenFiles: boolean;
  sort: FileSystemSortState;
};
// The sort menu's items, in its own menu or in the More menu it folds into.
export function FileSystemSortItems({
  group,
  onGroupChange,
  onKeyChange,
  onShowHiddenFilesChange,
  options,
  showHiddenFiles,
  sort,
}: FileSystemSortItemsProps) {
  return (
    <>
      {/* Grouped, the groups are the order, so Sort by goes the way the
            Finder's does; List's column headers still order the rows within
            each group. */}
      {group === null ? (
        <>
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            Sort by
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            onValueChange={(value) => {
              const option = options.find((each) => each.key === value);
              if (option) onKeyChange(option.key);
            }}
            value={sort.key}
          >
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.key} value={option.key}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
        Group by
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup
        onValueChange={(value) => {
          onGroupChange(
            GROUP_OPTIONS.find((each) => each.key === value)?.key ?? null,
          );
        }}
        value={group ?? "none"}
      >
        <DropdownMenuRadioItem value="none">None</DropdownMenuRadioItem>
        {GROUP_OPTIONS.map((option) => (
          <DropdownMenuRadioItem key={option.key} value={option.key}>
            {option.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      {/* The menu stays open on a toggle: watching the dotfiles arrive or
            leave is the whole point of the item, and a menu that closes to
            show it makes the second thought a second trip. */}
      <DropdownMenuCheckboxItem
        checked={showHiddenFiles}
        onCheckedChange={onShowHiddenFilesChange}
        onSelect={(event) => event.preventDefault()}
      >
        Show hidden files
      </DropdownMenuCheckboxItem>
    </>
  );
}
