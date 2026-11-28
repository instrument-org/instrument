import { type DiskSpace } from "../../schemas/disk-space";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

const GB = 1024 ** 3;

/** A size as a person reads it: megabytes under a gigabyte, a decimal place under ten gigabytes or a terabyte. */
function sizeText(bytes: number): string {
  if (bytes < GB) {
    return `${Math.round(bytes / 1024 ** 2)} MB`;
  }
  if (bytes < 10 * GB) {
    return `${(bytes / GB).toFixed(1)} GB`;
  }
  if (bytes < 1024 * GB) {
    return `${Math.round(bytes / GB)} GB`;
  }
  return `${(bytes / (1024 * GB)).toFixed(1)} TB`;
}

/** How much of a disk is free, as a phrase: "3.2 GB free of 500 GB". */
function freeOf(disk: DiskSpace): string {
  return `${sizeText(disk.free)} free of ${sizeText(disk.total)}`;
}

/** One disk's space, as a sentence, for beside a command that failed. */
export function diskSpaceLine(disk: DiskSpace): string {
  return `The disk holding \`${disk.folder}\` has ${freeOf(disk)}.`;
}

/**
 * Tells the model a disk the chat works on ran low on space, or has room
 * again after it was told so. Only the facts: what the agent makes of them
 * is its own call.
 */
export function diskSpaceModelNote(
  data: SessionMessageDataPart.DiskSpaceDataPart,
) {
  const lines = data.disks.map(
    (disk) =>
      `The disk holding \`${disk.folder}\` ${disk.low ? "is low on space" : "has room again"}: ${freeOf(disk)}.`,
  );
  return systemNote`
    ${lines.join("\n")}
  `;
}
