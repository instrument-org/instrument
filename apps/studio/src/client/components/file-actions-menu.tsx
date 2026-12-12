import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useFileActionVisibility } from "@/client/hooks/use-file-action-visibility";
import { copyFileToClipboard, downloadFile } from "@/client/lib/file-actions";
import { getFileType } from "@/client/lib/get-file-type";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { DotsThreeOutlineVerticalIcon } from "@phosphor-icons/react/DotsThreeOutlineVertical";
import { useContext } from "react";

import { useFileOpenTarget } from "../hooks/use-file-open-target";
import {
  destinationsOf,
  type OpenDestination,
  useFileRowRuns,
} from "../hooks/use-open-target";
import { fileRowWords, showInFolder } from "../lib/show-in-files";
import { toast } from "../lib/toast";
import { isMacOS, osConventions } from "../lib/utils";
import { CardVersionContext } from "./card-version";
import { ShowInFolderIcon } from "./icons/reveal-in-folder";
import { OpenInAppMenuItems } from "./open-in-app";
import { OptionClickOpensOutsideContext } from "./middle-or-option-click-opens";
import { LinkRowItems } from "./window/place-items";
import { FILE_SURFACES, linkMenuRows } from "@/shared/link-menu";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import {
  dropdownMenuComponents,
  type MenuComponents,
} from "./ui/menu-components";

export function FileActionsMenu({ file }: { file: ViewerFile }) {
  const fileActions = useFileActionVisibility(file);
  const { showOpen } = useFileOpenTarget(file);

  if (
    !fileActions.showCopy &&
    !fileActions.showDownload &&
    !showOpen &&
    !fileActions.showReveal
  ) {
    return null;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* Named after the file it acts on: several of these can be on screen
            at once, one per card, so "File actions" alone would give every one
            of them the same name. */}
        <Button
          aria-label={`Actions for ${file.filename}`}
          size="sm"
          variant="ghost"
        >
          <DotsThreeOutlineVerticalIcon className="size-4" weight="fill" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <FileActionsMenuItems
          file={file}
          menuComponents={dropdownMenuComponents}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A file's rows wherever the app draws it (a reply's card or link, a file's
 * own tab), from the list every file menu reads (`linkMenuRows`): opening it
 * where the menu hands `opening` (Open, the window's places, Add to
 * Bookmarks), its apps, adding it to the reply box, copying or saving it,
 * Preview and Info, then its path, where it is and the Mac's share menu. An
 * older version a reply's card stands for opens and goes back over its file
 * from the top.
 */
export function FileActionsMenuItems({
  altClickOpensOutside: altClickOpensOutsideHere,
  canCopy = true,
  file,
  menuComponents,
  onAddToChat,
  opening,
}: {
  /**
   * Whether an Option-click on what the menu is over opens the file in its
   * app, which the app's row then says; a card inside
   * `MiddleOrOptionClickOpens` knows it from there.
   */
  altClickOpensOutside?: boolean;
  // Overrides showCopy to false when the preview couldn't actually be decoded
  // (e.g. a TIFF Chromium can't render) even though the file's mime type would
  // otherwise mark it copyable.
  canCopy?: boolean;
  file: ViewerFile;
  menuComponents: MenuComponents;
  onAddToChat?: (() => void) | undefined;
  /** Open, the window's places and Add to Bookmarks, where the menu opens the file. */
  opening?: OpenDestination[] | undefined;
}) {
  const { Item, Separator } = menuComponents;
  const altClickOpensOutside =
    useContext(OptionClickOpensOutsideContext) || altClickOpensOutsideHere;
  const fileActions = useFileActionVisibility(file);
  const showCopy = fileActions.showCopy && canCopy;
  const { showOpen } = useFileOpenTarget(file);
  // The Mac lists the apps once the submenu opens, so the row is there from
  // the first frame; elsewhere there is a row only once an app is named.
  const showOpenIn = isMacOS() || showOpen;
  const fileRows = useFileRowRuns()(() => file.hostPath, "file");

  const handleCopy = async () => {
    try {
      await copyFileToClipboard({
        hostPath: file.hostPath,
        // A hint only: the main process sniffs the bytes it just read and
        // treats this as the answer to "image or text" for a file that really
        // is binary.
        isImage: getFileType(file) === "image",
      });
      // The menu is gone by now and the file is not on screen as what was
      // copied, so the toast says which.
      toast.success(`Copied ${file.filename}`);
    } catch {
      // copyFileToClipboard already toasts on error
    }
  };

  const rows = destinationsOf(
    linkMenuRows(
      "file",
      {
        ...(opening ? FILE_SURFACES.link : FILE_SURFACES.tab),
        addsToChat: onAddToChat !== undefined,
        copiesItem: showCopy,
        info: fileRows.info !== undefined,
        opensWith: showOpenIn,
        previews: opening !== undefined && fileRows.preview !== undefined,
        savesAs: fileActions.showDownload,
        shares: fileRows.share !== undefined,
        showsInFiles: fileActions.showReveal,
      },
      { noun: "item", words: fileRowWords() },
    ),
    {
      ...Object.fromEntries(
        (opening ?? []).map((row) => [row.id, { run: row.run }]),
      ),
      ...(onAddToChat ? { addToChat: { run: onAddToChat } } : {}),
      ...(fileRows.copy ? { copy: fileRows.copy } : {}),
      copyItem: { run: () => void handleCopy() },
      ...(fileRows.info ? { info: fileRows.info } : {}),
      // Drawn by the rows themselves (`render` below).
      openWith: { run: () => {} },
      ...(fileRows.preview ? { preview: fileRows.preview } : {}),
      saveAs: { run: () => void downloadFile(file) },
      ...(fileRows.share ? { share: fileRows.share } : {}),
      showInFiles: {
        run: () => {
          void showInFolder(file.hostPath, { kind: "file" });
        },
      },
    },
  );
  // An older version a reply's card stands for opens in the chat's pane and
  // goes back over its file from here, beside the ways out.
  const version = useContext(CardVersionContext);
  const hasVersionActions =
    version?.open !== undefined || version?.restore !== undefined;

  if (rows.length === 0 && !hasVersionActions) {
    return null;
  }

  return (
    <>
      {version?.open && (
        <Item onClick={version.open}>
          <ArrowSquareOutIcon className="size-4" />
          <span>Open v{version.number}</span>
        </Item>
      )}
      {version?.restore && (
        <Item onClick={version.restore}>
          <ClockCounterClockwiseIcon className="size-4" />
          <span>Restore v{version.number}</span>
        </Item>
      )}
      {hasVersionActions && rows.length > 0 && <Separator />}
      <LinkRowItems
        components={menuComponents}
        destinations={rows}
        icons={{
          showInFiles: <ShowInFolderIcon className="size-4" kind="file" />,
        }}
        render={{
          openWith: (
            <OpenInAppMenuItems
              keys={altClickOpensOutside ? osConventions().altClick : undefined}
              menuComponents={menuComponents}
              target={{ hostPath: file.hostPath }}
            />
          ),
        }}
      />
    </>
  );
}
