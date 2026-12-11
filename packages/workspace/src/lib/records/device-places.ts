import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { type DeviceId, DeviceIdSchema } from "../../schemas/device-id";
import { readDeviceFile } from "./device-file";

/**
 * Where a computer keeps the folders a path it wrote is most likely under,
 * as host paths: its home folder and the workspace's folder. A bookmark, a
 * kept tab or a layout names a file as that computer spelled it, and these
 * say where the same file is on another.
 */
export interface ComputerPlaces {
  home?: string;
  workspace?: string;
}

const WINDOWS_ABSOLUTE = /^[a-z]:[\\/]/i;

/** A path with forward slashes, a Windows one included. */
function slashed(hostPath: string): string {
  return WINDOWS_ABSOLUTE.test(hostPath)
    ? hostPath.replaceAll("\\", "/")
    : hostPath;
}

/**
 * What follows `folder` in `hostPath`, from its slash, or none when it is
 * not inside: in any case for a Windows folder, as Windows reads paths.
 */
function restWithin(folder: string, hostPath: string): string | undefined {
  const root = slashed(folder).replace(/\/+$/, "");
  const spelled = slashed(hostPath);
  const caseOf = WINDOWS_ABSOLUTE.test(folder)
    ? (text: string) => text.toLowerCase()
    : (text: string) => text;
  if (caseOf(spelled) === caseOf(root)) {
    return "";
  }
  return caseOf(spelled).startsWith(`${caseOf(root)}/`)
    ? spelled.slice(root.length)
    : undefined;
}

/**
 * A path another computer wrote, spelled where the same place is on this
 * one: under this computer's workspace for a path in another's, else under
 * this computer's home for a path in another's home, the deepest folder
 * first. None for a path in no other computer's folders.
 */
function pathOnThisComputer(
  hostPath: string,
  { here, others }: { here: ComputerPlaces; others: readonly ComputerPlaces[] },
): string | undefined {
  const pairs = others
    .flatMap((other) => [
      [other.workspace, here.workspace],
      [other.home, here.home],
    ])
    .flatMap(([from, to]) =>
      from === undefined || to === undefined || from === to
        ? []
        : [{ from, to }],
    )
    .toSorted((a, b) => b.from.length - a.from.length);
  for (const { from, to } of pairs) {
    const rest = restWithin(from, hostPath);
    if (rest !== undefined) {
      const moved = `${slashed(to).replace(/\/+$/, "")}${rest}`;
      return WINDOWS_ABSOLUTE.test(to) ? moved.replaceAll("/", "\\") : moved;
    }
  }
  return undefined;
}

/**
 * An address another computer wrote (a `file://` address or an absolute
 * path) as this computer reaches the same place (`pathOnThisComputer`), and
 * any other address as given.
 */
export function addressOnThisComputer(
  address: string,
  places: { here: ComputerPlaces; others: readonly ComputerPlaces[] },
): string {
  if (/^file:\/\/\//i.test(address)) {
    let hostPath: string;
    try {
      hostPath = fileURLToPath(address, {
        windows: /^file:\/\/\/[a-z]:/i.test(address),
      });
    } catch {
      return address;
    }
    const moved = pathOnThisComputer(hostPath, places);
    return moved === undefined
      ? address
      : pathToFileURL(moved, { windows: WINDOWS_ABSOLUTE.test(moved) }).href;
  }
  if (address.startsWith("/") || WINDOWS_ABSOLUTE.test(address)) {
    return pathOnThisComputer(address, places) ?? address;
  }
  return address;
}

/**
 * The places every other computer of the workspace says it keeps in its
 * `device.json`, by device. A computer whose file is not there yet, or was
 * written by a build that wrote no places, is left out.
 */
export async function readOtherDevicePlaces({
  device,
  devicesDir,
}: {
  device: DeviceId;
  devicesDir: string;
}): Promise<Map<DeviceId, ComputerPlaces>> {
  let folders: string[];
  try {
    folders = await fs.readdir(devicesDir);
  } catch {
    return new Map();
  }
  const read = await Promise.all(
    folders
      .flatMap((folder) => DeviceIdSchema.safeParse(folder).data ?? [])
      .filter((each) => each !== device)
      .map(async (each) => {
        const file = await readDeviceFile({ device: each, devicesDir });
        const places = {
          ...(file?.home === undefined ? {} : { home: file.home }),
          ...(file?.workspace === undefined
            ? {}
            : { workspace: file.workspace }),
        };
        return Object.keys(places).length === 0
          ? undefined
          : ([each, places] as const);
      }),
  );
  return new Map(read.filter((each) => each !== undefined));
}
