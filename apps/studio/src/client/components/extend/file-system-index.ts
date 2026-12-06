import type {
  FileEntry,
  FileSystemEntry,
  FileSystemIndex,
  FileSystemItem,
  FolderEntry,
} from "./file-system-types";
import { normalizeFolderPath, pathName, pathParent } from "./file-system-paths";
import { compareEntryNames } from "./file-system-sort";

/** The name an entry is shown by: the system's, where it leaves the extension off. */
export function shownName(entry: FileSystemEntry) {
  return entry.kind === "file" ? (entry.displayName ?? entry.name) : entry.name;
}
export function buildFileSystemIndex(items: FileSystemItem[]): FileSystemIndex {
  const folders = new Map<string, FolderEntry>();
  const files = new Map<string, FileEntry>();
  const ensureFolderChain = (folderPath: string) => {
    let path = normalizeFolderPath(folderPath);
    while (path && !folders.has(path)) {
      folders.set(path, {
        kind: "folder",
        name: pathName(path),
        parentPath: pathParent(path),
        path,
      });
      path = pathParent(path);
    }
  };
  for (const item of items) {
    if (item.kind === "folder") {
      const path = normalizeFolderPath(item.path);
      if (!path) continue;
      folders.set(path, {
        ...item,
        name: item.name ?? pathName(path),
        parentPath: normalizeFolderPath(item.parentPath ?? pathParent(path)),
        path,
      });
      ensureFolderChain(pathParent(path));
    } else {
      if (!item.path) continue;
      files.set(item.path, {
        ...item,
        key: item.key ?? item.path,
        name: item.name ?? pathName(item.path),
        parentPath: normalizeFolderPath(
          item.parentPath ?? pathParent(item.path),
        ),
      });
      ensureFolderChain(pathParent(item.path));
    }
  }
  const children = new Map<string, FileSystemEntry[]>();
  const pushChild = (entry: FileSystemEntry) => {
    const siblings = children.get(entry.parentPath);
    if (siblings) {
      siblings.push(entry);
    } else {
      children.set(entry.parentPath, [entry]);
    }
  };
  for (const folder of folders.values()) pushChild(folder);
  for (const file of files.values()) pushChild(file);
  for (const siblings of children.values()) {
    siblings.sort(compareEntryNames);
  }
  // Folders without an explicit modified date inherit their newest child's —
  // object stores carry no folder metadata, yet the table shows the
  // column and the date sorts compare it. Deepest first (a descendant's path
  // is always longer than its ancestor's) so dates propagate up the chain.
  const foldersDeepestFirst = [...folders.values()].sort(
    (left, right) => right.path.length - left.path.length,
  );
  for (const folder of foldersDeepestFirst) {
    if (folder.updatedAt) continue;
    let newestTime = Number.NEGATIVE_INFINITY;
    let newestValue: string | undefined;
    for (const child of children.get(folder.path) ?? []) {
      const value = child.updatedAt ?? child.createdAt;
      const time = value ? Date.parse(value) : Number.NaN;
      if (!Number.isNaN(time) && time > newestTime) {
        newestTime = time;
        newestValue = value;
      }
    }
    if (newestValue) folder.updatedAt = newestValue;
  }
  return { children, files, folders };
}
/** One item as an entry, the way `buildFileSystemIndex` makes one, without the folders above it. */
export function entryOfItem(item: FileSystemItem): FileSystemEntry {
  if (item.kind === "folder") {
    const path = normalizeFolderPath(item.path);
    return {
      ...item,
      name: item.name ?? pathName(path),
      parentPath: normalizeFolderPath(item.parentPath ?? pathParent(path)),
      path,
    };
  }
  return {
    ...item,
    key: item.key ?? item.path,
    name: item.name ?? pathName(item.path),
    parentPath: normalizeFolderPath(item.parentPath ?? pathParent(item.path)),
  };
}
export function folderHasChildren(index: FileSystemIndex, folder: FolderEntry) {
  return (
    (index.children.get(folder.path)?.length ?? 0) > 0 ||
    folder.hasChildren === true
  );
}
