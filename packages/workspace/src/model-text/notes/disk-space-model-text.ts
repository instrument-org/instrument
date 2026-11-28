import { diskSizeText } from "../../lib/disk-space";
import { type DiskSpace } from "../../schemas/disk-space";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/** How much of a disk is free, as a phrase: "3.2 GB free of 500 GB". */
function freeOf(disk: DiskSpace): string {
  return `${diskSizeText(disk.free)} free of ${diskSizeText(disk.total)}`;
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
