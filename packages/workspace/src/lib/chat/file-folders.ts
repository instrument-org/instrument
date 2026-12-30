import nodePath from "node:path";

/** A folder a list groups files under: where it is, and the chat's spelling of it. */
interface FileFolder {
  hostPath: string;
  path: string;
}

interface PlacedFile {
  hostPath: string | null;
  path: string;
}

/** Under this many files, a folder is no way to group them. */
const GROUPED_FROM = 2;

/**
 * The folder each file goes under in a list of them, by the file's path as
 * the chat has it: the outermost folder that has a file of the list straight
 * in it, or is in the list itself, and at least two of the list's files
 * somewhere below. The folder is in the chat's own spelling, ending in a
 * slash, as the list spells a folder. A folder everything is in (`isGeneral`)
 * groups nothing, and neither does one with a single file, so those files are
 * left out, as is a file with no place on this computer.
 */
export function foldersOfFiles(
  files: readonly PlacedFile[],
  isGeneral: (dir: string) => boolean,
  path: Pick<
    typeof nodePath,
    "dirname" | "isAbsolute" | "relative" | "sep"
  > = nodePath,
): Map<string, FileFolder> {
  const isFolder = (file: PlacedFile) => file.path.endsWith("/");
  const placed = files.flatMap((file) =>
    file.hostPath === null
      ? []
      : [{ hostPath: trimmed(file.hostPath, path.sep), path: file.path }],
  );
  const documents = placed.filter((file) => !isFolder(file));
  const below = (dir: string, hostPath: string) => {
    const relative = path.relative(dir, hostPath);
    return relative === "" ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
      ? undefined
      : relative;
  };
  const candidates = new Set(
    placed.map((file) =>
      isFolder(file) ? file.hostPath : path.dirname(file.hostPath),
    ),
  );
  const grouped = new Map<string, FileFolder>();
  const outermostFirst = [...candidates]
    .filter((dir) => !isGeneral(dir))
    .toSorted((a, b) => a.length - b.length);
  for (const dir of outermostFirst) {
    const inside = documents.flatMap((file) => {
      const relative = below(dir, file.hostPath);
      return relative === undefined || grouped.has(file.path)
        ? []
        : [{ path: file.path, relative }];
    });
    const [first] = inside;
    if (!first || inside.length < GROUPED_FROM) {
      continue;
    }
    const itself = placed.filter(
      (file) =>
        isFolder(file) &&
        (file.hostPath === dir || below(dir, file.hostPath) !== undefined),
    );
    const spelled =
      itself.find((file) => file.hostPath === dir)?.path ??
      // Up from a file in it by as many names as the file is below it.
      `${first.path
        .split(/[/\\]/)
        .slice(0, -first.relative.split(path.sep).length)
        .join("/")}/`;
    for (const file of [...inside, ...itself]) {
      grouped.set(file.path, { hostPath: dir, path: spelled });
    }
  }
  return grouped;
}

function trimmed(hostPath: string, sep: string): string {
  return hostPath.length > 1 && hostPath.endsWith(sep)
    ? hostPath.slice(0, -1)
    : hostPath;
}
