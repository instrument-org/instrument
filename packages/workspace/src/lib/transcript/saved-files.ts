import { filesNamedIn } from "../parse-files-block";
import { type PersonFiles, personFileOf } from "./person-files";
import { type StepPart } from "./transcript-message";
import { type Turn, type TurnStep } from "./turns-of";

/** The most cards shown; more files than this are shown by the folders they are in. */
const MOST_CARDS = 3;

/**
 * What a stopped turn left saved for the person, as the lines of a files
 * fence (a folder ends in a slash): the files its calls wrote where the
 * person keeps theirs (`personFiles`), so never one in the chat's work folder,
 * and none its words had handed over already. Only what a call recorded is
 * here, so a file cut off as it was written may be missing.
 */
export function savedFilesOf(
  { rows }: Pick<Turn, "rows">,
  personFiles: PersonFiles | undefined,
): string[] {
  const fileOf = personFileOf(personFiles);
  const handedOver = new Set(
    rows
      .flatMap((row) =>
        row.kind === "text" ? filesNamedIn(row.part.text) : [],
      )
      .map((path) => fileOf(path.replace(/\/$/, "")) ?? path),
  );
  // By the last thing the turn did to each, so a file it then deleted is out.
  const saved = new Map<string, string>();
  for (const { isGone, path } of rows
    .flatMap((row) => (row.kind === "activity" ? row.steps : []))
    .flatMap(writesOf)) {
    const file = fileOf(path);
    // One in the work folder or `attachments/` is known by its path from there.
    if (file === undefined || !file.startsWith("/")) {
      continue;
    }
    if (isGone || handedOver.has(file)) {
      saved.delete(file);
    } else {
      saved.set(file, saved.get(file) ?? path);
    }
  }
  const files = [...saved.values()];
  if (files.length <= MOST_CARDS) {
    return files;
  }
  const folders = [...new Set(files.map(folderOf))];
  const slashed = (folder: string) => folder.replaceAll("\\", "/");
  return folders
    .filter(
      (folder) =>
        !folders.some(
          (other) =>
            other !== folder && slashed(folder).startsWith(slashed(other)),
        ),
    )
    .slice(0, MOST_CARDS);
}

/** The files a call wrote or deleted: what a file tool's says of its own, and what the disk said of a shell call. */
function writesOf(step: TurnStep): { isGone: boolean; path: string }[] {
  return [
    ...(step.file !== undefined && isWrite(step)
      ? [{ isGone: false, path: step.file }]
      : []),
    ...(step.facts?.files ?? [])
      .filter(({ change, via }) => via === "disk" && change !== "read")
      .map(({ change, path }) => ({ isGone: change === "deleted", path })),
  ];
}

function isWrite({ status, tool }: StepPart): boolean {
  return (
    status === "done" &&
    (tool === "tool-write_file" || tool === "tool-edit_file")
  );
}

/** The folder a file is in, ending in its slash, in the path's own spelling. */
function folderOf(path: string): string {
  return `${path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")))}/`;
}
