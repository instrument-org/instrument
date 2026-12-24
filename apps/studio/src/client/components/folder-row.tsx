import { CopyIcon } from "@phosphor-icons/react/Copy";
import {
  RevealInFolderIcon,
  ShowInFolderIcon,
} from "@/client/components/icons/reveal-in-folder";
import { Button } from "@/client/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { FolderTrail } from "@/client/components/folder-trail";
import { useICloudFolderName } from "@/client/components/window/computer-volumes";
import { FolderMark } from "@/client/components/window/folder-mark";
import { folderLabel } from "@/client/lib/path-utils";
import {
  hasFilesView,
  openFolderLabel,
  revealInFileManager,
  showInFolder,
  showInFolderLabel,
} from "@/client/lib/show-in-files";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { ArrowElbowDownRightIcon } from "@phosphor-icons/react/ArrowElbowDownRight";
import { SETTINGS_ROW_CLASS } from "@/client/components/settings/settings-layout";
import { type ComponentProps, type ReactNode } from "react";

/** A row a list adds to a folder's menu, after the ones every folder has. */
export type FolderMenuItem = {
  destructive?: boolean;
  icon: ReactNode;
  label: string;
  onSelect: () => void;
};

/** Puts the folder's real path on the clipboard, the one a person pastes into a terminal or a message. */
export async function copyFolderPath(hostPath: string) {
  try {
    await navigator.clipboard.writeText(hostPath);
  } catch (error) {
    toast.error("Couldn’t copy the path", { cause: error });
  }
}

/** A row with a thin edge naming one thing in a chat's box: its icon in 28px, its name, and a line under it. */
export const OUTLINED_ROW_CLASS =
  "flex min-h-12.5 min-w-0 items-center gap-2.5 rounded-lg border border-border py-1.5 pr-3 pl-2";

/**
 * A folder wherever a list names one: its mark and its own name over its
 * path, the control the list needs at the end, and one menu that opens it in
 * Files first and copies its path, then whatever the list adds. A row with
 * `onOpen` opens on a click; one without shows Show in Files under the
 * pointer, right after its name, so the row's end is the list's own
 * control. One with `actions` off is only a picture of the folder, for a
 * dialog asking about it, where the folder may not be there yet. A place
 * that is more than one folder, or that names itself, passes its own `mark`
 * and `line`; `indent` sets a folder under the place it is in.
 * `variant="settings"` makes it a row of a settings card, as `SettingsRow`
 * draws one, and `variant="outlined"` a row with a thin edge, for a box in a
 * chat (`OUTLINED_ROW_CLASS`), whose name takes a second line where it needs
 * one; `showInFilesButton={false}` leaves out the button a row
 * without `onOpen` shows under the pointer, for a list with its own ⋯.
 */
export function FolderRow({
  actions = true,
  className,
  end,
  indent = false,
  line,
  mark,
  menu = [],
  name,
  note,
  onOpen,
  path,
  showInFilesButton = true,
  variant = "plain",
  ...props
}: {
  actions?: boolean;
  className?: string;
  end?: ReactNode;
  indent?: boolean;
  /** What stands under the name in place of the path; null for nothing. */
  line?: ReactNode;
  mark?: ReactNode;
  menu?: FolderMenuItem[];
  name?: string;
  /** A line under the path, for what the list has to say about this folder. */
  note?: ReactNode;
  onOpen?: (event: { ctrlKey: boolean; metaKey: boolean }) => void;
  path: string;
  showInFilesButton?: boolean;
  variant?: "outlined" | "plain" | "settings";
} & Omit<ComponentProps<"div">, "children">) {
  const settings = variant === "settings";
  const outlined = variant === "outlined";
  const rowClass = settings
    ? cn(SETTINGS_ROW_CLASS, "min-w-0")
    : outlined
      ? OUTLINED_ROW_CLASS
      : "flex min-w-0 items-center gap-3 p-3";
  const lineClass = settings
    ? "text-caption text-muted-foreground"
    : "text-xs text-muted-foreground";
  const iCloudName = useICloudFolderName(path);
  const label = name ?? iCloudName ?? folderLabel(path);
  const openInFiles = () => {
    void showInFolder(path, { kind: "folder" });
  };
  const showInFiles =
    actions && !onOpen && showInFilesButton ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={`${showInFolderLabel()}: ${label}`}
            // Beside the name, it keeps to the name's line height.
            className="-my-1 size-6 opacity-0 group-hover/folder-row:opacity-100 focus-visible:opacity-100"
            onClick={openInFiles}
            size="icon-sm"
            variant={settings ? "ghost-muted" : "ghost"}
          >
            <ShowInFolderIcon className="size-4" kind="folder" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{showInFolderLabel()}</TooltipContent>
      </Tooltip>
    ) : null;
  const nameClass = cn(
    "text-sm",
    outlined ? "line-clamp-2 leading-5 wrap-anywhere" : "truncate",
    settings && "leading-5 font-medium",
  );
  const body = (
    <>
      {indent ? (
        <ArrowElbowDownRightIcon className="-mr-1 ml-4 size-3.5 shrink-0 text-muted-foreground/60" />
      ) : null}
      <span className="flex w-7 shrink-0 justify-center">
        {mark ?? <FolderMark path={path} size="row" />}
      </span>
      <span
        className={cn(
          "flex min-w-0 flex-1 text-left",
          "flex-col",
          !outlined && "gap-0.5",
        )}
      >
        {showInFiles ? (
          <span className="flex min-w-0 items-center gap-1">
            <span className={nameClass}>{label}</span>
            {showInFiles}
          </span>
        ) : (
          <span className={nameClass}>{label}</span>
        )}
        {line === undefined ? (
          <FolderTrail
            className={lineClass}
            // The row's own menu is the last folder's.
            lastHasMenu={!actions}
            path={path}
          />
        ) : line === null ? null : (
          <span className={cn("truncate", lineClass)}>{line}</span>
        )}
        {note ? (
          <span className={cn(lineClass, settings && "text-pretty")}>
            {note}
          </span>
        ) : null}
      </span>
    </>
  );
  if (!actions) {
    return (
      <div className={cn(rowClass, className)} {...props}>
        {body}
        {end}
      </div>
    );
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className={cn("group/folder-row", rowClass, className)} {...props}>
          {onOpen ? (
            <button
              className={cn(
                "flex min-w-0 flex-1 items-center rounded-md text-left",
                settings ? "gap-3.5" : "gap-3",
              )}
              onClick={onOpen}
              type="button"
            >
              {body}
            </button>
          ) : (
            body
          )}
          {end}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={openInFiles}>
          <ShowInFolderIcon className="size-4" kind="folder" />
          <span>{openFolderLabel()}</span>
        </ContextMenuItem>
        {hasFilesView() ? (
          <ContextMenuItem onClick={() => void revealInFileManager(path)}>
            <RevealInFolderIcon className="size-4" />
            <span>{osConventions().showInFileManager}</span>
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => void copyFolderPath(path)}>
          <CopyIcon className="size-4" />
          <span>Copy Path</span>
        </ContextMenuItem>
        {menu.length > 0 ? <ContextMenuSeparator /> : null}
        {menu.map((item) => (
          <ContextMenuItem
            key={item.label}
            onClick={item.onSelect}
            variant={item.destructive ? "destructive" : "default"}
          >
            {item.icon}
            <span>{item.label}</span>
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
