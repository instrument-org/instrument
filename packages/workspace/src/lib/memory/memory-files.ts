import { splitFrontMatter } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";

import { MEMORY_FOLDER_NAME } from "../../constants";
import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import { isRecord } from "../is-record";
import { ownFolder } from "../own-file";
import {
  isWorkspaceThere,
  nameBehindPlaceholder,
  readTextPromptly,
} from "../workspace-files";

// The memories as the files in `Memory/` have them, read without the memory
// store beside them (`memory-records.ts`), which only the workspace's host
// process may open: main reads their texts here (`memoryTextsIn`).

export const FILE_EXTENSION = ".md";

/**
 * How long a memory's file may take to read. `Memory/` is the person's,
 * where a cloud service may keep a file by name only, and a turn reads
 * every memory before it runs.
 */
export const MEMORY_READ_MS = 3000;

/** Whether a name in the memory folder is a memory's: Markdown, and not hidden. */
export function isMemoryFileName(name: string): boolean {
  return name.endsWith(FILE_EXTENSION) && !name.startsWith(".");
}

/**
 * The memory files in `dir`, those a cloud service keeps by name only
 * included; none where the folder is missing. Throws where it can't be
 * listed, or while the workspace is away.
 */
export async function memoryFileNames(dir: AbsolutePath): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (await isGone(dir, error)) {
      return [];
    }
    throw error;
  }
  if (!(await isWorkspaceThere(path.dirname(dir)))) {
    throw new Error("The workspace is away, so its memories can't be listed");
  }
  return [
    ...new Set(
      entries.flatMap((entry) => {
        if (!entry.isFile()) {
          return [];
        }
        // Before macOS 14, iCloud Drive keeps an evicted file as a hidden placeholder.
        const name = nameBehindPlaceholder(entry.name) ?? entry.name;
        return isMemoryFileName(name) ? [name] : [];
      }),
    ),
  ];
}

/**
 * The name and text of every memory of the workspace at `rootDir` whose file
 * reads at once. Throws as {@link memoryFileNames} does.
 */
export async function memoryTextsIn(
  rootDir: string,
): Promise<{ name: string; text: string }[]> {
  const dir = AbsolutePathSchema.parse(path.join(rootDir, MEMORY_FOLDER_NAME));
  const memories = await Promise.all(
    (await memoryFileNames(dir)).map(async (fileName) => {
      const file = await readMemoryText(dir, fileName, MEMORY_READ_MS).catch(
        () => undefined,
      );
      return file
        ? [{ name: fileName.slice(0, -FILE_EXTENSION.length), text: file.text }]
        : [];
    }),
  );
  return memories.flat();
}

/**
 * A memory file's text, any front matter in it, and when the file last
 * changed. Nothing where there is no such file, it has no text, or a link is
 * at its name (`refuseLinked`). Throws `FileNotAtHand` for a file not read
 * within `withinMs`, or kept in the cloud only, and any other failure as it
 * is.
 */
export async function readMemoryText(
  dir: AbsolutePath,
  fileName: string,
  withinMs: number,
): Promise<
  | {
      front: Record<string, unknown> | undefined;
      modifiedAt: number;
      text: string;
    }
  | undefined
> {
  const filePath = path.join(dir, fileName);
  let raw: string;
  let modifiedAt: number;
  try {
    await refuseLinked(dir, filePath);
    raw = await readTextPromptly(filePath, withinMs);
    modifiedAt = (await fs.stat(filePath)).mtimeMs;
  } catch (error) {
    if (isCode(error, "ELOOP") || (await isGone(dir, error))) {
      return undefined;
    }
    throw error;
  }
  // A file the user wrote by hand has no front matter, and it is a memory
  // all the same.
  const { front, text } = splitMemoryFile(raw);
  return text ? { front, modifiedAt, text } : undefined;
}

/**
 * Refuses a memory file where the memory folder or the file is a link. The
 * app reads and writes memories outside every sandbox, in a folder a chat
 * may write, so a link there could lead it to a file the chat may not reach.
 */
export async function refuseLinked(
  dir: AbsolutePath,
  filePath: string,
  { make = false }: { make?: boolean } = {},
): Promise<void> {
  ownFolder({ dir, folder: dir, make });
  if ((await fs.lstat(filePath).catch(() => undefined))?.isSymbolicLink()) {
    throw Object.assign(new Error(`ELOOP: ${filePath} is a symbolic link`), {
      code: "ELOOP",
    });
  }
}

/**
 * A memory file's front matter, where it has some that is YAML, and its
 * text. A file with none is all text.
 */
export function splitMemoryFile(raw: string): {
  front: Record<string, unknown> | undefined;
  text: string;
} {
  const split = splitFrontMatter(raw);
  if (!split.ok) {
    return { front: undefined, text: raw.trim() };
  }
  let data: unknown;
  try {
    data = parseYaml(split.block) as unknown;
  } catch {
    data = {};
  }
  return {
    front: isRecord(data) ? data : undefined,
    text: split.body.replaceAll("\r\n", "\n").trim(),
  };
}

/**
 * Whether a failure to read the memory folder `dir`, or a file in it, says
 * that nothing is there, and not that the whole workspace is away.
 */
async function isGone(dir: AbsolutePath, error: unknown): Promise<boolean> {
  return isCode(error, "ENOENT") && (await isWorkspaceThere(path.dirname(dir)));
}

function isCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
