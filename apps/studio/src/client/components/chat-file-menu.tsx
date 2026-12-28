import { appendToPromptAtom } from "@/client/atoms/prompt-value";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useBookmarkActions } from "@/client/bookmarks/actions";
import { useFileActionVisibility } from "@/client/hooks/use-file-action-visibility";
import { useFileOpenTarget } from "@/client/hooks/use-file-open-target";
import {
  useBookmarkRow,
  useWindowPlaces,
} from "@/client/hooks/use-open-target";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { fileAddressOf } from "@/shared/bookmark-address";
import { DotsThreeOutlineVerticalIcon } from "@phosphor-icons/react/DotsThreeOutlineVertical";
import { useSetAtom } from "jotai";
import { useContext } from "react";

import { CardVersionContext } from "./card-version";
import { useComposerDraft } from "./composer-draft-context";
import { FileActionsMenuItems, type FileMenuExtras } from "./file-actions-menu";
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
import { WindowContext } from "./window/context";
import { type FileAt } from "./window/open-ask";

/** The ⋮ on a chat's file card. */
export function ChatFileMenu({
  extras,
  file,
}: {
  extras?: FileMenuExtras | undefined;
  file: ViewerFile;
}) {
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
        <ChatFileMenuItems
          {...extras}
          file={file}
          menuComponents={dropdownMenuComponents}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The rows of every menu over a file a chat shows, a reply's link and its
 * cards alike: Open and the window's places, Add to Chat for the reply box
 * under the transcript, Preview and Add to Bookmarks, with the rest of the
 * file's rows (`FileActionsMenuItems`). An older version's card opens its
 * copy from its own Open row, and a copy is no file to bookmark, so its menu
 * has neither the places nor the bookmark.
 */
export function ChatFileMenuItems({
  altClickOpensOutside,
  at,
  file,
  menuComponents,
  ...extras
}: FileMenuExtras & {
  /** As `FileActionsMenuItems` takes it. */
  altClickOpensOutside?: boolean;
  /** The place in the file a link names, which opening it goes to. */
  at?: FileAt;
  file: ViewerFile;
  menuComponents: MenuComponents;
}) {
  const { filename, hostPath } = file;
  // The path the agent wrote, which the chat's panes and its reply box name
  // the file by.
  const filePath = file.chatFile?.filePath ?? hostPath;
  const showChatFile = useShowChatFile();
  const placesOf = useWindowPlaces();
  const bookmarkRow = useBookmarkRow();
  const { bookmarkOf } = useBookmarkActions();
  const hasTabs = useContext(WindowContext) !== null;
  const isOlderVersion = useContext(CardVersionContext)?.open !== undefined;
  const appendToPrompt = useSetAtom(appendToPromptAtom);
  const composerDraft = useComposerDraft();
  const address = fileAddressOf(hostPath);
  const kept = bookmarkOf(address);

  return (
    <FileActionsMenuItems
      {...extras}
      altClickOpensOutside={altClickOpensOutside}
      file={file}
      isBookmarked={kept !== undefined}
      menuComponents={menuComponents}
      onAddToChat={
        composerDraft
          ? () => {
              appendToPrompt({ key: composerDraft, update: filePath });
            }
          : undefined
      }
      opening={
        hasTabs && !isOlderVersion
          ? [
              {
                id: "open",
                label: "Open",
                run: () => {
                  showChatFile(filePath, at);
                },
              },
              ...placesOf((options) => {
                showChatFile(filePath, { ...options, ...at });
              }),
              bookmarkRow(async () => ({ title: filename, url: address }), {
                kept,
              }),
            ]
          : undefined
      }
      previews
    />
  );
}
