import { copiedFile } from "@/client/components/toast-leads";
import { ArrowSquareInIcon } from "@phosphor-icons/react/ArrowSquareIn";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useFileActionVisibility } from "@/client/hooks/use-file-action-visibility";
import {
  copyFile,
  copyFileText,
  downloadFile,
  hasTextToCopy,
} from "@/client/lib/file-actions";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { type ComponentProps, useContext } from "react";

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
import { getFileType } from "@/shared/get-file-type";
import { FILE_SURFACES, linkMenuRows } from "@/shared/link-menu";
import { useAddToChatBeside } from "./window/use-add-to-chat-beside";
import {
  contextMenuComponents,
  type MenuComponents,
} from "./ui/menu-components";

/** What a chat's list of files adds to a file's menu. */
export type FileMenuExtras = Pick<
  ComponentProps<typeof FileActionsMenuItems>,
  "onLeave" | "onShowInChat"
>;

/** The rows that put something up in this window, which a list the menu is in would cover. */
const LEAVING_ROWS = new Set<OpenDestination["id"]>([
  "info",
  "open",
  "openNewGroup",
  "openSplit",
  "openNewTab",
  "preview",
  "showInChat",
  "showInFiles",
]);

/** The rows of a menu in a list, which closes ahead of those that put something up in this window. */
export function leavingFirst(
  rows: OpenDestination[],
  onLeave: (() => void) | undefined,
): OpenDestination[] {
  return onLeave
    ? rows.map((row) =>
        LEAVING_ROWS.has(row.id)
          ? {
              ...row,
              run: () => {
                onLeave();
                row.run();
              },
            }
          : row,
      )
    : rows;
}

/**
 * A file's rows wherever the app draws it (a reply's card or link, a file's
 * own tab), from the list every file menu reads (`linkMenuRows`): opening it
 * where the menu hands `opening` (Open, the window's places, Add to
 * Bookmarks), its apps, adding it to the reply box, copying it, Preview and
 * Info, then its path, where it is, saving a copy and the Mac's share menu.
 * An older version a reply's card stands for opens and goes back over its
 * file from the top.
 */
export function FileActionsMenuItems({
  altClickOpensOutside: altClickOpensOutsideHere,
  file,
  isBookmarked = false,
  menuComponents,
  onAddToChat,
  onLeave,
  onShowInChat,
  opening,
  previews = false,
}: {
  /**
   * Whether an Option-click on what the menu is over opens the file in its
   * app, which the app's row then says; a card inside
   * `MiddleOrOptionClickOpens` knows it from there.
   */
  altClickOpensOutside?: boolean;
  file: ViewerFile;
  /** Whether a bookmark keeps the file, so the bookmark row in `opening` removes it. */
  isBookmarked?: boolean;
  menuComponents: MenuComponents;
  onAddToChat?: (() => void) | undefined;
  /** Closes the list the menu is in, ahead of a row that puts something up in this window. */
  onLeave?: (() => void) | undefined;
  /** Scrolls the chat to the message that has the file. */
  onShowInChat?: (() => void) | undefined;
  /** Open, the window's places and Add to Bookmarks, where the menu opens the file. */
  opening?: OpenDestination[] | undefined;
  /** Whether the menu offers Preview, for a file not already in view. */
  previews?: boolean;
}) {
  const { Item, Separator } = menuComponents;
  const altClickOpensOutside =
    useContext(OptionClickOpensOutsideContext) || altClickOpensOutsideHere;
  const fileActions = useFileActionVisibility(file);
  const { showOpen } = useFileOpenTarget(file);
  // The Mac lists the apps once the submenu opens, so the row is there from
  // the first frame; elsewhere there is a row only once an app is named.
  const showOpenIn = isMacOS() || showOpen;
  const fileRows = useFileRowRuns()(() => file.hostPath, "file");

  const handleCopy = async (copy: (file: ViewerFile) => Promise<void>) => {
    try {
      await copy(file);
      // The menu is gone by now and the file is not on screen as what was
      // copied, so the toast says which.
      toast.success("Copied", copiedFile(file.hostPath));
    } catch {
      // The copy has said so in a toast.
    }
  };

  const rows = destinationsOf(
    linkMenuRows(
      "file",
      {
        ...(opening ? FILE_SURFACES.link : FILE_SURFACES.tab),
        bookmarks: opening !== undefined && (isBookmarked ? "remove" : true),
        addsToChat: onAddToChat !== undefined,
        copiesItem: fileActions.showCopy,
        copiesText: fileActions.showCopy && hasTextToCopy(getFileType(file)),
        info: fileRows.info !== undefined,
        opensWith: showOpenIn,
        previews: previews && fileRows.preview !== undefined,
        savesAs: fileActions.showDownload,
        shares: fileRows.share !== undefined,
        showsInChat: onShowInChat !== undefined,
        showsInFileManager:
          fileActions.showReveal && fileRows.showInFileManager !== undefined,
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
      copyItem: { run: () => void handleCopy(copyFile) },
      copyText: { run: () => void handleCopy(copyFileText) },
      ...(fileRows.info ? { info: fileRows.info } : {}),
      // Drawn by the rows themselves (`render` below).
      openWith: { run: () => {} },
      ...(fileRows.preview ? { preview: fileRows.preview } : {}),
      saveAs: { run: () => void downloadFile(file) },
      ...(fileRows.share ? { share: fileRows.share } : {}),
      ...(fileRows.showInFileManager
        ? { showInFileManager: fileRows.showInFileManager }
        : {}),
      ...(onShowInChat ? { showInChat: { run: onShowInChat } } : {}),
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
          <ArrowSquareInIcon className="size-4" />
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
        destinations={leavingFirst(rows, onLeave)}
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

/**
 * The right-click menu of a file its own tab shows, over the picture, the
 * video or the card for a file with no preview: the file's rows of the tab's
 * ⋮, Add to Chat for the chat up across from it among them.
 */
export function ShownFileMenuItems({ file }: { file: ViewerFile }) {
  const addToChat = useAddToChatBeside();
  return (
    <FileActionsMenuItems
      file={file}
      menuComponents={contextMenuComponents}
      onAddToChat={
        addToChat &&
        (() => {
          addToChat(file.hostPath);
        })
      }
    />
  );
}
