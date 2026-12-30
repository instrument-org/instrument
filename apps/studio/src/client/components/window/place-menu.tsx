import { shownName } from "@instrument-org/shared";
import { leavingFirst } from "@/client/components/file-actions-menu";
import { OpenInAppMenuItems } from "@/client/components/open-in-app";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/client/components/ui/context-menu";
import { contextMenuComponents } from "@/client/components/ui/menu-components";
import {
  destinationsOf,
  useBookmarkRow,
  useFileRowRuns,
  useWindowPlaces,
} from "@/client/hooks/use-open-target";
import { useBookmarkActions } from "@/client/bookmarks/actions";
import { fileAddressOf } from "@/shared/bookmark-address";
import { fileRowWords, revealInFileManager } from "@/client/lib/show-in-files";
import { toast } from "@/client/lib/toast";
import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { NO_FAVORITE_CHANGES, favoritePlaces } from "@/shared/favorite-places";
import { FILE_SURFACES, linkMenuRows } from "@/shared/link-menu";
import { MinusCircleIcon } from "@phosphor-icons/react/MinusCircle";
import { XCircleIcon } from "@phosphor-icons/react/XCircle";
import { useQuery } from "@tanstack/react-query";

import { useWindow } from "./context";
import { type OpenAsk } from "./open-ask";
import { LinkRowItems } from "./place-items";

/**
 * What can be done to a place (Files' sidebar, a part of the address, the
 * side panel), from the list every file and folder menu reads
 * (`FILE_SURFACES.place`): opening it, Open With, copying it, its Info,
 * keeping it as a bookmark, and its place in Favorites; none of the ways of
 * changing it.
 */
export function PlaceMenu({
  favorite,
  hostPath,
  kind = "folder",
  onLeave,
  onOpen,
  removal,
}: {
  /** Adding it to Favorites, or removing it; left out where neither is offered. */
  favorite?: { isFavorite: boolean; onToggle: () => void } | undefined;
  hostPath: string;
  kind?: "file" | "folder";
  /** Closes the list the menu is in, ahead of a row that puts something up in this window. */
  onLeave?: (() => void) | undefined;
  /** Opens it where a press does, or, given options, in the place a row picked. */
  onOpen: (options?: OpenAsk) => void;
  /** Takes it off the list its row is in, as the menu's last row says; left out where it cannot be. */
  removal?: { label: string; run: () => void };
}) {
  const placesOf = useWindowPlaces();
  const bookmarkRow = useBookmarkRow();
  const address = fileAddressOf(hostPath, { isFolder: kind === "folder" });
  const kept = useBookmarkActions().bookmarkOf(address);
  const fileRows = useFileRowRuns()(() => hostPath, kind);
  const rows = destinationsOf(
    linkMenuRows(
      "file",
      {
        ...FILE_SURFACES.place,
        bookmarks: kept ? "remove" : true,
        ...(favorite
          ? { favorites: favorite.isFavorite ? "remove" : "add" }
          : {}),
        opensWith: isMacOS(),
        showsInFiles: true,
      },
      { noun: "item", words: fileRowWords({ inFiles: true }) },
    ),
    {
      ...Object.fromEntries(
        placesOf(onOpen).map((place) => [place.id, { run: place.run }]),
      ),
      bookmark: {
        run: bookmarkRow(
          async () => ({
            title: shownName(hostPath),
            url: address,
          }),
          { kept },
        ).run,
      },
      copy: {
        run: () =>
          void navigator.clipboard
            .writeText(hostPath)
            .catch((error: unknown) => {
              placeActionFailed("Couldn’t copy the path", error);
            }),
      },
      copyItem: {
        run: () =>
          void rpcClient.files.copyToClipboard
            .call({ paths: [hostPath] })
            .catch((error: unknown) => {
              placeActionFailed("Couldn’t copy that", error);
            }),
      },
      ...(favorite ? { favorite: { run: favorite.onToggle } } : {}),
      ...(fileRows.info ? { info: fileRows.info } : {}),
      open: {
        run: () => {
          onOpen();
        },
      },
      // Drawn by the row itself (`render` below).
      openWith: { run: () => {} },
      showInFiles: {
        run: () => {
          void revealInFileManager(hostPath);
        },
      },
    },
  );
  return (
    <ContextMenuContent className="min-w-48">
      <LinkRowItems
        components={contextMenuComponents}
        destinations={leavingFirst(rows, onLeave)}
        icons={
          favorite?.isFavorite
            ? { favorite: <MinusCircleIcon className="size-4" /> }
            : {}
        }
        render={{
          openWith: (
            <OpenInAppMenuItems
              menuComponents={contextMenuComponents}
              target={{ hostPath }}
            />
          ),
        }}
      />
      {removal && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={removal.run}>
            <XCircleIcon className="size-4" />
            <span>{removal.label}</span>
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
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
      kind,
      onOpen: (options?: OpenAsk) => {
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
