import { rpcClient } from "@/client/rpc/client";
import { NO_FAVORITE_CHANGES, favoritePlaces } from "@/shared/favorite-places";
import { folderNameFromPath } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";
import { unique } from "radashi";
import { type ReactNode } from "react";

import { FolderMark } from "./folder-mark";

export interface Place {
  icon: ReactNode;
  name: string;
  path: string;
}

/**
 * The places the Files sidebar keeps, in its order: the Instrument folder,
 * then Favorites as the person left it, each folder once, and the volumes
 * under Locations. Recents and the computer itself are not folders and stay
 * with whoever draws them.
 */
export function useFilesPlaces(): {
  favorites: Place[];
  instrument: Place | undefined;
  /** The Instrument folder and Favorites in one list, each folder once. */
  places: Place[];
  volumes: Place[];
} {
  const computer = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const preferences = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const instrumentPlace = computer.data?.favorites.find(
    (place) => place.kind === "output",
  );
  const favorites = favoritePlaces(
    (computer.data?.favorites ?? []).filter(
      (place) => place !== instrumentPlace,
    ),
    preferences.data?.favoriteChanges ?? NO_FAVORITE_CHANGES,
    (path) => ({ name: folderNameFromPath(path), path }),
  );
  const toPlace = (place: { name: string; path: string }): Place => ({
    icon: <FolderMark path={place.path} size="large" />,
    name: place.name,
    path: place.path,
  });
  const instrument = instrumentPlace ? toPlace(instrumentPlace) : undefined;
  const favoriteRows = favorites.map(toPlace);
  return {
    favorites: favoriteRows,
    instrument,
    places: unique(
      [...(instrument ? [instrument] : []), ...favoriteRows],
      (place) => place.path,
    ),
    volumes: (computer.data?.volumes ?? []).map(toPlace),
  };
}
