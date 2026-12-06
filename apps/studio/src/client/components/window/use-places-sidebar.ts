import { finderPlacesOpenAtom } from "@/client/atoms/window";
import { useIsNarrower } from "@/client/hooks/use-is-narrower";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { ownFileDragInAir } from "@/client/lib/self-file-drag";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { folderHref } from "@/shared/computer-href";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import { useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useState } from "react";

import {
  arrivalViewOf,
  macosAsksFirst,
  rootParentSearch,
} from "./computer-folder-paths";
import { useWindow } from "./context";
import { type OpenAsk } from "./open-ask";
import { maySpring } from "./spring-loading";
import { type useFinderFileActions } from "./use-finder-file-actions";
import { type GoFiles } from "./use-files-step";

type FileActions = ReturnType<typeof useFinderFileActions>;

/** Below this width, in CSS px (Tailwind's `@xl`), the places stand over the folder rather than beside it. */
const NARROW_FINDER_PX = 576;

/** The Computer page's sidebar of places: shown or put away, and what its rows do. */
export function usePlacesSidebar({
  copyInto,
  dropHostPathOf,
  go,
  homePath,
  isRecents,
  moveInto,
  onScreen,
  places,
  rootHostPath,
  sidebarChangeFailed,
}: {
  copyInto: FileActions["copyInto"];
  dropHostPathOf: (prefix: string) => string;
  go: GoFiles;
  homePath: string;
  isRecents: boolean;
  moveInto: FileActions["moveInto"];
  onScreen: string;
  places: { data: RPCOutput["workspace"]["computer"]["places"] | undefined };
  rootHostPath: string | undefined;
  sidebarChangeFailed: () => void;
}) {
  const { openScreen } = useWindow();
  const queryClient = useQueryClient();
  // In a narrow tab the places stand over the folder rather than beside it,
  // put away until asked for and again once one is chosen. A wide one keeps
  // them beside it unless they were put away, which every Finder remembers.
  const [isPlacesOpen, setPlacesOpen] = useState(false);
  const [isPlacesShown, setPlacesShown] = useAtom(finderPlacesOpenAtom);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  // Measured, since the row's section over the places, outside the
  // container, answers to it.
  const isNarrow = useIsNarrower(frame, NARROW_FINDER_PX) ?? false;
  const placesVisible = isNarrow ? isPlacesOpen : isPlacesShown;
  // Shown or hidden from the folder's menu; the rail's edge, dragged past
  // its minimum, puts them away too.
  const sidebar = {
    isShown: placesVisible,
    onToggle: () => {
      if (isNarrow) {
        setPlacesOpen((open) => !open);
      } else {
        setPlacesShown((wasShown) => !wasShown);
      }
    },
  };
  const rootTo = (folder: string, prefix = "") => {
    setPlacesOpen(false);
    go({
      path: prefix,
      root: folder,
      type: "arrive",
      view: arrivalViewOf(folder, prefix),
    });
  };
  // Up from the top of the tab's tree (⌘↑, or Alt+↑ off the Mac).
  const leaveRoot = () => {
    const above = rootParentSearch(rootHostPath, {
      isDisk: places.data?.volumes.some(
        (volume) => volume.kind === "drive" && volume.path === rootHostPath,
      ),
    });
    // A walk of the tab's own, so it keeps the layout on screen.
    if (above) {
      go({ ...above, type: "walk" });
    }
  };

  // Steady, so the places beside the folder are not drawn again each time
  // the selection moves.
  const placeActions = useSteadyCallbacks({
    openPlace: (place: string, options?: OpenAsk) => {
      if (options) {
        openScreen(folderHref(place), options);
      } else {
        rootTo(place === homePath ? "~" : place);
      }
    },
    rootTo: (folder: string) => {
      rootTo(folder);
    },
    removeFavorite: (place: string) => {
      void rpcClient.preferences.removeFavoritePlace
        .call({ path: place })
        .catch(sidebarChangeFailed);
    },
    dropInto: (
      files: readonly { hostPath: string; isFolder: boolean }[],
      folder: string,
      { copies }: { copies: boolean },
    ) => {
      const into =
        folder === dropHostPathOf(onScreen)
          ? { hostPath: folder, prefix: onScreen }
          : { hostPath: folder };
      void (copies ? copyInto([...files], into) : moveInto([...files], into));
    },
    favoriteAt: (paths: readonly string[], order: readonly string[]) => {
      void Promise.all(
        paths.map((each) =>
          rpcClient.preferences.addFavoritePlace.call({
            order: [...order],
            path: each,
          }),
        ),
      ).catch(sidebarChangeFailed);
    },
    spring: (folder: string | undefined) => {
      go(
        folder === undefined
          ? { dropped: false, type: "endSpring" }
          : {
              path: "",
              root: folder === homePath ? "~" : folder,
              type: "spring",
            },
      );
    },
    springs: (folder: string) => {
      // macOS asks about a guarded folder once, at its top, so one read
      // before opens without a question.
      const asksFirst =
        macosAsksFirst(folder) &&
        queryClient.getQueryData(
          rpcClient.workspace.computer.list.queryKey({
            input: { id: WINDOW_ID, path: folder },
          }),
        ) === undefined;
      return (
        !isRecents &&
        folder !== dropHostPathOf(onScreen) &&
        maySpring({
          asksFirst,
          carried: ownFileDragInAir(),
          folder,
          hostPath: folder,
          onScreen: "",
          refused: false,
        })
      );
    },
  });
  return {
    isNarrow,
    isPlacesOpen,
    isPlacesShown,
    leaveRoot,
    placeActions,
    rootTo,
    setFrame,
    setPlacesOpen,
    setPlacesShown,
    sidebar,
  };
}
