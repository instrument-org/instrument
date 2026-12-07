import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { expandHomePath } from "@instrument-org/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useSyncExternalStore } from "react";

import { isInside, joinHostPath, segmentsOf } from "./host-path";
import { type ICloudApp, type Volume } from "./tab-location";

/**
 * The disks and cloud folders the Files sidebar lists under Locations,
 * which is what names the top of one
 * wherever a place is said: the location bar, and the tab's title. From the
 * cache the folder browser reads, so asking costs nothing once it has.
 */
export function useComputerVolumes(): undefined | Volume[] {
  return useQuery(rpcClient.workspace.computer.places.queryOptions()).data
    ?.volumes;
}

/**
 * The app whose iCloud container `path` is in, by the name the Finder shows
 * it under in iCloud Drive, so a path there reads as iCloud Drive › Obsidian
 * rather than as the container's folder. Asked once per container, and only
 * for a path in one; asking never brings up a macOS prompt.
 */
export function useICloudApp(path: string): ICloudApp | undefined {
  const container = iCloudContainerOf(path);
  return (
    useQuery({
      ...rpcClient.workspace.computer.iCloudApp.queryOptions({
        input: { path: container ?? "" },
      }),
      enabled: container !== undefined,
      staleTime: Infinity,
    }).data ?? undefined
  );
}

/**
 * A folder's name as the Finder shows it, where that is not the name on disk:
 * an app's iCloud container, or its Documents folder, by the app's name.
 */
export function useICloudFolderName(path: string): string | undefined {
  const app = useICloudApp(path);
  const hostPath = expandHomePath(path, window.api.homeDir);
  return app &&
    (hostPath === app.path || hostPath === joinHostPath(app.path, "Documents"))
    ? app.name
    : undefined;
}

/** The iCloud container folder a path is in or is, other than iCloud Drive's own; macOS only. */
function iCloudContainerOf(path: string): string | undefined {
  const home = window.api.homeDir;
  if (!isMacOS() || !home) {
    return undefined;
  }
  // oxlint-disable-next-line studio/no-os-words -- a macOS folder's path, never shown
  const containers = joinHostPath(home, "Library", "Mobile Documents");
  const hostPath = expandHomePath(path, home);
  if (!isInside(hostPath, containers)) {
    return undefined;
  }
  const container = segmentsOf(hostPath)[segmentsOf(containers).length];
  return container === undefined || container === "com~apple~CloudDocs"
    ? undefined
    : joinHostPath(containers, container);
}

/**
 * Every app whose iCloud container something in the window has asked about
 * (`useICloudApp`), for names said where each row can't ask for its own: a
 * tab's title, a group's row. The bar, Files and each tab's row ask for the
 * path they show, so a container is named as soon as any of them is up.
 */
export function useKnownICloudApps(): readonly ICloudApp[] {
  const client = useQueryClient();
  const last = useRef<readonly ICloudApp[]>([]);
  const read = () => {
    const apps = client
      .getQueriesData<ICloudApp | null>({
        queryKey: rpcClient.workspace.computer.iCloudApp.key(),
      })
      .flatMap(([, app]) => (app ? [app] : []));
    // The same list while nothing new is named, so a render that reads it
    // again sees no change.
    if (
      apps.length !== last.current.length ||
      apps.some((app, at) => app.path !== last.current[at]?.path)
    ) {
      last.current = apps;
    }
    return last.current;
  };
  return useSyncExternalStore(
    (changed) => client.getQueryCache().subscribe(changed),
    read,
  );
}
