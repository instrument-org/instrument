import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import nodePath from "node:path";

type PathLookup = {
  /** The PATH to search, in the host's spelling. */
  path: string | undefined;
  /** Windows' PATHEXT; defaults to the one cmd.exe uses when unset. */
  pathExt?: string;
  platform?: NodeJS.Platform;
  /** Whether a host path is a program; defaults to asking the disk. */
  isProgram?: (hostPath: string, platform: NodeJS.Platform) => Promise<boolean>;
};

/** PATHEXT's extensions, lowercased; cmd.exe's own when it is unset. */
export function pathExtensions(pathExt = ".COM;.EXE;.BAT;.CMD") {
  return pathExt
    .split(";")
    .filter(Boolean)
    .map((ext) => ext.toLowerCase());
}

/**
 * Every program `name` names on a PATH, in PATH order, as host paths; the
 * first is the one a shell runs. On Windows a name with no extension PATHEXT
 * lists is tried with each one in turn, as cmd.exe does.
 */
export async function programsOnPath(
  name: string,
  {
    path,
    pathExt,
    platform = process.platform,
    isProgram = isProgramOnDisk,
  }: PathLookup,
): Promise<string[]> {
  if (
    !name ||
    name.includes("/") ||
    (platform === "win32" && name.includes("\\"))
  ) {
    return [];
  }
  const pathApi = platform === "win32" ? nodePath.win32 : nodePath.posix;
  const extensions = pathExtensions(pathExt);
  const names =
    platform === "win32" &&
    !extensions.includes(pathApi.extname(name).toLowerCase())
      ? extensions.map((ext) => `${name}${ext}`)
      : [name];
  const found: string[] = [];
  for (const dir of (path ?? "").split(pathApi.delimiter)) {
    // An empty entry means the working directory, which a lookup on the
    // agent's behalf never searches.
    if (!pathApi.isAbsolute(dir)) {
      continue;
    }
    for (const candidate of names) {
      const hostPath = pathApi.join(dir, candidate);
      if (!found.includes(hostPath) && (await isProgram(hostPath, platform))) {
        found.push(hostPath);
      }
    }
  }
  return found;
}

/** A regular file this user may execute; on Windows, any regular file. */
export async function isProgramOnDisk(
  hostPath: string,
  platform: NodeJS.Platform,
) {
  try {
    if (!(await stat(hostPath)).isFile()) {
      return false;
    }
    if (platform !== "win32") {
      await access(hostPath, constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}
