import { GenericAppIcon } from "@/client/components/icons/generic-app-icon";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import {
  useFileManagerApp,
  useSharedFileOpenCandidates,
} from "@/client/hooks/use-file-open-target";
import { useOpenFileWith } from "@/client/hooks/use-open-file";
import { hasFilesView, revealInFileManager } from "@/client/lib/show-in-files";
import { osConventions } from "@/client/lib/utils";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { type ReactElement } from "react";

import { IconWithFallback } from "./icon-with-fallback";
import { RevealInFolderIcon } from "./icons/reveal-in-folder";
import { ToolbarTooltip } from "./toolbar-tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import {
  dropdownMenuComponents,
  type MenuComponents,
} from "./ui/menu-components";
import { MenuScrollArea } from "./ui/menu-scroll-area";
import { Spinner } from "./ui/spinner";

/**
 * A file or folder handed to another app. `reveal` is an item inside a folder
 * `hostPath`, which Show in Finder selects in place of the folder itself.
 */
type FileRef = Pick<ViewerFile, "hostPath"> & { reveal?: string };

/** What every way out of the app is called, the Finder's word for it. */
export const OPEN_WITH_LABEL = "Open With";

/**
 * The Open With submenu: every app that can open the file, the one the system
 * would use first, and under them Show in Finder. The one list of apps every
 * menu offers, so a file leaves the app the same way wherever it is.
 * Candidates are fetched lazily: the query only runs once the submenu content
 * mounts (opens).
 *
 * Given others, the menu is for all of them together, as the Finder's is for
 * a selection: it lists the apps every one of them opens in, and the app
 * picked opens them all.
 */
export function OpenWithMenu({
  file,
  menuComponents,
  others = [],
}: {
  file: FileRef;
  menuComponents: MenuComponents;
  /** The rest of a selection the file is opened with. */
  others?: readonly FileRef[];
}) {
  const { Sub, SubContent, SubTrigger } = menuComponents;

  return (
    <Sub>
      <SubTrigger>
        <ArrowSquareOutIcon className="size-4" />
        <span>{OPEN_WITH_LABEL}</span>
      </SubTrigger>
      <SubContent className="flex min-w-52 flex-col p-0">
        <MenuScrollArea className="max-h-80">
          <OpenWithCandidates
            files={[file, ...others]}
            menuComponents={menuComponents}
          />
        </MenuScrollArea>
        {/* The file manager shows one file where it is; several have no one place. */}
        {others.length === 0 ? (
          <FileManagerFooter file={file} menuComponents={menuComponents} />
        ) : null}
      </SubContent>
    </Sub>
  );
}

/**
 * The same Open With list, dropped from a control of its own: the app icon
 * and caret at the end of the address field, and over a reply's file card.
 */
export function OpenWithDropdown({
  align = "end",
  children,
  file,
  onOpenChange,
  tooltip,
}: {
  align?: "start" | "end";
  children: ReactElement;
  file: FileRef;
  onOpenChange?: (open: boolean) => void;
  /** What the trigger says when pointed at, which also names it. */
  tooltip?: string;
}) {
  const trigger = <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>;
  return (
    <DropdownMenu {...(onOpenChange ? { onOpenChange } : {})}>
      {tooltip ? (
        <ToolbarTooltip label={tooltip}>{trigger}</ToolbarTooltip>
      ) : (
        trigger
      )}
      <DropdownMenuContent align={align} className="flex min-w-52 flex-col p-0">
        <DropdownMenuLabel className="px-3 pt-2 pb-1 text-xs font-normal text-muted-foreground">
          {OPEN_WITH_LABEL}
        </DropdownMenuLabel>
        <MenuScrollArea className="max-h-80">
          <OpenWithCandidates
            files={[file]}
            menuComponents={dropdownMenuComponents}
          />
        </MenuScrollArea>
        <FileManagerFooter
          file={file}
          menuComponents={dropdownMenuComponents}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Where the window shows a file in Files of its own, the system's file manager
 * is one more place the file can go, and the one every file has. It sits under
 * the apps rather than among them, held still while a long list scrolls, so
 * the app the file opens in stays the first row.
 */
function FileManagerFooter({
  file,
  menuComponents,
}: {
  file: FileRef;
  menuComponents: MenuComponents;
}) {
  if (!hasFilesView()) {
    return null;
  }
  const { Item, Separator } = menuComponents;
  return (
    <div className="shrink-0 px-1 pb-1">
      <Separator className="mt-0" />
      <Item
        onClick={() => {
          void revealInFileManager(file.reveal ?? file.hostPath);
        }}
      >
        <RevealInFolderIcon className="size-5" />
        <span className="truncate">{osConventions().showInFileManager}</span>
      </Item>
    </div>
  );
}

function OpenWithCandidates({
  files,
  menuComponents,
}: {
  /** One file, or several to open together in the app picked. */
  files: readonly FileRef[];
  menuComponents: MenuComponents;
}) {
  const { Item } = menuComponents;
  const { apps, isError, isPending } = useSharedFileOpenCandidates(files, {
    enabled: true,
  });
  const openWith = useOpenFileWith();
  // The file manager has a row of its own under the list, so where the system
  // offers it as one of the apps (it opens every folder) it is not named twice.
  const fileManager = useFileManagerApp();
  const listed = hasFilesView()
    ? apps.filter((candidate) => candidate.appPath !== fileManager?.appPath)
    : apps;
  // The default leads. Match on the flag rather than on position: the
  // resolver orders by Launch Services preference, which is not a guarantee.
  const candidates = [
    ...listed.filter((candidate) => candidate.isDefault),
    ...listed.filter((candidate) => !candidate.isDefault),
  ];

  if (isPending) {
    return (
      <Item disabled>
        <Spinner className="size-4" delay={0} />
        <span>Loading apps…</span>
      </Item>
    );
  }

  if (isError) {
    return (
      <Item disabled>
        <span>Couldn&apos;t load apps</span>
      </Item>
    );
  }

  if (candidates.length === 0) {
    return (
      <Item disabled>
        <span>
          {files.length > 1 ? "No app opens all of these" : "No apps available"}
        </span>
      </Item>
    );
  }

  return (
    <>
      {candidates.map((candidate) => (
        <Item
          key={candidate.appPath}
          onClick={() => {
            for (const file of files) {
              openWith(file, candidate.appPath);
            }
          }}
        >
          <IconWithFallback
            className="size-5"
            fallback={<GenericAppIcon className="size-5" />}
            src={candidate.iconUrl}
          />
          <span className="truncate">{candidate.appName}</span>
        </Item>
      ))}
    </>
  );
}
