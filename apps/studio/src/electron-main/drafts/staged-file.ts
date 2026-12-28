import { type WindowStageRequest } from "@/shared/drafts";
import {
  renameWhenAllowed,
  unfinishedPath,
} from "@instrument-org/workspace/drafts";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { cloneFile } from "../lib/mac-native";

/** An id a window made, which one draft or one pasted item is known by. */
export const IdSchema = z.string().regex(/^[\w-]+$/);

/** Bytes or a file to copy, named by a file's own name and never a path. */
export const StagedFileSchema = z.object({
  content: z.union([
    z.instanceof(Uint8Array),
    z.object({ path: z.string().refine((from) => path.isAbsolute(from)) }),
  ]),
  itemId: IdSchema,
  name: z
    .string()
    .min(1)
    .refine(
      (name) => name === path.basename(name) && name !== "." && name !== "..",
    ),
}) satisfies z.ZodType<Omit<WindowStageRequest, "draftId">>;

/**
 * Writes a staged file's content to `to`. A file is copied by this process
 * itself, never a program or the workspace's host: a drop gives the app a
 * right to read the file on macOS, and this process is sure to have it.
 */
export async function writeStagedFile(
  content: WindowStageRequest["content"],
  to: string,
): Promise<void> {
  if ("path" in content) {
    if (await cloneFile(content.path, to)) {
      return;
    }
    await fs.promises.copyFile(content.path, to, fs.constants.COPYFILE_FICLONE);
  } else {
    await fs.promises.writeFile(to, content);
  }
}

/** Whether a file could not be copied since this process may not read it. */
export function isReadRefused(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "EACCES" || error.code === "EPERM")
  );
}

/**
 * The copies of what a box with no draft is given (Help's, an app page's, a
 * message being edited), each in a folder named by its item in `rootDir`.
 * They last until the next launch, since such a box is in memory alone and
 * its message takes copies of its own.
 */
export function temporaryFiles(rootDir: () => string) {
  const written = new Map<string, Promise<{ path: string; size: number }>>();
  let cleared: Promise<void> | undefined;
  const clear = () =>
    (cleared ??= fs.promises
      .rm(rootDir(), { force: true, recursive: true })
      .catch(() => undefined));
  const write = async ({
    content,
    itemId,
    name,
  }: z.output<typeof StagedFileSchema>) => {
    await clear();
    const file = path.join(rootDir(), itemId, name);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const unfinished = unfinishedPath(file);
    try {
      await writeStagedFile(content, unfinished);
      await renameWhenAllowed(unfinished, file);
    } catch (error) {
      await fs.promises.rm(path.dirname(file), {
        force: true,
        recursive: true,
      });
      throw error;
    }
    return { path: file, size: (await fs.promises.stat(file)).size };
  };
  return {
    /** Takes away what the run before left. */
    clear,
    /** Writes a file, once for each item: a box drawn again asks again. */
    async stage(asked: unknown): Promise<{ path: string; size: number }> {
      const request = StagedFileSchema.parse(asked);
      const before = written.get(request.itemId);
      if (before !== undefined) {
        return before;
      }
      const landed = write(request);
      written.set(request.itemId, landed);
      landed.catch(() => written.delete(request.itemId));
      return landed;
    },
  };
}
