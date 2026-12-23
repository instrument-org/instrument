import { type FileSystemItem } from "@/client/components/extend/file-system-types";
import { itemKindLabel } from "@/client/components/extend/file-system-kinds";
import { folderNameFromPath } from "@instrument-org/shared";

import { type FileInfoItem } from "./file-info";
import { fileTabOf, hostPathOfItem } from "./finder-actions";
import { type LookTarget } from "./look-at";

export function cutRowsStyle(rows: readonly { path: string }[]) {
  const selectors = rows.map(
    (row) => `[data-file-system-item="${CSS.escape(row.path)}"]`,
  );
  return selectors.length > 0 ? `${selectors.join(",")}{opacity:.5}` : "";
}

/** The selected row the keyboard is on, of several. */
export function selectedRowIn(browser: HTMLElement | null) {
  return (
    browser?.querySelector<HTMLElement>(
      '[role="option"][aria-selected="true"][tabindex="0"]',
    ) ??
    browser?.querySelector<HTMLElement>(
      '[role="option"][aria-selected="true"]',
    ) ??
    browser?.querySelector<HTMLElement>('[role="option"][tabindex="0"]') ??
    null
  );
}

/** What the info card says about a row, read from what the row already has. */
export function infoItemOf(item: FileSystemItem): FileInfoItem[] {
  const hostPath = hostPathOfItem(item);
  if (!hostPath) {
    return [];
  }
  const dates = {
    ...(item.createdAt ? { createdAt: item.createdAt } : {}),
    ...(item.updatedAt ? { modifiedAt: item.updatedAt } : {}),
  };
  if (item.kind === "folder") {
    return [
      {
        ...dates,
        ...(item.glyphSrc ? { glyphSrc: item.glyphSrc } : {}),
        hostPath,
        kind: "folder",
        kindLabel: "Folder",
        name: item.name ?? folderNameFromPath(hostPath),
      },
    ];
  }
  const name = folderNameFromPath(hostPath);
  return [
    {
      ...dates,
      ...(item.contentType ? { contentType: item.contentType } : {}),
      hostPath,
      kind: "file",
      kindLabel: itemKindLabel({
        name,
        ...(item.contentType ? { contentType: item.contentType } : {}),
        ...(item.typeName ? { typeName: item.typeName } : {}),
      }),
      ...(item.size === undefined ? { isPackage: true } : {}),
      name: item.displayName ?? name,
      ...(item.previewImageUrl && !item.previewIsIcon
        ? { previewImageUrl: item.previewImageUrl }
        : {}),
      ...(item.previewImageUrl && item.previewIsIcon
        ? { iconImageUrl: item.previewImageUrl }
        : {}),
      ...(item.size === undefined ? {} : { size: item.size }),
    },
  ];
}

/** What Quick Look shows for an item: a file as its tab, a folder as its card. */
export function lookTargetOf(item: FileSystemItem): LookTarget | undefined {
  if (item.kind === "file") {
    const tab = fileTabOf(item);
    return tab && { kind: "file", tab };
  }
  const hostPath = hostPathOfItem(item);
  if (!hostPath) {
    return;
  }
  return {
    folder: {
      ...(item.glyphSrc ? { glyphSrc: item.glyphSrc } : {}),
      hostPath,
      ...(item.updatedAt ? { modifiedAt: item.updatedAt } : {}),
      name: item.name ?? folderNameFromPath(hostPath),
    },
    kind: "folder",
  };
}
