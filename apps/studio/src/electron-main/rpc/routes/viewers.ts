import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import {
  restoreViewerVersion,
  saveViewerFile,
  type ViewerSaved,
  ViewerSaveRefusal,
} from "@/electron-main/lib/viewer-saves";
import {
  listViewers,
  setViewerEnabled,
  viewerThatSaves,
} from "@/electron-main/lib/viewers";
import { VIEWER_ID_PATTERN } from "@/shared/viewers";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import path from "node:path";
import { z } from "zod";

import { base } from "../base";
import { followAliases, isClosed } from "./files";

/** The workspace's viewers, each with whether it is on here. */
const list = base.handler(async () =>
  (await listViewers()).map(
    ({ entry: _entry, icon: _icon, ...viewer }) => viewer,
  ),
);

/**
 * Turns a viewer on or off for this workspace on this computer: the
 * person's press, never an agent's. `edits` is whether what they pressed
 * said the viewer changes files.
 */
const setEnabled = base
  .input(
    z.object({
      edits: z.boolean().optional(),
      enabled: z.boolean(),
      id: z.string().regex(VIEWER_ID_PATTERN),
    }),
  )
  .handler(({ input }) => {
    setViewerEnabled(input.id, input.enabled, input.edits);
  });

const HashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const HostPathSchema = z.string().refine((value) => path.isAbsolute(value));

const SAVE_ERRORS = {
  CANNOT_WRITE: { message: "That file cannot be written to" },
  CHANGED: { message: "The file changed since the viewer opened it" },
  FORBIDDEN: { message: "This file is protected" },
  NOT_ALLOWED: { message: "This viewer can’t change files" },
  REFUSED: { message: "That save was refused" },
} as const;

/** Where a viewer's saves keep what they replaced: this computer's alone. */
function versionsFolder() {
  return path.join(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.viewerVersions,
  );
}

/**
 * A viewer's save of the file a window handed it (`viewer-saves.ts`). The
 * window sends only the file its frame was given; this checks the viewer
 * may write that type at all, and the file is not the app's own data.
 */
const save = base
  .errors(SAVE_ERRORS)
  .input(
    z.object({
      base: HashSchema,
      bytes: z.instanceof(Blob),
      id: z.string().regex(VIEWER_ID_PATTERN),
      path: HostPathSchema,
    }),
  )
  .handler(async ({ errors, input }) => {
    if (!(await viewerThatSaves(input.id, input.path))) {
      throw errors.NOT_ALLOWED();
    }
    const file = await followAliases(input.path);
    if (await isClosed(input.path, file)) {
      throw errors.FORBIDDEN();
    }
    const bytes = new Uint8Array(await input.bytes.arrayBuffer());
    const done = await attempt(() =>
      saveViewerFile({
        base: input.base,
        bytes,
        file,
        versions: versionsFolder(),
      }),
    );
    if ("code" in done) {
      throw errors[done.code]({ message: done.message });
    }
    return done;
  });

/** Puts back what a viewer's save replaced, the person's Undo: only while the file is still what the save wrote. */
const restore = base
  .errors(SAVE_ERRORS)
  .input(
    z.object({ base: HashSchema, copy: HostPathSchema, path: HostPathSchema }),
  )
  .handler(async ({ errors, input }) => {
    const file = await followAliases(input.path);
    if (await isClosed(input.path, file)) {
      throw errors.FORBIDDEN();
    }
    const done = await attempt(() =>
      restoreViewerVersion({
        base: input.base,
        copy: input.copy,
        file,
        versions: versionsFolder(),
      }),
    );
    if ("code" in done) {
      throw errors[done.code]({ message: done.message });
    }
    return done;
  });

/** A save's result, or the route's error it ends in. */
async function attempt(
  work: () => Promise<ViewerSaved>,
): Promise<
  | ViewerSaved
  | { code: "CANNOT_WRITE" | "CHANGED" | "REFUSED"; message?: string }
> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ViewerSaveRefusal) {
      return {
        code: error.reason === "changed" ? "CHANGED" : "REFUSED",
        message: error.message,
      };
    }
    return {
      code: "CANNOT_WRITE",
      ...(error instanceof Error ? { message: error.message } : {}),
    };
  }
}

export const viewers = { list, restore, save, setEnabled };
