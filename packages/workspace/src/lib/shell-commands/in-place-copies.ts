import { type CommandContext } from "just-bash";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import nodePath from "node:path";

import { shellPath } from "../workspace-fs-layout";
import { type StageResult } from "./pipe-stage";

interface Copy {
  before: Buffer;
  /** Where the copy is, spelled with `/`, which sed looks for its folder by. */
  copy: string;
  /** The file as the command named it. */
  named: string;
  /** The path the command named, in the shell. */
  path: string;
  /** The file itself, which a link at `path` leads to. */
  target: string;
}

/**
 * Copies of the files a program edits in place, for it to edit instead.
 * GNU sed puts a new file where the old one was, which would take the place
 * of a link and drop the file's permissions, tags and creation date, and no
 * original would be kept for Undo, as the shell's own writes keep one. What
 * it made of each copy is written to the file through the shell's filesystem.
 */
export function createInPlaceCopies(
  ctx: Pick<CommandContext, "fs">,
  tempDir: string,
) {
  let root: string | undefined;
  const copies = new Map<string, Copy>();
  const inShell = (copy: string) => shellPath(nodePath.normalize(copy));
  /** Text with each copy's name in it as the command named the file. */
  const renamed = (text: string) => {
    let shown = text;
    for (const { copy, named } of copies.values()) {
      shown = shown.replaceAll(copy, () => named);
    }
    return shown;
  };
  const renamedBytes = (bytes: Buffer) =>
    [...copies.values()].some(({ copy }) => bytes.includes(copy))
      ? // One character a byte, so what is not UTF-8 comes back whole.
        [...copies.values()].reduce(
          (all, { copy, named }) =>
            Buffer.from(
              all
                .toString("latin1")
                .replaceAll(latin1(copy), () => latin1(named)),
              "latin1",
            ),
          bytes,
        )
      : bytes;
  return {
    /**
     * Copies a file for the program, at `path` in the shell, which leads to
     * `target` (the shell's filesystem follows no link). One that is missing,
     * or no file, is left by its name for the program to say so.
     */
    add: async (named: string, path: string, target: string) => {
      const found = await ctx.fs.stat(target).catch(() => undefined);
      if (!found?.isFile) {
        return;
      }
      const made = [...copies.values()].find((each) => each.target === target);
      if (made) {
        copies.set(path, made);
        return;
      }
      root ??= await mkdtemp(nodePath.join(tempDir, "instrument-in-place-"));
      const before = Buffer.from(await ctx.fs.readFileBuffer(target));
      const copy = nodePath
        .join(root, String(copies.size), nodePath.posix.basename(path))
        .replaceAll(nodePath.sep, "/");
      await mkdir(nodePath.dirname(copy));
      await writeFile(copy, before);
      copies.set(path, { before, copy, named, path, target });
    },
    /** The argument for the file at a path: its copy, where one was made. */
    copyOf: (path: string) => copies.get(path)?.copy,
    remove: async () => {
      if (root !== undefined) {
        await rm(root, { force: true, recursive: true });
      }
    },
    renamed: (result: StageResult): StageResult => ({
      ...result,
      stderr: renamed(result.stderr),
      stdout: renamed(result.stdout),
      stdoutBytes: renamedBytes(result.stdoutBytes),
    }),
    /**
     * Writes each file its copy changed, and the backups made beside the
     * copies. A program killed before it was done leaves its unfinished
     * output there too, which is no one's file.
     */
    writeBack: async ({ wasKilled }: { wasKilled: boolean }) => {
      for (const { before, copy, path, target } of new Set(copies.values())) {
        const folder = nodePath.dirname(copy);
        for (const name of await ctx.fs.readdir(inShell(folder))) {
          if (wasKilled && name !== nodePath.posix.basename(path)) {
            continue;
          }
          const after = renamedBytes(
            Buffer.from(
              await ctx.fs.readFileBuffer(inShell(nodePath.join(folder, name))),
            ),
          );
          if (name !== nodePath.posix.basename(path)) {
            await ctx.fs.writeFile(
              nodePath.posix.join(nodePath.posix.dirname(path), name),
              after,
            );
          } else if (!after.equals(before)) {
            await ctx.fs.writeFile(target, after);
          }
        }
      }
    },
  };
}

/** A string's UTF-8 bytes, one character each. */
function latin1(text: string): string {
  return Buffer.from(text).toString("latin1");
}
