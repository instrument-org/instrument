import { NewTabIcon } from "@/client/components/icons/new-tab-icon";
import { RevealInFolderIcon } from "@/client/components/icons/reveal-in-folder";
import { TabGroupIcon } from "@/client/components/icons/tab-group-icon";
import { OpenWithMenu } from "@/client/components/open-with-menu";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/client/components/ui/context-menu";
import { contextMenuComponents } from "@/client/components/ui/menu-components";
import { useWindowPlaces } from "@/client/hooks/use-open-target";
import { toast } from "@/client/lib/toast";
import { isMacOS, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { NO_FAVORITE_CHANGES, favoritePlaces } from "@/shared/favorite-places";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { MinusCircleIcon } from "@phosphor-icons/react/MinusCircle";
import { PlusCircleIcon } from "@phosphor-icons/react/PlusCircle";
import { SquareSplitHorizontalIcon } from "@phosphor-icons/react/SquareSplitHorizontal";
import { useQuery } from "@tanstack/react-query";

import { type OpenOptions, useWindow } from "./context";

/** The mark beside each of the window's places, by the row's id. */
const PLACE_ICONS: Record<string, typeof AppWindowIcon | typeof NewTabIcon> = {
  openNewGroup: TabGroupIcon,
  openNewTab: NewTabIcon,
  openNewWindow: AppWindowIcon,
  openSplit: SquareSplitHorizontalIcon,
};

/**
 * What can be done to a place in the sidebar or a part of the address: the
 * folder menu's ways of opening it (Open, the window's places, Open With),
 * copying it and pointing at it, and none of the ways of changing it. A place
 * is a folder a person keeps things in, and Rename, Duplicate or the Trash one
 * misplaced click away from the whole of it is not worth the row.
 */
export function PlaceMenu({
  hostPath,
  name,
  onOpen,
  favorite,
}: {
  hostPath: string;
  /** The name it goes by where it was pressed, for Copy Path to say whose path it copies. */
  name?: string;
  /** Opens it where a press does, or, given options, in the place a row picked. */
  onOpen: (options?: OpenOptions) => void;
  /** Adding it to Favorites, or removing it; left out where neither is offered. */
  favorite?: { isFavorite: boolean; onToggle: () => void } | undefined;
}) {
  const placesOf = useWindowPlaces();
  return (
    <ContextMenuContent className="min-w-48">
      <ContextMenuItem
        onClick={() => {
          onOpen();
        }}
      >
        <FolderOpenIcon className="size-4" />
        <span>Open</span>
      </ContextMenuItem>
      {placesOf(onOpen).map((place) => {
        const Icon = PLACE_ICONS[place.id] ?? AppWindowIcon;
        return (
          <ContextMenuItem key={place.id} onClick={place.run}>
            <Icon className="size-4" />
            <span>{place.label}</span>
          </ContextMenuItem>
        );
      })}
      <ContextMenuSeparator />
      {/* The Open With list already offers the Finder, so a row of its own
          would name it twice. */}
      {isMacOS() ? (
        <OpenWithMenu
          file={{ hostPath }}
          menuComponents={contextMenuComponents}
        />
      ) : (
        <ContextMenuItem
          onClick={() =>
            void rpcClient.utils.showFileInFolder
              .call({ filepath: hostPath })
              .catch((error: unknown) => {
                placeActionFailed(
                  `Couldn’t show it in ${osConventions().inFileManager}`,
                  error,
                );
              })
          }
        >
          <RevealInFolderIcon className="size-4" />
          <span>{osConventions().showInFileManager}</span>
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        onClick={() =>
          void rpcClient.files.copyToClipboard
            .call({ paths: [hostPath] })
            .catch((error: unknown) => {
              placeActionFailed("Couldn’t copy that", error);
            })
        }
      >
        <CopyIcon className="size-4" />
        <span>Copy</span>
      </ContextMenuItem>
      <ContextMenuItem
        onClick={() =>
          void navigator.clipboard
            .writeText(hostPath)
            .catch((error: unknown) => {
              placeActionFailed("Couldn’t copy the path", error);
            })
        }
      >
        <CopyIcon className="size-4" />
        <span>{copyPathLabel(name)}</span>
      </ContextMenuItem>
      {favorite ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={favorite.onToggle}>
            {favorite.isFavorite ? (
              <MinusCircleIcon className="size-4" />
            ) : (
              <PlusCircleIcon className="size-4" />
            )}
            <span>
              {favorite.isFavorite
                ? "Remove from Favorites"
                : "Add to Favorites"}
            </span>
          </ContextMenuItem>
        </>
      ) : null}
    </ContextMenuContent>
  );
}

/** Copy Path, naming the folder or file whose path it copies when that is known. */
export function copyPathLabel(name?: string) {
  return name ? `Copy Path of “${name}”` : "Copy Path";
}

function placeActionFailed(title: string, error: unknown) {
  toast.error(title, { cause: error });
}

/**
 * What `PlaceMenu` offers for a file or folder of the computer named
 * anywhere outside the folder browser, a part of the address above all: the
 * places it opens in, and for a folder, whether the sidebar
 * lists it. Favorites is read the way the sidebar reads it, the system's own
 * places that are not removed and the ones the person added.
 */
export function usePlaceMenuProps() {
  const { openScreen } = useWindow();
  const places = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const preferences = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const favoriteChanges =
    preferences.data?.favoriteChanges ?? NO_FAVORITE_CHANGES;
  const favorites = favoritePlaces(
    (places.data?.favorites ?? []).filter((place) => place.kind !== "output"),
    favoriteChanges,
    (path) => ({ path }),
  );
  return (hostPath: string, kind: "file" | "folder") => {
    const isFavorite = favorites.some((place) => place.path === hostPath);
    return {
      hostPath,
      onOpen: (options?: OpenOptions) => {
        openScreen(
          kind === "folder" ? folderHref(hostPath) : fileHref(hostPath),
          options,
        );
      },
      ...(kind === "folder"
        ? {
            favorite: {
              isFavorite,
              onToggle: () =>
                void (
                  isFavorite
                    ? rpcClient.preferences.removeFavoritePlace
                    : rpcClient.preferences.addFavoritePlace
                )
                  .call({ path: hostPath })
                  .catch(() => {
                    toast.error("Couldn’t change the sidebar");
                  }),
            },
          }
        : {}),
    };
  };
}
